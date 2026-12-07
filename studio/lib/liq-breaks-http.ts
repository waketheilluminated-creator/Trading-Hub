/**
 * Public read of liquidation breaks.
 * Allow: GET with a valid symbol, since, and limit, after the server env is present.
 * Deny: every other method and any invalid query. Denied calls do not call PostgREST.
 * Server env: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, via readSupabaseEnv.
 * The key comes only from that server env, never from the request or a browser-exposed name.
 */
import { readSupabaseEnv, type EnvSource } from "./push/register.ts";

const SYMBOL = /^[A-Z0-9]{2,20}USDT$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DIRECTIONS = new Set(["up", "down", "touch", "sweep"]);

export type BreakQuery = {
  symbol: string | null;
  since: string | null;
  limit: number;
};

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function parseBreaksQuery(params: URLSearchParams): { ok: true; value: BreakQuery } | { ok: false } {
  const symbolRaw = params.get("symbol");
  let symbol: string | null = null;
  if (symbolRaw != null && symbolRaw !== "") {
    symbol = symbolRaw.trim().toUpperCase();
    if (!SYMBOL.test(symbol)) return { ok: false };
  }
  const sinceRaw = params.get("since");
  let since: string | null = null;
  if (sinceRaw != null && sinceRaw !== "") {
    if (/^\d{10,13}$/.test(sinceRaw)) {
      const ms = sinceRaw.length === 10 ? Number(sinceRaw) * 1000 : Number(sinceRaw);
      const date = new Date(ms);
      if (Number.isNaN(date.getTime())) return { ok: false };
      since = date.toISOString();
    } else if (ISO.test(sinceRaw)) since = sinceRaw;
    else return { ok: false };
  }
  const limitRaw = params.get("limit");
  let limit = 50;
  if (limitRaw != null && limitRaw !== "") {
    if (!/^\d{1,3}$/.test(limitRaw)) return { ok: false };
    limit = Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return { ok: false };
  }
  return { ok: true, value: { symbol, since, limit } };
}

type PublicBreak = {
  ts: string;
  symbol: string;
  levelPrice: number;
  side: "long" | "short";
  direction: "up" | "down" | "touch" | "sweep";
  triggerPrice: number;
  klineTs: string;
  nearestShortPrice: number | null;
  nearestShortIntensityUsd: number | null;
  nearestLongPrice: number | null;
  nearestLongIntensityUsd: number | null;
};

function num(value: unknown): number | null {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function publicRow(value: unknown): PublicBreak | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.symbol !== "string" || !SYMBOL.test(row.symbol)) return null;
  if (typeof row.ts !== "string" || typeof row.kline_ts !== "string") return null;
  if (row.side !== "long" && row.side !== "short") return null;
  if (typeof row.direction !== "string" || !DIRECTIONS.has(row.direction)) return null;
  const levelPrice = num(row.level_price);
  const triggerPrice = num(row.trigger_price);
  if (levelPrice == null || levelPrice <= 0 || triggerPrice == null || triggerPrice <= 0) return null;
  const direction = row.direction as PublicBreak["direction"];
  return {
    ts: row.ts,
    symbol: row.symbol,
    levelPrice,
    side: row.side,
    direction,
    triggerPrice,
    klineTs: row.kline_ts,
    nearestShortPrice: num(row.nearest_short_price),
    nearestShortIntensityUsd: num(row.nearest_short_intensity_usd),
    nearestLongPrice: num(row.nearest_long_price),
    nearestLongIntensityUsd: num(row.nearest_long_intensity_usd),
  };
}

export async function handleLiqBreaksRequest(request: Request, source: EnvSource = process.env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (request.method !== "GET") return json(405, { ok: false, error: "Method not allowed." });
  let params: URLSearchParams;
  try {
    params = new URL(request.url).searchParams;
  } catch {
    return json(400, { ok: false, error: "Invalid query." });
  }
  const query = parseBreaksQuery(params);
  if (!query.ok) return json(400, { ok: false, error: "Invalid query." });
  const env = readSupabaseEnv(source);
  if (!env.ok) return json(503, { ok: false, error: "Break log is unavailable." });
  const filters = [
    "select=ts,symbol,level_price,side,direction,trigger_price,kline_ts,nearest_short_price,nearest_short_intensity_usd,nearest_long_price,nearest_long_intensity_usd",
    "order=ts.desc",
    `limit=${query.value.limit}`,
  ];
  if (query.value.symbol) filters.push(`symbol=eq.${encodeURIComponent(query.value.symbol)}`);
  if (query.value.since) filters.push(`ts=gte.${encodeURIComponent(query.value.since)}`);
  let response: Response;
  try {
    response = await fetchImpl(`${env.url}/rest/v1/liq_breaks?${filters.join("&")}`, {
      method: "GET",
      headers: {
        apikey: env.serviceRoleKey,
        authorization: `Bearer ${env.serviceRoleKey}`,
        accept: "application/json",
      },
      cache: "no-store",
    });
  } catch {
    return json(502, { ok: false, error: "Break log is unavailable." });
  }
  if (!response.ok) return json(502, { ok: false, error: "Break log is unavailable." });
  let parsed: unknown;
  try {
    parsed = JSON.parse(await response.text()) as unknown;
  } catch {
    return json(502, { ok: false, error: "Break log is unavailable." });
  }
  const breaks = Array.isArray(parsed) ? parsed.flatMap((row) => {
    const item = publicRow(row);
    return item ? [item] : [];
  }) : [];
  return json(200, { ok: true, breaks });
}
