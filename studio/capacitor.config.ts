/// <reference types="@capacitor/local-notifications" />
/// <reference types="@capacitor/push-notifications" />
/// <reference types="@capacitor/status-bar" />

import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The iOS shell loads the deployed mobile page. API routes stay on that host.
 * allowNavigation is that host only. The local webDir is the offline fallback.
 */
const config: CapacitorConfig = {
  appId: "com.wake.tradinghub",
  appName: "Trading Hub",
  webDir: "native-shell",
  backgroundColor: "#131722",
  server: {
    url: "https://trading-hub-iota.vercel.app/mobile",
    cleartext: false,
    allowNavigation: ["trading-hub-iota.vercel.app"],
    errorPath: "offline.html",
  },
  ios: {
    backgroundColor: "#131722",
    contentInset: "never",
    preferredContentMode: "mobile",
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: "DARK",
      backgroundColor: "#131722",
    },
    LocalNotifications: {
      presentationOptions: ["badge", "sound", "banner", "list"],
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "banner", "list"],
    },
  },
};

export default config;
