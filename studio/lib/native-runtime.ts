/**
 * Capacitor plugin adapter. Imported by the mobile chart only.
 * `isNativeShell()` is false in Safari, so these plugins are not called on the web path.
 */
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { LocalNotifications } from "@capacitor/local-notifications";
import { PushNotifications } from "@capacitor/push-notifications";
import { StatusBar, Style } from "@capacitor/status-bar";
import { readLiqClusterAlertsEnabled } from "./mobile/liq-cluster-alerts.ts";
import { isNativeShell, type NativeAlertPlatform, type NativeNotifyPermission } from "./native-alerts.ts";
import { disableStoredPush, runPushRegistration } from "./push/client.ts";

const STATUS_BACKGROUND = "#131722";

function permissionOf(display: string): NativeNotifyPermission {
  return display === "granted" ? "granted" : "denied";
}

export async function loadNativeAlertPlatform(): Promise<NativeAlertPlatform | null> {
  if (!isNativeShell() || !Capacitor.isNativePlatform()) return null;
  return {
    isNative: () => true,
    permission: async () => permissionOf((await LocalNotifications.checkPermissions()).display),
    requestPermission: async () => permissionOf((await LocalNotifications.requestPermissions()).display),
    notify: async (draft) => {
      await LocalNotifications.schedule({ notifications: [draft] });
    },
    haptic: async () => {
      await Haptics.impact({ style: ImpactStyle.Heavy });
    },
  };
}

/** Light tick when a drawing point lands. Browsers and missing plugins no-op. */
export async function tickPlacementHaptic(): Promise<void> {
  if (!isNativeShell() || !Capacitor.isNativePlatform()) return;
  try {
    await Haptics.impact({ style: ImpactStyle.Light });
  } catch {
    /* placement still commits when haptics are unavailable */
  }
}

async function waitForPushToken(): Promise<string> {
  let accept: (token: string) => void = () => {};
  let rejectToken: (error: Error) => void = () => {};
  const tokenHandle = await PushNotifications.addListener("registration", (event) => accept(event.value));
  const errorHandle = await PushNotifications.addListener("registrationError", () => {
    rejectToken(new Error("push registration failed"));
  });
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("push registration timed out")), 12_000);
      accept = (token) => {
        clearTimeout(timer);
        resolve(token);
      };
      rejectToken = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      void PushNotifications.register();
    });
  } finally {
    await tokenHandle.remove();
    await errorHandle.remove();
  }
}

/** Ask for a device token and register it. A browser, or alerts switched off, does nothing. */
export async function registerServerPush(): Promise<void> {
  if (!isNativeShell() || !Capacitor.isNativePlatform() || typeof window === "undefined") return;
  if (!readLiqClusterAlertsEnabled(window.localStorage)) return;
  await runPushRegistration({
    native: true,
    alertsEnabled: true,
    storage: window.localStorage,
    permission: async () => {
      const current = await PushNotifications.checkPermissions();
      if (current.receive === "granted") return "granted";
      const next = await PushNotifications.requestPermissions();
      return next.receive === "granted" ? "granted" : "denied";
    },
    token: waitForPushToken,
    post: async (body) => {
      const response = await fetch("/api/push/register", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return response.ok;
    },
    randomUUID: () => crypto.randomUUID(),
  });
}

/** Disable this install on the server. The local "push active" flag stays set when the request fails. */
export async function disableServerPush(): Promise<void> {
  if (typeof window === "undefined") return;
  await disableStoredPush({
    storage: window.localStorage,
    post: async (installId) => {
      const response = await fetch("/api/push/unregister", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ installId }),
      });
      return response.ok;
    },
  });
}

/** Dark status-bar text treatment (Capacitor Style.Dark = light glyphs) and no status-bar overlay. */
export async function configureNativeShell(): Promise<void> {
  if (!isNativeShell() || !Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setStyle({ style: Style.Dark });
  } catch {
    // Info.plist and capacitor.config.ts still set the style if the plugin call fails.
  }
  try {
    await StatusBar.setBackgroundColor({ color: STATUS_BACKGROUND });
  } catch {
    // Background color is not applied on every iOS version; the dark style still is.
  }
}
