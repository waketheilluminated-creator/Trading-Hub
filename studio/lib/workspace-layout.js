export const LAYOUT_VERSION = 2;
export const LAYOUT_STORAGE_KEY = "th-workspace-layout-v2";
export const LAYOUT_STORAGE_KEY_V1 = "th-workspace-layout-v1";
export const MAX_LAYOUT_DEPTH = 16;
export const MAX_LAYOUT_NODES = 32;
export const COLLAPSED_STRIP_HEIGHT = 32;
export const COLLAPSE_DRAG_THRESHOLD = 72;

export const PANEL_IDS = Object.freeze([
  "chart",
  "pine",
  "advanced",
  "alerts",
  "ai",
  "liq-breaks",
  "key-levels",
  "large-orders",
]);

export const PANEL_META = Object.freeze({
  chart: { id: "chart", title: "Chart", minW: 280, minH: 180 },
  pine: { id: "pine", title: "Pine Console", minW: 280, minH: 120 },
  advanced: { id: "advanced", title: "Advanced", minW: 220, minH: 180 },
  alerts: { id: "alerts", title: "Alerts", minW: 200, minH: 120 },
  ai: { id: "ai", title: "AI Analyst", minW: 240, minH: 180 },
  "liq-breaks": { id: "liq-breaks", title: "Liq Breaks", minW: 220, minH: 140 },
  "key-levels": { id: "key-levels", title: "Key Levels", minW: 200, minH: 140 },
  "large-orders": { id: "large-orders", title: "Large Orders", minW: 220, minH: 140 },
});

const PANEL_SET = new Set(PANEL_IDS);
const EDGES = new Set(["top", "bottom", "left", "right"]);

let nodeSeq = 0;
function nextId(prefix) {
  nodeSeq += 1;
  return `${prefix}-${nodeSeq}`;
}

export function isPanelId(value) {
  return typeof value === "string" && PANEL_SET.has(value);
}

export function leaf(panelId, id = nextId("leaf")) {
  return { type: "leaf", id, panelId };
}

export function split(dir, ratio, first, second, id = nextId("split")) {
  return { type: "split", id, dir, ratio, first, second };
}

export function cloneTree(node) {
  if (!node || typeof node !== "object") return node;
  if (node.type === "leaf") {
    const next = { type: "leaf", id: node.id, panelId: node.panelId };
    if (node.collapsed === true) next.collapsed = true;
    if (Number.isFinite(node.restoreRatio)) next.restoreRatio = node.restoreRatio;
    return next;
  }
  return {
    type: "split",
    id: node.id,
    dir: node.dir,
    ratio: node.ratio,
    first: cloneTree(node.first),
    second: cloneTree(node.second),
  };
}

function isCollapsedLeaf(node) {
  return Boolean(node && node.type === "leaf" && node.collapsed === true);
}

export function collectPanelIds(node, out = []) {
  if (!node) return out;
  if (node.type === "leaf") {
    out.push(node.panelId);
    return out;
  }
  collectPanelIds(node.first, out);
  collectPanelIds(node.second, out);
  return out;
}

export function findLeaf(node, panelId) {
  if (!node) return null;
  if (node.type === "leaf") return node.panelId === panelId ? node : null;
  return findLeaf(node.first, panelId) || findLeaf(node.second, panelId);
}

export function pureChartLayout() {
  return { type: "leaf", id: "leaf-chart", panelId: "chart" };
}

export function defaultDeskLayout() {
  return {
    type: "split",
    id: "split-root",
    dir: "row",
    ratio: 0.76,
    first: {
      type: "split",
      id: "split-main",
      dir: "col",
      ratio: 0.7,
      first: { type: "leaf", id: "leaf-chart", panelId: "chart" },
      second: { type: "leaf", id: "leaf-pine", panelId: "pine" },
    },
    second: {
      type: "split",
      id: "split-side",
      dir: "col",
      ratio: 0.62,
      first: { type: "leaf", id: "leaf-advanced", panelId: "advanced" },
      second: { type: "leaf", id: "leaf-alerts", panelId: "alerts" },
    },
  };
}

export function applyPreset(name) {
  if (name === "pure-chart") return pureChartLayout();
  return defaultDeskLayout();
}

function panelMin(panelId) {
  return PANEL_META[panelId] ?? { minW: 180, minH: 120 };
}

export function subtreeMin(node) {
  if (!node) return { minW: 0, minH: 0 };
  if (node.type === "leaf") {
    if (node.collapsed === true) return { minW: COLLAPSED_STRIP_HEIGHT, minH: COLLAPSED_STRIP_HEIGHT };
    const meta = panelMin(node.panelId);
    return { minW: meta.minW, minH: meta.minH };
  }
  const a = subtreeMin(node.first);
  const b = subtreeMin(node.second);
  if (node.dir === "row") return { minW: a.minW + b.minW, minH: Math.max(a.minH, b.minH) };
  return { minW: Math.max(a.minW, b.minW), minH: a.minH + b.minH };
}

function clampRatio(node, ratio, bounds) {
  const size = node.dir === "row" ? bounds.w : bounds.h;
  if (!Number.isFinite(size) || size <= 0) return 0.5;
  const firstMin = node.dir === "row" ? subtreeMin(node.first).minW : subtreeMin(node.first).minH;
  const secondMin = node.dir === "row" ? subtreeMin(node.second).minW : subtreeMin(node.second).minH;
  const minRatio = Math.min(0.95, Math.max(0.05, firstMin / size));
  const maxRatio = Math.max(minRatio, Math.min(0.95, 1 - secondMin / size));
  const next = Number.isFinite(ratio) ? ratio : node.ratio;
  return Math.min(maxRatio, Math.max(minRatio, next));
}

export function layoutRects(node, bounds) {
  const leaves = [];
  const splits = [];
  walkRects(node, bounds, leaves, splits);
  return { leaves, splits };
}

function walkRects(node, bounds, leaves, splits) {
  if (!node) return;
  if (node.type === "leaf") {
    leaves.push({ id: node.id, panelId: node.panelId, rect: { ...bounds } });
    return;
  }
  let ratio = clampRatio(node, node.ratio, bounds);
  if (node.dir === "row") {
    if (isCollapsedLeaf(node.second) && !isCollapsedLeaf(node.first)) ratio = Math.max(0.05, 1 - COLLAPSED_STRIP_HEIGHT / Math.max(bounds.w, 1));
    else if (isCollapsedLeaf(node.first) && !isCollapsedLeaf(node.second)) ratio = Math.min(0.95, COLLAPSED_STRIP_HEIGHT / Math.max(bounds.w, 1));
    const firstW = bounds.w * ratio;
    const first = { x: bounds.x, y: bounds.y, w: firstW, h: bounds.h };
    const second = { x: bounds.x + firstW, y: bounds.y, w: bounds.w - firstW, h: bounds.h };
    splits.push({
      id: node.id,
      dir: "row",
      ratio,
      rect: { x: bounds.x + firstW, y: bounds.y, w: 0, h: bounds.h },
      bounds: { ...bounds },
    });
    walkRects(node.first, first, leaves, splits);
    walkRects(node.second, second, leaves, splits);
    return;
  }
  if (isCollapsedLeaf(node.second) && !isCollapsedLeaf(node.first)) ratio = Math.max(0.05, 1 - COLLAPSED_STRIP_HEIGHT / Math.max(bounds.h, 1));
  else if (isCollapsedLeaf(node.first) && !isCollapsedLeaf(node.second)) ratio = Math.min(0.95, COLLAPSED_STRIP_HEIGHT / Math.max(bounds.h, 1));
  const firstH = bounds.h * ratio;
  const first = { x: bounds.x, y: bounds.y, w: bounds.w, h: firstH };
  const second = { x: bounds.x, y: bounds.y + firstH, w: bounds.w, h: bounds.h - firstH };
  splits.push({
    id: node.id,
    dir: "col",
    ratio,
    rect: { x: bounds.x, y: bounds.y + firstH, w: bounds.w, h: 0 },
    bounds: { ...bounds },
  });
  walkRects(node.first, first, leaves, splits);
  walkRects(node.second, second, leaves, splits);
}

export function listSplitters(tree, bounds) {
  const { splits } = layoutRects(tree, bounds);
  const edges = splits.map((item) => ({
    splitId: item.id,
    dir: item.dir,
    rect: item.rect,
    bounds: item.bounds,
  }));
  const corners = [];
  const rows = splits.filter((item) => item.dir === "row");
  const cols = splits.filter((item) => item.dir === "col");
  for (const vertical of rows) {
    for (const horizontal of cols) {
      const x = vertical.rect.x;
      const y = horizontal.rect.y;
      const onVertical = y >= vertical.rect.y - 0.5 && y <= vertical.rect.y + vertical.rect.h + 0.5;
      const onHorizontal = x >= horizontal.rect.x - 0.5 && x <= horizontal.rect.x + horizontal.rect.w + 0.5;
      if (onVertical && onHorizontal) {
        corners.push({
          verticalSplitId: vertical.id,
          horizontalSplitId: horizontal.id,
          x,
          y,
        });
      }
    }
  }
  return { edges, corners };
}

function removePanel(node, panelId) {
  if (!node) return null;
  if (node.type === "leaf") return node.panelId === panelId ? null : node;
  const first = removePanel(node.first, panelId);
  const second = removePanel(node.second, panelId);
  if (!first) return second;
  if (!second) return first;
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

function insertBeside(target, panelId, edge) {
  const incoming = leaf(panelId);
  const dir = edge === "left" || edge === "right" ? "row" : "col";
  const incomingFirst = edge === "left" || edge === "top";
  return split(dir, incomingFirst ? 0.32 : 0.68, incomingFirst ? incoming : target, incomingFirst ? target : incoming);
}

function dockInto(node, targetPanelId, panelId, edge) {
  if (!node) return node;
  if (node.type === "leaf") {
    if (node.panelId !== targetPanelId) return node;
    return insertBeside(node, panelId, edge);
  }
  return {
    ...node,
    first: dockInto(node.first, targetPanelId, panelId, edge),
    second: dockInto(node.second, targetPanelId, panelId, edge),
  };
}

function dockViewport(tree, panelId, edge) {
  if (!tree) return leaf(panelId);
  return insertBeside(tree, panelId, edge);
}

export function closePanel(tree, panelId) {
  if (!isPanelId(panelId) || !tree) return tree ?? pureChartLayout();
  const ids = collectPanelIds(tree);
  if (!ids.includes(panelId)) return tree;
  const next = removePanel(cloneTree(tree), panelId);
  if (!next) return pureChartLayout();
  return next;
}

export function dockPanel(tree, panelId, target) {
  if (!isPanelId(panelId) || !target || !EDGES.has(target.edge)) return tree;
  const base = tree ? cloneTree(tree) : pureChartLayout();
  const without = collectPanelIds(base).includes(panelId) ? removePanel(base, panelId) : base;
  if (target.kind === "viewport") {
    if (!without) return leaf(panelId);
    if (collectPanelIds(without).includes(panelId)) return tree;
    return dockViewport(without, panelId, target.edge);
  }
  if (target.kind !== "panel" || !isPanelId(target.panelId) || target.panelId === panelId) return tree;
  if (!without || !findLeaf(without, target.panelId)) return tree;
  return dockInto(without, target.panelId, panelId, target.edge);
}

export function addPanel(tree, panelId, edge = "right") {
  if (!isPanelId(panelId)) return tree;
  const current = tree ?? defaultDeskLayout();
  if (collectPanelIds(current).includes(panelId)) return current;
  const anchor = findLeaf(current, "chart") ? "chart" : collectPanelIds(current)[0];
  if (!anchor) return leaf(panelId);
  const dockEdge = panelId === "pine" ? "bottom" : edge;
  return dockPanel(current, panelId, { kind: "panel", panelId: anchor, edge: dockEdge });
}

export function togglePanel(tree, panelId) {
  if (!isPanelId(panelId)) return tree;
  if (collectPanelIds(tree).includes(panelId)) return closePanel(tree, panelId);
  return addPanel(tree, panelId);
}

function findSplit(node, splitId) {
  if (!node || node.type === "leaf") return null;
  if (node.id === splitId) return node;
  return findSplit(node.first, splitId) || findSplit(node.second, splitId);
}

function markCollapsed(leafNode, restoreRatio) {
  if (!leafNode || leafNode.type !== "leaf") return;
  leafNode.collapsed = true;
  if (Number.isFinite(restoreRatio)) leafNode.restoreRatio = restoreRatio;
}

function markExpanded(leafNode) {
  if (!leafNode || leafNode.type !== "leaf") return;
  delete leafNode.collapsed;
  delete leafNode.restoreRatio;
}

function findParentSplit(node, panelId) {
  if (!node || node.type === "leaf") return null;
  if (node.first?.type === "leaf" && node.first.panelId === panelId) return node;
  if (node.second?.type === "leaf" && node.second.panelId === panelId) return node;
  return findParentSplit(node.first, panelId) || findParentSplit(node.second, panelId);
}

export function collapsePanel(tree, panelId, bounds) {
  if (!isPanelId(panelId) || !tree) return tree;
  const next = cloneTree(tree);
  const parent = findParentSplit(next, panelId);
  const leafNode = findLeaf(next, panelId);
  if (!parent || !leafNode) return tree;
  if (leafNode.collapsed === true) return next;
  markCollapsed(leafNode, parent.ratio);
  const size = parent.dir === "row"
    ? (layoutRects(next, bounds).splits.find((item) => item.id === parent.id)?.bounds.w ?? bounds.w)
    : (layoutRects(next, bounds).splits.find((item) => item.id === parent.id)?.bounds.h ?? bounds.h);
  const stripRatio = COLLAPSED_STRIP_HEIGHT / Math.max(size, 1);
  parent.ratio = parent.first === leafNode || parent.first?.panelId === panelId
    ? Math.min(0.95, Math.max(0.02, stripRatio))
    : Math.min(0.98, Math.max(0.05, 1 - stripRatio));
  return next;
}

export function expandPanel(tree, panelId, bounds) {
  if (!isPanelId(panelId) || !tree) return tree;
  const next = cloneTree(tree);
  const parent = findParentSplit(next, panelId);
  const leafNode = findLeaf(next, panelId);
  if (!parent || !leafNode || leafNode.collapsed !== true) return tree;
  const restore = Number.isFinite(leafNode.restoreRatio) ? leafNode.restoreRatio : parent.ratio;
  markExpanded(leafNode);
  const splitBounds = layoutRects(next, bounds).splits.find((item) => item.id === parent.id)?.bounds ?? bounds;
  parent.ratio = clampRatio(parent, restore, splitBounds);
  return next;
}

export function togglePanelCollapse(tree, panelId, bounds) {
  const leafNode = findLeaf(tree, panelId);
  if (leafNode?.collapsed === true) return expandPanel(tree, panelId, bounds);
  return collapsePanel(tree, panelId, bounds);
}

export function resizeSplit(tree, splitId, ratio, bounds) {
  const next = cloneTree(tree);
  const node = findSplit(next, splitId);
  if (!node) return tree;
  const splitBounds = layoutRects(next, bounds).splits.find((item) => item.id === splitId)?.bounds ?? bounds;
  const size = node.dir === "row" ? splitBounds.w : splitBounds.h;
  const safeRatio = Number.isFinite(ratio) ? Math.min(0.995, Math.max(0.005, ratio)) : node.ratio;
  const firstSize = size * safeRatio;
  const secondSize = size - firstSize;

  if (node.second?.type === "leaf" && secondSize < COLLAPSE_DRAG_THRESHOLD) {
    if (node.second.collapsed !== true) markCollapsed(node.second, node.second.restoreRatio ?? node.ratio);
    node.ratio = Math.min(0.98, Math.max(0.05, 1 - COLLAPSED_STRIP_HEIGHT / Math.max(size, 1)));
    return next;
  }
  if (node.first?.type === "leaf" && firstSize < COLLAPSE_DRAG_THRESHOLD) {
    if (node.first.collapsed !== true) markCollapsed(node.first, node.first.restoreRatio ?? node.ratio);
    node.ratio = Math.min(0.95, Math.max(0.02, COLLAPSED_STRIP_HEIGHT / Math.max(size, 1)));
    return next;
  }
  if (node.second?.collapsed === true && secondSize >= COLLAPSE_DRAG_THRESHOLD) markExpanded(node.second);
  if (node.first?.collapsed === true && firstSize >= COLLAPSE_DRAG_THRESHOLD) markExpanded(node.first);
  node.ratio = clampRatio(node, safeRatio, splitBounds);
  return next;
}

export function resizeCorner(tree, spec, bounds) {
  if (!spec) return tree;
  let next = tree;
  if (spec.verticalSplitId && Number.isFinite(spec.ratioX)) {
    next = resizeSplit(next, spec.verticalSplitId, spec.ratioX, bounds);
  }
  if (spec.horizontalSplitId && Number.isFinite(spec.ratioY)) {
    next = resizeSplit(next, spec.horizontalSplitId, spec.ratioY, bounds);
  }
  return next;
}

function validateNode(node, depth, seenPanels, seenIds, counter) {
  if (!node || typeof node !== "object" || depth > MAX_LAYOUT_DEPTH) return false;
  counter.n += 1;
  if (counter.n > MAX_LAYOUT_NODES) return false;
  if (typeof node.id !== "string" || !node.id || seenIds.has(node.id)) return false;
  seenIds.add(node.id);
  if (node.type === "leaf") {
    if (!isPanelId(node.panelId) || seenPanels.has(node.panelId)) return false;
    if (node.collapsed != null && typeof node.collapsed !== "boolean") return false;
    if (node.restoreRatio != null && (!Number.isFinite(node.restoreRatio) || node.restoreRatio <= 0 || node.restoreRatio >= 1)) return false;
    seenPanels.add(node.panelId);
    return true;
  }
  if (node.type !== "split") return false;
  if (node.dir !== "row" && node.dir !== "col") return false;
  if (!Number.isFinite(node.ratio) || node.ratio <= 0 || node.ratio >= 1) return false;
  return validateNode(node.first, depth + 1, seenPanels, seenIds, counter)
    && validateNode(node.second, depth + 1, seenPanels, seenIds, counter);
}

export function validateWorkspaceLayout(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (payload.version !== LAYOUT_VERSION) return null;
  const seenPanels = new Set();
  const seenIds = new Set();
  if (!validateNode(payload.tree, 1, seenPanels, seenIds, { n: 0 })) return null;
  if (seenPanels.size === 0) return null;
  return { version: LAYOUT_VERSION, tree: cloneTree(payload.tree) };
}

function migrateV1Layout(parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  if (parsed.preset === "pure-chart") {
    return { version: LAYOUT_VERSION, preset: "pure-chart", tree: pureChartLayout() };
  }
  return { version: LAYOUT_VERSION, preset: "default-desk", tree: defaultDeskLayout() };
}

export function readWorkspaceLayout(storage) {
  const fallback = { version: LAYOUT_VERSION, preset: "default-desk", tree: defaultDeskLayout() };
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(LAYOUT_STORAGE_KEY);
    if (raw != null && raw !== "") {
      const parsed = JSON.parse(raw);
      const valid = validateWorkspaceLayout(parsed);
      if (!valid) return fallback;
      return { version: LAYOUT_VERSION, preset: parsed.preset === "pure-chart" ? "pure-chart" : "custom", tree: valid.tree };
    }
    const legacy = storage.getItem(LAYOUT_STORAGE_KEY_V1);
    if (legacy == null || legacy === "") return fallback;
    const migrated = migrateV1Layout(JSON.parse(legacy));
    if (!migrated) return fallback;
    try { storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(migrated)); } catch { /* session still uses migrated tree */ }
    return migrated;
  } catch {
    return fallback;
  }
}

export function writeWorkspaceLayout(storage, tree, preset = "custom") {
  if (!storage) return;
  const payload = { version: LAYOUT_VERSION, preset, tree };
  if (!validateWorkspaceLayout(payload)) return;
  try {
    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Quota / private mode: layout still works for this session.
  }
}

export function hitDropTarget(tree, bounds, point, draggingPanelId) {
  const { leaves } = layoutRects(tree, bounds);
  const margin = 28;
  if (point.x <= bounds.x + margin) return { kind: "viewport", edge: "left" };
  if (point.x >= bounds.x + bounds.w - margin) return { kind: "viewport", edge: "right" };
  if (point.y <= bounds.y + margin) return { kind: "viewport", edge: "top" };
  if (point.y >= bounds.y + bounds.h - margin) return { kind: "viewport", edge: "bottom" };

  const hit = leaves.find((item) => (
    point.x >= item.rect.x && point.x <= item.rect.x + item.rect.w
    && point.y >= item.rect.y && point.y <= item.rect.y + item.rect.h
  ));
  if (!hit || hit.panelId === draggingPanelId) return null;
  const rx = (point.x - hit.rect.x) / hit.rect.w;
  const ry = (point.y - hit.rect.y) / hit.rect.h;
  const dist = [
    { edge: "left", d: rx },
    { edge: "right", d: 1 - rx },
    { edge: "top", d: ry },
    { edge: "bottom", d: 1 - ry },
  ].sort((a, b) => a.d - b.d)[0];
  return { kind: "panel", panelId: hit.panelId, edge: dist.edge };
}

export function dropPreviewRect(tree, bounds, target) {
  if (!target) return null;
  if (target.kind === "viewport") {
    const t = 0.28;
    if (target.edge === "left") return { x: bounds.x, y: bounds.y, w: bounds.w * t, h: bounds.h };
    if (target.edge === "right") return { x: bounds.x + bounds.w * (1 - t), y: bounds.y, w: bounds.w * t, h: bounds.h };
    if (target.edge === "top") return { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h * t };
    return { x: bounds.x, y: bounds.y + bounds.h * (1 - t), w: bounds.w, h: bounds.h * t };
  }
  const leafRect = layoutRects(tree, bounds).leaves.find((item) => item.panelId === target.panelId)?.rect;
  if (!leafRect) return null;
  const t = 0.5;
  if (target.edge === "left") return { x: leafRect.x, y: leafRect.y, w: leafRect.w * t, h: leafRect.h };
  if (target.edge === "right") return { x: leafRect.x + leafRect.w * (1 - t), y: leafRect.y, w: leafRect.w * t, h: leafRect.h };
  if (target.edge === "top") return { x: leafRect.x, y: leafRect.y, w: leafRect.w, h: leafRect.h * t };
  return { x: leafRect.x, y: leafRect.y + leafRect.h * (1 - t), w: leafRect.w, h: leafRect.h * t };
}
