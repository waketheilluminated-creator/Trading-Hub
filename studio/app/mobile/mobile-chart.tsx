"use client";

/**
 * Page 1 of Trading Hub mobile: K-line chart, drawing tools, liquidation boxes, touch alerts.
 * Pine Script is intentionally not on this page.
 * Overlay toggles (showLiq, showDrawings, alertsOn) only swap primitive data — they never fit or rescale.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Logical,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { fitChartView } from "@/lib/chart-fit.ts";
import { attachPriceAxisGestures } from "@/lib/price-axis-gesture.ts";
import { KEY_LEVELS_POLL_MS, parseKeyLevelsSnapshot, type KeyLevelsSnapshot } from "@/lib/key-levels.ts";
import { candleThemeOptions, chartPalette, chartThemeOptions } from "@/lib/chart-theme.ts";
import { LIQ_HEATMAP_POLL_MS, loadLiqHeatmapBands, requestLiqRefresh, type LiqBand, type LiqZone } from "@/lib/liq-heatmap.ts";
import { LiqHeatmapPrimitive } from "@/lib/liq-heatmap-primitive.ts";
import { inferTickFromCandles, precisionFromTick, priceFormatForTick } from "@/lib/price-precision.ts";
import { applyDocumentColorScheme, currentDocumentTheme, readStoredTheme, subscribeTheme, type ThemeName } from "@/lib/theme.ts";
import { formatMobileAxisTime, mobileChartTitle, mobileCoinBadge, mobileLiqToggleState, mobileThemeFromScheme, readMobileToolbarOpen, writeMobileToolbarOpen } from "@/lib/mobile/chrome.ts";
import {
  DEFAULT_MOBILE_SYMBOLS,
  addFavorite,
  isMobileSymbol,
  moveFavorite,
  pushRecent,
  readLastSymbol,
  readMobileSymbols,
  readRecent,
  removeFavorite,
  writeLastSymbol,
  writeMobileSymbols,
  writeRecent,
} from "@/lib/mobile/watchlist.ts";
import { createSymbolLongPressGuard, SYMBOL_LONG_PRESS_MS } from "@/lib/mobile/symbol-long-press.ts";
import {
  MOBILE_KEY_LEVEL_DEFAULTS,
  mobileKeyLevelLines,
  readMobileKeyLevelToggles,
  writeMobileKeyLevelToggles,
  type MobileKeyLevelToggles,
} from "@/lib/mobile/key-level-lines.ts";
import { MobileKeyLevelPrimitive } from "@/lib/mobile/key-level-primitive.ts";
import { createMobileAlertSound, type MobileAlertSound } from "@/lib/mobile-alert-sound.ts";
import { deliverNativeAlert, isNativeShell, requestNativeNotifications, type NativeAlertCooldown } from "@/lib/native-alerts.ts";
import { LiqBreaksPanel } from "@/components/liq-breaks-panel";
import {
  evaluateLiqClusterAlerts,
  liqClusterAlertLevels,
  mergeSeenLiqLevels,
  readFiredLiqLevels,
  readLiqClusterAlertsEnabled,
  readSeenLiqLevels,
  writeFiredLiqLevels,
  writeLiqClusterAlertsEnabled,
  writeSeenLiqLevels,
  type FiredLiqLevels,
  type SeenLiqLevels,
} from "@/lib/mobile/liq-cluster-alerts.ts";
import { readServerPushActive, shouldSkipLocalLiqNotification } from "@/lib/push/client.ts";
import { configureNativeShell, disableServerPush, loadNativeAlertPlatform, registerServerPush, tickPlacementHaptic } from "@/lib/native-runtime.ts";
import {
  applyTap,
  historyCommit,
  historyInit,
  historyRedo,
  historyUndo,
  hitMobileDrawing,
  loadMobileDrawings,
  saveMobileDrawings,
  type DrawingHistory,
  type HitPart,
  type MobileDraft,
  type MobileDrawing,
  type MobilePoint,
  type MobileTool,
} from "@/lib/mobile/drawings.ts";
import { MobileDrawingPrimitive, previewDrawing } from "@/lib/mobile/drawing-primitive.ts";
import { extrapolateTime, intervalSeconds, pointFromScale } from "@/lib/mobile/coords.ts";
import {
  activateTool,
  classifyPointerGesture,
  commitTap,
  crosshairAfterMove,
  defaultCrosshair,
  shouldActivateToolOnPointerUp,
  shouldIgnoreCompatMouse,
  shouldIgnoreToolClick,
  TOOL_CLICK_SUPPRESS_MS,
  type Crosshair,
  type PaneBox,
  type Placement,
  type PointerKind,
} from "@/lib/mobile/placement.ts";
import { MOBILE_TOOLS } from "@/lib/mobile/tools.ts";
import {
  selectMobileLiqBoxes,
  type MobileLiqBox,
  type TouchFire,
} from "@/lib/mobile/touch.ts";
import {
  MOBILE_ALERT_POLL_MS,
  beginCreate,
  blankDraft,
  cancelExpanded,
  centerPriceRange,
  deleteAlert,
  draftFromDrawing,
  evaluateAlertBook,
  expandAlert,
  loadGlobalAlerts,
  openOrCreateLiq,
  pauseAlert,
  planAlertPolls,
  quoteKey,
  saveExpanded,
  saveGlobalAlerts,
  updateExpanded,
  withDrawingAlerts,
  type AlertListState,
  type AlertQuote,
  type AlertSegment,
  type GlobalAlert,
} from "@/lib/mobile/alerts.ts";
import { AlertsPanel } from "./alerts-panel.tsx";
import { MobileSymbolSheet } from "./symbol-sheet.tsx";
import type { ChartInterval, MarketCandle, MarketVenue } from "@/lib/market-venues.ts";

const INTERVALS: { id: ChartInterval; label: string }[] = [
  { id: "1", label: "1m" },
  { id: "5", label: "5m" },
  { id: "15", label: "15m" },
  { id: "30", label: "30m" },
  { id: "60", label: "1h" },
  { id: "240", label: "4h" },
  { id: "D", label: "1D" },
];
type FeedStatus = "loading" | "online" | "polling" | "error";
type TabId = "chart" | "alerts";

const VENUES: MarketVenue[] = ["binance", "bybit", "okx", "bitget"];

function toCandle(candle: MarketCandle) {
  return {
    time: candle.time as UTCTimestamp,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
  };
}

function toLiqZone(box: MobileLiqBox, price: number): LiqZone {
  const mid = (box.lo + box.hi) / 2;
  return {
    lo: box.lo,
    hi: box.hi,
    role: box.role,
    liq_m: box.liq_m,
    risk_max: box.risk,
    dist_pct: price ? ((mid - price) / price) * 100 : 0,
    bucket_count: 2,
    side: box.role === "support" ? "long" : "short",
    band_idx: null,
  };
}

function notifyKind(target: TouchFire["target"]): "trendline" | "horizontal" | "ray" | "rectangle" | "liq-support" | "liq-resistance" {
  switch (target) {
    case "trendline": return "trendline";
    case "horizontal": return "horizontal";
    case "ray": return "ray";
    case "rectangle": return "rectangle";
    case "support": return "liq-support";
    case "resistance": return "liq-resistance";
    default: {
      const neverTarget: never = target;
      return neverTarget;
    }
  }
}

function movePoint(drawing: MobileDrawing, part: HitPart, point: MobilePoint): MobileDrawing {
  switch (drawing.type) {
    case "trend-line":
    case "rectangle":
    case "long":
    case "short":
    case "price-range": {
      if (part === "body") {
        const dt = point.time - drawing.a.time;
        const dp = point.price - drawing.a.price;
        return { ...drawing, a: point, b: { time: drawing.b.time + dt, price: drawing.b.price + dp } };
      }
      return part === "p0" ? { ...drawing, a: point } : { ...drawing, b: point };
    }
    case "horizontal-line":
      return { ...drawing, time: point.time, price: point.price };
    case "horizontal-ray":
      return { ...drawing, time: point.time, price: point.price };
    case "text":
      return { ...drawing, time: point.time, price: point.price };
    default: {
      const neverDrawing: never = drawing;
      return neverDrawing;
    }
  }
}

async function fetchCandles(symbol: string, interval: ChartInterval, limit: number, signal?: AbortSignal): Promise<{ candles: MarketCandle[]; venue: MarketVenue }> {
  let lastError = "No candles";
  for (const exchange of VENUES) {
    const response = await fetch(`/api/klines?exchange=${exchange}&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`, {
      signal, cache: "no-store", credentials: "same-origin",
    });
    const body = await response.json().catch(() => null) as { candles?: MarketCandle[]; error?: string } | null;
    if (response.ok && body?.candles?.length) return { candles: body.candles, venue: exchange };
    if (body?.error) lastError = body.error;
  }
  throw new Error(lastError);
}

type OverlayGesture = {
  pointerId: number;
  kind: PointerKind;
  startX: number;
  startY: number;
  startT: number;
  origin: Crosshair;
  cancelled: boolean;
};

declare global {
  interface Window {
    __thTest?: {
      priceAtY: (y: number) => number | null;
      timeAtX: (x: number) => number | null;
      drawings: () => MobileDrawing[];
      crosshair: () => Crosshair | null;
      visibleRange: () => { from: unknown; to: unknown } | null;
      priceRange: () => { from: number; to: number } | null;
    };
  }
}

function measurePane(host: HTMLElement, chart: IChartApi): PaneBox | null {
  const width = host.clientWidth - chart.priceScale("right").width();
  const height = host.clientHeight - chart.timeScale().height();
  if (!(width > 1) || !(height > 1)) return null;
  return { left: 0, top: 0, width, height };
}

function chartPoint(
  chart: IChartApi,
  series: ISeriesApi<"Candlestick">,
  bars: readonly MarketCandle[],
  intervalId: string,
  x: number,
  y: number,
): MobilePoint | null {
  const step = intervalSeconds(intervalId);
  if (step == null || bars.length === 0) return null;
  const coordinateTime = chart.timeScale().coordinateToTime(x);
  const logical = chart.timeScale().coordinateToLogical(x);
  return pointFromScale({
    price: series.coordinateToPrice(y),
    coordinateTime: typeof coordinateTime === "number" ? coordinateTime : null,
    logical: logical == null ? null : logical,
    lastBarTime: bars[bars.length - 1].time,
    lastLogical: bars.length - 1,
    intervalSec: step,
  });
}

function xForTime(chart: IChartApi, time: number, bars: readonly MarketCandle[], intervalId: string): number | null {
  const scale = chart.timeScale();
  const direct = scale.timeToCoordinate(time as UTCTimestamp);
  if (direct != null && Number.isFinite(direct)) return direct;
  const step = intervalSeconds(intervalId);
  if (step == null || bars.length === 0) return null;
  const last = bars[bars.length - 1];
  const logical = (bars.length - 1) + (time - last.time) / step;
  const x = scale.logicalToCoordinate(logical as Logical);
  return x != null && Number.isFinite(x) ? x : null;
}

function crosshairTimeLabel(unixSec: number, intervalId: ChartInterval): string {
  if (intervalId !== "D") return formatMobileAxisTime(unixSec);
  const date = new Date(unixSec * 1000);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

function overlayLocal(event: ReactPointerEvent<HTMLDivElement>): Crosshair {
  const rect = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function ToolGlyph({ tool }: { tool: MobileTool }) {
  const common = { width: 18, height: 18, viewBox: "0 0 18 18", fill: "none", "aria-hidden": true as const };
  switch (tool) {
    case "select":
      return <svg {...common}><path d="M4 2.5 14 9.2l-4.6.9L7.6 15.5 4 2.5Z" stroke="currentColor" strokeWidth="1.4" /></svg>;
    case "rectangle":
      return <svg {...common}><rect x="3" y="4" width="12" height="10" rx="1" stroke="currentColor" strokeWidth="1.4" /></svg>;
    case "long":
      return <svg {...common}><path d="M9 14V4M5.5 7.5 9 4l3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
    case "short":
      return <svg {...common}><path d="M9 4v10M5.5 10.5 9 14l3.5-3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
    case "text":
      return <svg {...common}><path d="M4 4h10M9 4v10M6.5 14h5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
    case "trend-line":
      return <svg {...common}><path d="M3 14 15 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /><circle cx="3" cy="14" r="1.2" fill="currentColor" /><circle cx="15" cy="4" r="1.2" fill="currentColor" /></svg>;
    case "horizontal-line":
      return <svg {...common}><path d="M2 9h14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /><circle cx="3" cy="9" r="1.2" fill="currentColor" /><circle cx="15" cy="9" r="1.2" fill="currentColor" /></svg>;
    case "horizontal-ray":
      return <svg {...common}><path d="M3 9h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /><circle cx="3" cy="9" r="1.3" fill="currentColor" /></svg>;
    case "price-range":
      return <svg {...common}><path d="M4 13 14 5" stroke="currentColor" strokeWidth="1.4" /><path d="M4 6v7h7" stroke="currentColor" strokeWidth="1.2" /></svg>;
    case "crosshair":
      return <svg {...common}><path d="M9 2v14M2 9h14" stroke="currentColor" strokeWidth="1.4" /></svg>;
    default: {
      const neverTool: never = tool;
      return neverTool;
    }
  }
}

type MobileGlyphName = "bell" | "pencil" | "liq" | "walls" | "clusters" | "pain" | "refresh" | "flag" | "undo" | "redo" | "fit" | "chart";

function MobileGlyph({ name }: { name: MobileGlyphName }) {
  const common = { width: 18, height: 18, viewBox: "0 0 18 18", fill: "none", "aria-hidden": true as const };
  const stroke = { stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (name) {
    case "bell":
      return <svg {...common}><path {...stroke} d="M9 3.2a3.6 3.6 0 0 1 3.6 3.6v2.1l1.1 1.7H4.3l1.1-1.7V6.8A3.6 3.6 0 0 1 9 3.2Z" /><path {...stroke} d="M7.5 13.6a1.5 1.5 0 0 0 3 0" /></svg>;
    case "pencil":
      return <svg {...common}><path {...stroke} d="m11.4 3.2 3.4 3.4L6.6 14.8H3.2v-3.4L11.4 3.2Z" /></svg>;
    case "liq":
      return <svg {...common}><rect {...stroke} x="3.2" y="3.2" width="11.6" height="11.6" rx="1.4" /></svg>;
    case "walls":
      return <svg {...common}><path {...stroke} d="M3 6.5h8M3 11.5h12" /><circle cx="13.2" cy="6.5" r="1.2" fill="currentColor" /><circle cx="7.2" cy="11.5" r="1.2" fill="currentColor" /></svg>;
    case "clusters":
      return <svg {...common}><path {...stroke} d="M3 5h7M3 9h12M3 13h9" /></svg>;
    case "pain":
      return <svg {...common}><circle {...stroke} cx="9" cy="9" r="3.2" /><path {...stroke} d="M9 2.8v2.2M9 13v2.2M2.8 9h2.2M13 9h2.2" /></svg>;
    case "refresh":
      return <svg {...common}><path {...stroke} d="M14.4 9.2A5.4 5.4 0 1 1 12.8 4.6" /><path {...stroke} d="M12.4 2.6v3.1h3.1" /></svg>;
    case "flag":
      return <svg {...common}><path {...stroke} d="M4.8 15.4V3.2h7.4L11 5.8l1.2 2.6H4.8" /></svg>;
    case "undo":
      return <svg {...common}><path {...stroke} d="M7 6.4H3.4V2.8" /><path {...stroke} d="M3.8 6.4a5.6 5.6 0 1 1 1.1 6.4" /></svg>;
    case "redo":
      return <svg {...common}><path {...stroke} d="M11 6.4h3.6V2.8" /><path {...stroke} d="M14.2 6.4a5.6 5.6 0 1 0-1.1 6.4" /></svg>;
    case "fit":
      return <svg {...common}><path {...stroke} d="M3.4 7V3.4H7M11 3.4h3.6V7M14.6 11v3.6H11M7 14.6H3.4V11" /></svg>;
    case "chart":
      return <svg {...common}><rect {...stroke} x="3.2" y="3.2" width="11.6" height="11.6" rx="1.2" /><path {...stroke} d="M3.2 9h11.6M9 3.2v11.6" /></svg>;
    default: {
      const neverName: never = name;
      return neverName;
    }
  }
}

export function MobileChart() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const liqRef = useRef<LiqHeatmapPrimitive | null>(null);
  const drawRef = useRef<MobileDrawingPrimitive | null>(null);
  const symbolRef = useRef("BTCUSDT");
  const longTimerRef = useRef<number | null>(null);
  const longFiredRef = useRef(false);
  const [longPressGuard] = useState(() => createSymbolLongPressGuard());
  const longPressGuardRef = useRef(longPressGuard);
  const symbolRowRef = useRef<HTMLDivElement | null>(null);
  const intervalRef = useRef<ChartInterval>("30");
  const venueRef = useRef<MarketVenue>("binance");
  const toolRef = useRef<MobileTool>("select");
  const draftRef = useRef<MobileDraft>(null);
  const crosshairRef = useRef<Crosshair | null>(null);
  const paneBoxRef = useRef<PaneBox | null>(null);
  const gestureRef = useRef<OverlayGesture | null>(null);
  const pointersRef = useRef(new Set<number>());
  const lastTouchRef = useRef(0);
  const toolPressRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const toolClickSuppressUntilRef = useRef(0);
  const drawingsRef = useRef<MobileDrawing[]>([]);
  const selectedRef = useRef<string | null>(null);
  const showDrawingsRef = useRef(true);
  const showLiqRef = useRef(true);
  const levelRef = useRef<MobileKeyLevelPrimitive | null>(null);
  const boxesRef = useRef<MobileLiqBox[]>([]);
  const cooldownRef = useRef<Record<string, number>>({});
  const nativeCooldownRef = useRef<NativeAlertCooldown>({});
  const liqFiredRef = useRef<FiredLiqLevels>({});
  const liqSeenRef = useRef<SeenLiqLevels>({});
  const liqPrevRef = useRef<number | null>(null);
  const liqOnRef = useRef(true);
  const soundRef = useRef<MobileAlertSound | null>(null);
  const postedRef = useRef(new Set<string>());
  const readyRef = useRef(false);
  const tabRef = useRef<TabId>("chart");
  const soundOnRef = useRef(false);
  const notifyOnRef = useRef(false);
  const candlesRef = useRef<MarketCandle[]>([]);
  const bookRef = useRef<AlertListState>({ alerts: [], draft: null, edit: null, expandedId: null });
  const focusRef = useRef<{ from: number; to: number } | null>(null);
  const alertsReadyRef = useRef(false);
  const pollAlertsRef = useRef<(live: () => boolean) => Promise<void>>(async () => {});
  const idRef = useRef(1);

  const [symbol, setSymbol] = useState("BTCUSDT");
  const [watchlist, replaceSymbols] = useState<string[]>(() => [...DEFAULT_MOBILE_SYMBOLS]);
  const [recentSymbols, setRecentSymbols] = useState<string[]>([]);
  const [symbolReady, setSymbolReady] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editSymbols, setEditSymbols] = useState(false);
  const [interval, setInterval] = useState<ChartInterval>("30");
  const [candles, setCandles] = useState<MarketCandle[]>([]);
  const [status, setStatus] = useState<FeedStatus>("loading");
  const [feedError, setFeedError] = useState<string | null>(null);
  const [tool, setTool] = useState<MobileTool>("select");
  const [crosshair, setCrosshair] = useState<Crosshair | null>(null);
  const [paneBox, setPaneBox] = useState<PaneBox | null>(null);
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const [drawings, setDrawings] = useState<MobileDrawing[]>([]);
  const [history, setHistory] = useState<DrawingHistory>(() => historyInit([]));
  const [draft, setDraft] = useState<MobileDraft>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<MobileDrawing | null>(null);
  const [showLiq, setShowLiq] = useState(true);
  const [showWalls, setShowWalls] = useState(MOBILE_KEY_LEVEL_DEFAULTS.walls);
  const [showClusters, setShowClusters] = useState(MOBILE_KEY_LEVEL_DEFAULTS.clusters);
  const [showMaxPain, setShowMaxPain] = useState(MOBILE_KEY_LEVEL_DEFAULTS.maxPain);
  const [keyLevels, setKeyLevels] = useState<KeyLevelsSnapshot | null>(null);
  const [showDrawings, setShowDrawings] = useState(true);
  const [alertsOn] = useState(true);
  const [soundOn, setSoundOn] = useState(false);
  const [notifyOn, setNotifyOn] = useState(false);
  const [liqClusterAlertsOn, setLiqClusterAlertsOn] = useState(true);
  const [unread, setUnread] = useState(0);
  const [book, setBook] = useState<AlertListState>({ alerts: [], draft: null, edit: null, expandedId: null });
  const [alertSymbol, setAlertSymbol] = useState("ALL");
  const [alertSegment, setAlertSegment] = useState<AlertSegment>("active");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rawZones, setRawZones] = useState<LiqZone[]>([]);
  const [rawBands, setRawBands] = useState<LiqBand[]>([]);
  const [liqNotice, setLiqNotice] = useState<string | null>(null);
  const [edgeTime, setEdgeTime] = useState<string | null>(null);
  const [scheme, setScheme] = useState<ThemeName>("dark");
  const syncEdgeRef = useRef<() => void>(() => {});
  const [coolSec, setCoolSec] = useState(0);
  const [tab, setTab] = useState<TabId>("chart");
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  syncEdgeRef.current = () => {
    const chart = chartRef.current;
    if (!chart) return;
    let label: string | null = null;
    for (const x of [0, 8, 16, 24]) {
      const time = chart.timeScale().coordinateToTime(x);
      if (typeof time === "number") {
        label = formatMobileAxisTime(time);
        break;
      }
    }
    setEdgeTime((current) => (current === label ? current : label));
  };

  const price = candles.length ? candles[candles.length - 1].close : 0;
  const boxes = useMemo(() => selectMobileLiqBoxes(rawZones, rawBands, price || Number.NaN), [rawZones, rawBands, price]);
  const quote = useMemo(() => {
    if (candles.length < 1) return { price: "—", delta: "", up: true };
    const last = candles[candles.length - 1];
    const prev = candles[candles.length - 2] ?? last;
    const diff = last.close - prev.close;
    const pct = prev.close ? (diff / prev.close) * 100 : 0;
    const sign = diff > 0 ? "+" : "";
    const digits = precisionFromTick(inferTickFromCandles(candles) ?? 0.1);
    return {
      price: last.close.toLocaleString("en-US", { minimumFractionDigits: Math.min(1, digits), maximumFractionDigits: digits }),
      delta: `${sign}${Math.abs(diff) >= 100 ? diff.toFixed(1) : diff.toFixed(2)} (${sign}${pct.toFixed(2)}%)`,
      up: diff >= 0,
    };
  }, [candles]);
  const selected = drawings.find((drawing) => drawing.id === selectedId) ?? null;

  const paintReplace = useCallback((next: MarketCandle[]) => {
    const series = candleRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    series.applyOptions({ priceFormat: priceFormatForTick(inferTickFromCandles(next)) });
    series.setData(next.map(toCandle));
    fitChartView(chart);
    syncEdgeRef.current();
    const focus = focusRef.current;
    if (focus) {
      series.priceScale().setVisibleRange(focus);
      focusRef.current = null;
    }
  }, []);

  const paintTick = useCallback((next: MarketCandle) => {
    candleRef.current?.update(toCandle(next));
  }, []);

  useEffect(() => {
    symbolRef.current = symbol;
    intervalRef.current = interval;
    toolRef.current = tool;
    draftRef.current = draft;
    crosshairRef.current = crosshair;
    paneBoxRef.current = paneBox;
    drawingsRef.current = drawings;
    selectedRef.current = selectedId;
    showDrawingsRef.current = showDrawings;
    showLiqRef.current = showLiq;
    boxesRef.current = boxes;
    tabRef.current = tab;
    soundOnRef.current = soundOn;
    notifyOnRef.current = notifyOn;
    candlesRef.current = candles;
    bookRef.current = book;
  }, [symbol, interval, tool, draft, crosshair, paneBox, drawings, selectedId, showDrawings, showLiq, boxes, tab, soundOn, notifyOn, candles, book]);

  useEffect(() => {
    // After paint, so the server HTML stays collapsed and hydration matches.
    const frame = window.requestAnimationFrame(() => setToolbarOpen(readMobileToolbarOpen(window.localStorage)));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const stored = readMobileKeyLevelToggles(window.localStorage);
      setShowWalls(stored.walls);
      setShowClusters(stored.clusters);
      setShowMaxPain(stored.maxPain);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function toggleKeyLevel(key: keyof MobileKeyLevelToggles) {
    const next = { walls: showWalls, clusters: showClusters, maxPain: showMaxPain, [key]: !(key === "walls" ? showWalls : key === "clusters" ? showClusters : showMaxPain) };
    writeMobileKeyLevelToggles(window.localStorage, next);
    setShowWalls(next.walls);
    setShowClusters(next.clusters);
    setShowMaxPain(next.maxPain);
  }

  function toggleToolbar() {
    setToolbarOpen((open) => {
      const next = !open;
      writeMobileToolbarOpen(window.localStorage, next);
      return next;
    });
  }

  useEffect(() => {
    void configureNativeShell();
    void registerServerPush();
  }, []);

  function commitDrawings(next: MobileDrawing[]) {
    drawingsRef.current = next;
    setDrawings(next);
    setHistory((current) => historyCommit(current, next));
  }

  function pointFromEvent(x: number, y: number): MobilePoint | null {
    const chart = chartRef.current;
    const series = candleRef.current;
    if (!chart || !series) return null;
    return chartPoint(chart, series, candlesRef.current, intervalRef.current, x, y);
  }

  function placementNow(): Placement {
    const active = toolRef.current;
    const at = crosshairRef.current;
    if (active === "select" || !at) return { mode: "idle" };
    if (active === "crosshair") return { mode: "cursor", crosshair: at };
    const pending = draftRef.current;
    const placed = pending && pending.tool === active ? [pending.start] : [];
    return { mode: "armed", tool: active, placed, crosshair: at };
  }

  function applyPlacement(next: Placement) {
    if (next.mode === "idle") {
      toolRef.current = "select";
      draftRef.current = null;
      crosshairRef.current = null;
      setTool("select");
      setCrosshair(null);
      setDraft(null);
      setPreview(null);
      return;
    }
    if (next.mode === "cursor") {
      toolRef.current = "crosshair";
      draftRef.current = null;
      crosshairRef.current = next.crosshair;
      setTool("crosshair");
      setCrosshair(next.crosshair);
      setDraft(null);
      setPreview(null);
      return;
    }
    const nextDraft = next.placed.length > 0 ? { tool: next.tool, start: next.placed[0] } : null;
    toolRef.current = next.tool;
    draftRef.current = nextDraft;
    crosshairRef.current = next.crosshair;
    setTool(next.tool);
    setCrosshair(next.crosshair);
    setDraft(nextDraft);
    if (!nextDraft) setPreview(null);
  }

  function onToolPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.pointerType === "mouse") return;
    toolPressRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function onToolPointerUp(event: ReactPointerEvent<HTMLButtonElement>, id: MobileTool) {
    const press = toolPressRef.current;
    toolPressRef.current = null;
    if (!press || press.id !== event.pointerId) return;
    const movedPx = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    if (!shouldActivateToolOnPointerUp({ pointerType: event.pointerType, movedPx })) return;
    toolClickSuppressUntilRef.current = performance.now() + TOOL_CLICK_SUPPRESS_MS;
    onPickTool(id);
  }

  function onToolClick(id: MobileTool) {
    if (shouldIgnoreToolClick(performance.now(), toolClickSuppressUntilRef.current)) {
      toolClickSuppressUntilRef.current = 0;
      return;
    }
    onPickTool(id);
  }

  function onPickTool(id: MobileTool) {
    const host = hostRef.current;
    const chart = chartRef.current;
    const box = host && chart ? measurePane(host, chart) : paneBoxRef.current;
    if (box) {
      paneBoxRef.current = box;
      setPaneBox(box);
    }
    const pane = box ?? { left: 0, top: 0, width: 1, height: 1 };
    const series = candleRef.current;
    const last = candlesRef.current[candlesRef.current.length - 1];
    const y = series && last ? series.priceToCoordinate(last.close) : null;
    const priceY = y != null && Number.isFinite(y) ? y : pane.top + pane.height / 2;
    applyPlacement(activateTool(placementNow(), id, pane, priceY));
  }

  function onOverlayPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (shouldIgnoreCompatMouse(event.pointerType, performance.now() - lastTouchRef.current)) return;
    pointersRef.current.add(event.pointerId);
    if (event.pointerType === "touch") {
      lastTouchRef.current = performance.now();
      event.preventDefault();
    }
    const origin = crosshairRef.current;
    const box = paneBoxRef.current;
    if (!origin || !box) return;
    if (pointersRef.current.size >= 2) {
      if (gestureRef.current) gestureRef.current.cancelled = true;
      return;
    }
    const point = overlayLocal(event);
    const kind: PointerKind = event.pointerType === "mouse" ? "mouse" : event.pointerType === "pen" ? "pen" : "touch";
    const start = kind === "mouse" ? crosshairAfterMove(origin, point, point, box, "mouse") : origin;
    if (kind === "mouse") {
      crosshairRef.current = start;
      setCrosshair(start);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    gestureRef.current = {
      pointerId: event.pointerId,
      kind,
      startX: point.x,
      startY: point.y,
      startT: performance.now(),
      origin: start,
      cancelled: false,
    };
  }

  function onOverlayPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (shouldIgnoreCompatMouse(event.pointerType, performance.now() - lastTouchRef.current)) return;
    const box = paneBoxRef.current;
    if (!box) return;
    const point = overlayLocal(event);
    const gesture = gestureRef.current;
    if (gesture && gesture.pointerId === event.pointerId && !gesture.cancelled) {
      const next = crosshairAfterMove(gesture.origin, { x: gesture.startX, y: gesture.startY }, point, box, gesture.kind);
      crosshairRef.current = next;
      setCrosshair(next);
      return;
    }
    if (!gesture && event.pointerType === "mouse") {
      const next = crosshairAfterMove(point, point, point, box, "mouse");
      crosshairRef.current = next;
      setCrosshair(next);
    }
  }

  function onOverlayPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (shouldIgnoreCompatMouse(event.pointerType, performance.now() - lastTouchRef.current)) {
      pointersRef.current.delete(event.pointerId);
      return;
    }
    if (event.pointerType === "touch") lastTouchRef.current = performance.now();
    pointersRef.current.delete(event.pointerId);
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    const point = overlayLocal(event);
    const verdict = classifyPointerGesture({
      durationMs: performance.now() - gesture.startT,
      movementPx: Math.hypot(point.x - gesture.startX, point.y - gesture.startY),
      pointerCount: gesture.cancelled ? 2 : 1,
    });
    if (verdict !== "tap") return;
    const chart = chartRef.current;
    const series = candleRef.current;
    const box = paneBoxRef.current;
    if (!chart || !series || !box) return;
    const result = commitTap({
      placement: placementNow(),
      drawings: drawingsRef.current,
      finger: point,
      pane: box,
      resolve: (at) => chartPoint(chart, series, candlesRef.current, intervalRef.current, at.x, at.y),
      now: Date.now(),
      id: `m-${idRef.current++}`,
    });
    if (result.committed) {
      commitDrawings(result.drawings);
      setSelectedId(result.selectedId);
      void tickPlacementHaptic();
    }
    applyPlacement(result.placement);
  }

  function onOverlayPointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(event.pointerId);
    if (gestureRef.current?.pointerId === event.pointerId) gestureRef.current = null;
  }

  async function deliver(event: TouchFire, gate: { sound: boolean; notify: boolean; symbol?: string; interval?: ChartInterval; ownSwitch?: boolean } = { sound: true, notify: true }) {
    const message = event.message;
    const alertSymbol = gate.symbol ?? symbolRef.current;
    const alertInterval = gate.interval ?? intervalRef.current;
    setToast(message);
    if (tabRef.current !== "alerts") setUnread((count) => Math.min(99, count + 1));
    const sound = soundRef.current;
    const title = "Trading Hub";
    const wantNotify = Boolean(gate.notify && (gate.ownSwitch || notifyOnRef.current));
    if (isNativeShell()) {
      const nativeNow = Date.now();
      void loadNativeAlertPlatform()
        .then(async (platform) => {
          if (!platform) return;
          const outcome = await deliverNativeAlert({
            id: event.id,
            title,
            body: message,
            notify: wantNotify,
            sound: Boolean(gate.sound && soundOnRef.current),
            platform,
            cooldown: nativeCooldownRef.current,
            now: nativeNow,
          });
          nativeCooldownRef.current = outcome.cooldown;
        })
        .catch(() => { /* native alert is best-effort; the toast is already visible */ });
    } else {
      if (gate.sound && soundOnRef.current && sound?.unlocked) void sound.play();
      try {
        const registration = await navigator.serviceWorker?.getRegistration();
        if (wantNotify && registration && typeof Notification !== "undefined" && Notification.permission === "granted") {
          await registration.showNotification(title, { body: message, silent: false });
        }
      } catch { /* notification unavailable until the PWA is installed */ }
    }
    const kind = notifyKind(event.target);
    const ranged = kind === "liq-support" || kind === "liq-resistance" || kind === "rectangle";
    const payload = { symbol: alertSymbol, kind, price: event.price, lo: ranged ? event.lo : null, hi: ranged ? event.hi : null };
    try {
      await fetch("/api/mobile/notify", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      });
    } catch { /* local alert already shown */ }
    if (!postedRef.current.has(event.id)) {
      postedRef.current.add(event.id);
      try {
        await fetch("/api/alerts", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            symbol: alertSymbol,
            venue: venueRef.current,
            interval: alertInterval,
            operator: "crossing",
            level: event.price,
            frequency: "every",
            name: message.slice(0, 80),
            message,
          }),
        });
      } catch { /* alerts backend is optional */ }
    }
  }

  function soundEngine(): MobileAlertSound {
    const sound = soundRef.current ?? createMobileAlertSound();
    soundRef.current = sound;
    return sound;
  }

  async function toggleSound() {
    if (soundOnRef.current) {
      soundOnRef.current = false;
      setSoundOn(false);
      return;
    }
    await soundEngine().unlock();
    soundOnRef.current = true;
    setSoundOn(true);
  }

  async function testSound() {
    const sound = soundEngine();
    await sound.unlock();
    soundOnRef.current = true;
    setSoundOn(true);
    await sound.play();
    setToast("Test Sound");
  }

  function toggleLiqClusterAlerts() {
    const next = !liqOnRef.current;
    liqOnRef.current = next;
    liqPrevRef.current = candlesRef.current.length ? candlesRef.current[candlesRef.current.length - 1].close : liqPrevRef.current;
    writeLiqClusterAlertsEnabled(window.localStorage, next);
    setLiqClusterAlertsOn(next);
    if (!next) {
      void disableServerPush();
      return;
    }
    if (isNativeShell()) {
      void registerServerPush();
      void loadNativeAlertPlatform().then((platform) => {
        if (platform) void requestNativeNotifications(platform);
      });
    }
  }

  async function toggleNotify() {
    if (notifyOnRef.current) {
      notifyOnRef.current = false;
      setNotifyOn(false);
      return;
    }
    if (isNativeShell()) {
      const platform = await loadNativeAlertPlatform();
      if (platform) {
        const permission = await requestNativeNotifications(platform);
        if (permission !== "granted") {
          setToast("Notifications blocked");
          return;
        }
        notifyOnRef.current = true;
        setNotifyOn(true);
        return;
      }
    }
    try {
      if (typeof Notification === "undefined") {
        setToast("Notifications unavailable");
        return;
      }
      if (Notification.permission !== "granted") {
        const result = await Notification.requestPermission();
        if (result !== "granted") {
          setToast("Notifications blocked");
          return;
        }
      }
    } catch {
      setToast("Notifications blocked");
      return;
    }
    notifyOnRef.current = true;
    setNotifyOn(true);
  }

  function showAlerts() {
    tabRef.current = "alerts";
    setTab("alerts");
    setUnread(0);
  }

  function syncDrawingFlags(next: AlertListState) {
    const linked = withDrawingAlerts(drawingsRef.current, next.alerts, symbolRef.current, intervalRef.current);
    if (JSON.stringify(linked) !== JSON.stringify(drawingsRef.current)) {
      drawingsRef.current = linked;
      setDrawings(linked);
    }
    const seen = new Set<string>();
    for (const alert of next.alerts) {
      if (!alert.drawingId) continue;
      const key = `${alert.symbol}:${alert.interval}`;
      if (seen.has(key) || (alert.symbol === symbolRef.current && alert.interval === intervalRef.current)) continue;
      seen.add(key);
      const stored = loadMobileDrawings(window.localStorage, alert.symbol, alert.interval);
      saveMobileDrawings(window.localStorage, alert.symbol, alert.interval, withDrawingAlerts(stored, next.alerts, alert.symbol, alert.interval));
    }
  }

  function applyBook(update: (state: AlertListState) => AlertListState) {
    const next = update(bookRef.current);
    bookRef.current = next;
    setBook(next);
    syncDrawingFlags(next);
  }

  function armDrawing(drawing: MobileDrawing) {
    applyBook((state) => {
      const id = `draw:${drawing.id}`;
      if (state.alerts.some((alert) => alert.id === id)) return expandAlert(state, id);
      const draft = draftFromDrawing(symbolRef.current, intervalRef.current, drawing, Date.now());
      return draft ? beginCreate(state, draft) : state;
    });
    showAlerts();
  }

  function armLiq() {
    const level = candlesRef.current.at(-1)?.close ?? 0;
    applyBook((state) => openOrCreateLiq(state, symbolRef.current, intervalRef.current, level, Date.now()));
    showAlerts();
  }

  function createAlert() {
    const level = candlesRef.current.at(-1)?.close ?? 0;
    applyBook((state) => beginCreate(state, blankDraft(symbolRef.current, intervalRef.current, level, Date.now())));
    showAlerts();
  }

  function showOnChart(alert: GlobalAlert) {
    const range = centerPriceRange(alert.level);
    focusRef.current = range;
    if (alert.symbol !== symbolRef.current || alert.interval !== intervalRef.current) switchMarket(alert.symbol, alert.interval);
    else if (range) {
      candleRef.current?.priceScale().setVisibleRange(range);
      focusRef.current = null;
    }
    tabRef.current = "chart";
    setTab("chart");
  }

  async function pollAlerts(live: () => boolean) {
    await Promise.resolve();
    if (!live()) return;
    const current = bookRef.current;
    const pairs = planAlertPolls(current.alerts, symbolRef.current, intervalRef.current, Date.now());
    const quotes: Record<string, AlertQuote> = {};
    const bars = candlesRef.current;
    if (bars.length > 0) {
      const last = bars[bars.length - 1];
      quotes[quoteKey(symbolRef.current, intervalRef.current)] = { prev: bars.length > 1 ? bars[bars.length - 2] : null, bar: last };
    }
    for (const pair of pairs) {
      try {
        const result = await fetchCandles(pair.symbol, pair.interval, 2);
        if (!live()) return;
        const last = result.candles[result.candles.length - 1];
        const prev = result.candles[result.candles.length - 2] ?? null;
        if (last) quotes[quoteKey(pair.symbol, pair.interval)] = { prev, bar: last };
      } catch { /* this symbol is retried on the next poll */ }
    }
    const zones: Record<string, MobileLiqBox[]> = {};
    const liqSymbols = [...new Set(current.alerts.filter((alert) => alert.kind === "liq").map((alert) => alert.symbol))];
    for (const sym of liqSymbols) {
      let price = 0;
      for (const [key, quote] of Object.entries(quotes)) if (key.startsWith(`${sym}:`)) price = quote.bar.close;
      if (!(price > 0)) continue;
      if (sym === symbolRef.current && boxesRef.current.length > 0) {
        zones[sym] = boxesRef.current;
        continue;
      }
      try {
        const model = await loadLiqHeatmapBands(sym);
        if (!live()) return;
        const fresh = selectMobileLiqBoxes(model.zones, model.bands, price);
        if (fresh.length > 0) zones[sym] = fresh;
      } catch { /* keep the zones already stored on the alert */ }
    }
    if (!live()) return;
    const result = evaluateAlertBook({ alerts: current.alerts, quotes, zones, now: Date.now(), cooldown: cooldownRef.current });
    cooldownRef.current = result.cooldown;
    if (JSON.stringify(result.alerts) !== JSON.stringify(bookRef.current.alerts)) {
      const next = { ...bookRef.current, alerts: result.alerts };
      bookRef.current = next;
      setBook(next);
    }
    for (const fire of result.fired) {
      void deliver(fire.event, { sound: fire.alert.sound, notify: fire.alert.notify, symbol: fire.alert.symbol, interval: fire.alert.interval });
    }
  }

  useEffect(() => {
    pollAlertsRef.current = pollAlerts;
  });

  async function reloadZones(current = symbolRef.current) {
    const model = await loadLiqHeatmapBands(current);
    if (symbolRef.current !== current) return;
    setRawZones(model.zones);
    setRawBands(model.bands);
    setLiqNotice(model.notice);
  }

  async function refreshZones() {
    if (coolSec > 0) return;
    setCoolSec(30);
    const result = await requestLiqRefresh(symbolRef.current);
    if (!result.ok) {
      if (result.retryAfterSec) setCoolSec(result.retryAfterSec);
      setLiqNotice(result.error);
      return;
    }
    setRawZones(result.model.zones);
    setRawBands(result.model.bands);
    setLiqNotice(result.model.notice);
    setCoolSec(result.cooldownSec || 30);
  }

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#ffffff" },
        textColor: "#434651",
        fontFamily: "ui-sans-serif, system-ui, sans-serif",
        fontSize: 10,
      },
      grid: { vertLines: { color: "#f0f3fa" }, horzLines: { color: "#f0f3fa" } },
      rightPriceScale: { borderColor: "#e0e3eb", scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: "#e0e3eb", timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 6, minBarSpacing: 0.5 },
      crosshair: { mode: CrosshairMode.Normal },
      handleScroll: { pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false, mouseWheel: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
      kineticScroll: { touch: true, mouse: false },
    });
    chart.applyOptions(chartThemeOptions(currentDocumentTheme()));
    const series = chart.addSeries(CandlestickSeries, { ...candleThemeOptions(currentDocumentTheme()), borderVisible: false, priceLineVisible: true });
    series.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } });
    const liq = new LiqHeatmapPrimitive();
    const levels = new MobileKeyLevelPrimitive();
    const draws = new MobileDrawingPrimitive();
    series.attachPrimitive(liq);
    series.attachPrimitive(levels);
    series.attachPrimitive(draws);
    chartRef.current = chart;
    candleRef.current = series;
    liqRef.current = liq;
    levelRef.current = levels;
    drawRef.current = draws;
    soundRef.current = createMobileAlertSound();
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});

    const project = (point: MobilePoint) => {
      const x = xForTime(chart, point.time, candlesRef.current, intervalRef.current);
      const y = series.priceToCoordinate(point.price);
      if (x == null || y == null) return null;
      return { x, y };
    };
    const hitAt = (at: { x: number; y: number }) => {
      const width = host.clientWidth || 390;
      for (let index = drawingsRef.current.length - 1; index >= 0; index -= 1) {
        const hit = hitMobileDrawing(drawingsRef.current[index], at, project, 14, width);
        if (hit) return hit;
      }
      return null;
    };
    const onSelectClick = (param: { point?: { x: number; y: number } }) => {
      if (toolRef.current !== "select" || !param.point || !showDrawingsRef.current) return;
      setSelectedId(hitAt(param.point)?.id ?? null);
    };
    const detachPriceAxis = attachPriceAxisGestures(host, chart);
    chart.subscribeClick(onSelectClick);
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      syncEdgeRef.current();
    });

    let drag: { id: string; part: HitPart } | null = null;
    const onPointerDown = (event: PointerEvent) => {
      if (toolRef.current !== "select" || !showDrawingsRef.current) return;
      const rect = host.getBoundingClientRect();
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const hit = hitAt(at);
      if (!hit || hit.part === "body") return;
      drag = hit;
      event.preventDefault();
      event.stopPropagation();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag) return;
      const rect = host.getBoundingClientRect();
      const at = pointFromEvent(event.clientX - rect.left, event.clientY - rect.top);
      if (!at) return;
      const next = drawingsRef.current.map((drawing) => drawing.id === drag?.id ? movePoint(drawing, drag.part, at) : drawing);
      drawingsRef.current = next;
      setDrawings(next);
    };
    const onPointerUp = () => {
      if (!drag) return;
      drag = null;
      setHistory((current) => historyCommit(current, drawingsRef.current));
    };
    host.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    const applyThemeToChart = () => {
      const theme = currentDocumentTheme();
      chart.applyOptions(chartThemeOptions(theme));
      series.applyOptions(candleThemeOptions(theme));
    };
    const unsubscribe = subscribeTheme(applyThemeToChart);
    return () => {
      detachPriceAxis();
      unsubscribe();
      host.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const locked = tool !== "select";
    chart.applyOptions({
      handleScroll: { pressedMouseMove: !locked, horzTouchDrag: !locked, vertTouchDrag: false, mouseWheel: !locked },
      handleScale: { mouseWheel: true, pinch: !locked, axisPressedMouseMove: true },
    });
  }, [tool]);

  useEffect(() => {
    const nextList = readMobileSymbols(window.localStorage);
    const nextSymbol = readLastSymbol(window.localStorage);
    replaceSymbols(nextList);
    setRecentSymbols(readRecent(window.localStorage));
    if (nextSymbol !== symbolRef.current) {
      symbolRef.current = nextSymbol;
      setSymbol(nextSymbol);
    }
    setSymbolReady(true);
  }, []);

  useEffect(() => {
    if (!symbolReady) return;
    writeMobileSymbols(window.localStorage, watchlist);
  }, [symbolReady, watchlist]);

  useEffect(() => {
    if (!symbolReady) return;
    writeLastSymbol(window.localStorage, symbol);
  }, [symbolReady, symbol]);

  useEffect(() => {
    if (!symbolReady) return;
    writeRecent(window.localStorage, recentSymbols);
  }, [symbolReady, recentSymbols]);

  useEffect(() => {
    if (!symbolReady) return;
    let live = true;
    const controller = new AbortController();
    fetchCandles(symbol, interval, 300, controller.signal).then((result) => {
      if (!live) return;
      venueRef.current = result.venue;
      setCandles(result.candles);
      setStatus("online");
      paintReplace(result.candles);
    }).catch((error: unknown) => {
      if (!live || (error instanceof DOMException && error.name === "AbortError")) return;
      setStatus("error");
      setFeedError(error instanceof Error ? error.message : "Chart data unavailable");
    });
    const poll = window.setInterval(() => {
      fetchCandles(symbolRef.current, intervalRef.current, 5).then((result) => {
        if (!live || result.candles.length === 0) return;
        const last = result.candles[result.candles.length - 1];
        paintTick(last);
        setCandles((prev) => {
          const map = new Map(prev.map((candle) => [candle.time, candle]));
          for (const candle of result.candles) map.set(candle.time, candle);
          return [...map.values()].sort((a, b) => a.time - b.time);
        });
        setStatus("online");
      }).catch(() => { if (live) setStatus("error"); });
    }, 15_000);
    return () => { live = false; controller.abort(); window.clearInterval(poll); };
  }, [symbol, interval, paintReplace, paintTick, symbolReady]);

  useEffect(() => {
    if (!symbolReady) return;
    let live = true;
    void reloadZones(symbol).catch(() => { if (live) setLiqNotice("No liquidation zones"); });
    return () => { live = false; };
  }, [symbol, symbolReady]);

  useEffect(() => {
    if (!showLiq) return;
    const id = window.setInterval(() => { void reloadZones(symbolRef.current).catch(() => {}); }, LIQ_HEATMAP_POLL_MS);
    return () => window.clearInterval(id);
  }, [showLiq, symbol]);

  useEffect(() => {
    if (!showWalls && !showClusters && !showMaxPain) return;
    let active = true;
    const load = () => {
      fetch(`/api/key-levels?symbol=${encodeURIComponent(symbol)}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((body: unknown) => {
          if (!active) return;
          const snapshot = parseKeyLevelsSnapshot(body);
          if (snapshot) setKeyLevels(snapshot);
        })
        .catch(() => {});
    };
    void load();
    const timer = window.setInterval(load, KEY_LEVELS_POLL_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [showWalls, showClusters, showMaxPain, symbol]);

  useEffect(() => {
    if (!liqClusterAlertsOn || showWalls || showClusters || showMaxPain) return;
    let active = true;
    const load = () => {
      fetch(`/api/key-levels?symbol=${encodeURIComponent(symbol)}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((body: unknown) => {
          if (!active) return;
          const snapshot = parseKeyLevelsSnapshot(body);
          if (snapshot) setKeyLevels(snapshot);
        })
        .catch(() => {});
    };
    void load();
    const timer = window.setInterval(load, KEY_LEVELS_POLL_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [liqClusterAlertsOn, showWalls, showClusters, showMaxPain, symbol]);

  useEffect(() => {
    liqFiredRef.current = readFiredLiqLevels(window.localStorage);
    liqSeenRef.current = readSeenLiqLevels(window.localStorage);
    const enabled = readLiqClusterAlertsEnabled(window.localStorage);
    liqOnRef.current = enabled;
    const frame = window.requestAnimationFrame(() => setLiqClusterAlertsOn(enabled));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const last = candles.length ? candles[candles.length - 1] : null;
    const live = last?.close ?? 0;
    if (!(live > 0) || !last) return;
    const prev = liqPrevRef.current;
    liqPrevRef.current = live;
    if (!keyLevels || keyLevels.symbol !== symbol) return;
    const merged = mergeSeenLiqLevels({
      symbol,
      current: liqClusterAlertLevels(keyLevels),
      seen: liqSeenRef.current,
      now: Date.now(),
    });
    liqSeenRef.current = merged.seen;
    writeSeenLiqLevels(window.localStorage, merged.seen);
    if (!liqOnRef.current) return;
    const outcome = evaluateLiqClusterAlerts({
      symbol,
      prev,
      price: live,
      high: last.high,
      low: last.low,
      levels: merged.levels,
      fired: liqFiredRef.current,
      now: Date.now(),
    });
    if (outcome.fires.length === 0) return;
    liqFiredRef.current = outcome.fired;
    writeFiredLiqLevels(window.localStorage, outcome.fired);
    if (shouldSkipLocalLiqNotification(readServerPushActive(window.localStorage))) return;
    for (const fire of outcome.fires) {
      void deliver({
        id: fire.id,
        kind: fire.direction === "down" ? "down" : "up",
        target: "horizontal",
        price: fire.price,
        lo: null,
        hi: null,
        message: fire.message,
      }, { sound: soundOnRef.current, notify: true, ownSwitch: true, symbol });
    }
  }, [candles, keyLevels, symbol, liqClusterAlertsOn]);

  useEffect(() => {
    const live = candles.length ? candles[candles.length - 1].close : 0;
    const lines = keyLevels && keyLevels.symbol === symbol
      ? mobileKeyLevelLines(keyLevels, { walls: showWalls, clusters: showClusters, maxPain: showMaxPain })
      : [];
    levelRef.current?.setLines(lines, live);
  }, [showWalls, showClusters, showMaxPain, keyLevels, candles, symbol]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const theme = mobileThemeFromScheme(mq.matches);
      applyDocumentColorScheme(theme);
      setScheme(theme);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => {
      mq.removeEventListener("change", apply);
      applyDocumentColorScheme(readStoredTheme(window.localStorage));
    };
  }, []);

  useEffect(() => {
    if (coolSec <= 0) return;
    const id = window.setInterval(() => setCoolSec((value) => (value <= 1 ? 0 : value - 1)), 1000);
    return () => window.clearInterval(id);
  }, [coolSec]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      readyRef.current = true;
      if (symbolRef.current !== "BTCUSDT" || intervalRef.current !== "30" || drawingsRef.current.length > 0) return;
      const loaded = loadMobileDrawings(window.localStorage, "BTCUSDT", "30");
      if (loaded.length === 0) return;
      drawingsRef.current = loaded;
      setDrawings(loaded);
      setHistory(historyInit(loaded));
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!readyRef.current) return;
    saveMobileDrawings(window.localStorage, symbol, interval, drawings);
  }, [drawings, symbol, interval]);

  useEffect(() => {
    liqRef.current?.setBands([]);
    const anchor = candles.length ? candles[candles.length - 1].time as Time : null;
    liqRef.current?.setZones(showLiq ? boxes.map((box) => toLiqZone(box, price)) : [], anchor, null);
  }, [showLiq, boxes, candles, price]);

  useEffect(() => {
    drawRef.current?.setState(
      showDrawings ? drawings : [],
      showDrawings ? selectedId : null,
      showDrawings ? preview : null,
      showDrawings ? draft?.start ?? null : null,
    );
  }, [showDrawings, drawings, selectedId, preview, draft]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => {
      const chart = chartRef.current;
      const next = chart ? measurePane(host, chart) : null;
      paneBoxRef.current = next;
      setPaneBox((current) => {
        if (current && next && current.left === next.left && current.top === next.top && current.width === next.width && current.height === next.height) return current;
        return next;
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    const frame = window.requestAnimationFrame(measure);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const step = intervalSeconds(interval);
    const last = candles[candles.length - 1];
    drawRef.current?.setProjection(step != null && last ? {
      lastBarTime: last.time,
      lastLogical: candles.length - 1,
      intervalSec: step,
    } : null);
  }, [candles, interval]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = candleRef.current;
    if (!draft || !crosshair || !chart || !series) {
      setPreview(null);
      return;
    }
    const at = chartPoint(chart, series, candlesRef.current, intervalRef.current, crosshair.x, crosshair.y);
    if (!at) {
      setPreview(null);
      return;
    }
    const ghost = applyTap(draft.tool, draft, [], at, Date.now(), "preview");
    const created = ghost.drawings[0];
    setPreview(created ? previewDrawing(created) : null);
  }, [draft, crosshair]);

  useEffect(() => {
    if (tool === "select" || crosshair || !paneBox) return;
    const series = candleRef.current;
    const last = candlesRef.current[candlesRef.current.length - 1];
    const y = series && last ? series.priceToCoordinate(last.close) : null;
    const priceY = y != null && Number.isFinite(y) ? y : paneBox.top + paneBox.height / 2;
    setCrosshair(defaultCrosshair(paneBox, priceY));
  }, [tool, crosshair, paneBox, candles]);

  useEffect(() => {
    const enabled = window.location.search.includes("e2e=1") || process.env.NODE_ENV !== "production";
    if (!enabled) return;
    window.__thTest = {
      priceAtY: (y) => {
        const price = candleRef.current?.coordinateToPrice(y);
        return price == null ? null : price;
      },
      timeAtX: (x) => {
        const chart = chartRef.current;
        const bars = candlesRef.current;
        const step = intervalSeconds(intervalRef.current);
        if (!chart || !step || bars.length === 0) return null;
        const coordinateTime = chart.timeScale().coordinateToTime(x);
        const logical = chart.timeScale().coordinateToLogical(x);
        return extrapolateTime({
          coordinateTime: typeof coordinateTime === "number" ? coordinateTime : null,
          logical: logical == null ? null : logical,
          lastBarTime: bars[bars.length - 1].time,
          lastLogical: bars.length - 1,
          intervalSec: step,
        });
      },
      drawings: () => drawingsRef.current,
      crosshair: () => crosshairRef.current,
      visibleRange: () => chartRef.current?.timeScale().getVisibleRange() ?? null,
      priceRange: () => candleRef.current?.priceScale().getVisibleRange() ?? null,
    };
    return () => {
      delete window.__thTest;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      alertsReadyRef.current = true;
      setBook((current) => ({ ...current, alerts: loadGlobalAlerts(window.localStorage) }));
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!alertsReadyRef.current) return;
    saveGlobalAlerts(window.localStorage, book.alerts);
  }, [book.alerts]);

  useEffect(() => {
    if (!alertsOn) return;
    let live = true;
    const run = () => { void pollAlertsRef.current(() => live); };
    run();
    const timer = window.setInterval(run, MOBILE_ALERT_POLL_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [alertsOn, book.alerts, symbol, interval]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (tab !== "alerts") return;
    let live = true;
    const tick = () => { if (live) setNow(Date.now()); };
    const kick = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 30_000);
    return () => { live = false; window.clearTimeout(kick); window.clearInterval(id); };
  }, [tab]);

  function switchMarket(nextSymbol: string, nextInterval: ChartInterval) {
    const same = nextSymbol === symbolRef.current && nextInterval === intervalRef.current;
    if (!same) {
      if (readyRef.current) {
        saveMobileDrawings(window.localStorage, symbolRef.current, intervalRef.current, drawingsRef.current);
      }
      const loaded = loadMobileDrawings(window.localStorage, nextSymbol, nextInterval);
      drawingsRef.current = loaded;
      symbolRef.current = nextSymbol;
      intervalRef.current = nextInterval;
      setDrawings(loaded);
      setHistory(historyInit(loaded));
      setDraft(null);
      setPreview(null);
      setSelectedId(null);
      setSymbol(nextSymbol);
      setInterval(nextInterval);
      setStatus("loading");
      setFeedError(null);
    }
  }

  function undo() {
    setHistory((current) => {
      const next = historyUndo(current);
      setDrawings(next.present);
      return next;
    });
  }

  function redo() {
    setHistory((current) => {
      const next = historyRedo(current);
      setDrawings(next.present);
      return next;
    });
  }

  const symbolChoices = useMemo(() => {
    const seen = new Set<string>();
    const choices: string[] = [];
    const pushChoice = (value: string) => {
      if (!isMobileSymbol(value) || seen.has(value)) return;
      seen.add(value);
      choices.push(value);
    };
    for (const item of watchlist) pushChoice(item);
    pushChoice(symbol);
    for (const alert of book.alerts) pushChoice(alert.symbol);
    return choices;
  }, [book.alerts, symbol, watchlist]);

  function armSymbolPress(event?: ReactPointerEvent<HTMLButtonElement>) {
    longFiredRef.current = false;
    longPressGuardRef.current?.pressStart(performance.now(), event ? { x: event.clientX, y: event.clientY } : undefined);
    if (longTimerRef.current) window.clearTimeout(longTimerRef.current);
    longTimerRef.current = window.setTimeout(() => {
      if (!longPressGuardRef.current?.hold(performance.now()).fired) return;
      longFiredRef.current = true;
      setEditSymbols((value) => !value);
      setSheetOpen(true);
    }, SYMBOL_LONG_PRESS_MS);
  }

  function trackSymbolPress(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!longTimerRef.current) return;
    longPressGuardRef.current?.move({ x: event.clientX, y: event.clientY });
  }

  function cancelSymbolPress() {
    if (longTimerRef.current) window.clearTimeout(longTimerRef.current);
    longTimerRef.current = null;
  }

  // The chip long-press opens the symbol sheet under the finger, so the click synthesized on release
  // would land on a sheet row. A non-passive touchend listener cancels those compatibility mouse
  // events; a capture-phase click listener is the fallback when the touchend is not cancelable.
  useEffect(() => {
    const row = symbolRowRef.current;
    if (!row) return;
    const onTouchEnd = (event: TouchEvent) => {
      const guard = longPressGuardRef.current;
      if (!guard || !longFiredRef.current) return;
      const action = guard.release(performance.now(), { cancelable: event.cancelable });
      if (action === "prevent-click" && event.cancelable) event.preventDefault();
    };
    const onClickCapture = (event: MouseEvent) => {
      if (longPressGuardRef.current?.consumeClick(performance.now())) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onPointerDownCapture = (event: PointerEvent) => {
      const guard = longPressGuardRef.current;
      if (!guard || !longFiredRef.current) return;
      const touchEndFollows = event.pointerType !== "mouse";
      if (touchEndFollows && row.contains(event.target as Node)) {
        // Start of a new press on a chip: armSymbolPress resets the guard itself.
        return;
      }
      // A new touch elsewhere, or any mouse press, means the previous long-press already ended.
      guard.cancel();
      longFiredRef.current = false;
    };
    row.addEventListener("touchend", onTouchEnd, { passive: false });
    window.addEventListener("click", onClickCapture, true);
    window.addEventListener("pointerdown", onPointerDownCapture, true);
    return () => {
      row.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("click", onClickCapture, true);
      window.removeEventListener("pointerdown", onPointerDownCapture, true);
    };
  }, [tab]);

  function chooseSymbol(next: string) {
    setRecentSymbols((current) => pushRecent(current, next));
    switchMarket(next, interval);
    setSheetOpen(false);
  }

  function patchSelected(update: (drawing: MobileDrawing) => MobileDrawing | null) {
    if (!selectedId) return;
    const next = drawings.flatMap((drawing) => {
      if (drawing.id !== selectedId) return [drawing];
      const patched = update(drawing);
      return patched ? [patched] : [];
    });
    const removed = !next.some((drawing) => drawing.id === selectedId);
    commitDrawings(next);
    if (removed) {
      applyBook((state) => deleteAlert(state, `draw:${selectedId}`));
      setSelectedId(null);
    }
  }

  const showPlacementOverlay = tool !== "select";
  const chipDigits = precisionFromTick(inferTickFromCandles(candles) ?? 0.1);
  const crosshairMark = showPlacementOverlay && crosshair && chartRef.current && candleRef.current
    ? chartPoint(chartRef.current, candleRef.current, candles, interval, crosshair.x, crosshair.y)
    : null;

  return (
    <div className="m-app" data-mobile-page="chart">
      <header className="m-head">
        <div className="m-head-top">
          <button type="button" className="m-coin" aria-label="Search symbols" onClick={() => setSheetOpen(true)}>{mobileCoinBadge(symbol)}</button>
          <button type="button" className="m-title" aria-label={`${symbol} symbol`} onClick={() => setSheetOpen(true)}>
            <strong>{mobileChartTitle(symbol)}</strong>
          </button>
          <span className={`live-dot ${status === "loading" ? "" : status}`} data-feed={status} aria-label={status === "online" ? "Live" : status} />
          <span className="m-quote" aria-label="Quote currency USDT">USDT</span>
        </div>
        <div className="m-quote-line">
          <span className="m-price">{quote.price}</span>
          <span className={quote.up ? "m-up" : "m-down"}>{quote.delta}</span>
        </div>
      </header>

      <div className="m-stage" data-key-lines={keyLevels && keyLevels.symbol === symbol ? mobileKeyLevelLines(keyLevels, { walls: showWalls, clusters: showClusters, maxPain: showMaxPain }).length : 0}>
        <div ref={hostRef} className="m-chart" data-hidden={tab === "chart" ? "false" : "true"} aria-label={`${symbol} ${interval} chart`} />
        {showPlacementOverlay && tab === "chart" && showDrawings && paneBox && crosshair && (
          <>
            <div
              data-testid="m-crosshair"
              className="m-crosshair"
              style={{ left: paneBox.left, top: paneBox.top, width: paneBox.width, height: paneBox.height }}
              onPointerDown={onOverlayPointerDown}
              onPointerMove={onOverlayPointerMove}
              onPointerUp={onOverlayPointerUp}
              onPointerCancel={onOverlayPointerCancel}
              onContextMenu={(event) => event.preventDefault()}
              onWheel={(event) => event.preventDefault()}
            >
              <div className="m-crosshair-v" style={{ left: crosshair.x - paneBox.left }} />
              <div className="m-crosshair-h" style={{ top: crosshair.y - paneBox.top }} />
            </div>
            {crosshairMark && (
              <div className="m-crosshair-chip is-price" style={{ left: paneBox.left + paneBox.width, top: paneBox.top + (crosshair.y - paneBox.top) }} aria-hidden="true">
                {crosshairMark.price.toLocaleString("en-US", { maximumFractionDigits: chipDigits })}
              </div>
            )}
            {crosshairMark && (
              <div className="m-crosshair-chip is-time" style={{ left: paneBox.left + (crosshair.x - paneBox.left), top: paneBox.top + paneBox.height }} aria-hidden="true">
                {crosshairTimeLabel(crosshairMark.time, interval)}
              </div>
            )}
          </>
        )}
        {tab === "chart" && edgeTime && (
          <div className="m-time-edge" data-time-edge style={{ background: chartPalette(scheme).background, color: chartPalette(scheme).text }} aria-hidden="true">{edgeTime}</div>
        )}
        {feedError && tab === "chart" && <div className="m-feed-error" role="status">{feedError}</div>}
        {toast && <div className="m-toast" role="status">{toast}</div>}
        {tab === "chart" && showDrawings && (
          <div className={`m-tools ${toolbarOpen ? "" : "is-collapsed"}`} role="toolbar" aria-label="Drawing tools">
            <button type="button" className="m-tool" aria-label={toolbarOpen ? "Collapse drawing tools" : "Expand drawing tools"} title={toolbarOpen ? "Collapse" : "Expand"} onClick={toggleToolbar}>
              <span aria-hidden="true">{toolbarOpen ? "⌃" : "⌄"}</span>
            </button>
            {toolbarOpen && MOBILE_TOOLS.map((item) => (
              <button key={item.id} type="button" className={`m-tool ${tool === item.id ? "is-on" : ""}`} data-tool={item.id} aria-label={item.label} aria-pressed={tool === item.id} title={item.label} onPointerDown={onToolPointerDown} onPointerUp={(event) => onToolPointerUp(event, item.id)} onPointerCancel={() => { toolPressRef.current = null; }} onClick={() => onToolClick(item.id)}>
                <ToolGlyph tool={item.id} />
              </button>
            ))}
          </div>
        )}
        {tab === "chart" && selected && (
          <div className="m-selection" role="group" aria-label="Selected drawing">
            {selected.type === "text" && (
              <input aria-label="Text annotation" value={selected.text} onChange={(event) => patchSelected((drawing) => drawing.type === "text" ? { ...drawing, text: event.target.value.slice(0, 40) || "注" } : drawing)} />
            )}
            {selected.type === "trend-line" && (
              <button type="button" className={`m-tool ${selected.ray ? "is-on" : ""}`} aria-label={selected.ray ? "Stop ray extension" : "Extend trendline as ray"} aria-pressed={selected.ray} title="Ray" onClick={() => patchSelected((drawing) => drawing.type === "trend-line" ? { ...drawing, ray: !drawing.ray } : drawing)}>↗</button>
            )}
            <button type="button" className={`m-tool ${selected.alert ? "is-on" : ""}`} aria-label="Create alert from drawing" aria-pressed={selected.alert} title="Alert" onClick={() => armDrawing(selected)}><MobileGlyph name="bell" /></button>
            <button type="button" className="m-tool" aria-label="Delete drawing" title="Delete" onClick={() => patchSelected(() => null)}>✕</button>
          </div>
        )}

        {tab === "alerts" && (
          <AlertsPanel
            book={book}
            symbols={book.alerts.map((alert) => alert.symbol)}
            intervals={INTERVALS}
            symbolChoices={symbolChoices}
            filterSymbol={alertSymbol}
            segment={alertSegment}
            settingsOpen={settingsOpen}
            notifyOn={notifyOn}
            soundOn={soundOn}
            liqAlertsOn={liqClusterAlertsOn}
            onToggleLiqAlerts={toggleLiqClusterAlerts}
            now={now}
            onFilterSymbol={setAlertSymbol}
            onSegment={setAlertSegment}
            onToggleSettings={() => setSettingsOpen((open) => !open)}
            onToggleNotify={() => void toggleNotify()}
            onToggleSound={() => void toggleSound()}
            onTestSound={() => void testSound()}
            onCreate={createAlert}
            onExpand={(id) => applyBook((state) => expandAlert(state, id))}
            onChange={(next) => applyBook((state) => updateExpanded(state, next))}
            onSave={() => applyBook((state) => saveExpanded(state))}
            onCancel={() => applyBook((state) => cancelExpanded(state))}
            onPause={(id) => applyBook((state) => pauseAlert(state, id))}
            onDelete={(id) => applyBook((state) => deleteAlert(state, id))}
            onShowChart={showOnChart}
          />
        )}
      </div>

      {tab === "chart" && <div className="m-controls">
        <div ref={symbolRowRef} className="m-scroll" role="group" aria-label="Symbols" data-edit={editSymbols ? "true" : "false"}>
          <button type="button" className="m-chip m-chip-search" aria-label="Search symbols" onClick={() => setSheetOpen(true)}>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="4.2" stroke="currentColor" strokeWidth="1.4" />
              <path d="M11.2 11.2 15 15" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
          {watchlist.map((item) => (
            <span key={item} className="m-chip-wrap">
              {editSymbols && (
                <button type="button" className="m-chip-remove" aria-label={`Remove ${item} from watchlist`} onClick={() => replaceSymbols((current) => removeFavorite(current, item))}>
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
                </button>
              )}
              <button
                type="button"
                className={`m-chip ${item === symbol ? "is-on" : ""}`}
                aria-label={`Symbol ${item}`}
                aria-pressed={item === symbol}
                onPointerDown={armSymbolPress}
                onPointerMove={trackSymbolPress}
                onPointerUp={cancelSymbolPress}
                onPointerCancel={() => {
                  cancelSymbolPress();
                  longPressGuardRef.current?.cancel();
                }}
                onClick={() => {
                  if (longFiredRef.current) {
                    longFiredRef.current = false;
                    return;
                  }
                  switchMarket(item, interval);
                }}
              >{item}</button>
            </span>
          ))}
        </div>
        <div className="m-scroll" role="group" aria-label="Timeframe">
          {INTERVALS.map((item) => (
            <button key={item.id} type="button" className={`m-chip ${item.id === interval ? "is-on" : ""}`} aria-label={`Timeframe ${item.label}`} aria-pressed={item.id === interval} onClick={() => switchMarket(symbol, item.id)}>{item.label}</button>
          ))}
        </div>
        <div className="m-iconbar" role="toolbar" aria-label="Chart actions">
          <LiqBreaksPanel symbol={symbol} variant="mobile" />
          <button type="button" className={`m-icon ${showDrawings ? "is-on" : ""}`} aria-label={showDrawings ? "Hide drawings" : "Show drawings"} aria-pressed={showDrawings} title="Drawings" onClick={() => setShowDrawings((value) => !value)}><MobileGlyph name="pencil" /></button>
          <button type="button" className={`m-icon ${showLiq ? "is-on" : ""} ${mobileLiqToggleState(showLiq, boxes.length).toggle === "empty" ? "is-empty" : ""}`} data-liq-state={mobileLiqToggleState(showLiq, boxes.length).toggle} aria-label={mobileLiqToggleState(showLiq, boxes.length).toggle === "empty" ? "Liquidation map on, no zones" : showLiq ? "Hide liquidation map" : "Show liquidation map"} aria-pressed={showLiq} title={liqNotice ?? "Liquidation"} data-action="liq" onClick={() => setShowLiq((value) => !value)}><MobileGlyph name="liq" /></button>
          <button type="button" className={`m-icon ${showWalls ? "is-on" : ""}`} aria-label={showWalls ? "Hide buy and sell walls" : "Show buy and sell walls"} aria-pressed={showWalls} title="Walls" data-action="key-walls" onClick={() => toggleKeyLevel("walls")}><MobileGlyph name="walls" /></button>
          <button type="button" className={`m-icon ${showClusters ? "is-on" : ""}`} aria-label={showClusters ? "Hide liquidation clusters" : "Show liquidation clusters"} aria-pressed={showClusters} title="Clusters" data-action="key-clusters" onClick={() => toggleKeyLevel("clusters")}><MobileGlyph name="clusters" /></button>
          <button type="button" className={`m-icon ${showMaxPain ? "is-on" : ""}`} aria-label={showMaxPain ? "Hide options max pain" : "Show options max pain"} aria-pressed={showMaxPain} title="Max pain" data-action="key-pain" onClick={() => toggleKeyLevel("maxPain")}><MobileGlyph name="pain" /></button>
          <button type="button" className="m-icon" aria-label="刷新清算" title="Refresh liquidation" disabled={coolSec > 0} data-liq-refresh={coolSec > 0 ? "cooldown" : "idle"} onClick={() => void refreshZones()}>{coolSec > 0 ? coolSec : <MobileGlyph name="refresh" />}</button>
          <button type="button" className="m-icon" aria-label="Create liquidation alert" title="Liquidation alert" onClick={armLiq}><MobileGlyph name="flag" /></button>
          <button type="button" className="m-icon" aria-label="Open alerts" title="Alerts" data-action="alerts" onClick={showAlerts}><MobileGlyph name="bell" /></button>
          <button type="button" className="m-icon" aria-label="Undo" title="Undo" disabled={history.past.length === 0} onClick={undo}><MobileGlyph name="undo" /></button>
          <button type="button" className="m-icon" aria-label="Redo" title="Redo" disabled={history.future.length === 0} onClick={redo}><MobileGlyph name="redo" /></button>
          <button type="button" className="m-icon" aria-label="Fit chart" title="Fit" data-action="fit" onClick={() => fitChartView(chartRef.current)}><MobileGlyph name="fit" /></button>
        </div>
      </div>}

      <nav className="m-tabs" aria-label="Sections">
        <button type="button" className={tab === "chart" ? "is-on" : ""} aria-label="Chart" aria-current={tab === "chart" ? "page" : undefined} onClick={() => setTab("chart")}><MobileGlyph name="chart" />Chart</button>
        <button type="button" className={tab === "alerts" ? "is-on" : ""} aria-label="Alerts" aria-current={tab === "alerts" ? "page" : undefined} onClick={showAlerts}>
          <MobileGlyph name="bell" />
          Alerts
          {unread > 0 ? <span className="m-tab-count" data-unread={unread}>{unread}</span> : null}
        </button>
      </nav>
      <MobileSymbolSheet
        open={sheetOpen}
        editing={editSymbols}
        watchlist={watchlist}
        recent={recentSymbols}
        onClose={() => setSheetOpen(false)}
        onToggleEdit={() => setEditSymbols((value) => !value)}
        onSelect={chooseSymbol}
        onToggleFavorite={(next) => replaceSymbols((current) => (current.includes(next) ? removeFavorite(current, next) : addFavorite(current, next)))}
        onRemove={(next) => replaceSymbols((current) => removeFavorite(current, next))}
        onMove={(index, delta) => replaceSymbols((current) => moveFavorite(current, index, delta))}
      />
    </div>
  );
}
