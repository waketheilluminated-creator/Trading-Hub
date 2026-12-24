import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workspace = readFileSync(new URL("../app/trading-workspace.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

test("tiled Advanced and Alerts panels do not repeat the outer title with collapsible headers", () => {
  assert.match(workspace, /case "advanced":/);
  assert.match(workspace, /data-advanced-tab="derivatives"/);
  assert.match(workspace, /data-advanced-tab="options"/);
  assert.match(workspace, /data-advanced-tab="order-flow"/);
  assert.match(workspace, /case "alerts":/);
  assert.doesNotMatch(workspace, /<SideSection/);
  assert.doesNotMatch(workspace, /className="section-toggle"/);
});

test("advanced tabs are real buttons and keep derivatives, options, and order flow reachable", () => {
  assert.match(workspace, /role="tablist"/);
  assert.match(workspace, /aria-label="Advanced sections"/);
  assert.match(workspace, /setAdvancedTab/);
});

test("TH-UI-09: tile panel titles stay readable against subsection headings", () => {
  const rule = (sel) => css.split("\n").find((line) => line.startsWith(`${sel} {`)) ?? "";
  const kicker = rule(".section-kicker");
  const tile = rule(".tile-panel-title");
  assert.match(tile, /text-transform:uppercase/);
  assert.match(kicker, /color:var\(--muted\)/);
  assert.match(rule(".tile-panel-header"), /border-bottom:1px solid/);
  assert.match(rule(".tile-panel-header"), /background:var\(--panel\)/);
});

test("desktop workspace sections have obvious high-contrast borders", () => {
  const rule = (sel) => css.split("\n").find((line) => line.startsWith(`${sel} {`)) ?? "";
  assert.match(rule(".topbar"), /border: 1px solid/);
  assert.match(rule(".left-rail"), /border:1px solid/);
  assert.match(rule(".chart-toolbar"), /border:1px solid/);
  assert.match(rule(".tile-panel"), /border:1px solid/);
  assert.match(css, /\.tile-splitter:hover/);
  assert.match(css, /\.tile-corner:hover/);
});
