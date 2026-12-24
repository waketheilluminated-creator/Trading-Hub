import assert from "node:assert/strict";
import test from "node:test";
import {
  LIVE_ASSET_TYPES,
  filterWorkspaceSymbols,
  isUsCashSymbol,
  usCatalogForType,
} from "../lib/symbol-search-nav.ts";

const crypto = [
  { venue: "binance", symbol: "BTCUSDT", base: "BTC", quote: "USDT", kind: "perpetual" },
];

test("stocks, funds, and indices are live asset types alongside all and crypto", () => {
  assert.deepEqual([...LIVE_ASSET_TYPES].sort(), ["all", "crypto", "funds", "indices", "stocks"]);
});

test("curated US catalog covers popular indices, ETFs, and stocks", () => {
  const indices = usCatalogForType("indices").map((item) => item.symbol);
  const funds = usCatalogForType("funds").map((item) => item.symbol);
  const stocks = usCatalogForType("stocks").map((item) => item.symbol);
  for (const symbol of ["SPX", "NDX", "RUT", "VIX"]) assert.ok(indices.includes(symbol), symbol);
  for (const symbol of ["SPY", "QQQ", "IWM", "DIA", "TLT", "GLD", "SLV", "XLF", "SMH"]) assert.ok(funds.includes(symbol), symbol);
  for (const symbol of ["NVDA", "TSLA", "AAPL", "MSFT", "AMZN", "META", "GOOGL", "AMD", "PLTR", "COIN", "MSTR", "ANT"]) {
    assert.ok(stocks.includes(symbol), symbol);
  }
});

test("All, Stocks, Funds, and Indices filters return the matching US symbols", () => {
  const all = filterWorkspaceSymbols(crypto, { type: "all", query: "SP" }).map((item) => item.symbol);
  assert.ok(all.includes("SPX"));
  assert.ok(all.includes("SPY"));
  assert.deepEqual(filterWorkspaceSymbols(crypto, { type: "indices", query: "SPX" }).map((item) => item.symbol), ["SPX"]);
  assert.deepEqual(filterWorkspaceSymbols(crypto, { type: "funds", query: "QQQ" }).map((item) => item.symbol), ["QQQ"]);
  assert.ok(filterWorkspaceSymbols(crypto, { type: "stocks", query: "NVDA" }).some((item) => item.symbol === "NVDA"));
  assert.ok(filterWorkspaceSymbols(crypto, { type: "stocks", query: "TSLA" }).some((item) => item.symbol === "TSLA"));
  assert.ok(filterWorkspaceSymbols(crypto, { type: "stocks", query: "ANT" }).some((item) => item.symbol === "ANT"));
});

test("typing a valid US ticker selects it even when it is not in the curated catalog", () => {
  for (const type of ["all", "stocks", "funds", "indices"]) {
    const results = filterWorkspaceSymbols(crypto, { type, query: "AVGO" });
    assert.ok(results.some((item) => item.symbol === "AVGO" && item.kind === "us-equity"), type);
  }
  assert.equal(isUsCashSymbol("AVGO"), true);
  assert.equal(isUsCashSymbol("BTCUSDT"), false);
  assert.equal(isUsCashSymbol("SPX"), true);
});

test("crypto filter still returns perpetual markets and ignores US cash tickers", () => {
  const results = filterWorkspaceSymbols(crypto, { type: "crypto", query: "BTC" });
  assert.deepEqual(results.map((item) => item.symbol), ["BTCUSDT"]);
  assert.equal(filterWorkspaceSymbols(crypto, { type: "crypto", query: "SPX" }).length, 0);
});
