/**
 * Chart coordinate conversion for mobile placement.
 * Whitespace has no bar time, so the logical index is stepped by the bar interval.
 */

export function intervalSeconds(interval: string): number | null {
  switch (interval) {
    case "1":
    case "1m":
      return 60;
    case "5":
    case "5m":
      return 300;
    case "15":
    case "15m":
      return 900;
    case "30":
    case "30m":
      return 1800;
    case "60":
    case "1h":
      return 3600;
    case "240":
    case "4h":
      return 14400;
    case "D":
    case "1D":
      return 86_400;
    default:
      return null;
  }
}

export function priceFromCoordinate(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** In-range bars keep coordinateToTime. Outside the data, step from the last bar. */
export function extrapolateTime(input: {
  coordinateTime: number | null;
  logical: number | null;
  lastBarTime: number;
  lastLogical: number;
  intervalSec: number;
}): number | null {
  if (typeof input.coordinateTime === "number" && Number.isFinite(input.coordinateTime)) return input.coordinateTime;
  if (input.logical == null || !Number.isFinite(input.logical)) return null;
  if (!Number.isFinite(input.lastBarTime) || !Number.isFinite(input.lastLogical) || !(input.intervalSec > 0)) return null;
  return input.lastBarTime + (input.logical - input.lastLogical) * input.intervalSec;
}

export function pointFromScale(input: {
  price: number | null;
  coordinateTime: number | null;
  logical: number | null;
  lastBarTime: number;
  lastLogical: number;
  intervalSec: number;
}): { time: number; price: number } | null {
  const price = priceFromCoordinate(input.price);
  const time = extrapolateTime(input);
  if (price == null || time == null) return null;
  return { time, price };
}
