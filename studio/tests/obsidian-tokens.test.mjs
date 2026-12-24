import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { candleThemeOptions, chartPalette, chartThemeOptions } from "../lib/chart-theme.ts";

const DESIGN = readFileSync(new URL("../../DESIGN.md", import.meta.url), "utf8");
const GLOBALS = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const WORKSPACE = readFileSync(new URL("../app/trading-workspace.tsx", import.meta.url), "utf8");
const GEX_PANEL = readFileSync(new URL("../app/gex/gex-attached-panel.tsx", import.meta.url), "utf8");
const GEX_CHART = readFileSync(new URL("../app/gex/gex-chart.tsx", import.meta.url), "utf8");
const CHART_THEME = readFileSync(new URL("../lib/chart-theme.ts", import.meta.url), "utf8");

test("DESIGN.md locks the Obsidian Hairline desktop tokens", () => {
  for (const token of [
    "#0B0E11",
    "#12161C",
    "rgba(255,255,255,0.06)",
    "rgba(255,255,255,0.035)",
    "#EAECEF",
    "#848E9C",
    "#5E6673",
    "#0ECB81",
    "#F6465D",
    "tabular-nums",
    "44px",
    "36px",
  ]) {
    assert.match(DESIGN, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(DESIGN, /Obsidian Hairline/);
  assert.match(DESIGN, /single-entry-point/i);
});

test("globals.css publishes semantic Obsidian Hairline custom properties", () => {
  for (const decl of [
    "--th-bg: #0B0E11",
    "--th-pane: #0B0E11",
    "--th-elevated: #12161C",
    "--th-divider: rgba(255,255,255,0.06)",
    "--th-grid: rgba(255,255,255,0.035)",
    "--th-text: #EAECEF",
    "--th-text-secondary: #848E9C",
    "--th-text-muted: #5E6673",
    "--th-hover: rgba(255,255,255,0.05)",
    "--th-active: rgba(255,255,255,0.08)",
    "--th-up: #0ECB81",
    "--th-down: #F6465D",
    "--th-radius: 4px",
  ]) {
    assert.match(GLOBALS, new RegExp(decl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(GLOBALS, /\.topbar \{[^}]*height:\s*44px/);
  assert.match(GLOBALS, /\.chart-toolbar \{[^}]*height:\s*36px/);
  assert.match(GLOBALS, /\.left-rail \{[^}]*width:\s*44px/);
  assert.match(GLOBALS, /font-variant-numeric:\s*tabular-nums/);
});

test("dark chart palette uses Obsidian Hairline market colors", () => {
  const dark = chartPalette("dark");
  assert.equal(dark.background, "#0B0E11");
  assert.equal(dark.text, "#848E9C");
  assert.equal(dark.up, "#0ECB81");
  assert.equal(dark.down, "#F6465D");
  assert.equal(chartThemeOptions("dark").layout.background.color, "#0B0E11");
  assert.equal(chartThemeOptions("dark").grid.vertLines.color, "rgba(255,255,255,0.035)");
  assert.equal(candleThemeOptions("dark").upColor, "#0ECB81");
  assert.equal(candleThemeOptions("dark").downColor, "#F6465D");
  assert.equal(chartPalette("light").background, "#ffffff");
});

test("workspace keeps a single GEX entry and a quiet delayed-feed badge", () => {
  assert.doesNotMatch(WORKSPACE, /className="[^"]*gex-toggle/);
  assert.match(WORKSPACE, /data-settings-button="true"/);
  assert.match(WORKSPACE, /data-delayed-feed="true"/);
  assert.doesNotMatch(WORKSPACE, /marketStatus\.notice && candles\.length > 0 && <div className="market-banner"/);
  assert.match(GEX_PANEL, /data-gex-panel-header="true"/);
  assert.match(GEX_PANEL, /Close GEX panel/);
  assert.match(GEX_CHART, /gexCanvasPalette/);
  assert.match(CHART_THEME, /#0ECB81/);
  assert.match(CHART_THEME, /#F6465D/);
  assert.doesNotMatch(GEX_CHART, /#2962FF/);
  assert.doesNotMatch(GEX_CHART, /#9C27B0/);
});
