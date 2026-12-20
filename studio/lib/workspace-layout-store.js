import {
  LAYOUT_STORAGE_KEY,
  applyPreset,
  defaultDeskLayout,
  readWorkspaceLayout,
  writeWorkspaceLayout,
} from "./workspace-layout.js";

const EVENT = "th-workspace-layout";
const SERVER_TREE = defaultDeskLayout();

let cachedRaw = null;
let cachedTree = SERVER_TREE;
let cachedPreset = "default-desk";

function refreshCache() {
  if (typeof window === "undefined") {
    cachedTree = SERVER_TREE;
    cachedPreset = "default-desk";
    cachedRaw = null;
    return;
  }
  let raw = null;
  try { raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY); } catch { raw = null; }
  if (raw === cachedRaw && cachedTree) return;
  cachedRaw = raw;
  const next = readWorkspaceLayout(window.localStorage);
  cachedTree = next.tree;
  cachedPreset = next.preset;
}

export function subscribeWorkspaceLayout(onStoreChange) {
  if (typeof window === "undefined") return () => {};
  const handler = () => {
    cachedRaw = null;
    onStoreChange();
  };
  window.addEventListener(EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function readClientWorkspaceTree() {
  refreshCache();
  return cachedTree;
}

export function readServerWorkspaceTree() {
  return SERVER_TREE;
}

export function readClientWorkspacePreset() {
  refreshCache();
  return cachedPreset;
}

export function readServerWorkspacePreset() {
  return "default-desk";
}

function notify() {
  cachedRaw = null;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

export function commitWorkspaceTree(tree, preset = "custom") {
  if (typeof window === "undefined") return;
  writeWorkspaceLayout(window.localStorage, tree, preset);
  notify();
}

export function commitWorkspacePreset(name) {
  const preset = name === "pure-chart" ? "pure-chart" : "default-desk";
  commitWorkspaceTree(applyPreset(preset), preset);
}
