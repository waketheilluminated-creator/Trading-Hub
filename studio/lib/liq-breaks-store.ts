/**
 * PostgREST access for liquidation snapshots and breaks.
 * The service role key is sent only as a header to the configured Supabase origin.
 * Failures throw a fixed message and do not include the response body.
 */
import type { BreakLevel, PlannedBreak, PlannedSnapshot } from "./liq-breaks.ts";

export type StoredSnapshot = PlannedSnapshot & {
  id: number;
  createdAt: string;
};

export type LiqBreakStore = {
  listSnapshots(symbol: string, sinceIso: string): Promise<StoredSnapshot[]>;
  insertSnapshot(row: PlannedSnapshot): Promise<{ id: number; inserted: boolean }>;
  insertBreaks(rows: readonly PlannedBreak[]): Promise<number>;
  pruneSnapshots(olderThanIso: string): Promise<number>;
};

const FAILED = "Break log storage request failed.";
const SYMBOL = /^[A-Z0-9]{2,20}USDT$/;

function headers(serviceRoleKey: string, prefer: string): Headers {
  return new Headers({
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
    "content-type": "application/json",
    prefer,
  });
}

async function rest(fetchImpl: typeof fetch, url: string, serviceRoleKey: string, init: { method: string; body?: string; prefer: string }): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: init.method,
      headers: headers(serviceRoleKey, init.prefer),
      body: init.body,
      cache: "no-store",
    });
  } catch {
    throw new Error(FAILED);
  }
  if (!response.ok) throw new Error(FAILED);
  return response;
}

function level(value: unknown): BreakLevel | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { price?: unknown; side?: unknown; intensityUsd?: unknown };
  const price = typeof row.price === "number" ? row.price : Number.NaN;
  if (!Number.isFinite(price) || price <= 0) return null;
  if (row.side !== "long" && row.side !== "short") return null;
  const intensityUsd = typeof row.intensityUsd === "number" && Number.isFinite(row.intensityUsd) && row.intensityUsd >= 0 ? row.intensityUsd : null;
  return { price, side: row.side, intensityUsd };
}

function snapshotRow(value: unknown): StoredSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "number" ? row.id : Number(row.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  if (typeof row.symbol !== "string" || !SYMBOL.test(row.symbol)) return null;
  if (typeof row.kline_ts !== "string" || typeof row.as_of !== "string") return null;
  const mark = Number(row.mark_price);
  const prev = Number(row.prev_close);
  const trigger = Number(row.trigger_price);
  if (!(mark > 0) || !(prev > 0) || !(trigger > 0)) return null;
  const clusters = Array.isArray(row.clusters) ? row.clusters.flatMap((item) => {
    const parsed = level(item);
    return parsed ? [parsed] : [];
  }) : [];
  return {
    id,
    symbol: row.symbol,
    asOf: row.as_of,
    markPrice: mark,
    prevClose: prev,
    triggerPrice: trigger,
    klineTs: row.kline_ts,
    clusters,
    createdAt: typeof row.created_at === "string" ? row.created_at : row.as_of,
  };
}

export function createSupabaseBreakStore(
  env: { url: string; serviceRoleKey: string },
  fetchImpl: typeof fetch,
): LiqBreakStore {
  const snapshots = `${env.url}/rest/v1/liq_break_snapshots`;
  const breaks = `${env.url}/rest/v1/liq_breaks`;
  return {
    async listSnapshots(symbol, sinceIso) {
      if (!SYMBOL.test(symbol)) throw new Error(FAILED);
      const response = await rest(
        fetchImpl,
        `${snapshots}?symbol=eq.${encodeURIComponent(symbol)}&kline_ts=gte.${encodeURIComponent(sinceIso)}&select=id,symbol,as_of,mark_price,prev_close,trigger_price,kline_ts,clusters,created_at&order=kline_ts.asc`,
        env.serviceRoleKey,
        { method: "GET", prefer: "return=representation" },
      );
      const parsed = JSON.parse(await response.text()) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.flatMap((row) => {
        const item = snapshotRow(row);
        return item ? [item] : [];
      });
    },
    async insertSnapshot(row) {
      const response = await rest(fetchImpl, `${snapshots}?on_conflict=symbol,kline_ts`, env.serviceRoleKey, {
        method: "POST",
        prefer: "resolution=ignore-duplicates,return=representation",
        body: JSON.stringify({
          symbol: row.symbol,
          as_of: row.asOf,
          mark_price: row.markPrice,
          prev_close: row.prevClose,
          trigger_price: row.triggerPrice,
          kline_ts: row.klineTs,
          clusters: row.clusters,
        }),
      });
      const parsed = JSON.parse(await response.text() || "[]") as unknown;
      const saved = Array.isArray(parsed) ? snapshotRow(parsed[0]) : null;
      return saved ? { id: saved.id, inserted: true } : { id: 0, inserted: false };
    },
    async insertBreaks(rows) {
      if (rows.length === 0) return 0;
      const response = await rest(fetchImpl, `${breaks}?on_conflict=symbol,side,kline_ts,level_price`, env.serviceRoleKey, {
        method: "POST",
        prefer: "resolution=ignore-duplicates,return=representation",
        body: JSON.stringify(rows.map((row) => ({
          symbol: row.symbol,
          level_price: row.levelPrice,
          side: row.side,
          direction: row.direction,
          trigger_price: row.triggerPrice,
          kline_ts: row.klineTs,
          nearest_short_price: row.nearestShortPrice,
          nearest_short_intensity_usd: row.nearestShortIntensityUsd,
          nearest_long_price: row.nearestLongPrice,
          nearest_long_intensity_usd: row.nearestLongIntensityUsd,
          snapshot_id: row.snapshotId,
        }))),
      });
      const parsed = JSON.parse(await response.text() || "[]") as unknown;
      return Array.isArray(parsed) ? parsed.length : 0;
    },
    async pruneSnapshots(olderThanIso) {
      const response = await rest(fetchImpl, `${snapshots}?kline_ts=lt.${encodeURIComponent(olderThanIso)}`, env.serviceRoleKey, {
        method: "DELETE",
        prefer: "return=representation",
      });
      const parsed = JSON.parse(await response.text() || "[]") as unknown;
      return Array.isArray(parsed) ? parsed.length : 0;
    },
  };
}
