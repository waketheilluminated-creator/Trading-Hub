import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("opening, filtering, or closing the break list does not move or rescale the chart", () => {
  const panel = read("../components/liq-breaks-panel.tsx");
  const workspace = read("../app/trading-workspace.tsx");
  const mobile = read("../app/mobile/mobile-chart.tsx");
  assert.match(panel, /aria-label="Liquidation breaks"/);
  assert.match(panel, /data-liq-breaks/);
  assert.match(panel, /\/api\/liq\/breaks/);
  assert.match(workspace, /<LiqBreaksPanel/);
  assert.match(mobile, /<LiqBreaksPanel/);
  for (const src of [panel, workspace.slice(workspace.indexOf("<LiqBreaksPanel"), workspace.indexOf("<LiqBreaksPanel") + 200)]) {
    assert.doesNotMatch(src, /setVisibleLogicalRange|fitContent|autoScale|addSeries/);
  }
  assert.doesNotMatch(panel, /setVisibleLogicalRange|setVisibleRange|fitContent|fitChartView|autoScale|addSeries|createChart|createSeriesMarkers/);
  assert.doesNotMatch(mobile.slice(mobile.indexOf("<LiqBreaksPanel") - 80, mobile.indexOf("<LiqBreaksPanel") + 120), /setVisibleLogicalRange|fitContent|autoScale|addSeries/);
  assert.doesNotMatch(panel, />\s*Breaks\s*</);
  assert.match(read("../docs/liq-breaks.md"), /LIQ_LOOKBACK_MINUTES/);
  assert.match(read("../docs/liq-breaks.md"), /ON DELETE SET NULL/);
  const threats = read("../../docs/security/threat-models.md");
  assert.match(threats, /liq_breaks/);
  assert.match(threats, /liq-breaks-deny\.test\.mjs/);
});
