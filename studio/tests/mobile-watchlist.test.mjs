import assert from "node:assert/strict";
import test from "node:test";

const moduleUrl = new URL("../lib/mobile/watchlist.ts", import.meta.url);

async function load() {
  return import(moduleUrl.href);
}

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

function throwingStorage() {
  return {
    getItem() {
      throw new Error("storage blocked");
    },
    setItem() {
      throw new Error("storage blocked");
    },
  };
}

test("missing storage returns the default watchlist and BTCUSDT", async () => {
  const { DEFAULT_MOBILE_WATCHLIST, readLastSymbol, readWatchlist } = await load();
  assert.deepEqual(readWatchlist(null), [...DEFAULT_MOBILE_WATCHLIST]);
  assert.deepEqual(readWatchlist(undefined), [...DEFAULT_MOBILE_WATCHLIST]);
  assert.deepEqual(readWatchlist(memoryStorage()), [...DEFAULT_MOBILE_WATCHLIST]);
  assert.equal(readLastSymbol(memoryStorage()), "BTCUSDT");
  assert.equal(readLastSymbol(null), "BTCUSDT");
});

test("watchlist round-trips and an explicit empty list stays empty", async () => {
  const { readWatchlist, writeWatchlist } = await load();
  const storage = memoryStorage();
  writeWatchlist(storage, ["ETHUSDT", "BTCUSDT"]);
  assert.deepEqual(readWatchlist(storage), ["ETHUSDT", "BTCUSDT"]);
  const saved = JSON.parse(storage.getItem("th-mobile-watchlist:v1"));
  assert.equal(saved.v, 1);
  assert.deepEqual(saved.symbols, ["ETHUSDT", "BTCUSDT"]);
  writeWatchlist(storage, []);
  assert.deepEqual(readWatchlist(storage), []);
});

test("corrupt storage, the wrong version, and a throwing store fall back without throwing", async () => {
  const { DEFAULT_MOBILE_WATCHLIST, readLastSymbol, readWatchlist, writeLastSymbol, writeWatchlist } = await load();
  const defaults = [...DEFAULT_MOBILE_WATCHLIST];
  for (const raw of ["{", "[]", "null", "12", "{\"v\":1}", "{\"v\":1,\"symbols\":\"BTCUSDT\"}", "{\"v\":2,\"symbols\":[\"ETHUSDT\"]}"]) {
    assert.deepEqual(readWatchlist(memoryStorage({ "th-mobile-watchlist:v1": raw })), defaults, raw);
  }
  assert.doesNotThrow(() => readWatchlist(throwingStorage()));
  assert.deepEqual(readWatchlist(throwingStorage()), defaults);
  assert.doesNotThrow(() => writeWatchlist(throwingStorage(), ["ETHUSDT"]));
  assert.doesNotThrow(() => writeWatchlist(null, ["ETHUSDT"]));
  assert.equal(readLastSymbol(memoryStorage({ "th-mobile-last-symbol:v1": "btcusdt" })), "BTCUSDT");
  assert.equal(readLastSymbol(memoryStorage({ "th-mobile-last-symbol:v1": " BTCUSDT" })), "BTCUSDT");
  assert.equal(readLastSymbol(memoryStorage({ "th-mobile-last-symbol:v1": "BTC" })), "BTCUSDT");
  assert.equal(readLastSymbol(throwingStorage()), "BTCUSDT");
  assert.doesNotThrow(() => writeLastSymbol(throwingStorage(), "ETHUSDT"));
  const storage = memoryStorage();
  writeLastSymbol(storage, "ethusdt");
  assert.equal(readLastSymbol(storage), "BTCUSDT");
  writeLastSymbol(storage, "ETHUSDT");
  assert.equal(readLastSymbol(storage), "ETHUSDT");
});

test("invalid symbols are dropped, duplicates collapse, and order is kept", async () => {
  const { isMobileSymbol, readWatchlist, writeWatchlist } = await load();
  const rejected = [
    "",
    "BTC",
    "BTCUSD",
    "BTCUSDC",
    "btcusdt",
    " BTCUSDT",
    "BTC-USDT",
    "../BTCUSDT",
    "<script>USDT",
    "AUSDT",
    "哈基米USDT",
    `${"A".repeat(21)}USDT`,
    1,
    { symbol: "BTCUSDT" },
    null,
  ];
  for (const value of rejected) assert.equal(isMobileSymbol(value), false, JSON.stringify(value));
  assert.equal(isMobileSymbol("BTCUSDT"), true);
  assert.equal(isMobileSymbol("1000PEPEUSDT"), true);
  const storage = memoryStorage();
  writeWatchlist(storage, ["SOLUSDT", "BTCUSDT", ...rejected, "SOLUSDT", "ETHUSDT", "BTCUSDT"]);
  assert.deepEqual(readWatchlist(storage), ["SOLUSDT", "BTCUSDT", "ETHUSDT"]);
});

test("add, remove, and move are pure and the 31st symbol is rejected", async () => {
  const { MOBILE_WATCHLIST_MAX, addFavorite, moveFavorite, removeFavorite } = await load();
  const input = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
  const snapshot = input.slice();
  assert.deepEqual(addFavorite(input, "XRPUSDT"), ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"]);
  assert.deepEqual(removeFavorite(input, "ETHUSDT"), ["BTCUSDT", "SOLUSDT"]);
  assert.deepEqual(moveFavorite(input, 2, -1), ["BTCUSDT", "SOLUSDT", "ETHUSDT"]);
  assert.deepEqual(moveFavorite(input, 0, 1), ["ETHUSDT", "BTCUSDT", "SOLUSDT"]);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(addFavorite(input, "btcusdt"), ["BTCUSDT", "ETHUSDT", "SOLUSDT"]);
  assert.deepEqual(addFavorite(input, "ETHUSDT"), ["BTCUSDT", "ETHUSDT", "SOLUSDT"]);
  assert.deepEqual(moveFavorite(input, 0, -1), ["BTCUSDT", "ETHUSDT", "SOLUSDT"]);

  const full = Array.from({ length: MOBILE_WATCHLIST_MAX }, (_, index) => `T${String(index).padStart(2, "0")}USDT`);
  const fullSnapshot = full.slice();
  const rejected = addFavorite(full, "T30USDT");
  assert.equal(rejected.length, MOBILE_WATCHLIST_MAX);
  assert.equal(rejected.includes("T30USDT"), false);
  assert.deepEqual(rejected, full);
  assert.deepEqual(full, fullSnapshot);
});

test("empty search ranks popular symbols first and drops symbols the mobile pattern rejects", async () => {
  const { rankMobileSymbolSearch } = await load();
  const markets = [
    { symbol: "DOGEUSDT", base: "DOGE", quote: "USDT" },
    { symbol: "XRPUSDT", base: "XRP", quote: "USDT" },
    { symbol: "AUSDT", base: "A", quote: "USDT" },
    { symbol: "BTCUSDT", base: "BTC", quote: "USDT" },
    { symbol: "SOLUSDT", base: "SOL", quote: "USDT" },
    { symbol: "ETHUSDT", base: "ETH", quote: "USDT" },
    { symbol: "哈基米USDT", base: "哈基米", quote: "USDT" },
  ];
  assert.deepEqual(rankMobileSymbolSearch(markets, "").map((market) => market.symbol), [
    "BTCUSDT",
    "ETHUSDT",
    "SOLUSDT",
    "XRPUSDT",
    "DOGEUSDT",
  ]);
  assert.deepEqual(rankMobileSymbolSearch(markets, "btc").map((market) => market.symbol), ["BTCUSDT"]);
});

test("a typed query is upper-cased and exact or prefix matches outrank looser matches", async () => {
  const { rankMobileSymbolSearch } = await load();
  const markets = [
    { symbol: "XBTCUSDT", base: "XBTC", quote: "USDT" },
    { symbol: "ETHUSDT", base: "ETH", quote: "USDT" },
    { symbol: "BTCUSDT", base: "BTC", quote: "USDT" },
    { symbol: "SOLUSDT", base: "SOL", quote: "USDT" },
  ];
  assert.deepEqual(rankMobileSymbolSearch(markets, "btc").map((market) => market.symbol), ["BTCUSDT", "XBTCUSDT"]);
  assert.deepEqual(rankMobileSymbolSearch(markets, "sol / usdt").map((market) => market.symbol), ["SOLUSDT"]);
});

test("recent symbols stay unique, newest first, and capped at 5", async () => {
  const { pushRecent, readRecent, writeRecent } = await load();
  const input = ["ETHUSDT", "SOLUSDT"];
  const snapshot = input.slice();
  assert.deepEqual(pushRecent(input, "BTCUSDT"), ["BTCUSDT", "ETHUSDT", "SOLUSDT"]);
  assert.deepEqual(pushRecent(["BTCUSDT", "ETHUSDT"], "BTCUSDT"), ["BTCUSDT", "ETHUSDT"]);
  assert.deepEqual(input, snapshot);
  const long = ["1INCHUSDT", "AAVEUSDT", "ADAUSDT", "ALGOUSDT", "ATOMUSDT"];
  assert.deepEqual(pushRecent(long, "BTCUSDT"), ["BTCUSDT", "1INCHUSDT", "AAVEUSDT", "ADAUSDT", "ALGOUSDT"]);
  const storage = memoryStorage();
  writeRecent(storage, ["btcusdt", "ETHUSDT", "ETHUSDT", "SOLUSDT"]);
  assert.deepEqual(readRecent(storage), ["ETHUSDT", "SOLUSDT"]);
  assert.deepEqual(readRecent(memoryStorage()), []);
  assert.deepEqual(readRecent(throwingStorage()), []);
});
