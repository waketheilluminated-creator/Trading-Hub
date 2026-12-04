/**
 * Native touch-alert bridge for the Capacitor iOS shell.
 * Safari stays on Web Notifications + Web Audio: a non-native platform returns
 * `channel: "web"` and does not call notification or haptic plugins.
 * Permission checks that are denied or throw do not schedule, vibrate, or write cooldown.
 * Repeat fires of the same id reuse MOBILE_TOUCH_COOLDOWN_MS from the touch engine.
 */
import { MOBILE_TOUCH_COOLDOWN_MS } from "./mobile/touch.ts";

export const NATIVE_ALERT_SOUND = "default";

export type NativeNotifyPermission = "granted" | "denied";

export type NativeAlertDelivery = {
  id: string;
  title: string;
  body: string;
  notify: boolean;
  sound: boolean;
};

export type NativeNotificationDraft = {
  id: number;
  title: string;
  body: string;
  sound: string;
  /** Present while the chart is open; iOS otherwise swallows the banner. */
  foreground: true;
  schedule: { at: Date };
};

export type NativeAlertPlatform = {
  isNative(): boolean;
  permission(): Promise<NativeNotifyPermission>;
  requestPermission(): Promise<NativeNotifyPermission>;
  notify(draft: NativeNotificationDraft): Promise<void>;
  haptic(): Promise<void>;
};

export type NativeAlertCooldown = Record<string, number>;

export type NativeAlertResult =
  | { channel: "web" }
  | { channel: "native"; delivered: true }
  | { channel: "native"; delivered: false; reason: "permission-denied" | "cooldown" | "disabled" };

export type NativeShellSignals = {
  isNativePlatform?: () => boolean;
  iosBridge?: boolean;
  androidBridge?: boolean;
};

export function stableNotificationId(id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 2147483646) + 1;
}

export function nativeNotificationDraft(
  delivery: Pick<NativeAlertDelivery, "id" | "title" | "body">,
  now: number,
): NativeNotificationDraft {
  return {
    id: stableNotificationId(delivery.id),
    title: delivery.title,
    body: delivery.body,
    sound: NATIVE_ALERT_SOUND,
    foreground: true,
    schedule: { at: new Date(now + 100) },
  };
}

export function readNativeShellSignals(): NativeShellSignals {
  if (typeof window === "undefined") return {};
  const win = window as Window & {
    Capacitor?: { isNativePlatform?: () => boolean };
    webkit?: { messageHandlers?: { bridge?: unknown } };
    androidBridge?: unknown;
  };
  return {
    isNativePlatform: typeof win.Capacitor?.isNativePlatform === "function"
      ? () => win.Capacitor?.isNativePlatform?.() === true
      : undefined,
    iosBridge: win.webkit?.messageHandlers?.bridge != null,
    androidBridge: win.androidBridge != null,
  };
}

/** True only inside the Capacitor shell. Safari has neither the bridge nor a native platform flag. */
export function isNativeShell(signals: NativeShellSignals = readNativeShellSignals()): boolean {
  if (typeof signals.isNativePlatform === "function") return signals.isNativePlatform() === true;
  return signals.iosBridge === true || signals.androidBridge === true;
}

function cooled(cooldown: NativeAlertCooldown, id: string, now: number): boolean {
  const last = cooldown[id];
  return typeof last === "number" && now - last < MOBILE_TOUCH_COOLDOWN_MS;
}

export async function deliverNativeAlert(input: NativeAlertDelivery & {
  platform: NativeAlertPlatform;
  cooldown: NativeAlertCooldown;
  now: number;
}): Promise<{ result: NativeAlertResult; cooldown: NativeAlertCooldown }> {
  const { platform, cooldown } = input;
  if (!platform.isNative()) return { result: { channel: "web" }, cooldown };
  if (!input.notify && !input.sound) return { result: { channel: "native", delivered: false, reason: "disabled" }, cooldown };
  if (cooled(cooldown, input.id, input.now)) {
    return { result: { channel: "native", delivered: false, reason: "cooldown" }, cooldown };
  }
  if (input.notify) {
    let permission: NativeNotifyPermission;
    try {
      permission = await platform.permission();
    } catch {
      return { result: { channel: "native", delivered: false, reason: "permission-denied" }, cooldown };
    }
    if (permission !== "granted") {
      return { result: { channel: "native", delivered: false, reason: "permission-denied" }, cooldown };
    }
  }
  const next: NativeAlertCooldown = { ...cooldown, [input.id]: input.now };
  if (input.notify) await platform.notify(nativeNotificationDraft(input, input.now));
  if (input.notify || input.sound) await platform.haptic();
  return { result: { channel: "native", delivered: true }, cooldown: next };
}

/** Prompt for local-notification permission. A browser platform does not call the plugin. */
export async function requestNativeNotifications(platform: NativeAlertPlatform): Promise<NativeNotifyPermission | "web"> {
  if (!platform.isNative()) return "web";
  try {
    const permission = await platform.requestPermission();
    return permission === "granted" ? "granted" : "denied";
  } catch {
    return "denied";
  }
}
