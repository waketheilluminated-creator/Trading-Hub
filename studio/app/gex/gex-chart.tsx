"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { gexCanvasPalette, type GexCanvasPalette } from "@/lib/chart-theme.ts";
import type { GexBucket, GexExpiryRow, GexStrikeRow } from "@/lib/gex/calc.ts";
import { formatAxisGex, netRegimeLabel, niceAxisTicks, placeCurveVlineLabels } from "@/lib/gex/chart-layout.ts";
import { formatGexUsd, formatIv, formatOi, formatStrike } from "@/lib/gex/format.ts";
import {
  formatAxisGexMagnitude,
  formatExpiryDteLabel,
  gexMagnitudeTicks,
  layoutCenteredLabel,
  layoutMagnitudeTickLabels,
  mapGexMagnitude,
  serializeTickBoxes,
  thinLinearTicks,
  GEX_SCALE_EVENT,
  GEX_SCALE_STORAGE_KEY,
  parseGexScaleMode,
  readStoredGexScale,
  writeStoredGexScale,
  type GexScaleMode,
} from "@/lib/gex/scale.ts";
import { currentDocumentTheme, subscribeTheme, type ThemeName } from "@/lib/theme.ts";
import type { PriceToY } from "./gex-candles";

export type GexLadderMode = "net" | "split";

type Hover = { x: number; y: number; row: GexStrikeRow } | null;

function maxAbs(values: number[]): number {
  return Math.max(1, ...values.map((value) => Math.abs(value)));
}

function useGexTheme(): ThemeName {
  return useSyncExternalStore(subscribeTheme, currentDocumentTheme, (): ThemeName => "dark");
}

function subscribeGexScale(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key !== GEX_SCALE_STORAGE_KEY) return;
    onChange();
  };
  window.addEventListener(GEX_SCALE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(GEX_SCALE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useGexScaleMode(): [GexScaleMode, (mode: GexScaleMode) => void] {
  const scaleMode = useSyncExternalStore(
    subscribeGexScale,
    () => readStoredGexScale(window.localStorage),
    (): GexScaleMode => "log",
  );
  const apply = (next: GexScaleMode) => {
    writeStoredGexScale(window.localStorage, parseGexScaleMode(next));
    window.dispatchEvent(new Event(GEX_SCALE_EVENT));
  };
  return [scaleMode, apply];
}

function barWidth(absValue: number, scale: number, scaleMode: GexScaleMode, plotW: number): number {
  return mapGexMagnitude(absValue, scale, scaleMode) * Math.max(0, plotW - 4);
}

export function GexNetPill({ bucket }: { bucket: GexBucket | null }) {
  if (!bucket) return null;
  const positive = bucket.regime !== "negative";
  return (
    <span className={`gex-net-pill${positive ? " is-pos" : " is-neg"}`} data-gex-net-pill="true">
      {netRegimeLabel(bucket.netGex)}
    </span>
  );
}

export function GexScaleToggle({
  mode,
  onChange,
}: {
  mode: GexScaleMode;
  onChange: (mode: GexScaleMode) => void;
}) {
  return (
    <div className="gex-seg" role="tablist" aria-label="GEX scale" data-gex-scale-toggle="true">
      <button type="button" className={mode === "log" ? "is-active" : ""} aria-pressed={mode === "log"} onClick={() => onChange("log")}>Log</button>
      <span className="gex-scale-sep" aria-hidden="true">|</span>
      <button type="button" className={mode === "linear" ? "is-active" : ""} aria-pressed={mode === "linear"} onClick={() => onChange("linear")}>Lin</button>
    </div>
  );
}

export function GexLadder({
  bucket,
  mode,
  scaleMode,
  highlightStrike,
  priceToY,
  scaleTick,
  onHoverStrike,
}: {
  bucket: GexBucket;
  mode: GexLadderMode;
  scaleMode: GexScaleMode;
  highlightStrike: number | null;
  priceToY: PriceToY | null;
  scaleTick: number;
  onHoverStrike: (strike: number | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover>(null);
  const theme = useGexTheme();
  const strikes = [...bucket.strikes].sort((a, b) => b.strike - a.strike);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const draw = () => {
      const colors = gexCanvasPalette(theme);
      const rect = wrap.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(220, Math.floor(rect.width));
      const height = Math.max(240, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = colors.bg;
      ctx.fillRect(0, 0, width, height);

      const pad = { top: 10, right: 16, bottom: 24, left: 46 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;
      const zeroX = pad.left;
      const scale = mode === "split"
        ? maxAbs(strikes.flatMap((row) => [row.callGex, row.putGex]))
        : maxAbs(strikes.map((row) => row.netGex));

      const yOf = (strike: number, index: number) => {
        const mapped = priceToY?.(strike);
        if (mapped != null && Number.isFinite(mapped)) return mapped;
        if (strikes.length <= 1) return pad.top + plotH / 2;
        return pad.top + (index / (strikes.length - 1)) * plotH;
      };

      const widthOf = (label: string) => ctx.measureText(label).width;
      const xTicks = gexMagnitudeTicks(scale, scaleMode, plotW, widthOf);
      const tickLabels = layoutMagnitudeTickLabels(xTicks, scale, scaleMode, pad.left, plotW, widthOf);
      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      for (const tick of xTicks) {
        const x = zeroX + barWidth(tick, scale, scaleMode, plotW);
        ctx.beginPath();
        ctx.moveTo(x, pad.top);
        ctx.lineTo(x, pad.top + plotH);
        ctx.stroke();
      }

      const yTicks = priceToY
        ? niceAxisTicks(
          Math.min(...strikes.map((row) => row.strike)),
          Math.max(...strikes.map((row) => row.strike)),
          7,
        )
        : strikes.filter((_, index) => index % Math.max(1, Math.floor(strikes.length / 7)) === 0).map((row) => row.strike);

      ctx.fillStyle = colors.muted;
      ctx.font = "10px ui-monospace, SF Mono, Menlo, Consolas, monospace";
      ctx.textAlign = "right";
      for (const strike of yTicks) {
        const index = strikes.findIndex((row) => row.strike === strike);
        const y = priceToY?.(strike) ?? (index >= 0 ? yOf(strike, index) : null);
        if (y == null || y < pad.top - 2 || y > pad.top + plotH + 2) continue;
        ctx.strokeStyle = colors.grid;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();
        ctx.fillStyle = colors.muted;
        ctx.fillText(formatStrike(strike), pad.left - 6, y + 3);
      }
      ctx.textAlign = "left";

      ctx.strokeStyle = colors.axis;
      ctx.beginPath();
      ctx.moveTo(pad.left, pad.top);
      ctx.lineTo(pad.left, pad.top + plotH);
      ctx.lineTo(pad.left + plotW, pad.top + plotH);
      ctx.stroke();
      ctx.strokeStyle = colors.baseline;
      ctx.beginPath();
      ctx.moveTo(zeroX, pad.top);
      ctx.lineTo(zeroX, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = colors.muted;
      ctx.textAlign = "center";
      for (const item of tickLabels) {
        ctx.fillText(item.label, item.center, height - 8);
      }
      ctx.textAlign = "left";

      strikes.forEach((row, index) => {
        const y = yOf(row.strike, index);
        if (y < pad.top - 8 || y > pad.top + plotH + 8) return;
        const nextY = index < strikes.length - 1 ? yOf(strikes[index + 1].strike, index + 1) : y + 8;
        const pitch = Math.max(3, Math.min(14, Math.abs(nextY - y) || 6));
        if (highlightStrike === row.strike || hover?.row.strike === row.strike) {
          ctx.fillStyle = colors.hover;
          ctx.fillRect(pad.left, y - pitch / 2, plotW, pitch);
        }
        const barH = Math.max(2, pitch - 1);
        if (mode === "split") {
          const callW = barWidth(Math.abs(row.callGex), scale, scaleMode, plotW);
          const putW = barWidth(Math.abs(row.putGex), scale, scaleMode, plotW);
          const half = Math.max(1, (barH - 1) / 2);
          ctx.fillStyle = colors.posFill;
          ctx.fillRect(zeroX, y - barH / 2, callW, half);
          ctx.fillStyle = colors.negFill;
          ctx.fillRect(zeroX, y - barH / 2 + half + 1, putW, half);
        } else {
          const w = barWidth(Math.abs(row.netGex), scale, scaleMode, plotW);
          ctx.fillStyle = row.netGex >= 0 ? colors.posFill : colors.negFill;
          ctx.fillRect(zeroX, y - barH / 2, w, barH);
        }
      });

      const levelY = (price: number | null) => {
        if (price == null) return null;
        const mapped = priceToY?.(price);
        if (mapped != null && Number.isFinite(mapped)) return mapped;
        const fallbackIndex = strikes.findIndex((row) => row.strike === price);
        if (fallbackIndex >= 0) return yOf(price, fallbackIndex);
        if (strikes.length < 2) return null;
        const hi = strikes[0].strike;
        const lo = strikes[strikes.length - 1].strike;
        return pad.top + ((hi - price) / (hi - lo || 1)) * plotH;
      };

      const rawLevels = [
        { id: "spot", price: bucket.spot, color: colors.spot, label: `Spot ${bucket.spot.toFixed(2)}`, dashed: false },
        { id: "cw", price: bucket.callWall, color: colors.pos, label: `CW ${formatStrike(bucket.callWall)}`, dashed: true },
        { id: "pw", price: bucket.putWall, color: colors.neg, label: `PW ${formatStrike(bucket.putWall)}`, dashed: true },
        { id: "flip", price: bucket.gammaFlip, color: colors.flip, label: `Flip ${bucket.gammaFlip != null ? bucket.gammaFlip.toFixed(2) : ""}`, dashed: true },
        { id: "pin", price: bucket.pinStrike, color: colors.pin, label: `Pin ${formatStrike(bucket.pinStrike)}`, dashed: true },
      ].flatMap((level) => {
        const y = levelY(level.price);
        return y == null ? [] : [{ ...level, y }];
      });

      for (const level of rawLevels) {
        ctx.save();
        ctx.strokeStyle = level.color;
        ctx.lineWidth = 1;
        if (level.dashed) ctx.setLineDash(level.id === "pin" ? [2, 3] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(pad.left, level.y);
        ctx.lineTo(pad.left + plotW, level.y);
        ctx.stroke();
        ctx.restore();
      }

      wrap.dataset.gexAxisX = "true";
      wrap.dataset.gexAxisY = "true";
      wrap.dataset.gexLevels = rawLevels.map((level) => level.id).join(",");
      wrap.dataset.gexLevelLabels = rawLevels.map((level) => level.label).join("|");
      wrap.dataset.gexScale = scaleMode;
      wrap.dataset.gexZeroX = String(Math.round(zeroX));
      wrap.dataset.gexPlotLeft = String(Math.round(pad.left));
      wrap.dataset.gexPlotWidth = String(Math.round(plotW));
      wrap.dataset.gexAxisTicks = xTicks.map((tick) => formatAxisGexMagnitude(tick)).join("|");
      wrap.dataset.gexTickBoxes = serializeTickBoxes(tickLabels);
      wrap.dataset.gexCanvasBg = colors.bg;
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [bucket, mode, scaleMode, highlightStrike, hover, priceToY, scaleTick, strikes, theme]);

  const onMove = (event: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const y = event.clientY - rect.top;
    let best: GexStrikeRow | undefined;
    let bestDist = 12;
    strikes.forEach((row, index) => {
      const mapped = priceToY?.(row.strike);
      const yy = mapped != null ? mapped : (index / Math.max(strikes.length - 1, 1)) * rect.height;
      const dist = Math.abs(yy - y);
      if (dist < bestDist) {
        best = row;
        bestDist = dist;
      }
    });
    if (!best) {
      setHover(null);
      onHoverStrike(null);
      return;
    }
    setHover({ x: event.clientX - rect.left, y, row: best });
    onHoverStrike(best.strike);
  };

  return (
    <div className="gex-chart-wrap" ref={wrapRef} data-gex-chart={mode}>
      <canvas
        ref={canvasRef}
        aria-label="Horizontal GEX strike ladder"
        onMouseMove={onMove}
        onMouseLeave={() => {
          setHover(null);
          onHoverStrike(null);
        }}
      />
      <div className="gex-level-legend" data-gex-level-legend="true">
        <span data-gex-level="spot">Spot {bucket.spot.toFixed(2)}</span>
        <span data-gex-level="cw">CW {formatStrike(bucket.callWall)}</span>
        <span data-gex-level="pw">PW {formatStrike(bucket.putWall)}</span>
        <span data-gex-level="pin">Pin {formatStrike(bucket.pinStrike)}</span>
        <span data-gex-level="flip">Flip {bucket.gammaFlip != null ? bucket.gammaFlip.toFixed(2) : "—"}</span>
      </div>
      {hover ? (
        <div className="gex-tooltip" style={{ left: Math.min(hover.x + 12, 180), top: Math.max(8, hover.y - 12) }}>
          <strong>Strike {formatStrike(hover.row.strike)}</strong>
          <span>Net GEX {formatGexUsd(hover.row.netGex)}</span>
          <span>Call GEX {formatGexUsd(hover.row.callGex)}</span>
          <span>Put GEX {formatGexUsd(hover.row.putGex)}</span>
          <span>Call OI {formatOi(hover.row.callOi)}</span>
          <span>Put OI {formatOi(hover.row.putOi)}</span>
          <span>IV {formatIv(hover.row.avgIv)}</span>
        </div>
      ) : null}
    </div>
  );
}

function paintCurve(
  ctx: CanvasRenderingContext2D,
  bucket: GexBucket,
  width: number,
  height: number,
  colors: GexCanvasPalette,
  wrap: HTMLDivElement,
  hover: { price: number; totalNetGex: number } | null,
) {
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);
  const curve = bucket.cumulativeCurve;
  if (curve.length < 2) return;
  const pad = { top: 28, right: 14, bottom: 40, left: 64 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const xs = curve.map((point) => point.price);
  const ys = curve.map((point) => point.totalNetGex);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const maxY = maxAbs(ys);
  const xOf = (price: number) => pad.left + ((price - minX) / (maxX - minX || 1)) * plotW;
  const yOf = (value: number) => pad.top + plotH / 2 - (value / maxY) * (plotH / 2 - 4);
  const zeroY = yOf(0);
  ctx.fillStyle = colors.posFill.replace("0.88", "0.10");
  ctx.fillRect(pad.left, pad.top, plotW, Math.max(0, zeroY - pad.top));
  ctx.fillStyle = colors.negFill.replace("0.88", "0.10");
  ctx.fillRect(pad.left, zeroY, plotW, Math.max(0, pad.top + plotH - zeroY));

  const widthOf = (label: string) => ctx.measureText(label).width;
  const xTicks = thinLinearTicks(niceAxisTicks(minX, maxX, 6), minX, maxX, plotW, 8, formatStrike, widthOf);
  const yTicks = niceAxisTicks(-maxY, maxY, 5);
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  for (const tick of xTicks) {
    const x = xOf(tick);
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, pad.top + plotH);
    ctx.stroke();
  }
  ctx.font = "10px ui-monospace, SF Mono, Menlo, Consolas, monospace";
  ctx.fillStyle = colors.muted;
  ctx.textAlign = "right";
  for (const tick of yTicks) {
    const y = yOf(tick);
    ctx.strokeStyle = tick === 0 ? colors.baseline : colors.grid;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(formatAxisGex(tick), pad.left - 6, y + 3);
  }
  ctx.textAlign = "center";
  const xTickLabels = xTicks.map((tick) => ({
    ...layoutCenteredLabel(formatStrike(tick), xOf(tick), pad.left, pad.left + plotW, widthOf),
    tick,
  }));
  for (const item of xTickLabels) {
    ctx.fillText(item.label, item.center, height - 18);
  }
  ctx.fillStyle = colors.muted;
  ctx.fillText("Price", pad.left + plotW / 2, height - 6);
  ctx.save();
  ctx.translate(12, pad.top + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.fillText("Net GEX ($)", 0, 0);
  ctx.restore();
  ctx.textAlign = "left";
  ctx.strokeStyle = colors.axis;
  ctx.beginPath();
  ctx.moveTo(pad.left, pad.top);
  ctx.lineTo(pad.left, pad.top + plotH);
  ctx.lineTo(pad.left + plotW, pad.top + plotH);
  ctx.stroke();

  ctx.beginPath();
  curve.forEach((point, index) => {
    const x = xOf(point.price);
    const y = yOf(point.totalNetGex);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = colors.ink;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const markers = [
    { id: "spot", price: bucket.spot, color: colors.spot, text: "Spot" },
    ...(bucket.gammaFlip != null ? [{ id: "flip", price: bucket.gammaFlip, color: colors.flip, text: "Flip" }] : []),
  ];
  for (const marker of markers) {
    const x = xOf(marker.price);
    ctx.strokeStyle = marker.color;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, pad.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (hover) {
    const x = xOf(hover.price);
    const y = yOf(hover.totalNetGex);
    ctx.strokeStyle = colors.baseline;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, pad.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = colors.ink;
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  const placed = placeCurveVlineLabels(
    markers.map((marker) => ({ id: marker.id, x: xOf(marker.price), text: marker.text })),
    { minGap: 40, baseY: 12, stagger: 12 },
  );
  ctx.font = "11px ui-monospace, SF Mono, Menlo, Consolas, monospace";
  for (const label of placed) {
    const marker = markers.find((item) => item.id === label.id);
    ctx.fillStyle = marker?.color ?? colors.ink;
    ctx.textAlign = label.align;
    ctx.fillText(label.text, label.align === "right" ? label.x - 4 : label.x + 4, label.y);
  }
  ctx.textAlign = "left";
  wrap.dataset.gexCurveLabels = placed.map((label) => `${label.id}:${label.align}:${Math.round(label.y)}`).join(",");
  wrap.dataset.gexAxisX = "true";
  wrap.dataset.gexAxisY = "true";
  wrap.dataset.gexAxisXTitle = "Price";
  wrap.dataset.gexAxisYTitle = "Net GEX ($)";
  wrap.dataset.gexXTicks = xTicks.map((tick) => formatStrike(tick)).join("|");
  wrap.dataset.gexYTicks = yTicks.map((tick) => formatAxisGex(tick)).join("|");
  wrap.dataset.gexTickBoxes = serializeTickBoxes(xTickLabels);
  wrap.dataset.gexYTickYs = yTicks.map((tick) => yOf(tick).toFixed(1)).join("|");
  wrap.dataset.gexCanvasBg = colors.bg;
}

export function GexCurve({ bucket }: { bucket: GexBucket }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const theme = useGexTheme();
  const [hover, setHover] = useState<{ x: number; y: number; price: number; totalNetGex: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(220, Math.floor(rect.width));
      const height = Math.max(240, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintCurve(ctx, bucket, width, height, gexCanvasPalette(theme), wrap, hover);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [bucket, theme, hover]);

  const onMove = (event: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const curve = bucket.cumulativeCurve;
    if (!canvas || curve.length < 2) return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const padLeft = 64;
    const padRight = 14;
    const plotW = Math.max(1, rect.width - padLeft - padRight);
    const minX = Math.min(...curve.map((point) => point.price));
    const maxX = Math.max(...curve.map((point) => point.price));
    const price = minX + ((x - padLeft) / plotW) * (maxX - minX || 1);
    let best = curve[0];
    for (const point of curve) {
      if (Math.abs(point.price - price) < Math.abs(best.price - price)) best = point;
    }
    setHover({ x, y, price: best.price, totalNetGex: best.totalNetGex });
  };

  return (
    <div className="gex-chart-wrap" ref={wrapRef} data-gex-chart="curve">
      <canvas
        ref={canvasRef}
        aria-label="Cumulative gamma curve"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      />
      {hover ? (
        <div className="gex-tooltip" data-gex-curve-tooltip="true" style={{ left: Math.min(hover.x + 12, 160), top: Math.max(8, hover.y - 12) }}>
          <strong>Price {formatStrike(hover.price)}</strong>
          <span>Net GEX {formatGexUsd(hover.totalNetGex)}</span>
        </div>
      ) : null}
    </div>
  );
}

const EXPIRY_ROW_H = 24;

export function GexExpiryChart({ bucket, scaleMode }: { bucket: GexBucket; scaleMode: GexScaleMode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const theme = useGexTheme();
  const [hover, setHover] = useState<{ x: number; y: number; row: GexExpiryRow } | null>(null);
  const rows = bucket.byExpiry;

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const draw = () => {
      const colors = gexCanvasPalette(theme);
      const rect = wrap.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(220, Math.floor(rect.width));
      const pad = { top: 40, right: 12, bottom: 12, left: 78 };
      const contentH = pad.top + Math.max(rows.length, 1) * EXPIRY_ROW_H + pad.bottom;
      const height = Math.max(Math.floor(rect.height), contentH);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = colors.bg;
      ctx.fillRect(0, 0, width, height);
      const sorted = [...rows].sort((a, b) => a.dte - b.dte || a.expiry.localeCompare(b.expiry));
      if (sorted.length === 0) return;
      const plotW = width - pad.left - pad.right;
      const plotH = sorted.length * EXPIRY_ROW_H;
      const zeroX = pad.left;
      const scale = maxAbs(sorted.map((row) => row.netGex));
      const widthOf = (label: string) => ctx.measureText(label).width;
      const xTicks = gexMagnitudeTicks(scale, scaleMode, plotW, widthOf);
      const tickLabels = layoutMagnitudeTickLabels(xTicks, scale, scaleMode, pad.left, plotW, widthOf);

      ctx.font = "10px ui-monospace, SF Mono, Menlo, Consolas, monospace";
      ctx.fillStyle = colors.muted;
      ctx.textAlign = "left";
      ctx.fillText("Expiry / DTE", 8, 12);
      ctx.textAlign = "center";
      ctx.fillText(scaleMode === "log" ? "|Net GEX| (Log)" : "|Net GEX| (Linear)", pad.left + plotW / 2, 12);
      for (const item of tickLabels) {
        ctx.fillText(item.label, item.center, 26);
      }
      ctx.textAlign = "left";

      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      for (const tick of xTicks) {
        const x = zeroX + mapGexMagnitude(tick, scale, scaleMode) * Math.max(0, plotW - 4);
        ctx.beginPath();
        ctx.moveTo(x, pad.top);
        ctx.lineTo(x, pad.top + plotH);
        ctx.stroke();
      }

      const rowYs: number[] = [];
      sorted.forEach((row, index) => {
        const y = pad.top + index * EXPIRY_ROW_H + EXPIRY_ROW_H / 2;
        rowYs.push(y);
        if (hover?.row.expiry === row.expiry) {
          ctx.fillStyle = colors.hover;
          ctx.fillRect(0, y - EXPIRY_ROW_H / 2, width, EXPIRY_ROW_H);
        }
        ctx.fillStyle = colors.muted;
        ctx.textAlign = "right";
        ctx.fillText(formatExpiryDteLabel(row.expiry, row.dte), pad.left - 6, y + 3);
        const w = mapGexMagnitude(Math.abs(row.netGex), scale, scaleMode) * Math.max(0, plotW - 4);
        ctx.fillStyle = row.netGex >= 0 ? colors.posFill : colors.negFill;
        ctx.fillRect(zeroX, y - 7, w, 14);
      });

      ctx.strokeStyle = colors.baseline;
      ctx.beginPath();
      ctx.moveTo(zeroX, pad.top);
      ctx.lineTo(zeroX, pad.top + plotH);
      ctx.stroke();
      ctx.strokeStyle = colors.axis;
      ctx.beginPath();
      ctx.moveTo(pad.left, pad.top);
      ctx.lineTo(pad.left + plotW, pad.top);
      ctx.stroke();

      wrap.dataset.gexAxisX = "true";
      wrap.dataset.gexAxisY = "true";
      wrap.dataset.gexScale = scaleMode;
      wrap.dataset.gexZeroX = String(Math.round(zeroX));
      wrap.dataset.gexPlotLeft = String(Math.round(pad.left));
      wrap.dataset.gexAxisTicks = xTicks.map((tick) => formatAxisGexMagnitude(tick)).join("|");
      wrap.dataset.gexTickBoxes = serializeTickBoxes(tickLabels);
      wrap.dataset.gexExpiryLabels = sorted.map((row) => formatExpiryDteLabel(row.expiry, row.dte)).join("|");
      wrap.dataset.gexRowYs = rowYs.map((y) => String(Math.round(y))).join(",");
      wrap.dataset.gexAxisXTitle = scaleMode === "log" ? "|Net GEX| (Log)" : "|Net GEX| (Linear)";
      wrap.dataset.gexAxisYTitle = "Expiry / DTE";
      wrap.dataset.gexCanvasBg = colors.bg;
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [bucket, hover, rows, scaleMode, theme]);

  const onMove = (event: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || rows.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const sorted = [...rows].sort((a, b) => a.dte - b.dte || a.expiry.localeCompare(b.expiry));
    const index = Math.floor((y - 40) / EXPIRY_ROW_H);
    const row = sorted[index];
    if (!row) {
      setHover(null);
      return;
    }
    setHover({ x: event.clientX - rect.left, y, row });
  };

  return (
    <div className="gex-chart-wrap gex-expiry-chart" ref={wrapRef} data-gex-chart="expiry">
      <canvas
        ref={canvasRef}
        aria-label="GEX by expiry"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      />
      {hover ? (
        <div className="gex-tooltip" data-gex-expiry-tooltip="true" style={{ left: Math.min(hover.x + 12, 140), top: Math.max(8, hover.y - 12) }}>
          <strong>{formatExpiryDteLabel(hover.row.expiry, hover.row.dte)}</strong>
          <span>Expiry {hover.row.expiry}</span>
          <span>DTE {hover.row.dte}</span>
          <span>Net GEX {formatGexUsd(hover.row.netGex)}</span>
          <span>Call GEX {formatGexUsd(hover.row.callGex)}</span>
          <span>Put GEX {formatGexUsd(hover.row.putGex)}</span>
          <span>{hover.row.sharePct.toFixed(1)}% of gross gamma</span>
        </div>
      ) : null}
    </div>
  );
}
