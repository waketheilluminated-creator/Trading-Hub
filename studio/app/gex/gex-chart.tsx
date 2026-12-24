"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { GexBucket, GexStrikeRow } from "@/lib/gex/calc.ts";
import { formatGexUsd, formatIv, formatOi, formatStrike } from "@/lib/gex/format.ts";
import type { PriceToY } from "./gex-candles";

export type GexLadderMode = "net" | "split";

type Hover = { x: number; y: number; row: GexStrikeRow } | null;

const COLORS = {
  bg: "#000000",
  muted: "#8C8C8C",
  pos: "#089981",
  neg: "#F23645",
  spot: "#2962FF",
  flip: "#FF9800",
  hover: "#222222",
};

function maxAbs(values: number[]): number {
  return Math.max(1, ...values.map((value) => Math.abs(value)));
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

      const pad = { top: 8, right: 78, bottom: 8, left: 8 };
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

      ctx.strokeStyle = "#303030";
      ctx.beginPath();
      ctx.moveTo(midX, 0);
      ctx.lineTo(midX, height);
      ctx.stroke();

      strikes.forEach((row, index) => {
        const y = yOf(row.strike, index);
        if (y < -8 || y > height + 8) return;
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
          ctx.fillStyle = "rgba(8,153,129,0.85)";
          ctx.fillRect(midX, y - barH / 2, callW, barH);
          ctx.fillStyle = "rgba(242,54,69,0.85)";
          ctx.fillRect(midX - putW, y - barH / 2, putW, barH);
        } else {
          const w = (Math.abs(row.netGex) / scale) * (plotW / 2 - 4);
          ctx.fillStyle = row.netGex >= 0 ? "rgba(8,153,129,0.85)" : "rgba(242,54,69,0.85)";
          if (row.netGex >= 0) ctx.fillRect(midX, y - barH / 2, w, barH);
          else ctx.fillRect(midX - w, y - barH / 2, w, barH);
        }
      });

      const tag = (price: number | null, color: string, label: string, dashed: boolean) => {
        if (price == null) return;
        const y = priceToY?.(price);
        const fallbackIndex = strikes.findIndex((row) => row.strike === price);
        const yy = y != null ? y : fallbackIndex >= 0 ? yOf(price, fallbackIndex) : null;
        if (yy == null) return;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        if (dashed) ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(pad.left, yy);
        ctx.lineTo(pad.left + plotW, yy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = "11px -apple-system, BlinkMacSystemFont, Trebuchet MS, sans-serif";
        const textW = ctx.measureText(label).width + 10;
        ctx.fillStyle = color;
        ctx.fillRect(pad.left + plotW + 4, yy - 8, textW, 16);
        ctx.fillStyle = "#000";
        ctx.fillText(label, pad.left + plotW + 9, yy + 4);
        ctx.restore();
      };
      tag(bucket.spot, COLORS.spot, `Spot ${bucket.spot.toFixed(2)}`, false);
      tag(bucket.callWall, COLORS.pos, `CW ${formatStrike(bucket.callWall)}`, true);
      tag(bucket.putWall, COLORS.neg, `PW ${formatStrike(bucket.putWall)}`, true);
      tag(bucket.gammaFlip, COLORS.flip, `Flip ${bucket.gammaFlip?.toFixed(0) ?? ""}`, true);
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
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);
      const curve = bucket.cumulativeCurve;
      if (curve.length < 2) return;
      const pad = { top: 16, right: 12, bottom: 24, left: 12 };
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
      ctx.fillStyle = "rgba(8,153,129,0.10)";
      ctx.fillRect(pad.left, pad.top, plotW, Math.max(0, zeroY - pad.top));
      ctx.fillStyle = "rgba(242,54,69,0.10)";
      ctx.fillRect(pad.left, zeroY, plotW, Math.max(0, pad.top + plotH - zeroY));
      ctx.beginPath();
      curve.forEach((point, index) => {
        const x = xOf(point.price);
        const y = yOf(point.totalNetGex);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = "#B8B8B8";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const vline = (price: number, color: string) => {
        const x = xOf(price);
        ctx.strokeStyle = color;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(x, pad.top);
        ctx.lineTo(x, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
      };
      vline(bucket.spot, "#2962FF");
      if (bucket.gammaFlip != null) vline(bucket.gammaFlip, "#FF9800");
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
