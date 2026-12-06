import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MOBILE_TOUCH_COOLDOWN_MS } from "../lib/mobile/touch.ts";
import {
  NATIVE_ALERT_SOUND,
  deliverNativeAlert,
  isNativeShell,
  nativeNotificationDraft,
  requestNativeNotifications,
  stableNotificationId,
} from "../lib/native-alerts.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

function fakePlatform({ native, permission = "granted", request = permission, permissionThrows = false }) {
  const calls = { permission: 0, request: 0, notified: [], haptics: 0 };
  const platform = {
    isNative: () => native,
    permission: async () => {
      calls.permission += 1;
      if (permissionThrows) throw new Error("permission bridge down");
      return permission;
    },
    requestPermission: async () => {
      calls.request += 1;
      return request;
    },
    notify: async (draft) => {
      calls.notified.push(draft);
    },
    haptic: async () => {
      calls.haptics += 1;
    },
  };
  return { calls, platform };
}

const alert = {
  id: "draw:t1",
  title: "Trading Hub",
  body: "触碰趋势线 @ $100",
  notify: true,
  sound: true,
};

test("platform switch: a browser host does not call notification or haptic plugins", async () => {
  const { calls, platform } = fakePlatform({ native: false });
  const outcome = await deliverNativeAlert({ ...alert, platform, cooldown: {}, now: 1_000 });
  assert.deepEqual(outcome.result, { channel: "web" });
  assert.deepEqual(outcome.cooldown, {});
  assert.equal(calls.permission, 0);
  assert.equal(calls.request, 0);
  assert.equal(calls.notified.length, 0);
  assert.equal(calls.haptics, 0);
  assert.equal(isNativeShell({}), false);
  assert.equal(isNativeShell({ isNativePlatform: () => false }), false);
  assert.equal(isNativeShell({ isNativePlatform: () => true }), true);
  assert.equal(isNativeShell({ iosBridge: true }), true);
});

test("platform switch: the native shell schedules a sound notification and a haptic", async () => {
  const { calls, platform } = fakePlatform({ native: true });
  const outcome = await deliverNativeAlert({ ...alert, platform, cooldown: {}, now: 1_000 });
  assert.deepEqual(outcome.result, { channel: "native", delivered: true });
  assert.equal(outcome.cooldown[alert.id], 1_000);
  assert.equal(calls.permission, 1);
  assert.equal(calls.request, 0);
  assert.equal(calls.haptics, 1);
  assert.equal(calls.notified.length, 1);
  assert.equal(calls.notified[0].title, "Trading Hub");
  assert.equal(calls.notified[0].body, alert.body);
  assert.equal(calls.notified[0].sound, NATIVE_ALERT_SOUND);
  assert.equal(calls.notified[0].sound, "default");
  assert.equal(calls.notified[0].foreground, true);
  assert.equal(calls.notified[0].id, stableNotificationId(alert.id));
  assert.equal(nativeNotificationDraft(alert, 1_000).schedule.at.getTime(), 1_100);
});

test("permission denied does not schedule, haptic, prompt again, or write cooldown", async () => {
  const denied = fakePlatform({ native: true, permission: "denied" });
  const outcome = await deliverNativeAlert({ ...alert, platform: denied.platform, cooldown: { "other": 10 }, now: 4_000 });
  assert.deepEqual(outcome.result, { channel: "native", delivered: false, reason: "permission-denied" });
  assert.deepEqual(outcome.cooldown, { other: 10 });
  assert.equal(denied.calls.notified.length, 0);
  assert.equal(denied.calls.haptics, 0);
  assert.equal(denied.calls.request, 0);
  assert.equal(denied.calls.permission, 1);

  const thrown = fakePlatform({ native: true, permissionThrows: true });
  const crashed = await deliverNativeAlert({ ...alert, platform: thrown.platform, cooldown: {}, now: 4_000 });
  assert.deepEqual(crashed.result, { channel: "native", delivered: false, reason: "permission-denied" });
  assert.equal(thrown.calls.notified.length, 0);
  assert.equal(thrown.calls.haptics, 0);
  assert.deepEqual(crashed.cooldown, {});

  const prompt = fakePlatform({ native: true, request: "denied" });
  assert.equal(await requestNativeNotifications(prompt.platform), "denied");
  assert.equal(prompt.calls.request, 1);
  assert.equal(prompt.calls.notified.length, 0);
  assert.equal(prompt.calls.haptics, 0);
  const web = fakePlatform({ native: false });
  assert.equal(await requestNativeNotifications(web.platform), "web");
  assert.equal(web.calls.request, 0);
});

test("cooldown reuses the mobile touch window and dedupes the same alert id", async () => {
  assert.equal(MOBILE_TOUCH_COOLDOWN_MS, 60_000);
  const { calls, platform } = fakePlatform({ native: true });
  const first = await deliverNativeAlert({ ...alert, platform, cooldown: {}, now: 5_000 });
  const repeat = await deliverNativeAlert({ ...alert, platform, cooldown: first.cooldown, now: 5_000 + 1_000 });
  assert.deepEqual(repeat.result, { channel: "native", delivered: false, reason: "cooldown" });
  assert.equal(repeat.cooldown[alert.id], 5_000);
  assert.equal(calls.notified.length, 1);
  assert.equal(calls.haptics, 1);
  assert.equal(calls.permission, 1);

  const other = await deliverNativeAlert({
    ...alert,
    id: "zone:liq-1",
    body: "触碰清算支撑区 $90–$95",
    platform,
    cooldown: repeat.cooldown,
    now: 6_000,
  });
  assert.deepEqual(other.result, { channel: "native", delivered: true });
  assert.equal(calls.notified.length, 2);
  assert.notEqual(calls.notified[1].id, calls.notified[0].id);

  const later = await deliverNativeAlert({
    ...alert,
    platform,
    cooldown: other.cooldown,
    now: 5_000 + MOBILE_TOUCH_COOLDOWN_MS,
  });
  assert.deepEqual(later.result, { channel: "native", delivered: true });
  assert.equal(later.cooldown[alert.id], 5_000 + MOBILE_TOUCH_COOLDOWN_MS);
  assert.equal(calls.notified.length, 3);
  assert.equal(calls.haptics, 3);
});

test("safari delivery still shows a web notification; native delivery is an extra branch", () => {
  const chart = read("../app/mobile/mobile-chart.tsx");
  assert.match(chart, /registration\.showNotification\(title, \{ body: message, silent: false \}\)/);
  assert.match(chart, /isNativeShell\(\)/);
  assert.match(chart, /deliverNativeAlert\(/);
  assert.match(chart, /requestNativeNotifications\(/);
  const webStart = chart.indexOf("const title = \"Trading Hub\"");
  const webNotify = chart.indexOf("registration.showNotification");
  const nativeCall = chart.indexOf("deliverNativeAlert(");
  assert.ok(webStart > 0 && webNotify > webStart);
  assert.ok(nativeCall > webStart);
});
