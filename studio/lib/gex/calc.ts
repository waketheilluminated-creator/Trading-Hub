import { parseOccSymbol } from "./occ.ts";
import { addCalendarDays, daysBetween, etDateString, fridayOfEtWeek } from "./et-window.ts";

export const CONTRACT_MULTIPLIER = 100;
export const GEX_MOVE = 0.01;
export const GEX_BUCKETS = ["0dte", "week", "30d", "all"] as const;
export type GexBucketId = (typeof GEX_BUCKETS)[number];

export type GexStrikeRow = {
  strike: number;
  netGex: number;
  callGex: number;
  putGex: number;
  callOi: number;
  putOi: number;
  callVol: number;
  putVol: number;
  avgIv: number;
};

export type GexExpiryRow = {
  expiry: string;
  dte: number;
  netGex: number;
  callGex: number;
  putGex: number;
  grossGex: number;
  sharePct: number;
};

export type GexCurvePoint = { price: number; totalNetGex: number };

export type GexBucket = {
  spot: number;
  sourceAsof: string;
  netGex: number;
  callGex: number;
  putGex: number;
  regime: "positive" | "negative";
  callWall: number | null;
  putWall: number | null;
  gammaFlip: number | null;
  pinStrike: number | null;
  contractsUsed: number;
  totalContracts: number;
  strikes: GexStrikeRow[];
  byExpiry: GexExpiryRow[];
  cumulativeCurve: GexCurvePoint[];
};

export type GexPayload = {
  symbol: string;
  spot: number;
  sourceAsof: string;
  delayedMinutes: 15;
  zeroDteFallbackExpiry: string | null;
  buckets: Record<GexBucketId, GexBucket>;
};

export type ParsedGexContract = {
  expiry: string;
  type: "C" | "P";
  strike: number;
  gamma: number;
  openInterest: number;
  volume: number;
  iv: number;
};

type ChainLike = {
  timestamp?: unknown;
  data?: {
    current_price?: unknown;
    close?: unknown;
    options?: unknown;
  };
};

export function expiryBucketIds(): GexBucketId[] {
  return [...GEX_BUCKETS];
}

export function contractGex(input: { gamma: number; openInterest: number; spot: number; type: "C" | "P" }): number {
  const raw = input.gamma * input.openInterest * CONTRACT_MULTIPLIER * input.spot * input.spot * GEX_MOVE;
  return input.type === "P" ? -raw : raw;
}

export function blackScholesGamma(input: { spot: number; strike: number; tYears: number; iv: number }): number {
  const { spot, strike, tYears, iv } = input;
  if (!(spot > 0) || !(strike > 0) || !(tYears > 0) || !(iv > 0)) return 0;
  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(spot / strike) + 0.5 * iv * iv * tYears) / (iv * sqrtT);
  const pdf = Math.exp(-0.5 * d1 * d1) / Math.sqrt(2 * Math.PI);
  return pdf / (spot * iv * sqrtT);
}

function finiteNumber(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseCboeChain(chain: unknown): { spot: number; sourceAsof: string; contracts: ParsedGexContract[]; totalContracts: number } | null {
  if (!chain || typeof chain !== "object") return null;
  const payload = chain as ChainLike;
  const data = payload.data;
  if (!data || typeof data !== "object") return null;
  const spot = finiteNumber(data.current_price) ?? finiteNumber(data.close);
  if (spot == null || !(spot > 0)) return null;
  const rows = Array.isArray(data.options) ? data.options : [];
  const contracts: ParsedGexContract[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const parsed = parseOccSymbol(item.option);
    if (!parsed) continue;
    const gamma = finiteNumber(item.gamma) ?? 0;
    const openInterest = finiteNumber(item.open_interest) ?? 0;
    const volume = finiteNumber(item.volume) ?? 0;
    const iv = finiteNumber(item.iv) ?? 0;
    if (openInterest < 0 || gamma < 0) continue;
    contracts.push({
      expiry: parsed.expiry,
      type: parsed.type,
      strike: parsed.strike,
      gamma,
      openInterest,
      volume: Math.max(0, volume),
      iv: Math.max(0, iv),
    });
  }
  const sourceAsof = typeof payload.timestamp === "string" ? payload.timestamp : "";
  return { spot, sourceAsof, contracts, totalContracts: rows.length };
}

function yearsToExpiry(expiry: string, nowMs: number): number {
  const expiryMs = Date.parse(`${expiry}T21:00:00.000Z`);
  const ms = Math.max(expiryMs - nowMs, 60 * 60 * 1000);
  return ms / (365.25 * 24 * 60 * 60 * 1000);
}

function totalBsGex(contracts: ParsedGexContract[], spot: number, nowMs: number): number {
  let total = 0;
  for (const contract of contracts) {
    if (!(contract.openInterest > 0) || !(contract.iv > 0)) continue;
    const gamma = blackScholesGamma({
      spot,
      strike: contract.strike,
      tYears: yearsToExpiry(contract.expiry, nowMs),
      iv: contract.iv,
    });
    total += contractGex({ gamma, openInterest: contract.openInterest, spot, type: contract.type });
  }
  return total;
}

export function findGammaFlip(input: { contracts: ParsedGexContract[]; spot: number; nowMs: number }): number | null {
  const { contracts, spot, nowMs } = input;
  if (!(spot > 0) || contracts.length === 0) return null;
  const lo = spot * 0.8;
  const hi = spot * 1.2;
  const steps = 80;
  let prevPrice = lo;
  let prevGex = totalBsGex(contracts, lo, nowMs);
  let best: number | null = prevGex === 0 ? lo : null;
  let bestDist = best == null ? Number.POSITIVE_INFINITY : Math.abs(lo - spot);
  for (let i = 1; i <= steps; i += 1) {
    const price = lo + ((hi - lo) * i) / steps;
    const gex = totalBsGex(contracts, price, nowMs);
    if (gex === 0) {
      const dist = Math.abs(price - spot);
      if (dist < bestDist) {
        best = price;
        bestDist = dist;
      }
    } else if (prevGex !== 0 && prevGex * gex < 0) {
      const cross = prevPrice + ((price - prevPrice) * (0 - prevGex)) / (gex - prevGex);
      const dist = Math.abs(cross - spot);
      if (dist < bestDist) {
        best = cross;
        bestDist = dist;
      }
    }
    prevPrice = price;
    prevGex = gex;
  }
  return best;
}

function emptyStrike(strike: number): GexStrikeRow {
  return { strike, netGex: 0, callGex: 0, putGex: 0, callOi: 0, putOi: 0, callVol: 0, putVol: 0, avgIv: 0 };
}

function strikesNearSpot(strikes: GexStrikeRow[], spot: number, pct: number): GexStrikeRow[] {
  if (!(spot > 0)) return [];
  return strikes.filter((row) => Math.abs(row.strike - spot) / spot <= pct);
}

/** GEXbot Classic / Net GEX convention: walls follow signed net gamma, not gross call/put OI. */
export function selectGexLevels(strikes: GexStrikeRow[], spot: number): {
  callWall: number | null;
  putWall: number | null;
  pinStrike: number | null;
} {
  let callWall: number | null = null;
  let putWall: number | null = null;
  let maxPositive = 0;
  let minNegative = 0;
  for (const row of strikes) {
    if (row.netGex > 0 && (callWall == null || row.netGex > maxPositive)) {
      maxPositive = row.netGex;
      callWall = row.strike;
    }
    if (row.netGex < 0 && (putWall == null || row.netGex < minNegative)) {
      minNegative = row.netGex;
      putWall = row.strike;
    }
  }

  const near5 = strikesNearSpot(strikes, spot, 0.05);
  const near15 = strikesNearSpot(strikes, spot, 0.15);
  const pinPool = near5.length ? near5 : near15.length ? near15 : strikes;
  let pinStrike: number | null = null;
  let maxPinPositive = 0;
  for (const row of pinPool) {
    if (row.netGex > 0 && (pinStrike == null || row.netGex > maxPinPositive)) {
      maxPinPositive = row.netGex;
      pinStrike = row.strike;
    }
  }
  if (pinStrike == null) {
    let maxAbs = 0;
    for (const row of pinPool) {
      const abs = Math.abs(row.netGex);
      if (pinStrike == null || abs > maxAbs) {
        maxAbs = abs;
        pinStrike = row.strike;
      }
    }
  }
  return { callWall, putWall, pinStrike };
}

function aggregateBucket(
  contracts: ParsedGexContract[],
  spot: number,
  sourceAsof: string,
  today: string,
  nowMs: number,
  totalContracts: number,
): GexBucket {
  const byStrike = new Map<number, GexStrikeRow & { ivSum: number; ivWeight: number }>();
  const byExpiry = new Map<string, { callGex: number; putGex: number }>();
  let callGex = 0;
  let putGex = 0;
  let used = 0;
  for (const contract of contracts) {
    if (!(contract.openInterest > 0) || !(contract.gamma > 0)) continue;
    used += 1;
    const gex = contractGex({ gamma: contract.gamma, openInterest: contract.openInterest, spot, type: contract.type });
    const row = byStrike.get(contract.strike) ?? { ...emptyStrike(contract.strike), ivSum: 0, ivWeight: 0 };
    if (contract.type === "C") {
      row.callGex += gex;
      row.callOi += contract.openInterest;
      row.callVol += contract.volume;
      callGex += gex;
    } else {
      row.putGex += gex;
      row.putOi += contract.openInterest;
      row.putVol += contract.volume;
      putGex += gex;
    }
    row.netGex = row.callGex + row.putGex;
    if (contract.iv > 0) {
      row.ivSum += contract.iv * contract.openInterest;
      row.ivWeight += contract.openInterest;
    }
    byStrike.set(contract.strike, row);
    const expiry = byExpiry.get(contract.expiry) ?? { callGex: 0, putGex: 0 };
    if (contract.type === "C") expiry.callGex += gex;
    else expiry.putGex += gex;
    byExpiry.set(contract.expiry, expiry);
  }

  const strikes = [...byStrike.values()]
    .map((row) => ({
      strike: row.strike,
      netGex: row.netGex,
      callGex: row.callGex,
      putGex: row.putGex,
      callOi: row.callOi,
      putOi: row.putOi,
      callVol: row.callVol,
      putVol: row.putVol,
      avgIv: row.ivWeight > 0 ? row.ivSum / row.ivWeight : 0,
    }))
    .sort((a, b) => a.strike - b.strike);

  const { callWall, putWall, pinStrike } = selectGexLevels(strikes, spot);

  const expiryRows: GexExpiryRow[] = [...byExpiry.entries()]
    .map(([expiry, value]) => {
      const netGex = value.callGex + value.putGex;
      const grossGex = Math.abs(value.callGex) + Math.abs(value.putGex);
      return {
        expiry,
        dte: daysBetween(today, expiry),
        netGex,
        callGex: value.callGex,
        putGex: value.putGex,
        grossGex,
        sharePct: 0,
      };
    })
    .sort((a, b) => a.expiry.localeCompare(b.expiry));
  const grossTotal = expiryRows.reduce((sum, row) => sum + row.grossGex, 0);
  for (const row of expiryRows) row.sharePct = grossTotal > 0 ? (row.grossGex / grossTotal) * 100 : 0;

  const cumulativeCurve: GexCurvePoint[] = [];
  const lo = spot * 0.85;
  const hi = spot * 1.15;
  const steps = 60;
  for (let i = 0; i <= steps; i += 1) {
    const price = lo + ((hi - lo) * i) / steps;
    let totalNetGex = 0;
    for (const row of strikes) {
      if (row.strike <= price) totalNetGex += row.netGex;
    }
    cumulativeCurve.push({ price, totalNetGex });
  }

  const netGex = callGex + putGex;
  return {
    spot,
    sourceAsof,
    netGex,
    callGex,
    putGex,
    regime: netGex >= 0 ? "positive" : "negative",
    callWall,
    putWall,
    gammaFlip: findGammaFlip({ contracts, spot, nowMs }),
    pinStrike,
    contractsUsed: used,
    totalContracts,
    strikes,
    byExpiry: expiryRows,
    cumulativeCurve,
  };
}

function upcomingExpiries(contracts: ParsedGexContract[], today: string): string[] {
  return [...new Set(contracts.map((contract) => contract.expiry).filter((expiry) => expiry >= today))].sort();
}

export function computeGexPayload(input: { symbol: string; chain: unknown; nowMs: number }): GexPayload {
  const parsed = parseCboeChain(input.chain);
  if (!parsed) {
    throw new Error("CBOE chain is unavailable.");
  }
  const today = etDateString(input.nowMs);
  const friday = fridayOfEtWeek(today);
  const horizon = addCalendarDays(today, 30);
  const live = parsed.contracts.filter((contract) => contract.expiry >= today);
  const todays = live.filter((contract) => contract.expiry === today);
  const upcoming = upcomingExpiries(live, today);
  const fallback = todays.length === 0 ? (upcoming[0] ?? null) : null;
  const zeroDte = fallback ? live.filter((contract) => contract.expiry === fallback) : todays;
  const week = live.filter((contract) => contract.expiry <= friday);
  const month = live.filter((contract) => contract.expiry <= horizon);
  const buckets: Record<GexBucketId, GexBucket> = {
    "0dte": aggregateBucket(zeroDte, parsed.spot, parsed.sourceAsof, today, input.nowMs, parsed.totalContracts),
    week: aggregateBucket(week, parsed.spot, parsed.sourceAsof, today, input.nowMs, parsed.totalContracts),
    "30d": aggregateBucket(month, parsed.spot, parsed.sourceAsof, today, input.nowMs, parsed.totalContracts),
    all: aggregateBucket(live, parsed.spot, parsed.sourceAsof, today, input.nowMs, parsed.totalContracts),
  };
  return {
    symbol: input.symbol,
    spot: parsed.spot,
    sourceAsof: parsed.sourceAsof,
    delayedMinutes: 15,
    zeroDteFallbackExpiry: fallback,
    buckets,
  };
}
