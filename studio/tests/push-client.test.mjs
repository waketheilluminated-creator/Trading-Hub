import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PUSH_ACTIVE_KEY,
  PUSH_CLIENT_ENV,
  PUSH_INSTALL_KEY,
  disableStoredPush,
  readServerPushActive,
  runPushRegistration,
  shouldSkipLocalLiqNotification,
} from "../lib/push/client.ts";

const TOKEN = "ab".repeat(32);

function storage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}

function deps(overrides = {}) {
  const calls = { permission: 0, token: 0, posts: [] };
  const api = {
    calls,
    native: true,
    alertsEnabled: true,
    storage: storage(),
    permission: async () => {
      calls.permission += 1;
      return "granted";
    },
    token: async () => {
      calls.token += 1;
      return TOKEN;
    },
    post: async (body) => {
      calls.posts.push(body);
      return true;
    },
    randomUUID: () => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    ...overrides,
  };
  return api;
}

test("a browser and a disabled alert switch do not ask for permission or post a token", async () => {
  const browser = deps({ native: false });
  assert.equal(await runPushRegistration(browser), "web");
  assert.equal(browser.calls.permission, 0);
  assert.equal(browser.calls.token, 0);
  assert.equal(browser.calls.posts.length, 0);
  assert.equal(readServerPushActive(browser.storage), false);

  const off = deps({ alertsEnabled: false });
  assert.equal(await runPushRegistration(off), "skipped");
  assert.equal(off.calls.permission, 0);
  assert.equal(off.calls.posts.length, 0);
});

test("denied permission and a bad token do not post or mark server push active", async () => {
  const denied = deps({
    permission: async () => {
      denied.calls.permission += 1;
      return "denied";
    },
  });
  assert.equal(await runPushRegistration(denied), "denied");
  assert.equal(denied.calls.token, 0);
  assert.equal(denied.calls.posts.length, 0);
  assert.equal(readServerPushActive(denied.storage), false);

  const bad = deps({
    token: async () => {
      bad.calls.token += 1;
      return "not-a-token";
    },
  });
  assert.equal(await runPushRegistration(bad), "rejected");
  assert.equal(bad.calls.posts.length, 0);
  assert.equal(readServerPushActive(bad.storage), false);

  const crashed = deps({
    token: async () => {
      throw new Error("bridge down");
    },
  });
  assert.equal(await runPushRegistration(crashed), "failed");
  assert.equal(crashed.calls.posts.length, 0);
});

test("a successful registration stores one install id and skips local liquidation notifications", async () => {
  const input = deps();
  assert.equal(await runPushRegistration(input), "registered");
  assert.equal(await runPushRegistration(input), "registered");
  assert.equal(input.calls.posts.length, 2);
  assert.equal(input.calls.posts[0].installId, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
  assert.equal(input.calls.posts[1].installId, input.calls.posts[0].installId);
  assert.equal(input.calls.posts[0].token, TOKEN);
  assert.equal(input.calls.posts[0].platform, "ios");
  assert.equal(input.calls.posts[0].env, PUSH_CLIENT_ENV);
  assert.equal(PUSH_CLIENT_ENV, "development");
  assert.equal(input.storage.getItem(PUSH_INSTALL_KEY), input.calls.posts[0].installId);
  assert.equal(input.storage.getItem(PUSH_ACTIVE_KEY), "1");
  assert.equal(readServerPushActive(input.storage), true);
  assert.equal(shouldSkipLocalLiqNotification(true), true);
  assert.equal(shouldSkipLocalLiqNotification(false), false);

  const failed = deps();
  failed.post = async (body) => {
    failed.calls.posts.push(body);
    return false;
  };
  assert.equal(await runPushRegistration(failed), "failed");
  assert.equal(readServerPushActive(failed.storage), false);
});

test("unregister clears the local flag only after the server accepts it", async () => {
  const kept = storage({ [PUSH_INSTALL_KEY]: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", [PUSH_ACTIVE_KEY]: "1" });
  let posts = 0;
  await disableStoredPush({
    storage: kept,
    post: async () => {
      posts += 1;
      return false;
    },
  });
  assert.equal(posts, 1);
  assert.equal(readServerPushActive(kept), true);
  await disableStoredPush({ storage: kept, post: async () => true });
  assert.equal(readServerPushActive(kept), false);
});

test("the chart skips local liquidation delivery once server push is active, and the shell asks for a device token", () => {
  const chart = readFileSync(new URL("../app/mobile/mobile-chart.tsx", import.meta.url), "utf8");
  const client = readFileSync(new URL("../lib/push/client.ts", import.meta.url), "utf8");
  const native = readFileSync(new URL("../lib/native-runtime.ts", import.meta.url), "utf8");
  const delegate = readFileSync(new URL("../ios/App/App/AppDelegate.swift", import.meta.url), "utf8");
  const entitlements = readFileSync(new URL("../ios/App/App/App.entitlements", import.meta.url), "utf8");
  const production = readFileSync(new URL("../ios/App/App/App.entitlements.production", import.meta.url), "utf8");
  const project = readFileSync(new URL("../ios/App/App.xcodeproj/project.pbxproj", import.meta.url), "utf8");
  const packageSwift = readFileSync(new URL("../ios/App/CapApp-SPM/Package.swift", import.meta.url), "utf8");
  const effectStart = chart.indexOf("evaluateLiqClusterAlerts(");
  const effect = chart.slice(effectStart, effectStart + 900);
  const writeAt = effect.indexOf("writeFiredLiqLevels");
  const skipAt = effect.indexOf("readServerPushActive");
  assert.ok(writeAt > 0 && skipAt > writeAt);
  assert.doesNotMatch(effect, /fitChartView|setVisibleLogicalRange|fitContent/);
  assert.match(chart, /registerServerPush\(/);
  assert.match(chart, /disableServerPush\(/);
  assert.doesNotMatch(client, /SUPABASE|SERVICE_ROLE|BEGIN PRIVATE/);
  assert.match(native, /PushNotifications/);
  assert.doesNotMatch(native, /console\.(log|info|debug)\(/);
  assert.match(delegate, /capacitorDidRegisterForRemoteNotifications/);
  assert.match(delegate, /capacitorDidFailToRegisterForRemoteNotifications/);
  assert.match(entitlements, /<key>aps-environment<\/key>\s*<string>development<\/string>/);
  assert.match(production, /<key>aps-environment<\/key>\s*<string>production<\/string>/);
  assert.match(project, /CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/);
  assert.doesNotMatch(project, /App\.entitlements\.production/);
  assert.match(packageSwift, /CapacitorPushNotifications/);
  assert.doesNotMatch(`${entitlements}\n${production}\n${delegate}`, /BEGIN PRIVATE|SUPABASE_SERVICE_ROLE/);
});
