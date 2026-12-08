import type { ThemeName } from "../theme.ts";

/** Status-bar color. Dark matches the previous mobile theme-color; light matches the light page background. */
export const MOBILE_THEME_DARK = "#131722";
export const MOBILE_THEME_LIGHT = "#f5f7fa";

/**
 * Width descriptor for the single viewport meta.
 * vinext 1.0.0-beta.2 ViewportHead drops `viewportFit`, so cover is inlined here.
 */
export function mobileViewportWidth(): string {
  return "device-width, viewport-fit=cover";
}

/** Absent or unreadable storage stays collapsed. Only an explicit "1" opens the drawing toolbar. */
export const MOBILE_TOOLBAR_STORAGE_KEY = "th-mobile-toolbar";

export function readMobileToolbarOpen(storage: { getItem(key: string): string | null } | null | undefined): boolean {
  try {
    return storage?.getItem(MOBILE_TOOLBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeMobileToolbarOpen(storage: { setItem(key: string, value: string): void } | null | undefined, open: boolean): void {
  try {
    storage?.setItem(MOBILE_TOOLBAR_STORAGE_KEY, open ? "1" : "0");
  } catch {
    /* private mode or a denied storage has no toolbar preference */
  }
}

/** System dark stays dark. Only an explicit light preference selects the light theme. */
export function mobileThemeFromScheme(prefersLight: boolean): ThemeName {
  return prefersLight ? "light" : "dark";
}

/**
 * Runs on /mobile before paint. Follows the system scheme and does not read or write the desktop
 * theme preference in localStorage.
 */
export const MOBILE_THEME_BOOTSTRAP =
  `(function(){try{var light=window.matchMedia("(prefers-color-scheme: light)").matches;document.documentElement.classList.toggle("theme-light",light);document.documentElement.style.colorScheme=light?"light":"dark";}catch(e){}})();`;

/** One or two letters from the base asset. The header badge is not a hardcoded coin mark. */
export function mobileCoinBadge(symbol: string): string {
  const compact = symbol.toUpperCase().replace(/[-_/:\s]/g, "");
  const base = compact.endsWith("USDT") && compact.length > 4 ? compact.slice(0, -4) : compact;
  const mark = base.replace(/[^A-Z0-9]/g, "").slice(0, 2);
  return mark || "•";
}

/** Short header that fits an iPhone 16e/17e beside the quote chip. */
export function mobileChartTitle(symbol: string): string {
  const compact = symbol.toUpperCase().replace(/[-_/:\s]/g, "");
  if (compact.endsWith("USDT") && compact.length > 4) return `${compact.slice(0, -4)}/USDT Perp`;
  return `${compact} Perp`;
}

/**
 * No chart glyph when liquidation zones are absent. The toggle may show a quiet empty state.
 * `chartGlyph` stays null so a missing snapshot never paints over the candles.
 */
export function mobileLiqToggleState(show: boolean, zoneCount: number): { chartGlyph: null; toggle: "off" | "empty" | "on" } {
  if (!show) return { chartGlyph: null, toggle: "off" };
  if (zoneCount > 0) return { chartGlyph: null, toggle: "on" };
  return { chartGlyph: null, toggle: "empty" };
}

/** UTC clock, same hours lightweight-charts prints, always HH:mm (never a clipped fragment). */
export function formatMobileAxisTime(unixSec: number): string {
  if (!Number.isFinite(unixSec)) return "";
  const date = new Date(unixSec * 1000);
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Keep a centered tick label inside the time axis. A tick near x=0 is left-aligned at 0 so
 * "21:00" is not clipped down to "00".
 */
export function insetTimeTick(x: number, labelWidth: number, axisWidth: number): { x: number; align: "left" | "center" | "right" } {
  if (!(labelWidth > 0) || !(axisWidth > 0)) return { x: 0, align: "left" };
  const half = labelWidth / 2;
  if (x - half < 0) return { x: 0, align: "left" };
  if (x + half > axisWidth) return { x: axisWidth, align: "right" };
  return { x, align: "center" };
}
