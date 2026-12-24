export type GexScaleMode = "log" | "linear";

export const GEX_SCALE_STORAGE_KEY = "th-gex-scale";
export const GEX_SCALE_EVENT = "th-gex-scale-change";

/** Only the exact string "linear" selects linear; anything else (missing, forged) is log. */
export function parseGexScaleMode(value: unknown): GexScaleMode {
  return value === "linear" ? "linear" : "log";
}

export function readStoredGexScale(storage: { getItem(key: string): string | null } | null | undefined): GexScaleMode {
  try {
    return parseGexScaleMode(storage?.getItem(GEX_SCALE_STORAGE_KEY));
  } catch {
    return "log";
  }
}

export function writeStoredGexScale(
  storage: { setItem(key: string, value: string): void } | null | undefined,
  mode: GexScaleMode,
): void {
  try {
    storage?.setItem(GEX_SCALE_STORAGE_KEY, parseGexScaleMode(mode));
  } catch {
    // Private mode / quota: scale still applies for this page view.
  }
}

export function gexLogKnee(maxAbs: number): number {
  if (!(maxAbs > 0) || !Number.isFinite(maxAbs)) return 1;
  if (maxAbs < 1e7) return Math.max(1e3, maxAbs / 1000);
  return Math.max(1e6, 10 ** (Math.floor(Math.log10(maxAbs)) - 3));
}

export function mapGexMagnitude(absValue: number, maxAbs: number, mode: GexScaleMode): number {
  const abs = Math.abs(absValue);
  if (!Number.isFinite(abs) || abs <= 0) return 0;
  if (!(maxAbs > 0) || !Number.isFinite(maxAbs)) return 0;
  const clamped = Math.min(abs, maxAbs);
  switch (mode) {
    case "linear":
      return clamped / maxAbs;
    case "log": {
      const knee = gexLogKnee(maxAbs);
      const denom = Math.log10(1 + maxAbs / knee);
      if (!(denom > 0) || !Number.isFinite(denom)) return clamped / maxAbs;
      return Math.min(1, Math.log10(1 + clamped / knee) / denom);
    }
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
}

export function formatAxisGexMagnitude(value: number): string {
  if (!Number.isFinite(value) || value === 0) return "$0";
  const abs = Math.abs(value);
  const compact = (scaled: number, suffix: string) => {
    const text = Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(2).replace(/\.?0+$/, "");
    return `$${text}${suffix}`;
  };
  if (abs >= 1e12) return compact(abs / 1e12, "T");
  if (abs >= 1e9) return compact(abs / 1e9, "B");
  if (abs >= 1e6) return compact(abs / 1e6, "M");
  if (abs >= 1e3) return compact(abs / 1e3, "K");
  return `$${abs.toFixed(0)}`;
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values.map((value) => Number(value.toPrecision(12))))].sort((a, b) => a - b);
}

export type AxisTickLabel = {
  tick: number;
  label: string;
  left: number;
  right: number;
  center: number;
};

export type LabelWidthFn = (label: string) => number;

/** 10px monospace estimate used by unit tests; canvas passes measureText instead. */
export function estimateAxisLabelWidth(label: string): number {
  return Math.max(8, label.length * 6.5);
}

export function layoutCenteredLabel(
  label: string,
  tickX: number,
  plotLeft: number,
  plotRight: number,
  widthOf: LabelWidthFn = estimateAxisLabelWidth,
): AxisTickLabel {
  const width = Math.max(8, widthOf(label));
  const half = width / 2;
  const minCenter = plotLeft + half;
  const maxCenter = Math.max(minCenter, plotRight - half);
  const center = Math.min(Math.max(tickX, minCenter), maxCenter);
  return { tick: 0, label, left: center - half, right: center + half, center };
}

export function serializeTickBoxes(labels: AxisTickLabel[]): string {
  return labels.map((item) => `${item.label}:${item.left.toFixed(1)}:${item.right.toFixed(1)}`).join("|");
}

function boxesClear(a: AxisTickLabel, b: AxisTickLabel, minClearance: number): boolean {
  return a.right + minClearance <= b.left || b.right + minClearance <= a.left;
}

export function layoutMagnitudeTickLabels(
  ticks: number[],
  maxAbs: number,
  mode: GexScaleMode,
  plotLeft: number,
  plotWidth: number,
  widthOf: LabelWidthFn = estimateAxisLabelWidth,
): AxisTickLabel[] {
  const plotRight = plotLeft + plotWidth;
  return ticks.map((tick) => {
    const label = formatAxisGexMagnitude(tick);
    const tickX = plotLeft + mapGexMagnitude(tick, maxAbs, mode) * Math.max(0, plotWidth - 4);
    return { ...layoutCenteredLabel(label, tickX, plotLeft, plotRight, widthOf), tick };
  });
}

export function gexMagnitudeTicks(
  maxAbs: number,
  mode: GexScaleMode,
  plotWidth = 280,
  widthOf: LabelWidthFn = estimateAxisLabelWidth,
): number[] {
  if (!(maxAbs > 0) || !Number.isFinite(maxAbs)) return [0];
  let ticks: number[];
  switch (mode) {
    case "linear":
      ticks = uniqueSorted([0, maxAbs / 2, maxAbs]);
      break;
    case "log": {
      const minTick = maxAbs >= 1e9 ? 1e7 : maxAbs >= 1e6 ? 1e5 : maxAbs >= 1e3 ? 10 : Math.max(maxAbs / 100, 1);
      const next = [0];
      for (let value = minTick; value < maxAbs * 0.98; value *= 10) next.push(value);
      next.push(maxAbs);
      ticks = uniqueSorted(next);
      break;
    }
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
  return thinMagnitudeTicks(ticks, maxAbs, mode, plotWidth, 8, widthOf);
}

export function formatExpiryDteLabel(expiry: string, dte: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expiry);
  const stamp = match ? `${match[2]}/${match[3]}` : expiry;
  const days = Number.isFinite(dte) ? Math.max(0, Math.round(dte)) : 0;
  return `${stamp} · ${days}D`;
}

export function thinLinearTicks(
  ticks: number[],
  min: number,
  max: number,
  plotWidth: number,
  minClearance = 8,
  format: (tick: number) => string = (tick) => String(tick),
  widthOf: LabelWidthFn = estimateAxisLabelWidth,
): number[] {
  if (ticks.length <= 2 || !(plotWidth > 0) || !(max > min)) return ticks;
  const xOf = (value: number) => ((value - min) / (max - min)) * plotWidth;
  return thinTicksByLabelBoxes(
    ticks,
    (tick) => layoutCenteredLabel(format(tick), xOf(tick), 0, plotWidth, widthOf),
    minClearance,
  );
}

export function thinMagnitudeTicks(
  ticks: number[],
  maxAbs: number,
  mode: GexScaleMode,
  plotWidth: number,
  minClearance = 8,
  widthOf: LabelWidthFn = estimateAxisLabelWidth,
): number[] {
  if (ticks.length <= 2 || !(plotWidth > 0) || !(maxAbs > 0)) return ticks;
  return thinTicksByLabelBoxes(
    ticks,
    (tick) => layoutMagnitudeTickLabels([tick], maxAbs, mode, 0, plotWidth, widthOf)[0],
    minClearance,
  );
}

function thinTicksByLabelBoxes(
  ticks: number[],
  boxOf: (tick: number) => AxisTickLabel,
  minClearance: number,
): number[] {
  if (ticks.length <= 2) return ticks;
  const first = ticks[0];
  const last = ticks[ticks.length - 1];
  const accepted: AxisTickLabel[] = [boxOf(first), boxOf(last)];
  const kept = [first];
  for (let i = 1; i < ticks.length - 1; i += 1) {
    const tick = ticks[i];
    const box = boxOf(tick);
    if (accepted.every((other) => boxesClear(box, other, minClearance))) {
      kept.push(tick);
      accepted.push(box);
    }
  }
  kept.push(last);
  return uniqueSorted(kept);
}
