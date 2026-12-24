"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { GexBucket, GexStrikeRow } from "@/lib/gex/calc.ts";
import { formatAxisGex, netRegimeLabel, niceAxisTicks, placeCurveVlineLabels, stackLevelLabels } from "@/lib/gex/chart-layout.ts";
import { formatGexUsd, formatIv, formatOi, formatStrike } from "@/lib/gex/format.ts";
import type { PriceToY } from "./gex-candles";

export type GexLadderMode = "net" | "split";

type Hover = { x: number; y: number; row: GexStrikeRow } | null;

const COLORS = {
  bg: "#0B0E11",
  muted: "#848E9C",
  grid: "rgba(255,255,255,0.035)",
  axis: "rgba(255,255,255,0.06)",
  pos: "#0ECB81",
  neg: "#F6465D",
  spot: "#EAECEF",
  flip: "#848E9C",
  pin: "#5E6673",
  hover: "rgba(255,255,255,0.05)",
  ink: "#EAECEF",
};

function maxAbs(values: number[]): number {
  return Math.max(1, ...values.map((value) => Math.abs(value)));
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

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  color: string,
  maxRight: number,
) {
  ctx.font = "11px ui-monospace, SF Mono, Menlo, Consolas, monospace";
  const textW = ctx.measureText(label).width + 8;
  const left = Math.max(4, Math.min(x, maxRight - textW));
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(left, y - 8, textW, 16);
  ctx.fillStyle = color;
  ctx.fillText(label, left + 4, y + 4);
}

export function GexLadder({
  bucket,
  mode,
  highlightStrike,
  priceToY,
  scaleTick,
  onHoverStrike,
}: {
  bucket: GexBucket;
  mode: GexLadderMode;
  highlightStrike: number | null;
  priceToY: PriceToY | null;
  scaleTick: number;
  onHoverStrike: (strike: number | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover>(null);
  const strikes = [...bucket.strikes].sort((a, b) => b.strike - a.strike);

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
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(0, 0, width, height);

      const pad = { top: 10, right: 124, bottom: 24, left: 46 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;
      const midX = pad.left + plotW / 2;
      const scale = mode === "split"
        ? maxAbs(strikes.flatMap((row) => [row.callGex, row.putGex]))
        : maxAbs(strikes.map((row) => row.netGex));

      const yOf = (strike: number, index: number) => {
        const mapped = priceToY?.(strike);
        if (mapped != null && Number.isFinite(mapped)) return mapped;
        if (strikes.length <= 1) return pad.top + plotH / 2;
        return pad.top + (index / (strikes.length - 1)) * plotH;
      };

      const xTicks = niceAxisTicks(-scale, scale, 5);
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      for (const tick of xTicks) {
        const x = midX + (tick / scale) * (plotW / 2 - 4);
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

      ctx.fillStyle = COLORS.muted;
      ctx.font = "10px ui-monospace, SF Mono, Menlo, Consolas, monospace";
      ctx.textAlign = "right";
      for (const strike of yTicks) {
        const index = strikes.findIndex((row) => row.strike === strike);
        const y = priceToY?.(strike) ?? (index >= 0 ? yOf(strike, index) : null);
        if (y == null || y < pad.top - 2 || y > pad.top + plotH + 2) continue;
        ctx.strokeStyle = COLORS.grid;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(formatStrike(strike), pad.left - 6, y + 3);
      }
      ctx.textAlign = "left";

      ctx.strokeStyle = COLORS.axis;
      ctx.beginPath();
      ctx.moveTo(pad.left, pad.top);
      ctx.lineTo(pad.left, pad.top + plotH);
      ctx.lineTo(pad.left + plotW, pad.top + plotH);
      ctx.stroke();
      ctx.strokeStyle = "#5E6673";
      ctx.beginPath();
      ctx.moveTo(midX, pad.top);
      ctx.lineTo(midX, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = COLORS.muted;
      ctx.textAlign = "center";
      for (const tick of xTicks) {
        const x = midX + (tick / scale) * (plotW / 2 - 4);
        ctx.fillText(formatAxisGex(tick), x, height - 8);
      }
      ctx.textAlign = "left";

      strikes.forEach((row, index) => {
        const y = yOf(row.strike, index);
        if (y < pad.top - 8 || y > pad.top + plotH + 8) return;
        const nextY = index < strikes.length - 1 ? yOf(strikes[index + 1].strike, index + 1) : y + 8;
        const pitch = Math.max(3, Math.min(14, Math.abs(nextY - y) || 6));
        if (highlightStrike === row.strike || hover?.row.strike === row.strike) {
          ctx.fillStyle = COLORS.hover;
          ctx.fillRect(pad.left, y - pitch / 2, plotW, pitch);
        }
        const barH = Math.max(2, pitch - 1);
        if (mode === "split") {
          const callW = (Math.abs(row.callGex) / scale) * (plotW / 2 - 4);
          const putW = (Math.abs(row.putGex) / scale) * (plotW / 2 - 4);
          ctx.fillStyle = "rgba(14,203,129,0.88)";
          ctx.fillRect(midX, y - barH / 2, callW, barH);
          ctx.fillStyle = "rgba(246,70,93,0.88)";
          ctx.fillRect(midX - putW, y - barH / 2, putW, barH);
        } else {
          const w = (Math.abs(row.netGex) / scale) * (plotW / 2 - 4);
          ctx.fillStyle = row.netGex >= 0 ? "rgba(14,203,129,0.88)" : "rgba(246,70,93,0.88)";
          if (row.netGex >= 0) ctx.fillRect(midX, y - barH / 2, w, barH);
          else ctx.fillRect(midX - w, y - barH / 2, w, barH);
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
        { id: "spot", price: bucket.spot, color: COLORS.spot, label: `Spot ${bucket.spot.toFixed(2)}`, dashed: false },
        { id: "cw", price: bucket.callWall, color: COLORS.pos, label: `CW ${formatStrike(bucket.callWall)}`, dashed: true },
        { id: "pw", price: bucket.putWall, color: COLORS.neg, label: `PW ${formatStrike(bucket.putWall)}`, dashed: true },
        { id: "flip", price: bucket.gammaFlip, color: COLORS.flip, label: `Flip ${bucket.gammaFlip != null ? bucket.gammaFlip.toFixed(2) : ""}`, dashed: true },
        { id: "pin", price: bucket.pinStrike, color: COLORS.pin, label: `Pin ${formatStrike(bucket.pinStrike)}`, dashed: true },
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

      const stacked = stackLevelLabels(
        rawLevels.map((level) => ({ id: level.id, y: level.y, label: level.label })),
        { minGap: 16, minY: 10, maxY: height - 28 },
      );
      for (const item of stacked) {
        const level = rawLevels.find((entry) => entry.id === item.id);
        if (!level) continue;
        drawPill(ctx, pad.left + plotW + 6, item.y, item.label, level.color, width - 6);
      }

      wrap.dataset.gexAxisX = "true";
      wrap.dataset.gexAxisY = "true";
      wrap.dataset.gexLevels = rawLevels.map((level) => level.id).join(",");
      wrap.dataset.gexLevelLabels = stacked.map((item) => item.label).join("|");
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [bucket, mode, highlightStrike, hover, priceToY, scaleTick, strikes]);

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

export function GexCurve({ bucket }: { bucket: GexBucket }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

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
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(0, 0, width, height);
      const curve = bucket.cumulativeCurve;
      if (curve.length < 2) return;
      const pad = { top: 28, right: 14, bottom: 28, left: 58 };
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
      ctx.fillStyle = "rgba(14,203,129,0.10)";
      ctx.fillRect(pad.left, pad.top, plotW, Math.max(0, zeroY - pad.top));
      ctx.fillStyle = "rgba(246,70,93,0.10)";
      ctx.fillRect(pad.left, zeroY, plotW, Math.max(0, pad.top + plotH - zeroY));

      const xTicks = niceAxisTicks(minX, maxX, 6);
      const yTicks = niceAxisTicks(-maxY, maxY, 5);
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      for (const tick of xTicks) {
        const x = xOf(tick);
        ctx.beginPath();
        ctx.moveTo(x, pad.top);
        ctx.lineTo(x, pad.top + plotH);
        ctx.stroke();
      }
      ctx.font = "10px ui-monospace, SF Mono, Menlo, Consolas, monospace";
      ctx.fillStyle = COLORS.muted;
      ctx.textAlign = "right";
      for (const tick of yTicks) {
        const y = yOf(tick);
        ctx.strokeStyle = tick === 0 ? "#5E6673" : COLORS.grid;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();
        ctx.fillText(formatAxisGex(tick), pad.left - 6, y + 3);
      }
      ctx.textAlign = "center";
      for (const tick of xTicks) {
        ctx.fillText(formatStrike(tick), xOf(tick), height - 8);
      }
      ctx.textAlign = "left";
      ctx.strokeStyle = COLORS.axis;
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
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const markers = [
        { id: "spot", price: bucket.spot, color: COLORS.spot, text: "Spot" },
        ...(bucket.gammaFlip != null ? [{ id: "flip", price: bucket.gammaFlip, color: COLORS.flip, text: "Flip" }] : []),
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
      const placed = placeCurveVlineLabels(
        markers.map((marker) => ({ id: marker.id, x: xOf(marker.price), text: marker.text })),
        { minGap: 40, baseY: 12, stagger: 12 },
      );
      ctx.font = "11px ui-monospace, SF Mono, Menlo, Consolas, monospace";
      for (const label of placed) {
        const marker = markers.find((item) => item.id === label.id);
        ctx.fillStyle = marker?.color ?? COLORS.ink;
        ctx.textAlign = label.align;
        ctx.fillText(label.text, label.align === "right" ? label.x - 4 : label.x + 4, label.y);
      }
      ctx.textAlign = "left";
      wrap.dataset.gexCurveLabels = placed.map((label) => `${label.id}:${label.align}:${Math.round(label.y)}`).join(",");
      wrap.dataset.gexAxisX = "true";
      wrap.dataset.gexAxisY = "true";
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [bucket]);

  return (
    <div className="gex-chart-wrap" ref={wrapRef} data-gex-chart="curve">
      <canvas ref={canvasRef} aria-label="Cumulative gamma curve" />
    </div>
  );
}

export function GexExpiryChart({ bucket }: { bucket: GexBucket }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(220, Math.floor(rect.width));
      const height = Math.max(220, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(0, 0, width, height);
      const rows = bucket.byExpiry;
      if (rows.length === 0) return;
      const pad = { top: 16, right: 12, bottom: 36, left: 58 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;
      const maxY = maxAbs(rows.map((row) => row.netGex));
      const yOf = (value: number) => pad.top + plotH / 2 - (value / maxY) * (plotH / 2 - 4);
      const yTicks = niceAxisTicks(-maxY, maxY, 5);
      ctx.font = "10px ui-monospace, SF Mono, Menlo, Consolas, monospace";
      ctx.textAlign = "right";
      for (const tick of yTicks) {
        const y = yOf(tick);
        ctx.strokeStyle = tick === 0 ? "#5E6673" : COLORS.grid;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(formatAxisGex(tick), pad.left - 6, y + 3);
      }
      ctx.strokeStyle = COLORS.axis;
      ctx.beginPath();
      ctx.moveTo(pad.left, pad.top);
      ctx.lineTo(pad.left, pad.top + plotH);
      ctx.lineTo(pad.left + plotW, pad.top + plotH);
      ctx.stroke();
      const slot = plotW / rows.length;
      rows.forEach((row, index) => {
        const x = pad.left + slot * index + slot * 0.2;
        const barW = slot * 0.6;
        const y = yOf(row.netGex);
        const zero = yOf(0);
        ctx.fillStyle = row.netGex >= 0 ? "rgba(14,203,129,0.88)" : "rgba(246,70,93,0.88)";
        ctx.fillRect(x, Math.min(y, zero), barW, Math.max(2, Math.abs(zero - y)));
        ctx.fillStyle = COLORS.muted;
        ctx.textAlign = "center";
        ctx.fillText(row.expiry.slice(5), x + barW / 2, height - 16);
        ctx.fillText(`${row.dte}D`, x + barW / 2, height - 6);
      });
      ctx.textAlign = "left";
      wrap.dataset.gexAxisX = "true";
      wrap.dataset.gexAxisY = "true";
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [bucket]);

  return (
    <div className="gex-chart-wrap" ref={wrapRef} data-gex-chart="expiry">
      <canvas ref={canvasRef} aria-label="GEX by expiry" />
    </div>
  );
}
