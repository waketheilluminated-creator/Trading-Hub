import assert from "node:assert/strict";
import test from "node:test";
import {
  LAYOUT_STORAGE_KEY,
  LAYOUT_STORAGE_KEY_V1,
  LAYOUT_VERSION,
  PANEL_IDS,
  addPanel,
  applyPreset,
  COLLAPSED_STRIP_HEIGHT,
  closePanel,
  collapsePanel,
  collectPanelIds,
  defaultDeskLayout,
  dockPanel,
  expandPanel,
  layoutRects,
  listSplitters,
  pureChartLayout,
  readWorkspaceLayout,
  resizeCorner,
  resizeSplit,
  validateWorkspaceLayout,
  writeWorkspaceLayout,
} from "../lib/workspace-layout.js";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

function leaf(panelId) {
  return { type: "leaf", id: `leaf-${panelId}`, panelId };
}

function row(id, ratio, first, second) {
  return { type: "split", id, dir: "row", ratio, first, second };
}

function col(id, ratio, first, second) {
  return { type: "split", id, dir: "col", ratio, first, second };
}

const BOUNDS = { x: 0, y: 0, w: 1000, h: 800 };

test("panel registry lists every workspace tool", () => {
  for (const id of ["chart", "pine", "advanced", "alerts", "ai", "liq-breaks", "key-levels", "large-orders"]) {
    assert.ok(PANEL_IDS.includes(id), id);
  }
  assert.equal(PANEL_IDS.includes("derivatives"), false);
  assert.equal(PANEL_IDS.includes("options"), false);
  assert.equal(PANEL_IDS.includes("order-flow"), false);
});

test("pure chart preset is a single full-viewport leaf", () => {
  const tree = pureChartLayout();
  assert.equal(tree.type, "leaf");
  assert.equal(tree.panelId, "chart");
  const rects = layoutRects(tree, BOUNDS);
  assert.equal(rects.leaves.length, 1);
  assert.deepEqual(rects.leaves[0].rect, BOUNDS);
});

test("default desk tiles chart, terminal, advanced, and alerts with no gaps or overlaps", () => {
  const tree = defaultDeskLayout();
  const ids = collectPanelIds(tree);
  assert.deepEqual(ids, ["chart", "pine", "advanced", "alerts"]);
  const { leaves } = layoutRects(tree, BOUNDS);
  assert.equal(leaves.length, 4);
  assertNoGapsOrOverlaps(leaves.map((leafRect) => leafRect.rect), BOUNDS);
  const chart = leaves.find((item) => item.panelId === "chart").rect;
  const pine = leaves.find((item) => item.panelId === "pine").rect;
  const advanced = leaves.find((item) => item.panelId === "advanced").rect;
  const alerts = leaves.find((item) => item.panelId === "alerts").rect;
  assert.ok(pine.y >= chart.y + chart.h - 0.5, "terminal sits below chart");
  assert.ok(advanced.x >= chart.x + chart.w - 0.5, "advanced sits right of chart");
  assert.ok(alerts.y >= advanced.y + advanced.h - 0.5, "alerts sits below advanced");
});

test("docking on left/right/top/bottom splits the target and keeps tiles flush", () => {
  let tree = leaf("chart");
  tree = dockPanel(tree, "pine", { kind: "panel", panelId: "chart", edge: "bottom" });
  tree = dockPanel(tree, "advanced", { kind: "panel", panelId: "chart", edge: "right" });
  tree = dockPanel(tree, "alerts", { kind: "panel", panelId: "advanced", edge: "top" });
  tree = dockPanel(tree, "ai", { kind: "viewport", edge: "left" });
  const ids = collectPanelIds(tree);
  assert.deepEqual(ids.sort(), ["advanced", "ai", "alerts", "chart", "pine"].sort());
  const { leaves } = layoutRects(tree, BOUNDS);
  assertNoGapsOrOverlaps(leaves.map((item) => item.rect), BOUNDS);

  const chart = leaves.find((item) => item.panelId === "chart").rect;
  const pine = leaves.find((item) => item.panelId === "pine").rect;
  const advanced = leaves.find((item) => item.panelId === "advanced").rect;
  const alerts = leaves.find((item) => item.panelId === "alerts").rect;
  const ai = leaves.find((item) => item.panelId === "ai").rect;
  assert.ok(pine.y >= chart.y + chart.h - 0.5, "pine sits below chart");
  assert.ok(advanced.x >= chart.x + chart.w - 0.5, "advanced sits right of chart");
  assert.ok(alerts.y + alerts.h <= advanced.y + 0.5, "alerts sits above advanced");
  assert.ok(ai.x + ai.w <= Math.min(chart.x, pine.x) + 0.5, "ai docks to the viewport left");
});

test("closing a panel expands neighbors to fill the freed space", () => {
  let tree = defaultDeskLayout();
  tree = closePanel(tree, "pine");
  assert.ok(!collectPanelIds(tree).includes("pine"));
  const { leaves } = layoutRects(tree, BOUNDS);
  assertNoGapsOrOverlaps(leaves.map((item) => item.rect), BOUNDS);
  const chart = leaves.find((item) => item.panelId === "chart").rect;
  const pineGoneBottom = Math.max(...leaves.filter((item) => item.rect.x < chart.x + chart.w - 1).map((item) => item.rect.y + item.rect.h));
  assert.ok(Math.abs(chart.y + chart.h - pineGoneBottom) < 1 || chart.h > 500, "chart grows after pine closes");

  for (const id of ["advanced", "alerts"]) tree = closePanel(tree, id);
  const afterRight = layoutRects(tree, BOUNDS);
  assertNoGapsOrOverlaps(afterRight.leaves.map((item) => item.rect), BOUNDS);
  const grown = afterRight.leaves.find((item) => item.panelId === "chart").rect;
  assert.equal(grown.x, 0);
  assert.equal(grown.w, BOUNDS.w);
});

test("closing the last remaining panel restores the main chart", () => {
  let tree = pureChartLayout();
  tree = closePanel(tree, "chart");
  assert.deepEqual(collectPanelIds(tree), ["chart"]);
  tree = addPanel(pureChartLayout(), "pine");
  tree = closePanel(tree, "chart");
  tree = closePanel(tree, "pine");
  assert.deepEqual(collectPanelIds(tree), ["chart"]);
});

test("adding an already-open panel is a no-op; unknown ids are rejected", () => {
  const tree = defaultDeskLayout();
  assert.equal(addPanel(tree, "chart"), tree);
  assert.equal(addPanel(tree, "not-a-panel"), tree);
  assert.equal(dockPanel(tree, "ghost", { kind: "viewport", edge: "left" }), tree);
});

test("edge resize moves a split and clamps to panel minimums", () => {
  const tree = row("s1", 0.7, leaf("chart"), leaf("advanced"));
  const grown = resizeSplit(tree, "s1", 0.78, BOUNDS);
  assert.ok(grown.ratio > 0.7);
  const nearMin = resizeSplit(tree, "s1", 0.8, BOUNDS);
  const { leaves } = layoutRects(nearMin, BOUNDS);
  const advanced = leaves.find((item) => item.panelId === "advanced").rect;
  assert.ok(advanced.w >= 180, `advanced stayed usable, got ${advanced.w}`);
  const collapsed = resizeSplit(tree, "s1", 0.99, BOUNDS);
  const collapsedAdvanced = layoutRects(collapsed, BOUNDS).leaves.find((item) => item.panelId === "advanced").rect;
  assert.ok(collapsedAdvanced.w <= 36, `advanced collapsed, got ${collapsedAdvanced.w}`);
  const chartCollapsed = resizeSplit(tree, "s1", 0.01, BOUNDS);
  const chart = layoutRects(chartCollapsed, BOUNDS).leaves.find((item) => item.panelId === "chart").rect;
  assert.ok(chart.w <= 36, `chart collapsed, got ${chart.w}`);
});

test("corner resize changes width and height together and keeps neighbors flush", () => {
  const tree = row(
    "v",
    0.7,
    col("h", 0.7, leaf("chart"), leaf("pine")),
    col("h2", 0.5, leaf("advanced"), leaf("alerts")),
  );
  const next = resizeCorner(tree, { verticalSplitId: "v", horizontalSplitId: "h", ratioX: 0.55, ratioY: 0.5 }, BOUNDS);
  const { leaves } = layoutRects(next, BOUNDS);
  assertNoGapsOrOverlaps(leaves.map((item) => item.rect), BOUNDS);
  const chart = leaves.find((item) => item.panelId === "chart").rect;
  const pine = leaves.find((item) => item.panelId === "pine").rect;
  const advanced = leaves.find((item) => item.panelId === "advanced").rect;
  assert.ok(chart.w < 700, "chart narrowed");
  assert.ok(chart.h < 560, "chart shortened");
  assert.ok(Math.abs(chart.x + chart.w - advanced.x) < 1, "chart and advanced stay flush");
  assert.ok(Math.abs(chart.y + chart.h - pine.y) < 1, "chart and pine stay flush");
  assert.ok(chart.w >= 280 && chart.h >= 180);
});

test("listSplitters reports edge handles and corner intersections", () => {
  const tree = row(
    "v",
    0.7,
    col("h", 0.7, leaf("chart"), leaf("pine")),
    leaf("advanced"),
  );
  const splitters = listSplitters(tree, BOUNDS);
  assert.ok(splitters.edges.some((edge) => edge.splitId === "v" && edge.dir === "row"));
  assert.ok(splitters.edges.some((edge) => edge.splitId === "h" && edge.dir === "col"));
  assert.ok(splitters.corners.some((corner) => corner.verticalSplitId === "v" && corner.horizontalSplitId === "h"));
});

test("presets replace the tree", () => {
  assert.deepEqual(collectPanelIds(applyPreset("pure-chart")), ["chart"]);
  assert.deepEqual(collectPanelIds(applyPreset("default-desk")), ["chart", "pine", "advanced", "alerts"]);
  assert.deepEqual(collectPanelIds(applyPreset("nope")), collectPanelIds(defaultDeskLayout()));
});

test("v1 layouts migrate to the v2 default desk and persist under the v2 key", () => {
  assert.equal(LAYOUT_VERSION, 2);
  assert.equal(LAYOUT_STORAGE_KEY, "th-workspace-layout-v2");
  const v1Desk = {
    version: 1,
    preset: "default-desk",
    tree: row("split-root", 0.76, col("split-main", 0.7, leaf("chart"), leaf("pine")), leaf("derivatives")),
  };
  const storage = memoryStorage({ [LAYOUT_STORAGE_KEY_V1]: JSON.stringify(v1Desk) });
  const migrated = readWorkspaceLayout(storage);
  assert.deepEqual(collectPanelIds(migrated.tree), ["chart", "pine", "advanced", "alerts"]);
  writeWorkspaceLayout(storage, migrated.tree, "default-desk");
  assert.equal(JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY)).version, 2);

  const v1Pure = memoryStorage({
    [LAYOUT_STORAGE_KEY_V1]: JSON.stringify({ version: 1, preset: "pure-chart", tree: leaf("chart") }),
  });
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(v1Pure).tree), ["chart"]);
});

test("layout persistence round-trips and fails closed on corrupt or unknown data", () => {
  const storage = memoryStorage();
  assert.equal(readWorkspaceLayout(storage).preset, "default-desk");
  const custom = dockPanel(pureChartLayout(), "pine", { kind: "panel", panelId: "chart", edge: "bottom" });
  writeWorkspaceLayout(storage, custom);
  const stored = JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY));
  assert.equal(stored.version, LAYOUT_VERSION);
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(storage).tree), ["chart", "pine"]);

  const corrupt = memoryStorage({ [LAYOUT_STORAGE_KEY]: "{not json" });
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(corrupt).tree), collectPanelIds(defaultDeskLayout()));

  const unknown = memoryStorage({
    [LAYOUT_STORAGE_KEY]: JSON.stringify({ version: LAYOUT_VERSION, tree: leaf("secret-panel") }),
  });
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(unknown).tree), collectPanelIds(defaultDeskLayout()));

  const wrongVersion = memoryStorage({
    [LAYOUT_STORAGE_KEY]: JSON.stringify({ version: 99, tree: pureChartLayout() }),
  });
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(wrongVersion).tree), collectPanelIds(defaultDeskLayout()));

  const duplicate = memoryStorage({
    [LAYOUT_STORAGE_KEY]: JSON.stringify({
      version: LAYOUT_VERSION,
      tree: row("s", 0.5, leaf("chart"), leaf("chart")),
    }),
  });
  assert.equal(validateWorkspaceLayout(JSON.parse(duplicate.getItem(LAYOUT_STORAGE_KEY))), null);
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(duplicate).tree), collectPanelIds(defaultDeskLayout()));

  const throwing = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(throwing).tree), collectPanelIds(defaultDeskLayout()));
  assert.doesNotThrow(() => writeWorkspaceLayout(throwing, custom));
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(null).tree), collectPanelIds(defaultDeskLayout()));
});

test("collapsing pine snaps it to a title strip and gives the freed height to the chart", () => {
  const tree = collapsePanel(defaultDeskLayout(), "pine", BOUNDS);
  const { leaves } = layoutRects(tree, BOUNDS);
  assertNoGapsOrOverlaps(leaves.map((item) => item.rect), BOUNDS);
  const chart = leaves.find((item) => item.panelId === "chart").rect;
  const pine = leaves.find((item) => item.panelId === "pine").rect;
  assert.ok(pine.h <= 36, `pine collapsed to ${pine.h}`);
  assert.equal(pine.h, COLLAPSED_STRIP_HEIGHT);
  assert.ok(chart.h > BOUNDS.h * 0.85, `chart reclaimed height, got ${chart.h}`);
  assert.ok(Math.abs(chart.y + chart.h - pine.y) < 1);
});

test("expanding a collapsed panel restores its previous height", () => {
  const before = layoutRects(defaultDeskLayout(), BOUNDS).leaves.find((item) => item.panelId === "pine").rect.h;
  const collapsed = collapsePanel(defaultDeskLayout(), "pine", BOUNDS);
  const restored = expandPanel(collapsed, "pine", BOUNDS);
  const pine = layoutRects(restored, BOUNDS).leaves.find((item) => item.panelId === "pine").rect;
  assert.ok(Math.abs(pine.h - before) < 2, `restored ${pine.h} vs ${before}`);
});

test("dragging a column split below the collapse threshold snaps the shrinking panel shut", () => {
  const tree = defaultDeskLayout();
  const shut = resizeSplit(tree, "split-main", 0.98, BOUNDS);
  const pine = layoutRects(shut, BOUNDS).leaves.find((item) => item.panelId === "pine").rect;
  assert.ok(pine.h <= 36, `drag collapse left pine at ${pine.h}`);
  const reopened = resizeSplit(shut, "split-main", 0.7, BOUNDS);
  const pineOpen = layoutRects(reopened, BOUNDS).leaves.find((item) => item.panelId === "pine").rect;
  assert.ok(pineOpen.h > 120, `drag reopen restored pine to ${pineOpen.h}`);
});

test("collapsed panels persist and unknown collapse flags fail closed", () => {
  const storage = memoryStorage();
  const collapsed = collapsePanel(defaultDeskLayout(), "pine", BOUNDS);
  writeWorkspaceLayout(storage, collapsed);
  const restored = readWorkspaceLayout(storage).tree;
  const pine = layoutRects(restored, BOUNDS).leaves.find((item) => item.panelId === "pine").rect;
  assert.ok(pine.h <= 36);

  const forged = memoryStorage({
    [LAYOUT_STORAGE_KEY]: JSON.stringify({
      version: LAYOUT_VERSION,
      tree: {
        type: "leaf",
        id: "leaf-chart",
        panelId: "chart",
        collapsed: "yes",
      },
    }),
  });
  assert.deepEqual(collectPanelIds(readWorkspaceLayout(forged).tree), collectPanelIds(defaultDeskLayout()));
});

test("forged ratios and cyclic-looking payloads fall back instead of throwing", () => {
  assert.equal(validateWorkspaceLayout({ version: LAYOUT_VERSION, tree: row("s", Number.NaN, leaf("chart"), leaf("pine")) }), null);
  assert.equal(validateWorkspaceLayout({ version: LAYOUT_VERSION, tree: { type: "split", id: "s", dir: "diag", ratio: 0.5, first: leaf("chart"), second: leaf("pine") } }), null);
  assert.equal(validateWorkspaceLayout({ version: LAYOUT_VERSION, tree: { type: "leaf", id: "x" } }), null);
  const huge = { version: LAYOUT_VERSION, tree: leaf("chart") };
  let node = huge.tree;
  for (let i = 0; i < 40; i += 1) {
    node.type = "split";
    node.id = `s${i}`;
    node.dir = "row";
    node.ratio = 0.5;
    node.first = leaf("chart");
    node.second = { type: "leaf", id: `n${i}`, panelId: "pine" };
    node = node.second;
  }
  assert.equal(validateWorkspaceLayout(huge), null);
});

function assertNoGapsOrOverlaps(rects, bounds) {
  const area = rects.reduce((sum, rect) => sum + rect.w * rect.h, 0);
  assert.ok(Math.abs(area - bounds.w * bounds.h) < 2, `coverage ${area} vs ${bounds.w * bounds.h}`);
  for (const rect of rects) {
    assert.ok(rect.w > 0 && rect.h > 0);
    assert.ok(rect.x >= bounds.x - 0.01);
    assert.ok(rect.y >= bounds.y - 0.01);
    assert.ok(rect.x + rect.w <= bounds.x + bounds.w + 0.01);
    assert.ok(rect.y + rect.h <= bounds.y + bounds.h + 0.01);
  }
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      const overlapW = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapH = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(overlapW <= 0.51 || overlapH <= 0.51, `overlap between tiles ${i} and ${j}`);
    }
  }
}
