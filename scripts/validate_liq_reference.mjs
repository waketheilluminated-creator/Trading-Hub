/**
 * Score Trading Hub liquidation clusters against a hand-read reference CSV.
 *
 * The CSV is reference data only. Nothing here calls CoinGlass or writes those
 * numbers into the app. Columns:
 *   time, symbol, cg_short, cg_short_usd, cg_long, cg_long_usd
 * Blank cells mean that side was not in the reference list.
 *
 *   node --experimental-strip-types scripts/validate_liq_reference.mjs <csv> [--fixture file.json]
 *
 * A fixture snapshot is used when one exists for that time and symbol. Otherwise
 * the script rebuilds the hour from public Binance and OKX market data.
 */
import { readFileSync } from "node:fs";
import { computeLiquidationClusters } from "../studio/lib/key-levels.ts";

const HOUR = 3_600_000;

export function parseReferenceCsv(text) {
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (!lines.length) return [];
  const header = lines[0].split(",").map((cell) => cell.trim());
  const need = ["time", "symbol", "cg_short", "cg_short_usd", "cg_long", "cg_long_usd"];
  if (header.join(",") !== need.join(",")) throw new Error(`CSV header must be ${need.join(",")}`);
  return lines.slice(1).map((line) => {
    const cell = line.split(",");
    if (cell.length !== need.length) throw new Error(`CSV row must have ${need.length} columns: ${line}`);
    const num = (value) => {
      const text = value.trim();
      if (!text) return null;
      const parsed = Number(text);
      if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`bad number in ${line}`);
      return parsed;
    };
    const time = cell[0].trim();
    if (!Number.isFinite(Date.parse(time))) throw new Error(`bad time ${time}`);
    return {
      time,
      symbol: cell[1].trim().toUpperCase(),
      cgShort: num(cell[2]),
      cgShortUsd: num(cell[3]),
      cgLong: num(cell[4]),
      cgLongUsd: num(cell[5]),
    };
  });
}

export function priceGap(price, reference) {
  if (price == null || reference == null || !(reference > 0)) return null;
  return (price - reference) / reference;
}

export function sizeRatio(usd, reference) {
  if (usd == null || reference == null || !(reference > 0)) return null;
  return usd / reference;
}

function sideReport(cluster, refPrice, refUsd) {
  return {
    price: cluster?.price ?? null,
    usd: cluster?.intensityUsd ?? null,
    priceGap: priceGap(cluster?.price ?? null, refPrice),
    sizeRatio: sizeRatio(cluster?.intensityUsd ?? null, refUsd),
  };
}

export function scoreSnapshot(input) {
  const base = { mark: input.mark, asOf: input.asOf, series: input.series };
  const legacy = computeLiquidationClusters({ ...base, model: "legacy" });
  const cohort = computeLiquidationClusters({ ...base, model: "cohort" });
  const pack = (clusters) => ({
    short: sideReport(clusters.short, input.cgShort, input.cgShortUsd),
    long: sideReport(clusters.long, input.cgLong, input.cgLongUsd),
    globalShort: sideReport(clusters.shortTop[0] ?? null, input.cgShort, input.cgShortUsd),
    globalLong: sideReport(clusters.longTop[0] ?? null, input.cgLong, input.cgLongUsd),
  });
  return { legacy: pack(legacy), cohort: pack(cohort) };
}

export function loadFixture(raw) {
  const body = typeof raw === "string" ? JSON.parse(raw) : raw;
  const snapshots = new Map();
  for (const row of body.snapshots ?? []) {
    snapshots.set(`${row.time}|${row.symbol}`, row);
  }
  return snapshots;
}

function finite(value) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : null;
}

async function readJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) return null;
  return response.json();
}

function partialHour(minutes, hourStart, asOf) {
  const rows = minutes.filter((row) => row[0] >= hourStart && row[0] <= asOf && row[0] < hourStart + HOUR);
  if (!rows.length) return null;
  let high = -Infinity;
  let low = Infinity;
  let close = Number(rows[0][4]);
  let quote = 0;
  let taker = 0;
  for (const row of rows) {
    high = Math.max(high, Number(row[2]));
    low = Math.min(low, Number(row[3]));
    close = Number(row[4]);
    quote += Number(row[7]);
    taker += Number(row[10]);
  }
  return { time: hourStart, open: Number(rows[0][1]), high, low, close, quoteVol: quote, takerBuyRatio: quote > 0 ? taker / quote : null, oiUsd: null };
}

export async function fetchPublicSnapshot(symbol, asOfMs) {
  const inst = `${symbol.slice(0, -4)}-USDT-SWAP`;
  const [klines, oi, minutes, okxCandles, okxOi, okxTaker] = await Promise.all([
    readJson(`https://www.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1h&limit=30&endTime=${asOfMs}`),
    readJson(`https://www.binance.com/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=30&endTime=${asOfMs}`),
    readJson(`https://www.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1m&limit=120&endTime=${asOfMs}`),
    readJson(`https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(inst)}&bar=1H&limit=30&after=${asOfMs + 1}`),
    readJson(`https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-history?instId=${encodeURIComponent(inst)}&period=1H&end=${asOfMs}`),
    readJson(`https://www.okx.com/api/v5/rubik/stat/taker-volume-contract?instId=${encodeURIComponent(inst)}&period=1H&end=${asOfMs}`),
  ]);
  if (!Array.isArray(klines) || !klines.length || !Array.isArray(oi)) return null;
  const oiBy = new Map(oi.map((row) => [row.timestamp, Number(row.sumOpenInterestValue)]));
  const binance = [];
  for (const row of klines) {
    if (row[0] > asOfMs) continue;
    const bar = row[0] + HOUR > asOfMs
      ? partialHour(Array.isArray(minutes) ? minutes : [], row[0], asOfMs)
      : {
        time: row[0],
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        quoteVol: Number(row[7]),
        takerBuyRatio: Number(row[7]) > 0 ? Number(row[10]) / Number(row[7]) : null,
        oiUsd: null,
      };
    if (!bar) continue;
    bar.oiUsd = oiBy.get(row[0]) ?? null;
    binance.push(bar);
  }
  const series = [binance];
  if (okxCandles && okxCandles.code === "0" && Array.isArray(okxCandles.data)) {
    const oiRows = okxOi && okxOi.code === "0" ? okxOi.data : [];
    const takerRows = okxTaker && okxTaker.code === "0" ? okxTaker.data : [];
    const okxOiBy = new Map((oiRows ?? []).map((row) => [Number(row[0]), Number(row[3])]));
    const takerBy = new Map();
    for (const row of takerRows ?? []) {
      const sell = finite(row[1]);
      const buy = finite(row[2]);
      if (sell == null || buy == null || sell + buy <= 0) continue;
      takerBy.set(Number(row[0]), buy / (buy + sell));
    }
    const okx = [];
    for (const row of okxCandles.data) {
      const time = Number(row[0]);
      if (time > asOfMs) continue;
      okx.push({
        time,
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        quoteVol: Number(row[7] ?? row[6]),
        takerBuyRatio: takerBy.get(time) ?? null,
        oiUsd: okxOiBy.get(time) ?? null,
      });
    }
    okx.sort((a, b) => a.time - b.time);
    if (okx.some((bar) => bar.oiUsd != null)) series.push(okx);
  }
  const mark = binance.at(-1)?.close ?? null;
  if (!(mark > 0)) return null;
  return { time: new Date(asOfMs).toISOString().replace(".000Z", "Z"), symbol, mark, series };
}

function fmtGap(value) {
  if (value == null) return "n/a";
  return `${(value * 100).toFixed(2)}%`;
}

function fmtX(value) {
  if (value == null) return "n/a";
  return `${value.toFixed(2)}x`;
}

function fmtPx(value) {
  if (value == null) return "none";
  if (value >= 100) return value.toFixed(1);
  if (value >= 1) return value.toFixed(4);
  return value.toPrecision(5);
}

export function formatScore(row, scored) {
  const line = (side) => {
    const global = side === "short" ? scored.legacy.globalShort : scored.legacy.globalLong;
    const key = scored.legacy[side];
    const cohort = scored.cohort[side];
    return [
      row.symbol,
      row.time.slice(11, 16),
      side,
      `global ${fmtPx(global.price)} ${fmtGap(global.priceGap)} ${fmtX(global.sizeRatio)}`,
      `key ${fmtPx(key.price)} ${fmtGap(key.priceGap)} ${fmtX(key.sizeRatio)}`,
      `cohort-key ${fmtPx(cohort.price)} ${fmtGap(cohort.priceGap)} ${fmtX(cohort.sizeRatio)}`,
    ].join("  ");
  };
  return [line("short"), line("long")].join("\n");
}

async function main() {
  const csvPath = process.argv[2];
  if (!csvPath) {
    console.error("usage: node --experimental-strip-types scripts/validate_liq_reference.mjs <csv> [--fixture file.json]");
    process.exit(1);
  }
  const fixtureFlag = process.argv.indexOf("--fixture");
  const fixture = fixtureFlag > 0 ? loadFixture(readFileSync(process.argv[fixtureFlag + 1], "utf8")) : new Map();
  const rows = parseReferenceCsv(readFileSync(csvPath, "utf8"));
  for (const row of rows) {
    const asOf = Date.parse(row.time);
    const saved = fixture.get(`${row.time}|${row.symbol}`);
    const snap = saved ?? await fetchPublicSnapshot(row.symbol, asOf);
    if (!snap) {
      console.log(`${row.symbol}  ${row.time}  no public series`);
      continue;
    }
    const scored = scoreSnapshot({
      mark: snap.mark,
      asOf,
      series: snap.series,
      cgShort: row.cgShort,
      cgShortUsd: row.cgShortUsd,
      cgLong: row.cgLong,
      cgLongUsd: row.cgLongUsd,
    });
    console.log(formatScore(row, scored));
  }
}

if (process.argv[1] && process.argv[1].endsWith("validate_liq_reference.mjs")) {
  main();
}
