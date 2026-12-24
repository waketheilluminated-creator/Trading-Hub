import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_USER_FEATURES, parseUserFeatures, readUserFeatures, writeUserFeatures } from "../lib/user-features.ts";

test("defaults keep GEX off and the News shortcut on", () => {
  assert.deepEqual(parseUserFeatures(null), DEFAULT_USER_FEATURES);
  assert.equal(DEFAULT_USER_FEATURES.gex, false);
  assert.equal(DEFAULT_USER_FEATURES.newsShortcut, true);
});

test("reads and writes th-user-features-v1 without inventing extra flags", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => { store.set(key, value); },
  };
  writeUserFeatures(storage, { gex: true, newsShortcut: false });
  assert.deepEqual(readUserFeatures(storage), { gex: true, newsShortcut: false });
  assert.equal(store.has("th-user-features-v1"), true);
  assert.deepEqual(parseUserFeatures({ gex: "yes", newsShortcut: 1, admin: true }), DEFAULT_USER_FEATURES);
});
