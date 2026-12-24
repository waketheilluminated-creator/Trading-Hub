/**
 * PostgREST access for GEX snapshots.
 * The service role key is sent only as a header to the configured Supabase origin.
 * Failures throw a fixed message and do not include the response body.
 */
import { supabaseOrigin } from "../push/register.ts";

export type GexSnapshotSummary = {
  id: number;
  symbol: string;
  captured_at: string;
  slot: string;
  source_asof: string;
  spot: number;
  summary: unknown;
};

export type GexSnapshotRecord = GexSnapshotSummary & {
  payload: unknown;
};

export type GexSnapshotInsert = {
  symbol: string;
  captured_at: string;
  slot: string;
  source_asof: string;
  spot: number;
  summary: unknown;
  payload: unknown;
};

export type GexSnapshotStore = {
  list(symbol: string, limit: number): Promise<GexSnapshotSummary[]>;
  get(id: number): Promise<GexSnapshotRecord | null>;
  insert(row: GexSnapshotInsert): Promise<{ id: number }>;
};

const FAILED = "GEX snapshot storage request failed.";
const SYMBOL = /^[A-Z]{1,6}$/;

function headers(serviceRoleKey: string, prefer: string): Headers {
  return new Headers({
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
    "content-type": "application/json",
    prefer,
  });
}

async function rest(
  fetchImpl: typeof fetch,
  url: string,
  serviceRoleKey: string,
  init: { method: string; body?: string; prefer: string },
): Promise<Response> {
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

function summaryRow(value: unknown): GexSnapshotSummary | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "number" ? row.id : Number(row.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  if (typeof row.symbol !== "string" || !SYMBOL.test(row.symbol)) return null;
  if (typeof row.captured_at !== "string" || typeof row.slot !== "string") return null;
  const spot = Number(row.spot);
  if (!(spot > 0)) return null;
  return {
    id,
    symbol: row.symbol,
    captured_at: row.captured_at,
    slot: row.slot,
    source_asof: typeof row.source_asof === "string" ? row.source_asof : "",
    spot,
    summary: row.summary ?? {},
  };
}

export function readGexSupabaseEnv(source: Record<string, string | undefined>): { url: string; serviceRoleKey: string } | null {
  const url = supabaseOrigin(source.SUPABASE_URL);
  const serviceRoleKey = source.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!url || serviceRoleKey.length < 20) return null;
  return { url, serviceRoleKey };
}

export function createSupabaseGexStore(
  env: { url: string; serviceRoleKey: string },
  fetchImpl: typeof fetch,
): GexSnapshotStore {
  const table = `${env.url}/rest/v1/gex_snapshots`;
  return {
    async list(symbol, limit) {
      if (!SYMBOL.test(symbol)) throw new Error(FAILED);
      const capped = Math.min(Math.max(limit, 1), 100);
      const response = await rest(
        fetchImpl,
        `${table}?symbol=eq.${encodeURIComponent(symbol)}&select=id,symbol,captured_at,slot,source_asof,spot,summary&order=captured_at.desc&limit=${capped}`,
        env.serviceRoleKey,
        { method: "GET", prefer: "return=representation" },
      );
      const parsed = JSON.parse(await response.text()) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.flatMap((row) => {
        const item = summaryRow(row);
        return item ? [item] : [];
      });
    },
    async get(id) {
      if (!Number.isInteger(id) || id <= 0) throw new Error(FAILED);
      const response = await rest(
        fetchImpl,
        `${table}?id=eq.${id}&select=id,symbol,captured_at,slot,source_asof,spot,summary,payload&limit=1`,
        env.serviceRoleKey,
        { method: "GET", prefer: "return=representation" },
      );
      const parsed = JSON.parse(await response.text()) as unknown;
      const row = Array.isArray(parsed) ? parsed[0] : null;
      const summary = summaryRow(row);
      if (!summary || !row || typeof row !== "object") return null;
      return { ...summary, payload: (row as { payload?: unknown }).payload ?? null };
    },
    async insert(row) {
      if (!SYMBOL.test(row.symbol)) throw new Error(FAILED);
      const response = await rest(fetchImpl, table, env.serviceRoleKey, {
        method: "POST",
        prefer: "return=representation",
        body: JSON.stringify({
          symbol: row.symbol,
          captured_at: row.captured_at,
          slot: row.slot,
          source_asof: row.source_asof,
          spot: row.spot,
          summary: row.summary,
          payload: row.payload,
        }),
      });
      const parsed = JSON.parse((await response.text()) || "[]") as unknown;
      const saved = Array.isArray(parsed) ? summaryRow(parsed[0]) : null;
      if (!saved) throw new Error(FAILED);
      return { id: saved.id };
    },
  };
}
