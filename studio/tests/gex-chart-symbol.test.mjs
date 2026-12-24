import assert from "node:assert/strict";
import test from "node:test";
import { chartSymbolToGex, gexChartLabel } from "../lib/gex/chart-symbol.ts";

test("maps chart symbols to GEX tickers and rejects crypto pairs", () => {
  assert.equal(gexChartLabel("BTCUSDT"), "BTC/USDT");
  assert.equal(gexChartLabel("ETH/USDT"), "ETH/USDT");
  assert.deepEqual(chartSymbolToGex("BTCUSDT"), { ok: false, label: "BTC/USDT" });
  assert.deepEqual(chartSymbolToGex("ETHUSDT"), { ok: false, label: "ETH/USDT" });
  assert.deepEqual(chartSymbolToGex("SOLUSDT"), { ok: false, label: "SOL/USDT" });
  assert.deepEqual(chartSymbolToGex("QQQ"), { ok: true, symbol: "QQQ", label: "QQQ" });
  assert.deepEqual(chartSymbolToGex("SPX"), { ok: true, symbol: "SPX", label: "SPX" });
  assert.deepEqual(
    chartSymbolToGex("TSLAUSDT", { kind: "tradfi", underlying: "TSLA" }),
    { ok: true, symbol: "TSLA", label: "TSLA" },
  );
  assert.deepEqual(chartSymbolToGex("TSLAUSDT"), { ok: false, label: "TSLA/USDT" });
});
