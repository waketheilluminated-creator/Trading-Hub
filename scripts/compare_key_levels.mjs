/**
 * Print Trading Hub key levels for a manual comparison.
 * Usage: node --experimental-strip-types scripts/compare_key_levels.mjs BTCUSDT ETHUSDT SOLUSDT
 *
 * The Cairo figures below are a published snapshot to compare against.
 * They are not inputs. Nothing in the computation reads them.
 */
import { KEY_LEVELS_METHOD } from "../studio/lib/key-levels.ts";
import { loadKeyLevels } from "../studio/lib/key-levels-live.ts";

const REFERENCE = {
  note: "CoinGlass BTC, 2026-12-06 06:29–07:04 Cairo (UTC+2). BTC was about 44,000–44,340. Not a tuning target.",
  short: { price: 45058.6, intensityUsd: 48.6e6 },
  long: { price: 42266.7, intensityUsd: 43.5e6 },
  maxPain: { price: 48500, expiry: "2026-12-07" },
  walls: [
    { side: "sell", price: 48100, venue: "Binance spot", notionalUsd: 4.6e6 },
    { side: "sell", price: 46000, venue: "Binance futures", notionalUsd: 30.7e6 },
    { side: "sell", price: 45320, venue: "Bitfinex spot", notionalUsd: 2.5e6 },
    { side: "sell", price: 44815, venue: "Hyperliquid futures", notionalUsd: 11.6e6 },
    { side: "buy", price: 40750, venue: "Binance futures", notionalUsd: 16.5e6 },
    { side: "buy", price: 40001, venue: "OKX futures", notionalUsd: 13.3e6 },
    { side: "buy", price: 40000, venue: "Binance spot", notionalUsd: 31.9e6 },
    { side: "buy", price: 40000, venue: "Coinbase spot", notionalUsd: 18.6e6 },
  ],
};

function usd(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

function px(value) {
  return value == null || !Number.isFinite(value) ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

function gap(ours, ref) {
  if (ours == null || ref == null || !(ref > 0)) return "n/a";
  const pct = ((ours - ref) / ref) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% (${px(ours - ref)})`;
}

const ADDED_BOOKS = [
  { venue: "kraken", fail: "kraken", label: "Kraken spot" },
  { venue: "gate", fail: "gate-futures", label: "Gate futures" },
  { venue: "bybit", fail: "bybit-futures", label: "Bybit futures" },
];

function printAddedBooks(row) {
  console.log("added books:");
  for (const book of ADDED_BOOKS) {
    const walls = row.walls.filter((wall) => wall.venue === book.venue);
    if (!walls.length && row.venuesFailed.includes(book.fail)) {
      console.log(`  ${book.label}: unavailable`);
      continue;
    }
    if (!walls.length) {
      console.log(`  ${book.label}: no wall inside ±10%`);
      continue;
    }
    for (const wall of walls) console.log(`  ${book.label}: ${wall.side} ${px(wall.price)} ${usd(wall.notionalUsd)}`);
  }
}

const symbols = process.argv.slice(2).filter((item) => item && !item.startsWith("-"));
const list = symbols.length ? symbols : ["BTCUSDT", "ETHUSDT"];
const generatedAt = new Date().toISOString();

console.log(`generatedAt ${generatedAt}`);
console.log(KEY_LEVELS_METHOD);
console.log("");
console.log(`Reference: ${REFERENCE.note}`);
console.log(`  short ${px(REFERENCE.short.price)} ${usd(REFERENCE.short.intensityUsd)}`);
console.log(`  long  ${px(REFERENCE.long.price)} ${usd(REFERENCE.long.intensityUsd)}`);
console.log(`  max pain ${px(REFERENCE.maxPain.price)} ${REFERENCE.maxPain.expiry}`);
for (const wall of REFERENCE.walls) console.log(`  ${wall.side} ${px(wall.price)} ${wall.venue} ${usd(wall.notionalUsd)}`);

const rows = [];
for (const symbol of list) {
  const snapshot = await loadKeyLevels(symbol);
  rows.push(snapshot ? publicSnapshot(snapshot) : { symbol, error: "unavailable" });
}

console.log("\n--- json ---");
console.log(JSON.stringify({ generatedAt, symbols: rows }, null, 2));

console.log("\n--- table ---");
for (const row of rows) {
  console.log(`\n== ${row.symbol} ==`);
  if (row.error) {
    console.log("unavailable");
    continue;
  }
  console.log(`mark ${px(row.markPrice)}  asOf ${row.asOf}`);
  printSide("short", row.clusters.shortTop);
  printSide("long", row.clusters.longTop);
  const pain = row.maxPain;
  console.log(pain ? `max pain ${px(pain.price)}  ${pain.expiry}  OI ${pain.openInterest} ${pain.currency}${pain.openInterestUsd ? ` (${usd(pain.openInterestUsd)})` : ""}` : "max pain unavailable");
  const walls = [...row.walls].sort((a, b) => b.price - a.price);
  if (!walls.length) console.log("walls: none inside ±10% of the returned books");
  for (const wall of walls) console.log(`${wall.side.padEnd(4)} ${px(wall.price).padStart(12)}  ${wall.label.padEnd(22)} ${usd(wall.notionalUsd)}`);
  printAddedBooks(row);
  if (row.venuesFailed.length) console.log(`venues failed: ${row.venuesFailed.join(", ")}`);
  if (row.symbol === "BTCUSDT") {
    const short = row.clusters.short;
    const long = row.clusters.long;
    console.log("distance vs the 2026-12-06 Cairo reference (live market, not that session):");
    console.log(`  short price ${gap(short?.price, REFERENCE.short.price)}; intensity ${gap(short?.intensityUsd, REFERENCE.short.intensityUsd)}`);
    console.log(`  long price  ${gap(long?.price, REFERENCE.long.price)}; intensity ${gap(long?.intensityUsd, REFERENCE.long.intensityUsd)}`);
    console.log(`  max pain    ${gap(pain?.price ?? null, REFERENCE.maxPain.price)} expiry ${pain?.expiry ?? "—"} vs ${REFERENCE.maxPain.expiry}`);
  }
}

function printSide(name, ranks) {
  const list = Array.isArray(ranks) ? ranks : [];
  if (!list.length) {
    console.log(`${name} clusters: none`);
    return;
  }
  list.forEach((row, index) => {
    console.log(`${name} #${index + 1} ${px(row.price)}  bin ${px(row.lo)}–${px(row.hi)}  intensity ${usd(row.intensityUsd)}`);
  });
}

function publicSnapshot(snapshot) {
  return {
    symbol: snapshot.symbol,
    markPrice: snapshot.markPrice,
    asOf: snapshot.asOf,
    clusters: snapshot.clusters,
    maxPain: snapshot.maxPain,
    walls: snapshot.walls,
    venuesFailed: snapshot.venuesFailed,
  };
}
