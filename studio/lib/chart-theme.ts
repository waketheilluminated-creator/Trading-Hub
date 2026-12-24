import type { ThemeName } from "./theme.ts";

export type ChartPalette = {
  background: string;
  text: string;
  grid: string;
  border: string;
  crosshair: string;
  crosshairLabel: string;
  paneSeparator: string;
  paneSeparatorHover: string;
  up: string;
  down: string;
  ema9: string;
  ema21: string;
  oi: string;
};

// Dark follows Obsidian Hairline; light stays a clean TradingView-like fallback.
const PALETTES: Record<ThemeName, ChartPalette> = {
  dark: {
    background: "#0B0E11", text: "#848E9C", grid: "rgba(255,255,255,0.035)", border: "rgba(255,255,255,0.06)",
    crosshair: "rgba(255,255,255,0.18)", crosshairLabel: "#12161C",
    paneSeparator: "rgba(255,255,255,0.06)", paneSeparatorHover: "rgba(255,255,255,0.12)",
    up: "#0ECB81", down: "#F6465D", ema9: "#848E9C", ema21: "#5E6673", oi: "#848E9C",
  },
  light: {
    background: "#ffffff", text: "#434651", grid: "#eef1f5", border: "#d6dbe3",
    crosshair: "#9598a1", crosshairLabel: "#131722",
    paneSeparator: "#d6dbe3", paneSeparatorHover: "rgba(15, 143, 85, 0.18)",
    up: "#089981", down: "#f23645", ema9: "#0b84a0", ema21: "#c77c02", oi: "#0b84a0",
  },
};

export function chartPalette(theme: ThemeName): ChartPalette {
  return PALETTES[theme === "light" ? "light" : "dark"];
}

/** Options for chart.applyOptions(); merges into lightweight-charts' layout/grid/scales/crosshair. */
export function chartThemeOptions(theme: ThemeName) {
  const p = chartPalette(theme);
  return {
    layout: {
      background: { color: p.background },
      textColor: p.text,
      panes: { separatorColor: p.paneSeparator, separatorHoverColor: p.paneSeparatorHover },
    },
    grid: { vertLines: { color: p.grid }, horzLines: { color: p.grid } },
    rightPriceScale: { borderColor: p.border },
    timeScale: { borderColor: p.border },
    crosshair: {
      vertLine: { color: p.crosshair, labelBackgroundColor: p.crosshairLabel },
      horzLine: { color: p.crosshair, labelBackgroundColor: p.crosshairLabel },
    },
  };
}

export function candleThemeOptions(theme: ThemeName) {
  const p = chartPalette(theme);
  return { upColor: p.up, downColor: p.down, wickUpColor: p.up, wickDownColor: p.down };
}

export type GexCanvasPalette = {
  bg: string;
  muted: string;
  grid: string;
  axis: string;
  baseline: string;
  pos: string;
  neg: string;
  posFill: string;
  negFill: string;
  spot: string;
  flip: string;
  pin: string;
  hover: string;
  ink: string;
};

const GEX_CANVAS: Record<ThemeName, GexCanvasPalette> = {
  dark: {
    bg: "#0B0E11",
    muted: "#848E9C",
    grid: "rgba(255,255,255,0.035)",
    axis: "rgba(255,255,255,0.06)",
    baseline: "rgba(255,255,255,0.14)",
    pos: "#0ECB81",
    neg: "#F6465D",
    posFill: "rgba(14,203,129,0.88)",
    negFill: "rgba(246,70,93,0.88)",
    spot: "#EAECEF",
    flip: "#848E9C",
    pin: "#5E6673",
    hover: "rgba(255,255,255,0.05)",
    ink: "#EAECEF",
  },
  light: {
    bg: "#FFFFFF",
    muted: "#475569",
    grid: "rgba(15,23,42,0.06)",
    axis: "rgba(15,23,42,0.10)",
    baseline: "rgba(15,23,42,0.18)",
    pos: "#059669",
    neg: "#DC2626",
    posFill: "rgba(5,150,105,0.88)",
    negFill: "rgba(220,38,38,0.88)",
    spot: "#0F172A",
    flip: "#475569",
    pin: "#64748B",
    hover: "rgba(15,23,42,0.05)",
    ink: "#0F172A",
  },
};

export function gexCanvasPalette(theme: ThemeName): GexCanvasPalette {
  return GEX_CANVAS[theme === "light" ? "light" : "dark"];
}
