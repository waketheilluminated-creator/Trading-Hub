"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent as ReactFormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import {
  BaselineSeries, CandlestickSeries, ColorType, createChart, CrosshairMode, createSeriesMarkers, HistogramSeries, LineSeries, LineStyle, LineType,
  type CandlestickData, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi,
  type LineData, type MouseEventParams, type SeriesMarker, type SeriesType, type Time, type UTCTimestamp,
} from "lightweight-charts";
import {
  applyIndicatorPaneStretch,
  CVD_PANE_EMPTY,
  CVD_PANE_STORAGE_KEY,
  cvdPaneModel,
  indicatorPaneIndex,
  indicatorPaneStack,
  OI_PANE_EMPTY,
  OI_PANE_STORAGE_KEY,
  oiPaneModel,
  notifyPanePrefs,
  panePrefsAreLive,
  readClientPaneFlag,
  readStoredFlag,
  subscribePanePrefs,
  toBarTimeSeconds,
  writeStoredFlag,
} from "@/lib/chart-indicator-panes.ts";
import { DrawingController, initialDrawingSession, type DrawingChangeKind, type DrawingSession } from "@/lib/drawings/controller.ts";
import { EMPTY_DRAWING_FAVORITES, notifyDrawingFavorites, readClientDrawingFavorites, subscribeDrawingFavorites, toggleDrawingFavorite, writeDrawingFavorites } from "@/lib/drawings/favorites.ts";
import { initialDrawingModes, toggleDrawingMode, type DrawingModeKey, type DrawingModes } from "@/lib/drawings/modes.ts";
import { DrawingPrimitive } from "@/lib/drawings/primitive.ts";
import { removableIndicatorIds, type RemovalKind } from "@/lib/drawings/removal.ts";
import { applyBarSpacingZoom } from "@/lib/drawings/zoom.ts";
import { DrawingSaveScheduler, createDrawingStorage, loadDrawings, type DrawingStorage } from "@/lib/drawings/store.ts";
import type { Drawing, DrawingPoint, DrawingTool } from "@/lib/drawings/types.ts";
import { chartDrawingMarket, type ChartDrawingMarket } from "@/lib/drawings/workspace-market.ts";
import { handleWorkspaceEscape } from "@/lib/drawings/workspace-shortcuts.ts";
import { LargeTradeMarkersPrimitive } from "@/lib/large-trade-markers-primitive.ts";
import { LargeOrderSrPrimitive } from "@/lib/large-order-sr-primitive.ts";
import { formatWallZoneTooltip } from "@/lib/wall-zones.ts";
import { LiqHeatmapPrimitive } from "@/lib/liq-heatmap-primitive.ts";
import {
  LIQ_HEATMAP_STORAGE_KEY,
  LIQ_HEATMAP_UNAVAILABLE,
  findLiqBandAtPrice,
  formatLiqBandTooltip,
  liqSymbolsMatch,
  loadLiqHeatmapBands,
  LIQ_HEATMAP_POLL_MS,
  bandsOutsideZones,
  formatLiqZoneTooltip,
  formatLiqUpdatedAt,
  formatLiqComputedAt,
  liqZoneAnchorTime,
  liqHeatmapDefaultOn,
  LIQ_LEGEND_ABOVE, LIQ_LEGEND_RISK_EXTREME, LIQ_LEGEND_RISK_HIGH, LIQ_LEGEND_RISK_MEDIUM, liqZoneBorderWidth,
  LIQ_REFRESH_EMPTY_MS, LIQ_REFRESH_EMPTY_TITLE, liqRefreshEmptyNotice,
  LIQ_LEGEND_BELOW,
  LIQ_LONG_RGB,
  LIQ_SHORT_RGB,
  requestLiqRefresh,
  chartSupportsLiqSample,
  type LiqHeatmapChartModel,
  type LiqHeatmapSnapshot,
  resolveLiqHeatmapForChart,
  type LiqBand,
} from "@/lib/liq-heatmap.ts";
import {
  DEFAULT_MIN_WALL_NOTIONAL_USD,
  LARGE_ORDER_SR_EMPTY,
  LARGE_ORDER_SR_STORAGE_KEY,
  clampMinNotional,
  filterWallsForRange,
  loadLargeOrderWalls,
  priceSpanFromVisibleRange,
  readStoredMinNotional,
  readStoredWallRange,
  readStoredWallTracker,
  trackOrderWalls,
  writeStoredMinNotional,
  writeStoredWallRange,
  writeStoredWallTracker,
  type PriceSpan,
  type TrackedWall,
  type WallRangeSettings,
} from "@/lib/market-depth.ts";
import {
  LARGE_TRADES_EMPTY,
  LARGE_TRADES_STORAGE_KEY,
  EXECUTED_TRADES_FLOOR_USD,
  loadLargeTrades,
  mergeTradeHistory,
  topTradesInRange,
  visibleRangeMs,
  type VenueTrade,
} from "@/lib/market-trades.ts";
import { summarizeCvdWindow, type CvdBar, type CvdSnapshot } from "@/lib/market-cvd.ts";
import { loadAllMarketCatalogs, loadChartHistory, loadOlderCandles, mergeLiveCandle, openKlineStream, prependOlderCandles } from "@/lib/market-feed.ts";
import { CHART_BAR_COUNT_OPTIONS, DEFAULT_CHART_BARS, LAZY_LOAD_BARS, MAX_LOADED_BARS } from "@/lib/kline-history.ts";
import { readBarCountPref, subscribeBarCountPref, writeBarCountPref } from "@/lib/bar-count-pref.ts";
import type { OiHistorySnapshot } from "@/lib/market-oi.ts";
import { loadDerivativesPulse, loadOpenInterestSeries, loadOrderFlowCvd } from "@/lib/market-pulse.ts";
import { fallbackCatalog, formatMarketId, nextRecentSymbols, parseMarketId, resolveRecentMarket } from "@/lib/market-symbols.js";
import { compactSymbol, intervalDurationMs, isMarketVenue, MARKET_VENUES, sanitizeMarketCopy, venueLabel, type MarketCandle, type MarketVenue } from "@/lib/market-venues.ts";
import { COLLAPSED_PANEL_HEIGHT } from "@/lib/panel-layout.js";
import { addPanel, collectPanelIds, togglePanel } from "@/lib/workspace-layout.js";
import {
  commitWorkspacePreset,
  commitWorkspaceTree,
  readClientWorkspaceTree,
  readServerWorkspaceTree,
  subscribeWorkspaceLayout,
} from "@/lib/workspace-layout-store.js";
import { TilingWorkspace } from "@/components/tiling-workspace";
import { legendEntries, studyDefinition, type StudyId } from "@/lib/chart-studies.ts";
import { buildPineRenderModel, describePineModel, pineModelHasOutput, type PineMarkerModel, type PineRenderModel, type PineRuntimeOutput } from "@/lib/pine-chart-model.ts";
import { PineOverlayPrimitive } from "@/lib/pine-overlay-primitive.ts";
import { ChartStudyLegend, type ChartLegendRow } from "@/components/chart-study-legend";
import { IndicatorsMenu } from "@/components/indicators-menu";
import { applyTheme, currentDocumentTheme, nextTheme, subscribeTheme, type ThemeName } from "@/lib/theme.ts";
import { candleThemeOptions, chartPalette, chartThemeOptions } from "@/lib/chart-theme.ts";
import { AiAnalystDrawer } from "@/components/ai-analyst-drawer";
import { DrawingToolbar } from "@/components/drawing-toolbar";
import { LiqBreaksPanel } from "@/components/liq-breaks-panel";
import { OverlayToggles } from "@/components/overlay-toggles";
import { KeyLevelsLadder } from "@/components/key-levels-ladder";
import { KEY_LEVELS_POLL_MS, KEY_LEVELS_STORAGE_KEY, buildKeyLevelLadder, parseKeyLevelsSnapshot, type KeyLevelsSnapshot } from "@/lib/key-levels.ts";
import { LargeOrderDock } from "@/components/large-order-dock";
import { SymbolSearchDialog, type SymbolSearchMarket } from "@/components/symbol-search-dialog";
import { AlertDialog } from "@/components/alert-dialog";
import { OptionsExpiryCard } from "@/components/options-expiry-card";
import { fitChartView } from "@/lib/chart-fit.ts";
import { attachPriceAxisGestures } from "@/lib/price-axis-gesture.ts";
import { formatPriceWithPrecision, historyRetryDelayMs, inferTickFromCandles, precisionFromTick, priceFormatForTick, roundToTick } from "@/lib/price-precision.ts";
import { AlertManager, AlertToasts, useAlertFeed } from "@/components/alert-manager";
import { ZONE_ALERT_LABEL, alertsApi } from "@/lib/alerts/client.ts";
import { ExitReplayIcon, PauseIcon, PlayIcon, ReplayIcon, StepBackIcon, StepForwardIcon } from "@/components/replay-icons";
import { REPLAY_EXIT_LABEL, REPLAY_PICK_HINT, REPLAY_TOOLTIP, REPLAY_TOOLTIP_ON, REPLAY_SPEEDS, replayCutoffMs, replayStepFromKey, replayStepMs, stepReplayCursor, sliceReplayCandles, snapReplayStart, type ReplaySpeed, type ReplayState } from "@/lib/replay/replay-state.ts";
import { REPLAY_OUT_OF_RANGE } from "@/lib/replay/liq-replay.ts";
import { readWorkspaceSymbolParam, subscribeWorkspaceSymbolParam } from "@/lib/news/chart-symbol.ts";
import { commitUserFeatures, readClientUserFeatures, subscribeUserFeatures, type UserFeatures } from "@/lib/user-features.ts";
import { WorkspaceSettingsModal } from "@/components/workspace-settings-modal";
import { GexAttachedPanel } from "./gex/gex-attached-panel";
import { useGexSession } from "@/lib/gex/session.ts";
import { chartIntervalToGexCandle, type GexCandle } from "@/lib/gex/candles.ts";
import { isUsCashSymbol } from "@/lib/symbol-search-nav.ts";
import { savePineSource, usePineSource } from "./pine-source";

type Candle = CandlestickData<Time> & { volume?: number };
type Interval = "1" | "5" | "15" | "60" | "240" | "D";
type MarketFeedStatus = { phase: "loading" | "live" | "polling" | "error"; notice: string | null; error: string | null };
type Derivatives = {
  openInterestValue: number | null; openInterestAmount: number | null;
  fundingRate: number | null; markPrice: number | null; indexPrice: number | null;
  nextFundingTimestamp: number | null; exchange: string; updatedAt: number;
};
type PinePlot = { title?: string; data?: (number | null)[] };
type MarketOption = SymbolSearchMarket;

function venueOptions() {
  return MARKET_VENUES.map((venue) => <option key={venue} value={venue}>{venueLabel(venue)}</option>);
}

const BOOK_WALL_RANGE: WallRangeSettings = { mode: "book", low: null, high: null };
let liveWallRangeSnapshot: WallRangeSettings = BOOK_WALL_RANGE;
let liveWallRangeToken = "book::";

function readLiveMinNotional(): number {
  if (!panePrefsAreLive()) return DEFAULT_MIN_WALL_NOTIONAL_USD;
  return readStoredMinNotional(window.localStorage);
}

function readLiveWallRange(): WallRangeSettings {
  if (!panePrefsAreLive()) return BOOK_WALL_RANGE;
  const next = readStoredWallRange(window.localStorage);
  const token = `${next.mode}:${next.low ?? ""}:${next.high ?? ""}`;
  if (token !== liveWallRangeToken) {
    liveWallRangeToken = token;
    liveWallRangeSnapshot = next;
  }
  return liveWallRangeSnapshot;
}

const INTERVALS: { label: string; value: Interval }[] = [
  { label: "1m", value: "1" }, { label: "5m", value: "5" }, { label: "15m", value: "15" },
  { label: "1H", value: "60" }, { label: "4H", value: "240" }, { label: "1D", value: "D" },
];
const CVD_SERIES_OPTIONS = {
  baseValue: { type: "price" as const, price: 0 },
  relativeGradient: true,
  topLineColor: "#53c990",
  topFillColor1: "rgba(83, 201, 144, 0.22)",
  topFillColor2: "rgba(83, 201, 144, 0.02)",
  bottomLineColor: "#e76770",
  bottomFillColor1: "rgba(231, 103, 112, 0.22)",
  bottomFillColor2: "rgba(231, 103, 112, 0.02)",
  lineWidth: 2 as const,
  priceLineVisible: false,
  lastValueVisible: true,
  priceFormat: { type: "volume" as const, precision: 2, minMove: 0.01 },
};
/** Empty bars kept right of the latest candle while liquidation zone boxes are shown. */
const LIQ_ZONE_RIGHT_OFFSET_BARS = 40;

/** Bars in view right after a history load; older history is reached by scrolling / zooming out. */
const INITIAL_VISIBLE_BARS = 220;
/** Start fetching older bars when the left edge is within this many bars of the oldest loaded bar. */
const LAZY_LOAD_TRIGGER = 40;

const OI_SERIES_OPTIONS = {
  color: "#62d6e8",
  lineWidth: 2 as const,
  priceLineVisible: false,
  lastValueVisible: true,
  priceFormat: {
    type: "custom" as const,
    minMove: 1,
    formatter: (price: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(price),
  },
};
function formatCompact(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
}
function formatSigned(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "—";
  const compact = formatCompact(Math.abs(value));
  if (value > 0) return `+${compact}`;
  if (value < 0) return `-${compact}`;
  return compact;
}
function signedClass(value: number | null) {
  if (value == null || value === 0) return "";
  return value > 0 ? "positive" : "negative";
}
function CvdSpark({ bars }: { bars: CvdBar[] }) {
  if (bars.length < 2) return null;
  const values = bars.map((bar) => bar.cvd);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 72;
  const height = 18;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * width;
    const y = height - ((value - min) / span) * height;
    return `${x},${y}`;
  }).join(" ");
  const rising = values[values.length - 1] >= values[0];
  return (
    <svg className="cvd-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline fill="none" stroke={rising ? "var(--accent)" : "var(--red)"} strokeWidth="1.5" points={points} />
    </svg>
  );
}
function toChartCandle(candle: MarketCandle): Candle {
  return { time: candle.time as UTCTimestamp, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume };
}

function calculateEma(candles: Candle[], length: number): LineData<Time>[] {
  if (!candles.length) return [];
  const multiplier = 2 / (length + 1);
  let ema = candles[0].close;
  return candles.map((candle, index) => {
    ema = index === 0 ? candle.close : candle.close * multiplier + ema * (1 - multiplier);
    return { time: candle.time, value: ema };
  });
}

function isTextEditingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

function shortCopy(value: string | null | undefined, fallback = ""): string {
  return sanitizeMarketCopy(value) || fallback;
}

function useStoredFlag(key: string): [boolean, (next: boolean | ((current: boolean) => boolean)) => void] {
  const value = useSyncExternalStore(
    subscribePanePrefs,
    () => readClientPaneFlag(window.localStorage, key, false),
    () => false,
  );
  const setValue = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    const current = readStoredFlag(window.localStorage, key, false);
    writeStoredFlag(window.localStorage, key, typeof next === "function" ? next(current) : next);
    notifyPanePrefs();
  }, [key]);
  return [value, setValue];
}

function toChartMarkers(markers: readonly PineMarkerModel[]): SeriesMarker<Time>[] {
  return [...markers]
    .sort((left, right) => left.time - right.time)
    .map((marker) => ({
      time: marker.time as UTCTimestamp,
      position: marker.position,
      shape: marker.shape,
      color: marker.color,
      size: marker.size,
      ...(marker.text ? { text: marker.text } : {}),
    }));
}

function ThemeIcon({ theme }: { theme: ThemeName }) {
  // Shows the theme you would switch to: sun in dark mode, moon in light mode.
  return theme === "dark"
    ? (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true" data-icon="sun">
        <circle cx="9" cy="9" r="3.2" />
        <path d="M9 1.8v1.6M9 14.6v1.6M1.8 9h1.6M14.6 9h1.6M3.9 3.9l1.1 1.1M13 13l1.1 1.1M3.9 14.1 5 13M13 5l1.1-1.1" />
      </svg>
    )
    : (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true" data-icon="moon">
        <path d="M14.8 11.2A6.2 6.2 0 0 1 6.8 3.2a6.2 6.2 0 1 0 8 8Z" />
      </svg>
    );
}

export function TradingWorkspace() {
  const chartHost = useRef<HTMLDivElement>(null);
  const editorBodyRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const chartRangeRef = useRef<{ from: number; to: number } | null>(null);
  const restoringChartRangeRef = useRef(false);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const gexPriceLinesRef = useRef<IPriceLine[]>([]);
  const fastSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const slowSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const cvdSeriesRef = useRef<ISeriesApi<"Baseline"> | null>(null);
  const oiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const pineSeriesRef = useRef<ISeriesApi<SeriesType>[]>([]);
  const pineMarkersRef = useRef<ISeriesMarkersPluginApi<Time>[]>([]);
  const pineOverlaysRef = useRef<{ series: ISeriesApi<SeriesType>; primitive: PineOverlayPrimitive }[]>([]);
  const drawingPrimitiveRef = useRef<DrawingPrimitive | null>(null);
  const largeOrderPrimitiveRef = useRef<LargeOrderSrPrimitive | null>(null);
  const largeTradePrimitiveRef = useRef<LargeTradeMarkersPrimitive | null>(null);
  const liqHeatmapPrimitiveRef = useRef<LiqHeatmapPrimitive | null>(null);
  const liqBandsRef = useRef<LiqBand[]>([]);
  const liqTipRef = useRef<HTMLDivElement>(null);
  const wallTipRef = useRef<HTMLDivElement>(null);
  const drawingControllerRef = useRef<DrawingController | null>(null);
  const drawingSaveSchedulerRef = useRef<DrawingSaveScheduler | null>(null);
  const drawingStorageRef = useRef<DrawingStorage | null>(null);
  const drawingsRef = useRef<Drawing[]>([]);
  const drawingMarketRef = useRef<ChartDrawingMarket>(chartDrawingMarket("BTCUSDT"));
  const candleTimesRef = useRef<number[]>([]);
  const activeDrawingToolRef = useRef<DrawingTool>("select");
  const urlSymbol = useSyncExternalStore(subscribeWorkspaceSymbolParam, readWorkspaceSymbolParam, () => null);
  const [pickedSymbol, setPickedSymbol] = useState<string | null>(null);
  const symbol = pickedSymbol ?? urlSymbol ?? "BTCUSDT";
  const usCash = isUsCashSymbol(symbol);
  const setSymbol = setPickedSymbol;
  const [marketCatalog, setMarketCatalog] = useState<MarketOption[]>(() => fallbackCatalog() as MarketOption[]);
  const [symbolSearchOpen, setSymbolSearchOpen] = useState(false);
  const [sourcesSheetOpen, setSourcesSheetOpen] = useState(false);
  const [recentSymbols, setRecentSymbols] = useState<string[]>(() => {
    if (typeof window === "undefined") return ["BYBIT:BTCUSDT", "BYBIT:ETHUSDT"];
    try {
      const stored = JSON.parse(window.localStorage.getItem("pilab-recent-symbols") || "[]");
      return Array.isArray(stored) && stored.every((item) => typeof item === "string")
        ? stored.map((item) => { if (String(item).startsWith("YAHOO:")) return String(item); const parsed = parseMarketId(item); return formatMarketId(parsed.venue, parsed.symbol); })
        : ["BYBIT:BTCUSDT", "BYBIT:ETHUSDT"];
    } catch { return ["BYBIT:BTCUSDT", "BYBIT:ETHUSDT"]; }
  });
  const [interval, setInterval] = useState<Interval>("15");
  const [liveCandles, setCandles] = useState<Candle[]>([]);
  // TH-FEAT-17 Bar Replay: while active every consumer below sees only bars up to the replay candle (no lookahead).
  const [replayRaw, setReplay] = useState<(ReplayState & { symbol: string }) | null>(null);
  const replay = replayRaw && replayRaw.symbol === symbol ? replayRaw : null; // a symbol switch leaves replay
  const replayCursor = replay?.phase === "active" ? replay.cursor : null;
  const candles = useMemo(() => (replayCursor == null ? liveCandles : sliceReplayCandles(liveCandles, replayCursor)), [liveCandles, replayCursor]);
  const drawingCandlesRef = useRef<Candle[]>([]);
  drawingCandlesRef.current = candles;
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showFast, setShowFast] = useStoredFlag(studyDefinition("ema9").addedKey);
  const [showSlow, setShowSlow] = useStoredFlag(studyDefinition("ema21").addedKey);
  const [fastHidden, setFastHidden] = useStoredFlag(studyDefinition("ema9").hiddenKey);
  const [slowHidden, setSlowHidden] = useStoredFlag(studyDefinition("ema21").hiddenKey);
  const [cvdHidden, setCvdHidden] = useStoredFlag(studyDefinition("cvd").hiddenKey);
  const [oiHidden, setOiHidden] = useStoredFlag(studyDefinition("oi").hiddenKey);
  const [pineModel, setPineModel] = useState<PineRenderModel | null>(null);
  const [pineHidden, setPineHidden] = useState(false);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const layoutTree = useSyncExternalStore(subscribeWorkspaceLayout, readClientWorkspaceTree, readServerWorkspaceTree);
  const openPanelIds = collectPanelIds(layoutTree);
  const userFeatures = useSyncExternalStore(subscribeUserFeatures, readClientUserFeatures, (): UserFeatures => ({ gex: false, newsShortcut: true }));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mainGexWidth, setMainGexWidth] = useState(320);
  const gexMarket = marketCatalog.find((item) => item.symbol === symbol) ?? null;
  const gexSession = useGexSession(userFeatures.gex, symbol, usCash ? { kind: "tradfi", underlying: symbol, base: symbol } : gexMarket);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("gex") !== "1") return;
    commitUserFeatures({ ...readClientUserFeatures(), gex: true });
    params.delete("gex");
    const next = params.toString();
    window.history.replaceState(null, "", next ? `${window.location.pathname}?${next}` : window.location.pathname);
  }, []);
  const chartOpen = openPanelIds.includes("chart");
  const keyLevelsPanelOpen = openPanelIds.includes("key-levels");
  const largeOrdersPanelOpen = openPanelIds.includes("large-orders");
  const theme = useSyncExternalStore(subscribeTheme, currentDocumentTheme, (): ThemeName => "dark");
  const [activeTab, setActiveTab] = useState<"pine" | "console">("pine");
  const [advancedTab, setAdvancedTab] = useState<"derivatives" | "options" | "order-flow">("derivatives");
  const pine = usePineSource();
  const [consoleText, setConsoleText] = useState("Ready. Pine Script v5 subset loaded.");
  const [consoleKind, setConsoleKind] = useState<"normal" | "success" | "error">("normal");
  const [running, setRunning] = useState(false);
  const [derivatives, setDerivatives] = useState<Derivatives | null>(null);
  const [derivativesNotice, setDerivativesNotice] = useState<string | null>(null);
  const [cvd, setCvd] = useState<CvdSnapshot | null>(null);
  const [cvdError, setCvdError] = useState<string | null>(null);
  const [oiHistory, setOiHistory] = useState<OiHistorySnapshot | null>(null);
  const [oiHistoryNotice, setOiHistoryNotice] = useState<string | null>(null);
  const [chartVersion, setChartVersion] = useState(0);
  const showCvdPane = useSyncExternalStore(
    subscribePanePrefs,
    () => readClientPaneFlag(window.localStorage, CVD_PANE_STORAGE_KEY, false),
    () => false,
  );
  const showOiPane = useSyncExternalStore(
    subscribePanePrefs,
    () => readClientPaneFlag(window.localStorage, OI_PANE_STORAGE_KEY, false),
    () => false,
  );
  const setShowCvdPane = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    const current = readStoredFlag(window.localStorage, CVD_PANE_STORAGE_KEY, false);
    writeStoredFlag(window.localStorage, CVD_PANE_STORAGE_KEY, typeof next === "function" ? next(current) : next);
    notifyPanePrefs();
  }, []);
  const setShowOiPane = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    const current = readStoredFlag(window.localStorage, OI_PANE_STORAGE_KEY, false);
    writeStoredFlag(window.localStorage, OI_PANE_STORAGE_KEY, typeof next === "function" ? next(current) : next);
    notifyPanePrefs();
  }, []);
  const showLargeOrderSr = useSyncExternalStore(
    subscribePanePrefs,
    () => readClientPaneFlag(window.localStorage, LARGE_ORDER_SR_STORAGE_KEY, false),
    () => false,
  );
  const setShowLargeOrderSr = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    const current = readStoredFlag(window.localStorage, LARGE_ORDER_SR_STORAGE_KEY, false);
    writeStoredFlag(window.localStorage, LARGE_ORDER_SR_STORAGE_KEY, typeof next === "function" ? next(current) : next);
    notifyPanePrefs();
  }, []);
  const showLargeTrades = useSyncExternalStore(
    subscribePanePrefs,
    () => readClientPaneFlag(window.localStorage, LARGE_TRADES_STORAGE_KEY, false),
    () => false,
  );
  const setShowLargeTrades = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    const current = readStoredFlag(window.localStorage, LARGE_TRADES_STORAGE_KEY, false);
    writeStoredFlag(window.localStorage, LARGE_TRADES_STORAGE_KEY, typeof next === "function" ? next(current) : next);
    notifyPanePrefs();
  }, []);
  // TH-FEAT-12: does the server already have a snapshot for this symbol? Drives the default-on flame.
  const [liqProbe, setLiqProbe] = useState<{ symbol: string; has: boolean } | null>(null);
  useEffect(() => {
    if (usCash || !chartSupportsLiqSample(symbol)) return;
    let active = true;
    fetch(`/api/liq-heatmap?symbol=${encodeURIComponent(compactSymbol(symbol))}&probe=1`)
      // probe=1 answers 204 (not 404) when no snapshot exists, so an unrefreshed symbol does not log a console error.
      .then((response) => { if (active) setLiqProbe({ symbol, has: response.status === 200 }); })
      .catch(() => {});
    return () => { active = false; };
  }, [symbol, usCash]);
  const showLiqHeatmap = useSyncExternalStore(
    subscribePanePrefs,
    // ZEC/PYTH open with the overlay on; an explicitly saved choice (either way) always wins.
    () => readClientPaneFlag(window.localStorage, LIQ_HEATMAP_STORAGE_KEY, liqHeatmapDefaultOn(symbol, liqProbe?.symbol === symbol ? liqProbe.has : null)),
    () => false,
  );
  const setShowLiqHeatmap = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    const current = readStoredFlag(window.localStorage, LIQ_HEATMAP_STORAGE_KEY, liqHeatmapDefaultOn(symbol, liqProbe?.symbol === symbol ? liqProbe.has : null));
    writeStoredFlag(window.localStorage, LIQ_HEATMAP_STORAGE_KEY, typeof next === "function" ? next(current) : next);
    notifyPanePrefs();
  }, [liqProbe, symbol]);
  const showKeyLevels = useSyncExternalStore(
    subscribePanePrefs,
    () => readClientPaneFlag(window.localStorage, KEY_LEVELS_STORAGE_KEY, false),
    () => false,
  );
  const setShowKeyLevels = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    const current = readStoredFlag(window.localStorage, KEY_LEVELS_STORAGE_KEY, false);
    writeStoredFlag(window.localStorage, KEY_LEVELS_STORAGE_KEY, typeof next === "function" ? next(current) : next);
    notifyPanePrefs();
  }, []);
  const [keyLevels, setKeyLevels] = useState<KeyLevelsSnapshot | null>(null);
  const [liqModel, setLiqModel] = useState<(LiqHeatmapChartModel & { symbol: string }) | null>(null);
  const [liqRefreshing, setLiqRefreshing] = useState<string | null>(null);
  const [liqCooldown, setLiqCooldown] = useState<{ symbol: string; until: number } | null>(null);
  const [liqClock, setLiqClock] = useState(0);
  const [liqToast, setLiqToast] = useState<string | null>(null);
  const [liqEmpty, setLiqEmpty] = useState<{ symbol: string; label: string } | null>(null);
  const liqDecimalsRef = useRef<number | null>(null);
  const [replayLiq, setReplayLiq] = useState<{ key: string; model: LiqHeatmapChartModel } | null>(null);
  const replayLiqKey = replayCursor == null ? null : `${symbol}:${interval}:${replayCursor}`;
  const liveLiq = showLiqHeatmap && liqModel && liqSymbolsMatch(liqModel.symbol, symbol) ? liqModel : null;
  // Replay: zones computed as of the replay candle (kept from the previous step until the new one arrives).
  const liqForChart = replayCursor == null ? liveLiq : showLiqHeatmap ? replayLiq?.model ?? null : null;
  const liqZones = useMemo(() => liqForChart?.zones ?? [], [liqForChart]);
  // Single high/extreme buckets keep the band rendering; buckets merged into a zone are drawn only as the zone box.
  const liqBands = useMemo(() => bandsOutsideZones(liqForChart?.bands ?? [], liqZones), [liqForChart, liqZones]);
  const liqNotice = liqForChart?.notice ?? null;
  liqDecimalsRef.current = liqForChart?.priceDecimals ?? null;
  const liqUpdatedLabel = formatLiqUpdatedAt(liqForChart?.asOf ?? null);
  const liqVenuesFailed = liqForChart?.venuesFailed ?? [];
  const liqCooldownSec = liqCooldown && liqCooldown.symbol === symbol ? Math.max(0, Math.ceil((liqCooldown.until - liqClock) / 1000)) : 0;
  const liqRefreshState: "idle" | "loading" | "cooldown" | "unsupported" = !chartSupportsLiqSample(symbol)
    ? "unsupported"
    : liqRefreshing === symbol ? "loading" : liqCooldownSec > 0 ? "cooldown" : "idle";
  // Countdown display only (1 s tick while a cooldown is active); recomputation happens only on click.
  useEffect(() => {
    if (!liqCooldown) return;
    const tick = () => {
      const now = Date.now();
      setLiqClock(now);
      if (now >= liqCooldown.until) setLiqCooldown(null);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [liqCooldown]);
  useEffect(() => {
    if (!liqToast) return;
    const id = window.setTimeout(() => setLiqToast(null), 6000);
    return () => window.clearTimeout(id);
  }, [liqToast]);
  useEffect(() => {
    if (!liqEmpty) return;
    const id = window.setTimeout(() => setLiqEmpty(null), LIQ_REFRESH_EMPTY_MS);
    return () => window.clearTimeout(id);
  }, [liqEmpty]);
  const refreshLiqZones = useCallback(() => {
    const target = symbol;
    if (!chartSupportsLiqSample(target) || liqRefreshing) return;
    setLiqRefreshing(target);
    setLiqToast(null);
    setLiqEmpty(null);
    if (!showLiqHeatmap) setShowLiqHeatmap(true);
    requestLiqRefresh(target, fetch)
      .then((result) => {
        if (result.ok) {
          setLiqModel({ symbol: target, ...result.model });
          const empty = liqRefreshEmptyNotice(result.model);
          if (empty) setLiqEmpty({ symbol: target, label: empty });
          setLiqProbe({ symbol: target, has: true });
          setLiqCooldown({ symbol: target, until: Date.now() + result.cooldownSec * 1000 });
        } else {
          setLiqToast(result.error);
          if (result.retryAfterSec) setLiqCooldown({ symbol: target, until: Date.now() + result.retryAfterSec * 1000 });
        }
      })
      .finally(() => setLiqRefreshing(null));
  }, [liqRefreshing, setShowLiqHeatmap, showLiqHeatmap, symbol]);
  liqBandsRef.current = liqBands;
  const [largeOrderWalls, setLargeOrderWalls] = useState<TrackedWall[]>([]);
  const [largeOrderNotice, setLargeOrderNotice] = useState<string | null>(null);
  // TH-FEAT-14: history of polled prints >= EXECUTED_TRADES_FLOOR_USD (per venue+symbol); dots and the Top 10 read it.
  const [tradeHistory, setTradeHistory] = useState<{ key: string; trades: VenueTrade[] }>({ key: "", trades: [] });
  const [visibleTimeRange, setVisibleTimeRange] = useState<{ from: number; to: number } | null>(null);
  const [largeTradeNotice, setLargeTradeNotice] = useState<string | null>(null);
  const [wallClock, setWallClock] = useState(() => Date.now());
  const minNotional = useSyncExternalStore(subscribePanePrefs, readLiveMinNotional, () => DEFAULT_MIN_WALL_NOTIONAL_USD);
  const wallRange = useSyncExternalStore(subscribePanePrefs, readLiveWallRange, () => BOOK_WALL_RANGE);
  const [visiblePriceSpan, setVisiblePriceSpan] = useState<PriceSpan | null>(null);
  const [chartVenue, setChartVenue] = useState<MarketVenue>("bybit");
  const [activeVenue, setActiveVenue] = useState<MarketVenue>("bybit");
  const [historyRetry, setHistoryRetry] = useState(0);
  const historyAttemptRef = useRef(0);
  const largeTrades = useMemo(() => (tradeHistory.key === `${activeVenue}:${symbol}` ? tradeHistory.trades : []), [activeVenue, symbol, tradeHistory]);
  const barCount = useSyncExternalStore(subscribeBarCountPref, readBarCountPref, () => DEFAULT_CHART_BARS);
  const [olderLoading, setOlderLoading] = useState(false);
  // Lazy-load bookkeeping: which feed the loaded candles belong to, and whether it has older bars.
  const historyFeedRef = useRef<{ token: number; venue: MarketVenue; symbol: string; interval: Interval; exhausted: boolean; loading: boolean } | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const feedTokenRef = useRef(0);
  const [marketStatus, setMarketStatus] = useState<MarketFeedStatus>({ phase: "loading", notice: null, error: null });
  const [derivativesExchange, setDerivativesExchange] = useState<MarketVenue>("bybit");
  const [showAlertForm, setShowAlertForm] = useState(false);
  const alertFeed = useAlertFeed();
  // TH-FEAT-16: one server-side zone alert group per symbol + venue.
  const refreshAlerts = alertFeed.refresh;
  const zoneAlertsOn = alertFeed.zoneGroups.some((g) => g.symbol === symbol && g.venue === chartVenue);
  const [zoneAlertBusy, setZoneAlertBusy] = useState(false);
  const [zoneAlertError, setZoneAlertError] = useState<string | null>(null);
  const toggleZoneAlerts = useCallback(async () => {
    setZoneAlertBusy(true);
    try {
      await alertsApi.zones(zoneAlertsOn ? "disable" : "enable", symbol, chartVenue);
      setZoneAlertError(null);
      await refreshAlerts();
    } catch (error) {
      setZoneAlertError(error instanceof Error ? error.message : "Zone alerts unavailable");
    } finally {
      setZoneAlertBusy(false);
    }
  }, [refreshAlerts, chartVenue, symbol, zoneAlertsOn]);
  const [pinePlots, setPinePlots] = useState<PinePlot[]>([]);
  const [consoleHeight, setConsoleHeight] = useState(82);
  const [pineApplied, setPineApplied] = useState(false);
  const [dataMenuOpen, setDataMenuOpen] = useState(false);
  const [activeDrawingTool, setActiveDrawingTool] = useState<DrawingTool>("select");
  const favorites = useSyncExternalStore(subscribeDrawingFavorites, readClientDrawingFavorites, () => EMPTY_DRAWING_FAVORITES);
  const [drawingModes, setDrawingModes] = useState<DrawingModes>(initialDrawingModes);
  const drawingModesRef = useRef(drawingModes);
  drawingModesRef.current = drawingModes;
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const replaceDrawingsRef = useRef<(next: Drawing[], kind: DrawingChangeKind) => void>(() => {});
  const [drawingSession, setDrawingSession] = useState<DrawingSession>(initialDrawingSession);
  const [textAnchor, setTextAnchor] = useState<DrawingPoint | null>(null);
  const [textInputPosition, setTextInputPosition] = useState<{ x: number; y: number } | null>(null);
  const [drawingText, setDrawingText] = useState("");

  const clearDrawingTextEntry = useCallback(() => {
    setTextAnchor(null);
    setTextInputPosition(null);
    setDrawingText("");
  }, []);

  const applyDrawingTool = useCallback((tool: DrawingTool) => {
    activeDrawingToolRef.current = tool;
    setActiveDrawingTool(tool);
  }, []);

  const changeDrawingToolFromToolbar = useCallback((tool: DrawingTool) => {
    const controller = drawingControllerRef.current;
    if (controller) controller.changeTool(tool);
    else {
      clearDrawingTextEntry();
      applyDrawingTool(tool);
    }
  }, [applyDrawingTool, clearDrawingTextEntry]);

  const toggleFavorite = useCallback((tool: DrawingTool) => {
    const next = toggleDrawingFavorite(readClientDrawingFavorites(), tool);
    if (next.blocked) return true;
    writeDrawingFavorites(window.localStorage, next.favorites);
    notifyDrawingFavorites();
    return false;
  }, []);

  const toggleDrawingModeFlag = useCallback((key: DrawingModeKey) => {
    setDrawingModes((current) => toggleDrawingMode(current, key));
  }, []);

  const zoomChart = useCallback((direction: "in" | "out") => {
    applyBarSpacingZoom(chartRef.current, direction);
  }, []);

  useEffect(() => {
    drawingPrimitiveRef.current?.setHidden(drawingModes.hidden);
  }, [chartVersion, drawingModes.hidden]);

  useEffect(() => {
    const palette = chartPalette(theme);
    chartRef.current?.applyOptions(chartThemeOptions(theme));
    candleSeriesRef.current?.applyOptions(candleThemeOptions(theme));
    fastSeriesRef.current?.applyOptions({ color: palette.ema9 });
    slowSeriesRef.current?.applyOptions({ color: palette.ema21 });
  }, [chartVersion, theme]);

  useEffect(() => {
    oiSeriesRef.current?.applyOptions({ color: chartPalette(theme).oi });
  }, [chartVersion, showOiPane, theme]);

  const last = candles.at(-1);
  // TH-BUG-04: precision from the instrument tick size (exchange info), falling back to the candles' decimals.
  const [instrumentTick, setInstrumentTick] = useState<{ key: string; tick: number | null } | null>(null);
  const tickKey = `${activeVenue}:${symbol}`;
  const inferredTick = useMemo(() => inferTickFromCandles(candles), [candles]);
  const effectiveTick = (instrumentTick?.key === tickKey ? instrumentTick.tick : null) ?? inferredTick;
  const pricePrecision = effectiveTick != null ? precisionFromTick(effectiveTick) : null;
  if (pricePrecision != null) liqDecimalsRef.current = pricePrecision; // liq/wall box labels follow the axis
  const fmtPrice = useCallback((value: number | null) => formatPriceWithPrecision(value, pricePrecision), [pricePrecision]);
  // TradingView legend semantics: change of the last bar vs the previous close. Measuring from the first
  // loaded bar would make the number depend on how much history (300 vs 5000 bars) happens to be loaded.
  const previous = candles.at(-2);
  const change = last && previous && previous.close ? ((last.close - previous.close) / previous.close) * 100 : 0;
  const cvdModel = useMemo(() => cvdPaneModel(cvd), [cvd]);
  const oiModel = useMemo(() => oiPaneModel({
    history: oiHistory,
    liveValue: derivatives?.openInterestValue ?? (oiHistory?.unit === "usd" ? null : derivatives?.openInterestAmount) ?? null,
    liveAmount: derivatives?.openInterestAmount ?? null,
    liveTime: last ? Number(last.time) : (derivatives ? toBarTimeSeconds(derivatives.updatedAt, interval) : null),
  }), [derivatives, interval, last, oiHistory]);
  const lineCount = useMemo(() => pine.split("\n").map((_, i) => i + 1).join("\n"), [pine]);
  const recentMarkets = useMemo(
    () => recentSymbols.map((recent) => {
      if (recent.startsWith("YAHOO:")) {
        const ticker = recent.slice(6);
        return { symbol: ticker, base: ticker, quote: "USD", venue: "yahoo" as const, kind: "us-equity", name: ticker };
      }
      return resolveRecentMarket(recent, marketCatalog) as MarketOption;
    }),
    [marketCatalog, recentSymbols],
  );
  const visibleConsoleHeight = Math.min(consoleHeight, Math.max(20, (editorBodyRef.current?.clientHeight ?? 245) - COLLAPSED_PANEL_HEIGHT - 43));
  const drawingCursorClass = activeDrawingTool === "select"
    ? "drawing-cursor-select"
    : activeDrawingTool === "crosshair" ? "drawing-cursor-crosshair" : "drawing-cursor-placement";

  const openPineEditorTab = () => {
    savePineSource(pine);
    window.open("/pine-editor", "_blank", "noopener,noreferrer");
  };

  const beginMarketLoad = () => {
    setLoading(true);
    setMarketStatus({ phase: "loading", notice: null, error: null });
    setConnected(false);
  };

  const closeSymbolSearch = () => {
    setSourcesSheetOpen(false);
    setSymbolSearchOpen(false);
  };

  const selectMarket = (market: MarketOption) => {
    beginMarketLoad();
    if (market.venue !== "yahoo") setChartVenue(market.venue);
    setSymbol(market.symbol);
    closeSymbolSearch();
    setRecentSymbols((current) => {
      const next = nextRecentSymbols(current, market.venue === "yahoo" ? `YAHOO:${market.symbol}` : formatMarketId(market.venue, market.symbol));
      try {
        window.localStorage.setItem("pilab-recent-symbols", JSON.stringify(next));
      } catch {
        // Recent symbols remain available in React state for this session.
      }
      return next;
    });
  };

  useEffect(() => {
    let active = true;
    loadAllMarketCatalogs()
      .then((markets) => {
        if (active && markets.length) setMarketCatalog(markets as MarketOption[]);
      })
      .catch(() => { /* The fallback catalog remains usable offline. */ });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!chartHost.current) return;
    const chart = createChart(chartHost.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0B0E11" },
        textColor: "#848E9C",
        fontFamily: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace',
        fontSize: 10,
        panes: { separatorColor: "rgba(255,255,255,0.06)", separatorHoverColor: "rgba(255,255,255,0.12)", enableResize: true },
      },
      grid: { vertLines: { color: "rgba(255,255,255,0.035)" }, horzLines: { color: "rgba(255,255,255,0.035)" } },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.06)", scaleMargins: { top: 0.09, bottom: 0.18 } },
      timeScale: { borderColor: "rgba(255,255,255,0.06)", timeVisible: true, secondsVisible: false, rightOffset: LIQ_ZONE_RIGHT_OFFSET_BARS, barSpacing: 7, minBarSpacing: 0.1 },
      // Free crosshair: the horizontal line follows the mouse instead of magnet-snapping to OHLC. Measuring uses raw pointer prices.
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "rgba(255,255,255,0.18)", width: 1, labelBackgroundColor: "#12161C" }, horzLine: { color: "rgba(255,255,255,0.18)", width: 1, labelBackgroundColor: "#12161C" } },
      handleScale: true, handleScroll: true,
    });
    // Apply the saved theme synchronously so a light reload never paints a dark chart frame.
    const initialTheme = currentDocumentTheme();
    chart.applyOptions(chartThemeOptions(initialTheme));
    const candleSeries = chart.addSeries(CandlestickSeries, { ...candleThemeOptions(initialTheme), borderVisible: false });
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    volumeSeriesRef.current = volumeSeries;
    const drawingPrimitive = new DrawingPrimitive();
    const largeOrderPrimitive = new LargeOrderSrPrimitive();
    const largeTradePrimitive = new LargeTradeMarkersPrimitive();
    const liqHeatmapPrimitive = new LiqHeatmapPrimitive();
    const drawingStorage = drawingStorageRef.current ?? createDrawingStorage();
    drawingStorageRef.current = drawingStorage;
    const drawingSaveScheduler = new DrawingSaveScheduler(drawingStorage);
    candleSeries.attachPrimitive(drawingPrimitive);
    candleSeries.attachPrimitive(largeOrderPrimitive);
    candleSeries.attachPrimitive(largeTradePrimitive);
    candleSeries.attachPrimitive(liqHeatmapPrimitive);
    const replaceDrawings = (next: Drawing[], kind: DrawingChangeKind) => {
      drawingsRef.current = next;
      // Preview and drag paints stay on the primitive. React state updates only when the gesture commits,
      // so a rubber-band mousemove does not re-render the workspace.
      if (kind !== "commit") return;
      setDrawings(next);
      const market = drawingMarketRef.current;
      drawingSaveScheduler.schedule(market.venue, market.symbol, next);
    };
    replaceDrawingsRef.current = replaceDrawings;
    const drawingController = new DrawingController({
      chart,
      series: candleSeries,
      getDrawings: () => drawingsRef.current,
      replaceDrawings,
      getTool: () => activeDrawingToolRef.current,
      setTool: applyDrawingTool,
      setSession: setDrawingSession,
      onCancel: clearDrawingTextEntry,
      getModes: () => drawingModesRef.current,
      getCandles: () => drawingCandlesRef.current.flatMap((candle) => {
        const time = Number(candle.time);
        if (!Number.isFinite(time)) return [];
        return [{ time, open: candle.open, high: candle.high, low: candle.low, close: candle.close }];
      }),
      setHovered: (id) => drawingPrimitive.setHovered(id),
      requestRender: () => {
        drawingPrimitive.setMarket(drawingCandlesRef.current.flatMap((candle) => {
          const time = Number(candle.time);
          return Number.isFinite(time) ? [{ time, close: candle.close }] : [];
        }));
        drawingPrimitive.setState(drawingsRef.current, drawingController.getSession(), candleTimesRef.current);
      },
      requestText: (point) => {
        const x = chart.timeScale().timeToCoordinate(point.time);
        const y = candleSeries.priceToCoordinate(point.price);
        setTextAnchor(point);
        setTextInputPosition(x == null || y == null ? null : { x, y });
        setDrawingText("");
      },
      hitTest: (point) => drawingPrimitive.hitTestDrawing(point),
    });
    const fastSeries = chart.addSeries(LineSeries, { color: "#62d6e8", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    const slowSeries = chart.addSeries(LineSeries, { color: "#f2c66d", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    chartRef.current = chart; candleSeriesRef.current = candleSeries; volumeSeriesRef.current = volumeSeries; fastSeriesRef.current = fastSeries; slowSeriesRef.current = slowSeries;
    cvdSeriesRef.current = null; oiSeriesRef.current = null;
    drawingPrimitiveRef.current = drawingPrimitive;
    largeOrderPrimitiveRef.current = largeOrderPrimitive;
    largeTradePrimitiveRef.current = largeTradePrimitive;
    liqHeatmapPrimitiveRef.current = liqHeatmapPrimitive;
    drawingControllerRef.current = drawingController;
    drawingSaveSchedulerRef.current = drawingSaveScheduler;
    const detachPriceAxis = chartHost.current ? attachPriceAxisGestures(chartHost.current, chart) : () => {};
    drawingController.attach(chartHost.current);
    drawingPrimitive.setState(drawingsRef.current, drawingController.getSession(), candleTimesRef.current);
    const publishRange = () => {
      const range = chart.timeScale().getVisibleLogicalRange();
      if (!range || !chartHost.current) return;
      if (!restoringChartRangeRef.current) chartRangeRef.current = { from: range.from, to: range.to };
      chartHost.current.dataset.logicalFrom = range.from.toFixed(3);
      chartHost.current.dataset.logicalTo = range.to.toFixed(3);
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(publishRange);
    publishRange();
    setChartVersion((value) => value + 1);
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(publishRange);
      detachPriceAxis();
      drawingSaveScheduler.flush();
      drawingController.detach();
      candleSeries.detachPrimitive(liqHeatmapPrimitive);
      candleSeries.detachPrimitive(largeTradePrimitive);
      candleSeries.detachPrimitive(largeOrderPrimitive);
      candleSeries.detachPrimitive(drawingPrimitive);
      if (drawingControllerRef.current === drawingController) drawingControllerRef.current = null;
      if (drawingPrimitiveRef.current === drawingPrimitive) drawingPrimitiveRef.current = null;
      if (largeOrderPrimitiveRef.current === largeOrderPrimitive) largeOrderPrimitiveRef.current = null;
      if (largeTradePrimitiveRef.current === largeTradePrimitive) largeTradePrimitiveRef.current = null;
      if (liqHeatmapPrimitiveRef.current === liqHeatmapPrimitive) liqHeatmapPrimitiveRef.current = null;
      if (drawingSaveSchedulerRef.current === drawingSaveScheduler) drawingSaveSchedulerRef.current = null;
      chart.remove();
      chartRef.current = null; candleSeriesRef.current = null; volumeSeriesRef.current = null; gexPriceLinesRef.current = []; fastSeriesRef.current = null; slowSeriesRef.current = null;
      cvdSeriesRef.current = null; oiSeriesRef.current = null;
    };
  }, [applyDrawingTool, chartOpen, clearDrawingTextEntry]);

  useEffect(() => {
    candleSeriesRef.current?.setData(candles);
    volumeSeriesRef.current?.setData(candles.map((candle) => ({
      time: candle.time,
      value: candle.volume ?? 0,
      color: candle.close >= candle.open ? "rgba(14,203,129,0.32)" : "rgba(246,70,93,0.32)",
    })));
    fastSeriesRef.current?.setData(showFast ? calculateEma(candles, 9) : []);
    slowSeriesRef.current?.setData(showSlow ? calculateEma(candles, 21) : []);
    const candleTimes = candles.map((candle) => Number(candle.time)).filter(Number.isFinite).sort((a, b) => a - b);
    candleTimesRef.current = candleTimes;
    drawingControllerRef.current?.setCandleTimes(candleTimes);
    drawingPrimitiveRef.current?.setState(
      drawingsRef.current,
      drawingControllerRef.current?.getSession() ?? initialDrawingSession,
      candleTimes,
    );
  }, [candles, showFast, showSlow]);

  useEffect(() => {
    fastSeriesRef.current?.applyOptions({ visible: !fastHidden });
    slowSeriesRef.current?.applyOptions({ visible: !slowHidden });
  }, [chartVersion, fastHidden, slowHidden]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    for (const line of gexPriceLinesRef.current) {
      try { series.removePriceLine(line); } catch { /* Chart teardown already dropped the line. */ }
    }
    gexPriceLinesRef.current = [];
    const bucket = userFeatures.gex ? gexSession.bucket : null;
    if (!bucket) return;
    const add = (price: number | null, color: string, title: string, dashed: boolean) => {
      if (price == null || !(price > 0)) return;
      gexPriceLinesRef.current.push(series.createPriceLine({
        price,
        color,
        lineWidth: 1,
        lineStyle: dashed ? LineStyle.Dashed : LineStyle.Dotted,
        axisLabelVisible: false,
        title,
      }));
    };
    add(bucket.spot, "#848E9C", `Spot ${bucket.spot.toFixed(2)}`, false);
    add(bucket.callWall, "#0ECB81", bucket.callWall != null ? `Call Wall ${bucket.callWall}` : "Call Wall", true);
    add(bucket.putWall, "#F6465D", bucket.putWall != null ? `Put Wall ${bucket.putWall}` : "Put Wall", true);
    add(bucket.gammaFlip, "#848E9C", bucket.gammaFlip != null ? `Gamma Flip ${bucket.gammaFlip.toFixed(2)}` : "Gamma Flip", true);
    add(bucket.pinStrike, "#5E6673", bucket.pinStrike != null ? `Max Pin ${bucket.pinStrike}` : "Max Pin", true);
  }, [chartVersion, gexSession.bucket, userFeatures.gex]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (cvdSeriesRef.current) {
      try { chart.removeSeries(cvdSeriesRef.current); } catch { /* Chart teardown already dropped the series. */ }
      cvdSeriesRef.current = null;
    }
    if (oiSeriesRef.current) {
      try { chart.removeSeries(oiSeriesRef.current); } catch { /* Chart teardown already dropped the series. */ }
      oiSeriesRef.current = null;
    }
    const stack = indicatorPaneStack({ cvd: showCvdPane, oi: showOiPane });
    if (showCvdPane) {
      const series = chart.addSeries(BaselineSeries, CVD_SERIES_OPTIONS, indicatorPaneIndex("cvd", stack));
      series.createPriceLine({ price: 0, color: "#344154", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false });
      cvdSeriesRef.current = series;
    }
    if (showOiPane) {
      oiSeriesRef.current = chart.addSeries(LineSeries, OI_SERIES_OPTIONS, indicatorPaneIndex("oi", stack));
    }
    applyIndicatorPaneStretch(chart.panes());
  }, [chartVersion, showCvdPane, showOiPane]);

  useEffect(() => {
    cvdSeriesRef.current?.applyOptions({ visible: !cvdHidden });
    oiSeriesRef.current?.applyOptions({ visible: !oiHidden });
  }, [chartVersion, cvdHidden, oiHidden, showCvdPane, showOiPane]);

  // Pine output: overlay=false plots get their own study pane below CVD/OI;
  // force_overlay plots, shapes, bgcolor and boxes are drawn on the price pane.
  // Runs after the CVD/OI pane effect so the study pane always sits last.
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;
    const clear = () => {
      for (const markers of pineMarkersRef.current) { try { markers.detach(); } catch { /* chart already torn down */ } }
      pineMarkersRef.current = [];
      for (const overlay of pineOverlaysRef.current) { try { overlay.series.detachPrimitive(overlay.primitive); } catch { /* chart already torn down */ } }
      pineOverlaysRef.current = [];
      for (const series of pineSeriesRef.current) { try { chart.removeSeries(series); } catch { /* chart already torn down */ } }
      pineSeriesRef.current = [];
    };
    clear();
    if (!pineModel) {
      applyIndicatorPaneStretch(chart.panes());
      return clear;
    }
    const studyPane = 1 + indicatorPaneStack({ cvd: showCvdPane, oi: showOiPane }).length;
    let firstStudySeries: ISeriesApi<SeriesType> | null = null;
    for (const model of pineModel.series) {
      const paneIndex = model.pane === "price" ? 0 : studyPane;
      const data = model.points.map((point) => (point.value == null
        ? { time: point.time as UTCTimestamp }
        : { time: point.time as UTCTimestamp, value: point.value, ...(point.color ? { color: point.color } : {}) }));
      const series: ISeriesApi<SeriesType> = model.kind === "histogram"
        ? chart.addSeries(HistogramSeries, { color: model.color, priceLineVisible: false, lastValueVisible: true, visible: !pineHidden, priceFormat: { type: "volume" } }, paneIndex)
        : chart.addSeries(LineSeries, { color: model.color, lineWidth: model.lineWidth as 1 | 2 | 3 | 4, lineType: model.stepped ? LineType.WithSteps : LineType.Simple, priceLineVisible: false, lastValueVisible: model.pane !== "price", visible: !pineHidden }, paneIndex);
      series.setData(data);
      pineSeriesRef.current.push(series);
      if (model.pane === "study" && !firstStudySeries) firstStudySeries = series;
    }
    if (!pineHidden) {
      const priceMarkers = pineModel.markers.filter((marker) => marker.pane === "price");
      if (priceMarkers.length) pineMarkersRef.current.push(createSeriesMarkers(candleSeries, toChartMarkers(priceMarkers)));
      const studyMarkers = pineModel.markers.filter((marker) => marker.pane === "study");
      if (studyMarkers.length && firstStudySeries) pineMarkersRef.current.push(createSeriesMarkers(firstStudySeries, toChartMarkers(studyMarkers)));
      const attachOverlay = (series: ISeriesApi<SeriesType> | null, pane: "price" | "study") => {
        if (!series) return;
        const backgrounds = pineModel.backgrounds.filter((bg) => bg.pane === pane);
        const boxes = pineModel.boxes.filter((box) => box.pane === pane);
        if (!backgrounds.length && !boxes.length) return;
        const primitive = new PineOverlayPrimitive();
        series.attachPrimitive(primitive);
        primitive.setData(backgrounds, boxes);
        pineOverlaysRef.current.push({ series, primitive });
      };
      attachOverlay(candleSeries, "price");
      attachOverlay(firstStudySeries, "study");
    }
    applyIndicatorPaneStretch(chart.panes());
    return clear;
  }, [chartVersion, pineHidden, pineModel, showCvdPane, showOiPane]);

  useEffect(() => {
    if (!showCvdPane) return;
    cvdSeriesRef.current?.setData(cvdModel.points.map((point) => ({ time: point.time as UTCTimestamp, value: point.value })));
  }, [chartVersion, cvdModel, showCvdPane]);

  useEffect(() => {
    if (!showOiPane) return;
    oiSeriesRef.current?.setData(oiModel.points.map((point) => ({ time: point.time as UTCTimestamp, value: point.value })));
  }, [chartVersion, oiModel, showOiPane]);

  const wallAnchorTime = candles.at(-1)?.time ?? null;
  const displayedWalls = useMemo(
    () => filterWallsForRange(largeOrderWalls, wallRange.mode, {
      visible: visiblePriceSpan,
      customLow: wallRange.low,
      customHigh: wallRange.high,
    }),
    [largeOrderWalls, visiblePriceSpan, wallRange],
  );

  const applyMinNotional = useCallback((value: number) => {
    writeStoredMinNotional(window.localStorage, clampMinNotional(value));
    notifyPanePrefs();
  }, []);

  const applyWallRange = useCallback((next: WallRangeSettings) => {
    writeStoredWallRange(window.localStorage, next);
    notifyPanePrefs();
  }, []);

  useEffect(() => {
    // TH-FEAT-13: walls render as merged zone boxes anchored at the latest candle.
    largeOrderPrimitiveRef.current?.setWalls(showLargeOrderSr ? displayedWalls : [], wallAnchorTime);
  }, [chartVersion, displayedWalls, showLargeOrderSr, wallAnchorTime]);

  useEffect(() => {
    const chart = chartRef.current;
    const tip = wallTipRef.current;
    if (!chart || !tip || !showLargeOrderSr) {
      if (tip) tip.hidden = true;
      return;
    }
    const onMove = (param: MouseEventParams<Time>) => {
      const node = wallTipRef.current;
      if (!node) return;
      const point = param.point;
      const zone = point ? largeOrderPrimitiveRef.current?.zoneAt(point.x, point.y) ?? null : null;
      if (!point || !zone) {
        node.hidden = true;
        return;
      }
      node.hidden = false;
      node.dataset.side = zone.side;
      node.textContent = formatWallZoneTooltip(zone, liqDecimalsRef.current);
      const width = chartHost.current?.clientWidth ?? 0;
      node.style.left = `${Math.min(point.x + 12, Math.max(8, width - 360))}px`;
      node.style.top = `${Math.max(8, point.y + 14)}px`;
    };
    chart.subscribeCrosshairMove(onMove);
    return () => {
      chart.unsubscribeCrosshairMove(onMove);
      tip.hidden = true;
    };
  }, [chartVersion, showLargeOrderSr]);

  useEffect(() => {
    largeTradePrimitiveRef.current?.setTrades(showLargeTrades ? largeTrades : [], interval);
  }, [chartVersion, interval, largeTrades, showLargeTrades]);

  useEffect(() => {
    liqHeatmapPrimitiveRef.current?.setBands(showLiqHeatmap ? liqBands : []);
  }, [chartVersion, liqBands, showLiqHeatmap]);

  // TH-FEAT-11: boxes start at the candle containing the snapshot's asOf (recomputed on refresh and interval switch).
  const liqAsOf = liqForChart?.asOf ?? null;
  const liqAnchorTime = useMemo(() => liqZoneAnchorTime(candles.map((candle) => Number(candle.time)), liqAsOf), [candles, liqAsOf]);
  const liqComputedLabel = formatLiqComputedAt(liqAsOf);
  // TH-BUG-03: overlay toggles (walls / executed prints / liq flame) must never move the view. The right-side room for
  // zone/wall boxes is reserved once, as a constant rightOffset at chart creation, instead of being toggled per overlay
  // (that toggle used to re-apply rightOffset and setVisibleLogicalRange, snapping the chart on every click).
  useEffect(() => {
    liqHeatmapPrimitiveRef.current?.setZones(showLiqHeatmap ? liqZones : [], liqAnchorTime as Time | null, liqComputedLabel);
  }, [chartVersion, liqAnchorTime, liqComputedLabel, liqZones, showLiqHeatmap]);

  useEffect(() => {
    if (!showLiqHeatmap || usCash) return;
    let active = true;
    const sample = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("liqSample") === "1";
    let lastAsOf: string | null | undefined;
    const load = (initial: boolean) => loadLiqHeatmapBands(symbol, fetch, { sample })
      .then((result) => {
        if (!active) return;
        // TH-BUG-06: polls only swap in a snapshot whose asOf moved (server auto-refresh); errors keep the last good one.
        const asOf = result.asOf ?? null;
        if (!initial && (result.notice || asOf === lastAsOf)) return;
        lastAsOf = asOf;
        setLiqModel({ symbol, ...result });
      })
      .catch(() => {
        if (!active || !initial) return;
        setLiqModel({ symbol, bands: [], zones: [], notice: LIQ_HEATMAP_UNAVAILABLE });
      });
    void load(true);
    const timer = window.setInterval(() => void load(false), LIQ_HEATMAP_POLL_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [showLiqHeatmap, symbol, usCash]);

  useEffect(() => {
    if (usCash || (!showKeyLevels && !keyLevelsPanelOpen)) return;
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
  }, [keyLevelsPanelOpen, showKeyLevels, symbol, usCash]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const tip = liqTipRef.current;
    if (!chart || !series || !tip || !showLiqHeatmap) {
      if (tip) tip.hidden = true;
      return;
    }
    const onMove = (param: MouseEventParams<Time>) => {
      const node = liqTipRef.current;
      if (!node) return;
      const point = param.point;
      if (!point || (param.paneIndex != null && param.paneIndex !== 0)) {
        node.hidden = true;
        return;
      }
      const price = series.coordinateToPrice(point.y);
      const zone = liqHeatmapPrimitiveRef.current?.zoneAt(point.x, price) ?? null;
      const band = zone || price == null ? null : findLiqBandAtPrice(liqBandsRef.current, price);
      if (!zone && !band) {
        node.hidden = true;
        return;
      }
      const host = chartHost.current;
      const width = host?.clientWidth ?? 0;
      const height = host?.clientHeight ?? 0;
      node.hidden = false;
      if (zone) {
        node.dataset.side = zone.role === "support" ? "short" : "long";
        node.dataset.zone = zone.role;
        node.textContent = formatLiqZoneTooltip(zone, liqDecimalsRef.current);
      } else if (band) {
        node.dataset.side = band.side;
        delete node.dataset.zone;
        node.textContent = formatLiqBandTooltip(band, liqDecimalsRef.current);
      }
      node.style.left = `${Math.min(point.x + 12, Math.max(8, width - 240))}px`;
      node.style.top = `${Math.min(point.y + 14, Math.max(8, height - 32))}px`;
    };
    chart.subscribeCrosshairMove(onMove);
    return () => {
      chart.unsubscribeCrosshairMove(onMove);
      tip.hidden = true;
    };
  }, [chartVersion, showLiqHeatmap, liqBands, liqZones]);

  useEffect(() => {
    if (!showLargeOrderSr && !largeOrdersPanelOpen) return;
    const timer = window.setInterval(() => setWallClock(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [largeOrdersPanelOpen, showLargeOrderSr]);

  useEffect(() => {
    if (!showLargeOrderSr || wallRange.mode !== "visible") return;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series) return;
    const read = () => {
      const next = priceSpanFromVisibleRange(series.priceScale().getVisibleRange());
      setVisiblePriceSpan((current) => {
        if (!current && !next) return current;
        if (current && next && current.low === next.low && current.high === next.high) return current;
        return next;
      });
    };
    const scheduleRead = () => { requestAnimationFrame(() => requestAnimationFrame(read)); };
    read();
    chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleRead);
    const host = chartHost.current;
    host?.addEventListener("wheel", scheduleRead, { passive: true });
    host?.addEventListener("pointerup", scheduleRead);
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(scheduleRead);
      host?.removeEventListener("wheel", scheduleRead);
      host?.removeEventListener("pointerup", scheduleRead);
    };
  }, [candles.length, chartVersion, showLargeOrderSr, wallRange.mode]);

  useEffect(() => {
    if (!showLargeOrderSr && !largeOrdersPanelOpen) return;
    let active = true;
    let retryPreferred = true;
    let seeded = true;
    let previous = readStoredWallTracker(window.localStorage, activeVenue, symbol);
    const load = () => loadLargeOrderWalls(activeVenue, symbol, fetch, { retryPreferred, minNotional })
      .then((result) => {
        retryPreferred = false;
        if (!active) return;
        const now = Date.now();
        const tracked = trackOrderWalls(previous, result.snapshot.walls, now, { dropUnmatched: seeded });
        seeded = false;
        previous = tracked;
        writeStoredWallTracker(window.localStorage, activeVenue, symbol, tracked);
        setWallClock(now);
        setLargeOrderWalls(tracked);
        setLargeOrderNotice(result.notice);
      })
      .catch((error) => {
        if (!active) return;
        setLargeOrderWalls([]);
        setLargeOrderNotice(shortCopy(error instanceof Error ? error.message : LARGE_ORDER_SR_EMPTY, LARGE_ORDER_SR_EMPTY));
      });
    load();
    const timer = window.setInterval(load, 8000);
    return () => { active = false; clearInterval(timer); };
  }, [activeVenue, largeOrdersPanelOpen, minNotional, showLargeOrderSr, symbol]);

  useEffect(() => {
    if (!showLargeTrades && !largeOrdersPanelOpen) return;
    let active = true;
    let retryPreferred = true;
    const historyKey = `${activeVenue}:${symbol}`;
    const load = () => loadLargeTrades(activeVenue, symbol, fetch, { retryPreferred, minNotional: EXECUTED_TRADES_FLOOR_USD })
      .then((result) => {
        retryPreferred = false;
        if (!active) return;
        const incoming = result.snapshot.trades.map((trade) => ({ ...trade, venue: result.venue }));
        setTradeHistory((history) => ({ key: historyKey, trades: mergeTradeHistory(history.key === historyKey ? history.trades : [], incoming) }));
        setLargeTradeNotice(result.notice);
      })
      .catch((error) => {
        if (!active) return;
        setLargeTradeNotice(shortCopy(error instanceof Error ? error.message : LARGE_TRADES_EMPTY, LARGE_TRADES_EMPTY));
      });
    load();
    const timer = window.setInterval(load, 8000);
    return () => { active = false; clearInterval(timer); };
  }, [activeVenue, largeOrdersPanelOpen, showLargeTrades, symbol]);

  // TH-FEAT-14: the Top 10 follows the visible time range (pan/zoom) and live polls.
  useEffect(() => {
    if (!showLargeTrades && !largeOrdersPanelOpen) return;
    const chart = chartRef.current;
    if (!chart) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const range = chart.timeScale().getVisibleRange();
      const next = range ? { from: Number(range.from), to: Number(range.to) } : null;
      setVisibleTimeRange((current) => (current && next && current.from === next.from && current.to === next.to) || (!current && !next) ? current : next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read); };
    read();
    chart.timeScale().subscribeVisibleTimeRangeChange(schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(schedule);
    };
  }, [chartVersion, largeOrdersPanelOpen, showLargeTrades]);
  const topTrades = useMemo(
    () => topTradesInRange(largeTrades, visibleRangeMs(visibleTimeRange, intervalDurationMs(interval))),
    [interval, largeTrades, visibleTimeRange],
  );

  useEffect(() => {
    if (!showOiPane || usCash) return;
    let active = true;
    let retryPreferred = true;
    const load = () => loadOpenInterestSeries(derivativesExchange, symbol, interval, fetch, { retryPreferred })
      .then((result) => {
        retryPreferred = false;
        if (!active) return;
        setOiHistory(result.snapshot);
        setOiHistoryNotice(result.notice);
      })
      .catch((error) => {
        if (!active) return;
        setOiHistory(null);
        setOiHistoryNotice(shortCopy(error instanceof Error ? error.message : OI_PANE_EMPTY, OI_PANE_EMPTY));
      });
    load();
    const timer = window.setInterval(load, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [derivativesExchange, interval, showOiPane, symbol, usCash]);

  useEffect(() => {
    drawingSaveSchedulerRef.current?.flush();
    drawingControllerRef.current?.cancel();
    const market = chartDrawingMarket(symbol, chartVenue);
    drawingMarketRef.current = market;
    const storage = drawingStorageRef.current ?? createDrawingStorage();
    drawingStorageRef.current = storage;
    const loaded = loadDrawings(storage, market.venue, market.symbol);
    drawingsRef.current = loaded;
    drawingPrimitiveRef.current?.setState(
      loaded,
      drawingControllerRef.current?.getSession() ?? initialDrawingSession,
      candleTimesRef.current,
    );
    const timer = window.setTimeout(() => {
      clearDrawingTextEntry();
      setDrawings(loaded);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [chartVenue, clearDrawingTextEntry, symbol]);

  useEffect(() => {
    let cancelled = false;
    let stream: { close(): void } | null = null;
    let pollTimer = 0;
    let retryTimer = 0;
    let liveOpened = false;

    if (usCash) {
      const gexInterval = chartIntervalToGexCandle(interval) ?? "1h";
      const load = async () => {
        try {
          const response = await fetch(`/api/gex/candles?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(gexInterval)}`, { cache: "no-store" });
          const payload = await response.json() as { candles?: GexCandle[]; error?: string };
          if (cancelled) return;
          if (!response.ok) throw new Error(payload.error || "US equity candles are unavailable.");
          const loaded = (payload.candles ?? []).map((candle) => toChartCandle(candle));
          setCandles(loaded);
          setLoading(false);
          setConnected(true);
          setMarketStatus({ phase: "polling", notice: "Yahoo · US Equity · Delayed 15m", error: loaded.length ? null : "US equity candles are unavailable." });
          requestAnimationFrame(() => {
            const count = loaded.length;
            const timeScale = chartRef.current?.timeScale();
            const pad = Math.max(4, timeScale?.options().rightOffset ?? 4);
            if (count > INITIAL_VISIBLE_BARS) timeScale?.setVisibleLogicalRange({ from: count - INITIAL_VISIBLE_BARS, to: count - 1 + pad });
            else chartRef.current?.timeScale().fitContent();
          });
        } catch (error) {
          if (cancelled) return;
          setLoading(false);
          setConnected(false);
          setMarketStatus({
            phase: "error",
            notice: null,
            error: error instanceof Error ? error.message : "US equity candles are unavailable.",
          });
        }
      };
      void load();
      pollTimer = window.setInterval(() => { void load(); }, 60_000);
      return () => {
        cancelled = true;
        if (pollTimer) window.clearInterval(pollTimer);
        setConnected(false);
      };
    }

    const applyLiveCandle = (candle: MarketCandle) => {
      if (cancelled) return;
      setCandles((current) => mergeLiveCandle(current, toChartCandle(candle)));
    };

    const startPolling = (venue: MarketVenue) => {
      if (pollTimer) window.clearInterval(pollTimer);
      const poll = async () => {
        try {
          const response = await fetch(`/api/klines?exchange=${venue}&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=2`);
          if (!response.ok || cancelled) return;
          const payload = await response.json() as { candles?: MarketCandle[] };
          const last = payload.candles?.at(-1);
          if (last) applyLiveCandle(last);
        } catch {
          // Keep the last good candles visible; polling retries on the next interval.
        }
      };
      pollTimer = window.setInterval(poll, 8000);
      if (!cancelled && !liveOpened) {
        setConnected(true);
        setMarketStatus((current) => ({ ...current, phase: "polling" }));
      }
    };

    feedTokenRef.current += 1;
    const feedToken = feedTokenRef.current;
    historyFeedRef.current = null;
    loadChartHistory(chartVenue, symbol, interval, fetch, { limit: barCount })
      .then((result) => {
        if (cancelled) return;
        historyAttemptRef.current = 0;
        setActiveVenue(result.venue);
        setDerivativesExchange(result.venue);
        const loaded = result.candles.map(toChartCandle);
        setCandles(loaded);
        historyFeedRef.current = { token: feedToken, venue: result.venue, symbol, interval, exhausted: result.exhausted, loading: false };
        setLoading(false);
        setMarketStatus({ phase: "polling", notice: result.notice ?? result.warning, error: null });
        // Open on the most recent bars (like TradingView); the full history is a scroll / zoom away.
        requestAnimationFrame(() => {
          const count = loaded.length;
          const timeScale = chartRef.current?.timeScale();
          // Respect the current right offset (wider while liquidation zones are shown).
          const pad = Math.max(4, timeScale?.options().rightOffset ?? 4);
          if (count > INITIAL_VISIBLE_BARS) timeScale?.setVisibleLogicalRange({ from: count - INITIAL_VISIBLE_BARS, to: count - 1 + pad });
          else chartRef.current?.timeScale().fitContent();
        });
        stream = openKlineStream(result.venue, symbol, interval, {
          onCandle: applyLiveCandle,
          onOpen: () => {
            if (cancelled) return;
            liveOpened = true;
            if (pollTimer) { window.clearInterval(pollTimer); pollTimer = 0; }
            setConnected(true);
            setMarketStatus((current) => ({ ...current, phase: "live", error: null }));
          },
          onClose: () => {
            if (cancelled) return;
            setConnected(false);
            startPolling(result.venue);
          },
          onError: () => {
            if (cancelled) return;
            setConnected(false);
            startPolling(result.venue);
          },
        });
        window.setTimeout(() => {
          if (!cancelled && !liveOpened) startPolling(result.venue);
        }, 4000);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoading(false);
        setConnected(false);
        setMarketStatus({
          phase: "error",
          notice: null,
          error: error instanceof Error ? error.message : "Live market data is unavailable.",
        });
        // TH-BUG-04: a transient failure (e.g. server restart) used to leave "Market error" until the user
        // switched symbol. Retry with backoff; existing candles stay on screen meanwhile.
        historyAttemptRef.current += 1;
        retryTimer = window.setTimeout(() => setHistoryRetry((n) => n + 1), historyRetryDelayMs(historyAttemptRef.current));
      });

    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (pollTimer) window.clearInterval(pollTimer);
      stream?.close();
      setConnected(false);
    };
  }, [symbol, interval, chartVenue, barCount, historyRetry, usCash]);

  useEffect(() => { candlesRef.current = liveCandles; }, [liveCandles]);

  // ---- TH-FEAT-17 Bar Replay ----
  const replayLiqCacheRef = useRef(new Map<string, LiqHeatmapChartModel>());
  useEffect(() => {
    if (replayCursor == null || !replayLiqKey || !showLiqHeatmap) return;
    const key = replayLiqKey;
    const hit = replayLiqCacheRef.current.get(key);
    if (hit) { const t = window.setTimeout(() => setReplayLiq({ key, model: hit }), 0); return () => window.clearTimeout(t); }
    let live = true;
    // Debounced so fast playback only asks for the candle it settles on.
    const timer = window.setTimeout(() => {
      const cutoff = replayCutoffMs(replayCursor, interval, Date.now());
      fetch(`/api/replay/liq?symbol=${encodeURIComponent(symbol)}&ts=${cutoff}`, { cache: "no-store" })
        .then(async (response) => {
          const body = await response.json().catch(() => null) as { ok?: boolean; error?: string; outOfRange?: boolean; snapshot?: LiqHeatmapSnapshot; venuesUnavailable?: string[] } | null;
          let model: LiqHeatmapChartModel;
          if (body?.ok && body.snapshot) {
            model = { ...resolveLiqHeatmapForChart(body.snapshot, symbol), asOf: body.snapshot.asOf, venuesFailed: body.venuesUnavailable ?? [] };
          } else {
            model = { bands: [], zones: [], notice: body?.outOfRange || body?.error === REPLAY_OUT_OF_RANGE ? REPLAY_OUT_OF_RANGE : body?.error || "Replay liquidation zones unavailable." };
          }
          const cache = replayLiqCacheRef.current;
          cache.set(key, model);
          while (cache.size > 200) cache.delete(cache.keys().next().value as string);
          if (live) setReplayLiq({ key, model });
        })
        .catch(() => { if (live) setReplayLiq({ key, model: { bands: [], zones: [], notice: "Replay liquidation zones unavailable." } }); });
    }, 350);
    return () => { live = false; window.clearTimeout(timer); };
  }, [interval, replayCursor, replayLiqKey, showLiqHeatmap, symbol]);

  const stepReplay = useCallback((direction: 1 | -1) => {
    setReplay((current) => {
      if (!current || current.phase !== "active") return current;
      const nextTime = stepReplayCursor(candlesRef.current, current.cursor, direction);
      // Clamped at the first/last candle: the cursor stays; playback stops at the end.
      if (nextTime === current.cursor) return current.playing ? { ...current, playing: false } : current;
      return { ...current, cursor: nextTime };
    });
  }, []);
  const replayPlaying = replay?.phase === "active" && replay.playing;
  const replaySpeed = replay?.phase === "active" ? replay.speed : 1;
  useEffect(() => {
    if (!replayPlaying) return;
    const timer = window.setInterval(() => stepReplay(1), replayStepMs(replaySpeed));
    return () => window.clearInterval(timer);
  }, [replayPlaying, replaySpeed, stepReplay]);
  const replayActive = replay?.phase === "active";
  useEffect(() => {
    if (!replayActive) return;
    // Shift+←/→ steps one bar (TradingView). Capture phase + preventDefault so the chart/page doesn't also pan.
    const onKey = (event: KeyboardEvent) => {
      const direction = replayStepFromKey(event, true, isTextEditingElement(event.target) || isTextEditingElement(document.activeElement));
      if (direction == null) return;
      event.preventDefault();
      event.stopPropagation();
      stepReplay(direction);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [replayActive, stepReplay]);
  const replayPicking = replay?.phase === "pick";
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !replayPicking) return;
    const onClick = (param: MouseEventParams<Time>) => {
      if (param.time == null) return;
      const start = snapReplayStart(candlesRef.current, Number(param.time));
      if (start == null) return;
      setReplay({ phase: "active", cursor: start, playing: false, speed: 1, symbol });
    };
    chart.subscribeClick(onClick);
    return () => chart.unsubscribeClick(onClick);
  }, [chartVersion, replayPicking, symbol]);

  useEffect(() => {
    let live = true;
    const key = `${activeVenue}:${symbol}`;
    if (usCash) return;
    fetch(`/api/market-meta?exchange=${activeVenue}&symbol=${encodeURIComponent(symbol)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((meta: { tickSize?: unknown } | null) => { if (live) setInstrumentTick({ key, tick: typeof meta?.tickSize === "number" ? meta.tickSize : null }); })
      .catch(() => { if (live) setInstrumentTick({ key, tick: null }); });
    return () => { live = false; };
  }, [activeVenue, symbol, usCash]);

  useEffect(() => {
    // Applied on every symbol/venue switch; lightweight-charts then picks tick spacing for the zoom level.
    const priceFormat = priceFormatForTick(effectiveTick);
    candleSeriesRef.current?.applyOptions({ priceFormat });
    fastSeriesRef.current?.applyOptions({ priceFormat });
    slowSeriesRef.current?.applyOptions({ priceFormat });
  }, [chartVersion, effectiveTick]);

  // TradingView-style lazy history: when the left edge comes within LAZY_LOAD_TRIGGER bars, fetch older bars.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const timeScale = chart.timeScale();
    const onRange = (range: { from: number; to: number } | null) => {
      const feed = historyFeedRef.current;
      const current = candlesRef.current;
      if (!range || !feed || feed.exhausted || feed.loading || !current.length) return;
      if (range.from > LAZY_LOAD_TRIGGER || current.length >= MAX_LOADED_BARS) return;
      feed.loading = true;
      setOlderLoading(true);
      const oldest = Number(current[0].time);
      loadOlderCandles(feed.venue, feed.symbol, feed.interval, oldest, LAZY_LOAD_BARS)
        .then((older) => {
          if (historyFeedRef.current?.token !== feed.token) return;
          feed.exhausted = older.exhausted;
          if (older.candles.length) setCandles((prev) => prependOlderCandles(prev, older.candles.map(toChartCandle)));
        })
        .catch(() => {
          // Leave the loaded range visible; the next scroll to the edge retries.
        })
        .finally(() => {
          feed.loading = false;
          if (historyFeedRef.current?.token === feed.token || !historyFeedRef.current) setOlderLoading(false);
        });
    };
    timeScale.subscribeVisibleLogicalRangeChange(onRange);
    return () => timeScale.unsubscribeVisibleLogicalRangeChange(onRange);
  }, [chartVersion]);

  useEffect(() => {
    if (usCash) return;
    let active = true;
    let retryPreferred = true;
    const load = () => loadDerivativesPulse(derivativesExchange, symbol, fetch, { retryPreferred })
      .then((result) => {
        retryPreferred = false;
        if (!active) return;
        setDerivatives(result.snapshot);
        setDerivativesNotice(result.notice);
      })
      .catch((error) => {
        if (!active) return;
        setDerivatives(null);
        setDerivativesNotice(shortCopy(error instanceof Error ? error.message : "Open interest unavailable.", "Open interest unavailable."));
      });
    load(); const timer = window.setInterval(load, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [symbol, derivativesExchange, usCash]);

  useEffect(() => {
    if (usCash) return;
    let active = true;
    let retryPreferred = true;
    const load = () => loadOrderFlowCvd(derivativesExchange, symbol, interval, fetch, { retryPreferred })
      .then((result) => {
        retryPreferred = false;
        if (!active) return;
        setCvd(result.snapshot);
        setCvdError(null);
      })
      .catch((error) => {
        if (!active) return;
        setCvd(null);
        setCvdError(shortCopy(error instanceof Error ? error.message : "Order flow unavailable.", "Order flow unavailable."));
      });
    load(); const timer = window.setInterval(load, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [symbol, interval, derivativesExchange, usCash]);


  const runPine = useCallback(async () => {
    setRunning(true);
    try {
      const { transpile } = await import("@/lib/pine/transpiler.js");
      const result = transpile(pine);
      if (!result.success || !result.code) throw new Error(result.error || "Pine compilation failed");
      const moduleUrl = URL.createObjectURL(new Blob([result.code], { type: "text/javascript" }));
      try {
        const generatedScript = await import(/* @vite-ignore */ moduleUrl);
        const data = { open: candles.map((c) => c.open), high: candles.map((c) => c.high), low: candles.map((c) => c.low), close: candles.map((c) => c.close), volume: candles.map((c) => c.volume ?? 0), time: candles.map((c) => Number(c.time) * 1000) };
        const analysisGlobals = globalThis as typeof globalThis & {
          open_interest: number | null; funding_rate: number | null; mark_price: number | null; index_price: number | null;
          cvd_perp: number | null; cvd_spot: number | null; cvd_spread: number | null;
        };
        analysisGlobals.open_interest = derivatives?.openInterestValue ?? null;
        analysisGlobals.funding_rate = derivatives?.fundingRate ?? null;
        analysisGlobals.mark_price = derivatives?.markPrice ?? null;
        analysisGlobals.index_price = derivatives?.indexPrice ?? null;
        analysisGlobals.cvd_perp = cvd?.perp.available ? cvd.perp.cvd : null;
        analysisGlobals.cvd_spot = cvd?.spot.available ? cvd.spot.cvd : null;
        analysisGlobals.cvd_spread = cvd?.comparison.perpMinusSpotDelta ?? null;
        if (typeof generatedScript.run !== "function") throw new Error("Pine runtime error: compiled script has no run() entry point.");
        let runtime: PineRuntimeOutput & { alerts?: unknown[] };
        try {
          runtime = generatedScript.run(data);
        } catch (error) {
          throw new Error(`Pine runtime error: ${error instanceof Error ? error.message : String(error)}`);
        }
        const plots = (Object.values(runtime.plots || {}) as PinePlot[]).map((plot) => ({ title: plot.title, data: plot.data }));
        setPinePlots(plots);
        const model = buildPineRenderModel(runtime, candles.map((candle) => Number(candle.time)));
        setPineModel(model);
        setPineHidden(false);
        setPineApplied(true);
        if (pineModelHasOutput(model)) {
          setConsoleKind("success");
          setConsoleText(`Compiled successfully · ${model.title} · ${describePineModel(model, candles.length)} · ${runtime.alerts?.length || 0} alert events`);
        } else {
          setConsoleKind("error");
          setConsoleText(`Compiled, but the script produced nothing to draw (no plot / plotshape / bgcolor / box output) over ${candles.length} bars.`);
          setActiveTab("console");
        }
      } finally { URL.revokeObjectURL(moduleUrl); }
    } catch (error) {
      setConsoleKind("error");
      const message = error instanceof Error ? error.message : "Pine execution failed";
      setConsoleText(/^Pine (runtime|compile) error/.test(message) ? message : `Pine compile error: ${message}`);
      setActiveTab("console");
      commitWorkspaceTree(addPanel(readClientWorkspaceTree(), "pine"));
    }
    finally { setRunning(false); }
  }, [pine, candles, derivatives, cvd]);

  const removePine = useCallback(() => {
    setPineModel(null);
    setPineApplied(false);
    setPinePlots([]);
    setPineHidden(false);
  }, []);

  const studyAdded: Record<StudyId, boolean> = { ema9: showFast, ema21: showSlow, cvd: showCvdPane, oi: showOiPane };
  const studyHidden: Record<StudyId, boolean> = { ema9: fastHidden, ema21: slowHidden, cvd: cvdHidden, oi: oiHidden };
  const legendRows: ChartLegendRow[] = [
    ...legendEntries(
      Object.fromEntries((Object.keys(studyAdded) as StudyId[]).map((id) => [id, { added: studyAdded[id], hidden: studyHidden[id] }])),
      { cvd: cvdModel.label, oi: oiModel.label },
    ).map((entry) => ({ id: entry.id, title: entry.title, params: entry.id === "cvd" || entry.id === "oi" ? undefined : entry.params, color: entry.color, visible: entry.visible })),
    ...(pineModel ? [{ id: "pine", title: pineModel.title, params: pineModel.overlay ? undefined : "pane", color: "#b48cf2", visible: !pineHidden }] : []),
  ];
  const setStudyAdded: Record<StudyId, (next: boolean) => void> = { ema9: setShowFast, ema21: setShowSlow, cvd: setShowCvdPane, oi: setShowOiPane };
  const setStudyHidden: Record<StudyId, (next: boolean | ((current: boolean) => boolean)) => void> = { ema9: setFastHidden, ema21: setSlowHidden, cvd: setCvdHidden, oi: setOiHidden };
  const toggleStudyVisible = (id: string) => {
    if (id === "pine") { setPineHidden((value) => !value); return; }
    setStudyHidden[id as StudyId]((value) => !value);
  };
  const removeStudy = (id: string) => {
    if (id === "pine") { removePine(); return; }
    setStudyAdded[id as StudyId](false);
    setStudyHidden[id as StudyId](false);
  };
  const toggleStudyFromMenu = (id: StudyId) => {
    if (studyAdded[id]) { removeStudy(id); return; }
    setStudyHidden[id](false);
    setStudyAdded[id](true);
  };
  const indicatorFlags = { ema9: showFast, ema21: showSlow, cvd: showCvdPane, oi: showOiPane, pine: pineApplied };
  const removeChartItems = (kind: RemovalKind) => {
    if (kind === "drawings" || kind === "both") {
      replaceDrawingsRef.current([], "commit");
      drawingControllerRef.current?.cancel();
      drawingPrimitiveRef.current?.setState([], drawingControllerRef.current?.getSession() ?? initialDrawingSession, candleTimesRef.current);
    }
    if (kind === "indicators" || kind === "both") {
      for (const id of removableIndicatorIds(indicatorFlags)) {
        if (id === "pine") removePine();
        else removeStudy(id);
      }
    }
  };

  useEffect(() => {
    const handleWorkspaceShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        runPine();
      }
      if (event.altKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        setShowAlertForm(true);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSymbolSearchOpen(true);
      }
      if (event.key === "Escape" && indicatorsOpen) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setIndicatorsOpen(false);
        return;
      }
      if (event.key === "Escape") {
        handleWorkspaceEscape({
          searchOpen: symbolSearchOpen,
          sourcesOpen: sourcesSheetOpen,
          event,
          closeSources: () => setSourcesSheetOpen(false),
          closeSearch: closeSymbolSearch,
          cancelDrawing: () => {
            drawingControllerRef.current?.cancel();
            if (!drawingControllerRef.current) clearDrawingTextEntry();
          },
        });
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (isTextEditingElement(event.target)) return;
        if (drawingControllerRef.current?.deleteSelected()) event.preventDefault();
      }
    };
    window.addEventListener("keydown", handleWorkspaceShortcut, true);
    return () => window.removeEventListener("keydown", handleWorkspaceShortcut, true);
  }, [clearDrawingTextEntry, indicatorsOpen, runPine, sourcesSheetOpen, symbolSearchOpen]);

  const commitDrawingText = (event: ReactFormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!drawingText.trim()) return;
    if (!drawingControllerRef.current?.commitText(drawingText)) return;
    clearDrawingTextEntry();
  };

  const applyLayoutTree = useCallback((tree: { type: string; id: string }) => {
    commitWorkspaceTree(tree);
  }, []);

  const toggleWorkspacePanel = useCallback((panelId: string) => {
    commitWorkspaceTree(togglePanel(readClientWorkspaceTree(), panelId));
  }, []);

  useEffect(() => {
    const start = window.setTimeout(() => {
      try {
        const stored = Number(window.localStorage.getItem("th-main-gex-width-v1") || "320");
        if (Number.isFinite(stored)) setMainGexWidth(Math.min(Math.floor(window.innerWidth * 0.55), Math.max(220, stored)));
      } catch { /* default width stays */ }
    }, 0);
    return () => window.clearTimeout(start);
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    const range = chartRangeRef.current ?? chart?.timeScale().getVisibleLogicalRange() ?? null;
    if (!chart || !range) return;
    restoringChartRangeRef.current = true;
    const restore = () => chart.timeScale().setVisibleLogicalRange(range);
    const frame = window.requestAnimationFrame(restore);
    const timer = window.setTimeout(restore, 40);
    const unlock = window.setTimeout(() => {
      restoringChartRangeRef.current = false;
      chartRangeRef.current = { from: range.from, to: range.to };
    }, 80);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.clearTimeout(unlock);
      restoringChartRangeRef.current = false;
    };
  }, [userFeatures.gex, mainGexWidth]);

  const startConsoleResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const move = (pointer: PointerEvent) => {
      const bounds = editorBodyRef.current?.getBoundingClientRect();
      if (bounds) setConsoleHeight(Math.max(20, Math.min(bounds.height - 43, bounds.bottom - pointer.clientY)));
    };
    const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", stop);
  };

  const resizeConsoleWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const maxHeight = Math.max(20, (editorBodyRef.current?.clientHeight ?? 245) - COLLAPSED_PANEL_HEIGHT - 43);
    setConsoleHeight((height) => Math.max(20, Math.min(maxHeight, height + (event.key === "ArrowUp" ? 16 : -16))));
  };

  const keyLevelRows = keyLevels && keyLevels.symbol === symbol
    ? buildKeyLevelLadder({
      markPrice: keyLevels.markPrice,
      clusters: keyLevels.clusters,
      maxPain: keyLevels.maxPain,
      walls: keyLevels.walls,
    })
    : [];

  const aiSnapshot = {
    symbol,
    venue: activeVenue,
    timeframe: INTERVALS.find((item) => item.value === interval)?.label ?? interval,
    interval,
    derivativesVenue: derivativesExchange,
    candles,
    lastPrice: last?.close ?? null,
    ema9Visible: showFast && !fastHidden,
    ema21Visible: showSlow && !slowHidden,
    pineSource: pine,
    pinePlots,
    derivatives: derivatives ? {
      sourceExchange: derivativesExchange,
      openInterestUsd: derivatives.openInterestValue,
      openInterestBase: derivatives.openInterestAmount,
      fundingRate: derivatives.fundingRate,
      markPrice: derivatives.markPrice,
      indexPrice: derivatives.indexPrice,
      nextFundingTimestamp: derivatives.nextFundingTimestamp,
    } : null,
    cvd: cvd?.perp.available
      ? {
          last: cvd.perp.cvd,
          recent: (cvd.perp.spark.length > 1 ? cvd.perp.spark : cvd.perp.bars).slice(-30).map((bar) => ({
            time: String(bar.time),
            value: bar.cvd,
          })),
        }
      : cvd?.spot.available
        ? {
            last: cvd.spot.cvd,
            recent: (cvd.spot.spark.length > 1 ? cvd.spot.spark : cvd.spot.bars).slice(-30).map((bar) => ({
              time: String(bar.time),
              value: bar.cvd,
            })),
          }
        : null,
  };

  const renderWorkspacePanel = (panelId: string) => {
    switch (panelId) {
      case "chart":
        return (
          <>
            <div className="chart-toolbar">
              <div className="toolbar-cluster">
                <button className="toolbar-symbol-button" aria-label="Search symbols (Cmd/Ctrl+K)" title="Search symbols (Cmd/Ctrl+K)" onClick={() => setSymbolSearchOpen(true)}><strong>{symbol.replace("USDT", " / USDT")}</strong><span>⌄</span></button><span className="toolbar-separator" />
                {INTERVALS.map((item) => <button key={item.value} onClick={() => { beginMarketLoad(); setInterval(item.value); }} className={`time-button ${interval === item.value ? "active" : ""}`}>{item.label}</button>)}
                <span className="toolbar-separator" />
                <IndicatorsMenu added={studyAdded} onToggleStudy={toggleStudyFromMenu} open={indicatorsOpen} onOpenChange={setIndicatorsOpen} />
                {usCash ? null : (
                  <>
                    <OverlayToggles
                      unfilledLargeOrdersVisible={showLargeOrderSr}
                      onUnfilledLargeOrdersToggle={() => setShowLargeOrderSr((value) => !value)}
                      executedLargeTradesVisible={showLargeTrades}
                      onExecutedLargeTradesToggle={() => setShowLargeTrades((value) => !value)}
                      liqHeatmapVisible={showLiqHeatmap}
                      onLiqHeatmapToggle={() => setShowLiqHeatmap((value) => !value)}
                      keyLevelsVisible={showKeyLevels}
                      onKeyLevelsToggle={() => setShowKeyLevels((value) => !value)}
                      liqRefreshState={liqRefreshState}
                      liqRefreshCooldownSec={liqCooldownSec}
                      onLiqRefresh={refreshLiqZones}
                    />
                    <LiqBreaksPanel symbol={symbol} variant="studio" />
                  </>
                )}
              </div>
              <div className="toolbar-cluster"><button className={`chart-replay-button${replay ? " active" : ""}`} data-replay={replay?.phase ?? "off"} aria-pressed={!!replay} aria-label="Bar replay" title={replay ? REPLAY_TOOLTIP_ON : REPLAY_TOOLTIP} onClick={() => setReplay(replay ? null : { phase: "pick", symbol })}><ReplayIcon /></button><button className="chart-alert-button" aria-label="Create alert (Alt+A)" title={replay ? "Alerts are disabled during replay" : "Create alert (Alt+A)"} disabled={!!replay} onClick={() => setShowAlertForm(true)}><span aria-hidden="true">◷</span> Alert</button><span className="toolbar-separator" />{usCash ? null : <><select aria-label="Chart market venue" className="toolbar-venue-select" value={chartVenue} onChange={(event) => { const venue = event.target.value; if (!isMarketVenue(venue)) return; beginMarketLoad(); setChartVenue(venue); }}>{venueOptions()}</select><span className="toolbar-separator" /></>}<span className={`live-dot ${marketStatus.phase === "error" ? "error" : connected ? "online" : marketStatus.phase === "polling" ? "polling" : ""}`} /><span className="live-copy">{usCash ? (marketStatus.phase === "error" ? "Market error" : "Yahoo · US Equity · Delayed 15m") : marketStatus.phase === "error" ? "Market error" : marketStatus.phase === "live" ? `Live · ${venueLabel(activeVenue)}` : marketStatus.phase === "polling" ? `Polling · ${venueLabel(activeVenue)}` : "Connecting"}</span><span className="toolbar-separator" /><select aria-label="History bars" title="Bars of history to load" className="toolbar-venue-select toolbar-bars-select" value={barCount} onChange={(event) => writeBarCountPref(Number(event.target.value))}>{CHART_BAR_COUNT_OPTIONS.map((count) => <option key={count} value={count}>{count.toLocaleString("en-US")} bars</option>)}</select><button className="time-button" title="Fit all bars and auto-scale price" onClick={() => fitChartView(chartRef.current)}>Fit</button></div>
            </div>
            <div className="chart-gex-split">
            <div className="chart-region">
              <DrawingToolbar
                activeTool={activeDrawingTool}
                favorites={favorites}
                modes={drawingModes}
                drawingsCount={drawings.length}
                indicatorCount={removableIndicatorIds(indicatorFlags).length}
                onToolChange={changeDrawingToolFromToolbar}
                onToggleFavorite={toggleFavorite}
                onToggleMode={toggleDrawingModeFlag}
                onZoom={zoomChart}
                onRemove={removeChartItems}
              />
              <div className={`chart-stage ${drawingCursorClass}`} data-drawing-phase={drawingSession.phase} data-drawing-count={drawings.length} data-cvd-pane={showCvdPane ? "on" : "off"} data-oi-pane={showOiPane ? "on" : "off"} data-large-order-sr={showLargeOrderSr ? "on" : "off"} data-large-trades={showLargeTrades ? "on" : "off"} data-large-order-list={showLargeOrderSr || showLargeTrades ? "on" : "off"} data-liq-heatmap={showLiqHeatmap ? "on" : "off"} data-replay-active={replayCursor != null ? "on" : "off"} data-liq-anchor={liqAnchorTime ?? ""} data-last-visible={candles.at(-1)?.time ?? ""}>
              <div className="chart-legend">
                <div className="market-head"><h1>{usCash ? symbol : `${symbol.replace("USDT", "/USDT")} Perpetual`}</h1><span className="exchange-pill">{usCash ? "YAHOO" : venueLabel(activeVenue).toUpperCase()}</span>{usCash ? <span className="delayed-feed-badge" data-delayed-feed="true">Yahoo · US Equity · Delayed 15m</span> : null}</div>
                <div className="quote-line"><span className="price" data-price-precision={pricePrecision ?? ""}>{fmtPrice(last?.close ?? null)}</span><span className={change >= 0 ? "positive" : "negative"}>{change >= 0 ? "+" : ""}{change.toFixed(2)}%</span><span>H {fmtPrice(last?.high ?? null)}</span><span>L {fmtPrice(last?.low ?? null)}</span></div>
                <ChartStudyLegend rows={legendRows} onToggleVisible={toggleStudyVisible} onRemove={removeStudy} />
                {showLiqHeatmap && <div className="indicator-label" data-liq-heatmap-legend="on"><span data-liq-legend="above"><i style={{ background: `rgba(${LIQ_SHORT_RGB}, 0.6)`, outline: `1px solid rgb(${LIQ_SHORT_RGB})` }} />{LIQ_LEGEND_ABOVE}</span><span data-liq-legend="below"><i style={{ background: `rgba(${LIQ_LONG_RGB}, 0.6)`, outline: `1px solid rgb(${LIQ_LONG_RGB})` }} />{LIQ_LEGEND_BELOW}</span>{liqZones.length > 0 && <span data-liq-zone-count={liqZones.length}>{liqZones.length} zone{liqZones.length > 1 ? "s" : ""}</span>}{liqZones.length > 0 && <span className="liq-risk-key" data-liq-legend-risk><i className="liq-risk-medium" data-border-px={liqZoneBorderWidth("中")} />{LIQ_LEGEND_RISK_MEDIUM}<i className="liq-risk-high" data-border-px={liqZoneBorderWidth("高")} />{LIQ_LEGEND_RISK_HIGH}<i className="liq-risk-extreme" data-border-px={liqZoneBorderWidth("极高")} />{LIQ_LEGEND_RISK_EXTREME}</span>}{liqUpdatedLabel && <span className="liq-updated" data-liq-updated>{liqUpdatedLabel}</span>}{liqVenuesFailed.length > 0 && <span className="liq-venues-warning" role="note" data-liq-venues-failed={liqVenuesFailed.join(",")} title={replay ? `No historical OI for replay: ${liqVenuesFailed.join(", ")}` : `Estimator could not reach: ${liqVenuesFailed.join(", ")}`}>⚠ {replay ? `回放不可用 unavailable: ${liqVenuesFailed.join(", ")}` : `${liqVenuesFailed.length} venue${liqVenuesFailed.length > 1 ? "s" : ""} failed`}</span>}{liqZones.length > 0 && !replay && <button type="button" className={`liq-zone-bell${zoneAlertsOn ? " active" : ""}`} data-liq-zone-alert={zoneAlertsOn ? "on" : "off"} aria-pressed={zoneAlertsOn} aria-label={ZONE_ALERT_LABEL} title={zoneAlertError ?? `${ZONE_ALERT_LABEL}${zoneAlertsOn ? "（已开启）" : ""}`} disabled={zoneAlertBusy} onClick={() => void toggleZoneAlerts()}>{zoneAlertsOn ? "🔔" : "🔕"}</button>}<button type="button" className="indicator-remove" aria-label="Remove liquidation heatmap" title="Hide liquidation heatmap" onClick={() => setShowLiqHeatmap(false)}>×</button></div>}
              </div>
              {(showLargeOrderSr || showLargeTrades) && <LargeOrderDock
                showUnfilled={showLargeOrderSr}
                showExecuted={showLargeTrades}
                walls={displayedWalls}
                trades={topTrades}
                now={wallClock}
                minNotional={minNotional}
                onMinNotional={applyMinNotional}
                range={wallRange}
                onRange={applyWallRange}
                notice={[showLargeOrderSr ? largeOrderNotice : null, showLargeTrades ? largeTradeNotice : null].filter(Boolean).join(" ") || null}
              />}
              {showKeyLevels && keyLevels && keyLevels.symbol === symbol && (
                <KeyLevelsLadder rows={keyLevelRows} asOf={keyLevels.asOf} />
              )}
              <div className="chart-canvas" ref={chartHost} />
              {showLiqHeatmap && <div ref={liqTipRef} className="liq-heatmap-tip" role="tooltip" hidden />}
              {showLargeOrderSr && <div ref={wallTipRef} className="liq-heatmap-tip wall-zone-tip" role="tooltip" data-wall-zone-tip hidden />}
              {showLiqHeatmap && liqNotice && <div className="liq-heatmap-notice" role="status" data-liq-heatmap-notice>{liqNotice}</div>}
              {liqRefreshing === symbol && <div className="liq-refresh-status" role="status" data-liq-refreshing>刷新清算中… (10–60 s)</div>}
              {liqEmpty && liqEmpty.symbol === symbol && liqRefreshing !== symbol && <div className="liq-refresh-status liq-refresh-empty" role="status" data-liq-refresh-empty title={LIQ_REFRESH_EMPTY_TITLE}>{liqEmpty.label}</div>}
              {replay?.phase === "pick" && <div className="replay-hint" role="status" data-replay-hint>{REPLAY_PICK_HINT}<button type="button" aria-label="Cancel replay" title="取消回放" onClick={() => setReplay(null)}>×</button></div>}
              {replay?.phase === "active" && <div className="replay-controls" role="toolbar" aria-label="Replay controls" data-replay-cursor={replay.cursor}>
                <span className="replay-badge" title="回放时间 (UTC)"><ReplayIcon />{new Date(replay.cursor * 1000).toISOString().slice(0, 16).replace("T", " ")}</span>
                <button type="button" aria-label="Step back" title="后退一根 (Shift+←)" onClick={() => stepReplay(-1)}><StepBackIcon /></button>
                <button type="button" aria-label={replay.playing ? "Pause replay" : "Play replay"} title={replay.playing ? "暂停" : "播放"} data-replay-play={replay.playing ? "on" : "off"} onClick={() => setReplay({ ...replay, playing: !replay.playing })}>{replay.playing ? <PauseIcon /> : <PlayIcon />}</button>
                <button type="button" aria-label="Step forward" title="前进一根 (Shift+→)" onClick={() => stepReplay(1)}><StepForwardIcon /></button>
                <select aria-label="Replay speed" title="回放速度" value={replay.speed} onChange={(event) => { const speed = Number(event.target.value) as ReplaySpeed; if ((REPLAY_SPEEDS as readonly number[]).includes(speed)) setReplay({ ...replay, speed }); }}>{REPLAY_SPEEDS.map((speed) => <option key={speed} value={speed}>{speed}×</option>)}</select>
                <button type="button" className="replay-exit" aria-label="Exit replay" title={REPLAY_EXIT_LABEL} onClick={() => setReplay(null)}><ExitReplayIcon /></button>
              </div>}
              <AlertToasts toasts={alertFeed.toasts} onDismiss={alertFeed.dismiss} />
              {liqToast && <div className="liq-refresh-toast" role="alert" data-liq-refresh-error><span>{liqToast}</span><button type="button" aria-label="Dismiss" onClick={() => setLiqToast(null)}>×</button></div>}
              {textAnchor && textInputPosition && <form className="drawing-text-input" style={{ left: textInputPosition.x, top: textInputPosition.y }} onSubmit={commitDrawingText}>
                <label><span>Chart label</span>
                  {/* eslint-disable-next-line jsx-a11y/no-autofocus -- Text placement is a deliberate inline-edit action and should accept typing immediately. */}
                  <input autoFocus value={drawingText} onChange={(event) => setDrawingText(event.target.value)} onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    drawingControllerRef.current?.cancel();
                    if (!drawingControllerRef.current) clearDrawingTextEntry();
                  }
                }} /></label>
              </form>}
              {marketStatus.notice && candles.length > 0 && !usCash && <div className="market-banner" role="status">{`${marketStatus.notice} Switch venue to try another feed.`}</div>}
              {((showCvdPane && !cvdModel.available) || (showOiPane && !oiModel.available) || (showLargeOrderSr && largeOrderNotice) || (showLargeTrades && largeTradeNotice)) && (
                <div className="pane-empty-notice" role="status">
                  {[
                    showCvdPane && !cvdModel.available ? (cvdModel.emptyNotice || cvdError || CVD_PANE_EMPTY) : null,
                    showOiPane && !oiModel.available ? shortCopy(oiHistoryNotice, oiModel.emptyNotice || OI_PANE_EMPTY) : null,
                    showLargeOrderSr && largeOrderNotice ? largeOrderNotice : null,
                    showLargeTrades && largeTradeNotice ? largeTradeNotice : null,
                  ].filter(Boolean).join(" ")}
                </div>
              )}
              {loading && !marketStatus.error && <div className="chart-loading">Loading market data…</div>}
              {marketStatus.error && !candles.length && <div className="chart-loading market-feed-error" role="alert">{marketStatus.error}</div>}
              </div>
            </div>
            {userFeatures.gex ? (
              <GexAttachedPanel
                key={gexSession.symbol || gexSession.chartLabel}
                width={mainGexWidth}
                chartSpot={last?.close ?? null}
                priceToY={(price) => {
                  const y = candleSeriesRef.current?.priceToCoordinate(price);
                  return y == null ? null : y;
                }}
                storageKey="th-main-gex-width-v1"
                minWidth={220}
                maxRatio={0.55}
                onWidth={setMainGexWidth}
                onClose={() => commitUserFeatures({ ...readClientUserFeatures(), gex: false })}
                session={gexSession}
              />
            ) : null}
            </div>
          </>
        );
      case "pine":
        return (
          <>
            <div className="panel-header"><div className="tabs"><button className={`tab-button ${activeTab === "pine" ? "active" : ""}`} onClick={() => setActiveTab("pine")}>Pine Editor</button><button className={`tab-button ${activeTab === "console" ? "active" : ""}`} onClick={() => setActiveTab("console")}>Console</button></div><div className="editor-actions"><button className="popout-button" aria-label="Open Pine editor in new tab" title="Open Pine editor in new tab" onClick={openPineEditorTab}>↗ New tab</button><button className="run-button" onClick={runPine} disabled={running} title="Add or update script on chart (Cmd/Ctrl+Enter)">{running ? "Applying…" : pineApplied ? "↻ Update on chart" : "▶ Add to chart"}</button></div></div>
            <div className="editor-body" ref={editorBodyRef} style={{ gridTemplateRows: `minmax(36px, 1fr) 7px ${visibleConsoleHeight}px` }}>
              <div className="code-wrap"><pre className="line-numbers">{lineCount}</pre><textarea aria-label="Pine Script editor" className="code-editor" spellCheck={false} value={pine} onChange={(e) => savePineSource(e.target.value)} /></div>
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex -- ARIA separators become interactive when focusable and expose aria-valuenow. */}
              <div className="editor-splitter" role="separator" aria-label="Resize compiler console" aria-orientation="horizontal" aria-valuemin={20} aria-valuemax={Math.max(20, (editorBodyRef.current?.clientHeight ?? 245) - COLLAPSED_PANEL_HEIGHT - 43)} aria-valuenow={Math.round(visibleConsoleHeight)} tabIndex={0} onPointerDown={startConsoleResize} onKeyDown={resizeConsoleWithKeyboard} onDoubleClick={() => setConsoleHeight(82)}><span /></div>
              <aside className="console"><strong>Compiler output</strong><span className={consoleKind === "normal" ? "" : consoleKind}>{consoleText}</span></aside>
            </div>
          </>
        );
      case "advanced":
        return (
          <div className="advanced-panel">
            <div className="advanced-tabs" role="tablist" aria-label="Advanced sections">
              <button type="button" role="tab" data-advanced-tab="derivatives" aria-selected={advancedTab === "derivatives"} className={advancedTab === "derivatives" ? "active" : ""} onClick={() => setAdvancedTab("derivatives")}>Derivatives</button>
              <button type="button" role="tab" data-advanced-tab="options" aria-selected={advancedTab === "options"} className={advancedTab === "options" ? "active" : ""} onClick={() => setAdvancedTab("options")}>Options</button>
              <button type="button" role="tab" data-advanced-tab="order-flow" aria-selected={advancedTab === "order-flow"} className={advancedTab === "order-flow" ? "active" : ""} onClick={() => setAdvancedTab("order-flow")}>Order Flow</button>
              {advancedTab === "derivatives" ? <select aria-label="Derivatives exchange" value={derivativesExchange} onChange={(event) => { const venue = event.target.value; if (isMarketVenue(venue)) setDerivativesExchange(venue); }}>{venueOptions()}</select> : null}
            </div>
            <div className="advanced-tab-body" hidden={advancedTab !== "derivatives"}>
              <div className="metric-grid">
                <div className="metric-card" data-oi-metric="true">
                  <span>Open interest</span>
                  <strong>${formatCompact(derivatives?.openInterestValue ?? null)}</strong>
                  <small>{formatCompact(derivatives?.openInterestAmount ?? null)} {symbol.replace("USDT", "")}</small>
                </div>
                <div className="metric-card"><span>Funding / 8h</span><strong className={(derivatives?.fundingRate ?? 0) >= 0 ? "positive" : "negative"}>{derivatives?.fundingRate == null ? "—" : `${(derivatives.fundingRate * 100).toFixed(4)}%`}</strong><small>{derivatives?.nextFundingTimestamp ? `Next ${new Date(derivatives.nextFundingTimestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Current rate"}</small></div>
                <div className="metric-card"><span>Mark price</span><strong>{fmtPrice(derivatives?.markPrice ?? null)}</strong><small>Fair price</small></div>
                <div className="metric-card"><span>Basis</span><strong className={((derivatives?.markPrice ?? 0) - (derivatives?.indexPrice ?? 0)) >= 0 ? "positive" : "negative"}>{derivatives?.markPrice && derivatives?.indexPrice ? `${(((derivatives.markPrice - derivatives.indexPrice) / derivatives.indexPrice) * 100).toFixed(3)}%` : "—"}</strong><small>Mark vs index</small></div>
              </div>
              <div className="data-source"><span>{derivativesNotice || "Pine: open_interest · funding_rate · cvd_perp"}</span><code>CCXT · {derivatives?.exchange || derivativesExchange}</code></div>
            </div>
            <div className="advanced-tab-body" hidden={advancedTab !== "options"}>
              <OptionsExpiryCard />
            </div>
            <div className="advanced-tab-body" hidden={advancedTab !== "order-flow"}>
              <div className="metric-grid">
                <div className="metric-card" data-cvd-metric="perp">
                  <span>Perp CVD</span>
                  <strong className={signedClass(cvd?.perp.available ? cvd.perp.cvd : null)}>{cvd?.perp.available ? formatSigned(cvd.perp.cvd) : "—"}</strong>
                  <small>{cvd?.perp.available ? summarizeCvdWindow(cvd.perp) : shortCopy(cvd?.perp.reason, "No perp trades")}</small>
                  {cvd?.perp.available && <CvdSpark bars={cvd.perp.spark.length > 1 ? cvd.perp.spark : cvd.perp.bars} />}
                </div>
                <div className="metric-card" data-cvd-metric="spot">
                  <span>Spot CVD</span>
                  <strong className={signedClass(cvd?.spot.available ? cvd.spot.cvd : null)}>{cvd?.spot.available ? formatSigned(cvd.spot.cvd) : "—"}</strong>
                  <small>{cvd?.spot.available ? summarizeCvdWindow(cvd.spot) : shortCopy(cvd?.spot.reason, "No spot trades")}</small>
                  {cvd?.spot.available && <CvdSpark bars={cvd.spot.spark.length > 1 ? cvd.spot.spark : cvd.spot.bars} />}
                </div>
                <div className="metric-card">
                  <span>Futures − spot</span>
                  <strong className={signedClass(cvd?.comparison.perpMinusSpotDelta ?? null)}>{formatSigned(cvd?.comparison.perpMinusSpotDelta ?? null)}</strong>
                  <small>{cvd?.comparison.available ? "CVD spread · base size" : "Comparison unavailable"}</small>
                </div>
                <div className="metric-card">
                  <span>Force source</span>
                  <strong>{cvd?.comparison.dominantBook === "perp" ? "Perps" : cvd?.comparison.dominantBook === "spot" ? "Spot" : cvd?.comparison.dominantBook === "balanced" ? "Balanced" : "—"}</strong>
                  <small>Perp {cvd?.comparison.perpAggression ?? "—"} · spot {cvd?.comparison.spotAggression ?? "—"}</small>
                </div>
              </div>
              <p className="force-read">{shortCopy(cvd?.comparison.interpretation, cvd ? "Waiting for public trades." : (cvdError || "Waiting for public trades."))}</p>
              {cvd?.notice ? <p className="force-read muted">{shortCopy(cvd.notice)}</p> : null}
              <div className="data-source"><span>CVD from public trades</span><code>{venueLabel(cvd?.venue || derivativesExchange)} · {INTERVALS.find((item) => item.value === interval)?.label}</code></div>
            </div>
          </div>
        );
      case "alerts":
        return (
          <div className="alerts-panel-body">
            <AlertManager feed={alertFeed} />
          </div>
        );
      case "ai":
        return <AiAnalystDrawer open onClose={() => toggleWorkspacePanel("ai")} snapshot={aiSnapshot as Parameters<typeof AiAnalystDrawer>[0]["snapshot"]} />;
      case "liq-breaks":
        return <LiqBreaksPanel symbol={symbol} variant="tile" />;
      case "key-levels":
        return keyLevelRows.length
          ? <KeyLevelsLadder rows={keyLevelRows} asOf={keyLevels?.asOf ?? null} docked />
          : <p className="tile-panel-empty">Key levels appear after the overlay snapshot loads. Turn on Key Levels from the chart toolbar if needed.</p>;
      case "large-orders":
        return (
          <LargeOrderDock
            docked
            showUnfilled
            showExecuted
            walls={displayedWalls}
            trades={topTrades}
            now={wallClock}
            minNotional={minNotional}
            onMinNotional={applyMinNotional}
            range={wallRange}
            onRange={applyWallRange}
            notice={[largeOrderNotice, largeTradeNotice].filter(Boolean).join(" ") || null}
          />
        );
      default:
        return null;
    }
  };

  return (
    <main className="studio-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">TH</span><span>Trading Hub</span><small>workspace</small></div>
        <div className="top-actions">
          <nav className="desk-nav desk-nav-wide" aria-label="Data pages">
            {userFeatures.newsShortcut ? <Link prefetch={false} className="desk-link" href="/news" onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return; event.preventDefault(); window.location.assign("/news"); }}>News</Link> : null}
            <Link prefetch={false} className="desk-link" href="/etf-flows">ETF Flows</Link>
            <Link prefetch={false} className="desk-link" href="/cvd-oi">CVD / OI</Link>
            <Link prefetch={false} className="desk-link" href="/cex-netflow" aria-label="Exchange Net Flow Pulse (proxy)">Net Flow</Link>
          </nav>
          <div className="data-menu">
            <button type="button" className="desk-link data-menu-button" aria-haspopup="menu" aria-expanded={dataMenuOpen} onClick={() => setDataMenuOpen((value) => !value)}>Data ▾</button>
            {dataMenuOpen ? (
              <div className="data-menu-popover" role="menu" aria-label="Data pages">
                {userFeatures.newsShortcut ? <Link prefetch={false} role="menuitem" className="desk-link" href="/news">News</Link> : null}
                <Link prefetch={false} role="menuitem" className="desk-link" href="/etf-flows">ETF Flows</Link>
                <Link prefetch={false} role="menuitem" className="desk-link" href="/cvd-oi">CVD / OI</Link>
                <Link prefetch={false} role="menuitem" className="desk-link" href="/cex-netflow">Net Flow</Link>
              </div>
            ) : null}
          </div>
          <button className="ai-button" onClick={() => toggleWorkspacePanel("ai")}><span>✦</span> AI Analyst</button>
          <button type="button" className="theme-toggle" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} aria-pressed={theme === "light"} data-theme-current={theme} onClick={() => applyTheme(nextTheme(currentDocumentTheme()))}><ThemeIcon theme={theme} /></button>
          <button type="button" className="settings-layout-button" data-settings-button="true" aria-label="Settings and layout" title="Settings and layout" onClick={() => setSettingsOpen(true)}>⚙</button>
        </div>
      </header>

      <section className="workspace">
        <TilingWorkspace
          tree={layoutTree}
          onTreeChange={applyLayoutTree}
          renderPanel={renderWorkspacePanel}
          onAddPanelRequest={() => setSettingsOpen(true)}
        />
      </section>
      {!openPanelIds.includes("ai") && <AiAnalystDrawer open={false} onClose={() => {}} snapshot={aiSnapshot as Parameters<typeof AiAnalystDrawer>[0]["snapshot"]} />}
      <AlertDialog open={showAlertForm} symbol={symbol} venue={chartVenue} interval={interval} lastPrice={last ? roundToTick(last.close, effectiveTick) : null} precision={pricePrecision} onClose={() => setShowAlertForm(false)} onCreated={() => void alertFeed.refresh()} />
      <SymbolSearchDialog
        open={symbolSearchOpen}
        sourcesOpen={sourcesSheetOpen}
        catalog={marketCatalog}
        recentMarkets={recentMarkets}
        onSourcesOpenChange={setSourcesSheetOpen}
        onClose={closeSymbolSearch}
        onSelectMarket={selectMarket}
      />
      <footer className="footer"><div className="status-group"><span className="tiny-dot" /><span>{usCash ? "Yahoo · US Equity" : `${venueLabel(activeVenue)} public feed`}</span><span data-bar-count={candles.length}>{candles.length.toLocaleString("en-US")} bars{olderLoading ? " · loading older…" : ""}</span><span>{usCash ? "Delayed 15m" : "CCXT normalized"}</span><span>Pine v5 subset</span><span>AI context ready</span></div><span>UTC · Data for analysis only</span></footer>
      <WorkspaceSettingsModal
        open={settingsOpen}
        tree={layoutTree}
        features={userFeatures}
        onClose={() => setSettingsOpen(false)}
        onTogglePanel={toggleWorkspacePanel}
        onFeatures={commitUserFeatures}
        onPreset={(name) => commitWorkspacePreset(name)}
        onReset={() => commitWorkspacePreset("default-desk")}
      />
    </main>
  );
}
