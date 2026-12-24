"use client";

import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { GexBucket } from "@/lib/gex/calc.ts";
import { distancePct, formatEtStamp, formatGexUsd, formatSpot, formatStrike } from "@/lib/gex/format.ts";
import {
  DEFAULT_GEX_KPI_HEIGHT,
  clampGexKpiHeight,
  isCompactGexKpi,
  readGexKpiHeight,
  writeGexKpiHeight,
} from "@/lib/gex/kpi-height.ts";

export function GexKpiPanel({
  bucket,
  sourceAsof,
  onHeight,
}: {
  bucket: GexBucket | null;
  sourceAsof: string | null;
  onHeight?: (height: number) => void;
}) {
  const [height, setHeight] = useState(DEFAULT_GEX_KPI_HEIGHT);
  const compact = isCompactGexKpi(height);

  useEffect(() => {
    const start = window.setTimeout(() => {
      const next = readGexKpiHeight(window.localStorage);
      setHeight(next);
      onHeight?.(next);
    }, 0);
    return () => window.clearTimeout(start);
  }, [onHeight]);

  const applyHeight = (next: number) => {
    const clamped = clampGexKpiHeight(next);
    setHeight(clamped);
    onHeight?.(clamped);
    try {
      writeGexKpiHeight(window.localStorage, clamped);
    } catch {
      /* Height stays in memory for this session. */
    }
  };

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = height;
    const move = (moveEvent: PointerEvent) => {
      applyHeight(startHeight + (moveEvent.clientY - startY));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  return (
    <section
      className={`gex-kpi-dock${compact ? " is-compact" : ""}`}
      data-gex-kpi-panel="true"
      data-gex-kpi-compact={compact ? "true" : "false"}
      style={{ height }}
      aria-label="GEX key levels"
    >
      <div className="gex-kpis">
        <article className="gex-kpi"><span>Spot</span><strong>{formatSpot(bucket?.spot)}</strong><em>{sourceAsof ? formatEtStamp(sourceAsof) : "—"}</em></article>
        <article className="gex-kpi">
          <span>Net GEX</span>
          <strong>{formatGexUsd(bucket?.netGex)}</strong>
          <em className={bucket?.regime === "negative" ? "is-neg" : "is-pos"}>{bucket ? (bucket.regime === "positive" ? "Positive γ" : "Negative γ") : "—"}</em>
        </article>
        <article className="gex-kpi"><span>Call Wall</span><strong className="is-pos">{formatStrike(bucket?.callWall)}</strong><em>{distancePct(bucket?.callWall, bucket?.spot ?? 0)}</em></article>
        <article className="gex-kpi"><span>Put Wall</span><strong className="is-neg">{formatStrike(bucket?.putWall)}</strong><em>{distancePct(bucket?.putWall, bucket?.spot ?? 0)}</em></article>
        <article className="gex-kpi"><span>Gamma Flip</span><strong className="is-flip">{bucket?.gammaFlip != null ? bucket.gammaFlip.toFixed(2) : "—"}</strong><em>{bucket?.gammaFlip != null && bucket.spot ? (bucket.spot >= bucket.gammaFlip ? "spot above flip" : "spot below flip") : "—"} {distancePct(bucket?.gammaFlip, bucket?.spot ?? 0)}</em></article>
        <article className="gex-kpi"><span>Max Pin</span><strong className="is-pin">{formatStrike(bucket?.pinStrike)}</strong><em>{bucket ? formatGexUsd(Math.abs(bucket.callGex) + Math.abs(bucket.putGex)) : "—"}</em></article>
      </div>
      <div
        className="gex-kpi-resizer"
        data-gex-kpi-resizer="true"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize GEX KPI panel"
        aria-valuemin={42}
        aria-valuemax={180}
        aria-valuenow={height}
        onPointerDown={onResizePointerDown}
        onDoubleClick={() => applyHeight(DEFAULT_GEX_KPI_HEIGHT)}
      >
        <span className="gex-kpi-grip" aria-hidden="true" />
      </div>
    </section>
  );
}
