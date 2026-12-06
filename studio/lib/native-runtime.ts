/**
 * Capacitor plugin adapter. Imported by the mobile chart only.
 * `isNativeShell()` is false in Safari, so these plugins are not called on the web path.
 */
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { LocalNotifications } from "@capacitor/local-notifications";
import { StatusBar, Style } from "@capacitor/status-bar";
import { isNativeShell, type NativeAlertPlatform, type NativeNotifyPermission } from "./native-alerts.ts";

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
