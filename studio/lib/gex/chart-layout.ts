import { formatGexUsd } from "./format.ts";

export type LevelLabel = {
  id: string;
  y: number;
  label: string;
};

export function formatAxisGex(value: number): string {
  if (!Number.isFinite(value) || value === 0) return "$0";
  const sign = value < 0 ? "-" : "+";
  const abs = Math.abs(value);
  const compact = (scaled: number, suffix: string) => {
    const text = Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(2).replace(/\.?0+$/, "");
    return `${sign}$${text}${suffix}`;
  };
  if (abs >= 1e12) return compact(abs / 1e12, "T");
  if (abs >= 1e9) return compact(abs / 1e9, "B");
  if (abs >= 1e6) return compact(abs / 1e6, "M");
  if (abs >= 1e3) return compact(abs / 1e3, "K");
  return `${sign}$${abs.toFixed(0)}`;
}

export function netRegimeLabel(netGex: number | null | undefined, regime: "positive" | "negative" | null | undefined): string {
  const gamma = regime === "negative" ? "-γ" : "+γ";
  return `Net ${formatGexUsd(netGex)} · ${gamma}`;
}

export function niceAxisTicks(min: number, max: number, count: number): number[] {
  if (!(count >= 2) || !Number.isFinite(min) || !Number.isFinite(max)) return [min, max];
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const span = hi - lo || 1;
  const raw = span / (count - 1);
  const mag = 10 ** Math.floor(Math.log10(Math.abs(raw) || 1));
  const nice = [1, 2, 2.5, 5, 10].map((step) => step * mag).find((step) => step >= raw) ?? mag * 10;
  const start = Math.ceil((lo - nice * 1e-9) / nice) * nice;
  const ticks: number[] = [];
  for (let value = start; value <= hi + nice * 1e-9; value += nice) {
    ticks.push(Number(value.toPrecision(12)));
  }
  if (lo < 0 && hi > 0 && !ticks.includes(0)) ticks.push(0);
  return ticks.sort((a, b) => a - b);
}

export type CurveVlineLabel = {
  id: string;
  x: number;
  text: string;
};

export type PlacedCurveVlineLabel = CurveVlineLabel & {
  align: "left" | "right";
  y: number;
};

export function placeCurveVlineLabels(
  labels: CurveVlineLabel[],
  options: { minGap: number; baseY: number; stagger: number },
): PlacedCurveVlineLabel[] {
  const sorted = [...labels].sort((a, b) => a.x - b.x);
  if (sorted.length < 2 || Math.abs(sorted[1].x - sorted[0].x) >= options.minGap) {
    return sorted.map((item) => ({ ...item, align: "left", y: options.baseY }));
  }
  return [
    { ...sorted[0], align: "right", y: options.baseY },
    { ...sorted[1], align: "left", y: options.baseY + options.stagger },
    ...sorted.slice(2).map((item) => ({ ...item, align: "left" as const, y: options.baseY })),
  ];
}

export function stackLevelLabels(
  labels: LevelLabel[],
  bounds: { minGap: number; minY: number; maxY: number },
): LevelLabel[] {
  const next = labels.map((item) => ({ ...item }));
  const order = next.map((_, index) => index).sort((a, b) => next[a].y - next[b].y);
  for (let i = 1; i < order.length; i += 1) {
    const prev = next[order[i - 1]];
    const current = next[order[i]];
    if (current.y - prev.y < bounds.minGap) current.y = prev.y + bounds.minGap;
  }
  const separate = () => {
    for (let i = 1; i < order.length; i += 1) {
      const prev = next[order[i - 1]];
      const current = next[order[i]];
      if (current.y - prev.y < bounds.minGap) current.y = prev.y + bounds.minGap;
    }
  };
  separate();
  const last = next[order[order.length - 1]];
  if (last && last.y > bounds.maxY) {
    const shift = last.y - bounds.maxY;
    for (const index of order) next[index].y -= shift;
  }
  const first = next[order[0]];
  if (first && first.y < bounds.minY) {
    const shift = bounds.minY - first.y;
    for (const index of order) next[index].y += shift;
  }
  separate();
  return next;
}
