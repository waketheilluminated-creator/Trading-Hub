import assert from "node:assert/strict";
import test from "node:test";
import {
  GEX_CANDLE_INTERVALS,
  aggregateHourlyToFourHour,
  chartIntervalToGexCandle,
  parseGexCandleQuery,
  yahooChartUrl,
} from "../lib/gex/candles.ts";

test("Yahoo candle route accepts the main chart intervals 1m through 1D", () => {
  assert.deepEqual([...GEX_CANDLE_INTERVALS], ["1m", "5m", "15m", "1h", "4H", "1D"]);
  for (const interval of ["1m", "5m", "15m", "1h", "4H", "1D"]) {
    assert.equal(parseGexCandleQuery(new URL(`http://localhost/api/gex/candles?symbol=SPX&interval=${interval}`)).ok, true, interval);
  }
  assert.equal(parseGexCandleQuery(new URL("http://localhost/api/gex/candles?symbol=SPX&interval=2h")).ok, false);
});

test("chart toolbar intervals map onto Yahoo GEX candle intervals", () => {
  assert.equal(chartIntervalToGexCandle("1"), "1m");
  assert.equal(chartIntervalToGexCandle("5"), "5m");
  assert.equal(chartIntervalToGexCandle("15"), "15m");
  assert.equal(chartIntervalToGexCandle("60"), "1h");
  assert.equal(chartIntervalToGexCandle("240"), "4H");
  assert.equal(chartIntervalToGexCandle("D"), "1D");
});

test("1m Yahoo URL uses a short range and 4H is built from hourly bars", () => {
  assert.equal(
    yahooChartUrl("^GSPC", "1m"),
    "https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1m&range=1d",
  );
  const hourly = [
    { time: 0, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
    { time: 3600, open: 1.5, high: 3, low: 1.4, close: 2.5, volume: 11 },
    { time: 7200, open: 2.5, high: 2.6, low: 2.0, close: 2.1, volume: 12 },
    { time: 10800, open: 2.1, high: 2.2, low: 1.8, close: 1.9, volume: 13 },
    { time: 14400, open: 1.9, high: 2.4, low: 1.7, close: 2.3, volume: 14 },
  ];
  const fourHour = aggregateHourlyToFourHour(hourly);
  assert.equal(fourHour.length, 2);
  assert.deepEqual(fourHour[0], { time: 0, open: 1, high: 3, low: 0.5, close: 1.9, volume: 46 });
  assert.equal(fourHour[1].time, 14400);
  assert.equal(fourHour[1].close, 2.3);
});
