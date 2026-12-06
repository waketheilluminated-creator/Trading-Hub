import type { Metadata, Viewport } from "next";
import { MOBILE_THEME_BOOTSTRAP, MOBILE_THEME_DARK, MOBILE_THEME_LIGHT, mobileViewportWidth } from "@/lib/mobile/chrome.ts";
import "./mobile.css";
import { MobileChart } from "./mobile-chart";

export const metadata: Metadata = {
  title: "Trading Hub — Chart",
  description: "Mobile perpetual chart with drawings, liquidation zones, and touch alerts.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Trading Hub",
    statusBarStyle: "default",
  },
  icons: { icon: "/favicon.svg", apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: mobileViewportWidth(),
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: MOBILE_THEME_LIGHT },
    { media: "(prefers-color-scheme: dark)", color: MOBILE_THEME_DARK },
  ],
};

/** Page 1 of the mobile chart. Indicator source editing is not part of this screen. */
export default function MobilePage() {
  return (
    <>
      <script id="th-mobile-theme" dangerouslySetInnerHTML={{ __html: MOBILE_THEME_BOOTSTRAP }} />
      <MobileChart />
    </>
  );
}
