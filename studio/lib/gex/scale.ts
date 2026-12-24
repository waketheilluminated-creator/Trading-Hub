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

export function gexMagnitudeTicks(maxAbs: number, mode: GexScaleMode, plotWidth = 280): number[] {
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
  return thinMagnitudeTicks(ticks, maxAbs, mode, plotWidth);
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
  minGap = 36,
): number[] {
  if (ticks.length <= 2 || !(plotWidth > 0) || !(max > min)) return ticks;
  const xOf = (value: number) => ((value - min) / (max - min)) * plotWidth;
  const kept: number[] = [];
  let lastX = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < ticks.length; i += 1) {
    const tick = ticks[i];
    const x = xOf(tick);
    const isEdge = i === 0 || i === ticks.length - 1;
    if (isEdge || x - lastX >= minGap) {
      if (!isEdge) {
        const lastTickX = xOf(ticks[ticks.length - 1]);
        if (lastTickX - x < minGap) continue;
      }
      kept.push(tick);
      lastX = x;
    }
  }
  if (kept[0] !== ticks[0]) kept.unshift(ticks[0]);
  if (kept[kept.length - 1] !== ticks[ticks.length - 1]) kept.push(ticks[ticks.length - 1]);
  return uniqueSorted(kept);
}

export function thinMagnitudeTicks(
  ticks: number[],
  maxAbs: number,
  mode: GexScaleMode,
  plotWidth: number,
): number[] {
  if (ticks.length <= 2 || !(plotWidth > 0) || !(maxAbs > 0)) return ticks;
  const minGap = 36;
  const kept: number[] = [];
  let lastX = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < ticks.length; i += 1) {
    const tick = ticks[i];
    const x = mapGexMagnitude(tick, maxAbs, mode) * plotWidth;
    const isEdge = i === 0 || i === ticks.length - 1;
    if (isEdge || x - lastX >= minGap) {
      if (!isEdge && ticks.length > 1) {
        const lastTick = ticks[ticks.length - 1];
        const lastTickX = mapGexMagnitude(lastTick, maxAbs, mode) * plotWidth;
        if (lastTickX - x < minGap) continue;
      }
      kept.push(tick);
      lastX = x;
    }
  }
  if (kept[0] !== ticks[0]) kept.unshift(ticks[0]);
  if (kept[kept.length - 1] !== ticks[ticks.length - 1]) kept.push(ticks[ticks.length - 1]);
  return uniqueSorted(kept);
}
