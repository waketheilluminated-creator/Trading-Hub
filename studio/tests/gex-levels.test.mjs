import assert from "node:assert/strict";
import test from "node:test";
import { selectGexLevels } from "../lib/gex/calc.ts";
import { netRegimeLabel } from "../lib/gex/chart-layout.ts";

function row(strike, netGex, extras = {}) {
  return {
    strike,
    netGex,
    callGex: extras.callGex ?? Math.max(netGex, 0),
    putGex: extras.putGex ?? Math.min(netGex, 0),
    callOi: extras.callOi ?? 0,
    putOi: extras.putOi ?? 0,
    callVol: 0,
    putVol: 0,
    avgIv: 0,
  };
}

test("SPX live regression: walls and pin follow net GEX, not paired box OI", () => {
  const strikes = [
    row(7000, -3_290_000_000, { callGex: 23_430_000_000, putGex: -26_720_000_000, callOi: 1_210_000, putOi: 1_370_000 }),
    row(7300, -3_450_000_000, { callGex: 1_200_000_000, putGex: -4_650_000_000 }),
    row(7400, 9_010_000_000, { callGex: 10_200_000_000, putGex: -1_190_000_000 }),
    row(7500, 1_100_000_000, { callGex: 1_400_000_000, putGex: -300_000_000 }),
  ];
  const levels = selectGexLevels(strikes, 7404);
  assert.equal(levels.callWall, 7400);
  assert.equal(levels.putWall, 7300);
  assert.notEqual(levels.callWall, levels.putWall);
  assert.equal(levels.pinStrike, 7400);
  assert.ok(strikes.find((item) => item.strike === levels.callWall).netGex > 0);
  assert.ok(strikes.find((item) => item.strike === levels.putWall).netGex < 0);
});

test("call wall and put wall stay null when no strike has the matching net sign", () => {
  const onlyPositive = selectGexLevels([row(100, 5), row(110, 2)], 105);
  assert.equal(onlyPositive.callWall, 100);
  assert.equal(onlyPositive.putWall, null);
  const onlyNegative = selectGexLevels([row(100, -5), row(110, -2)], 105);
  assert.equal(onlyNegative.callWall, null);
  assert.equal(onlyNegative.putWall, 100);
});

test("pin strike prefers the largest positive net GEX near spot", () => {
  const strikes = [
    row(80, 50_000_000),
    row(100, 8_000_000),
    row(102, 12_000_000),
    row(130, -40_000_000),
  ];
  const levels = selectGexLevels(strikes, 100);
  assert.equal(levels.pinStrike, 102);
});

test("Net Gamma pill is signed currency and never contains gamma glyphs", () => {
  assert.equal(netRegimeLabel(2_270_000_000), "+$2.27B");
  assert.equal(netRegimeLabel(-1_100_000_000), "-$1.10B");
  assert.doesNotMatch(netRegimeLabel(2_270_000_000), /γ/);
  assert.doesNotMatch(netRegimeLabel(-1_100_000_000), /γ/);
  assert.doesNotMatch(netRegimeLabel(0), /Net /);
});
