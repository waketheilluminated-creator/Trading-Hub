/**
 * PostgREST access for device tokens. The service role key is sent only as a header
 * to the configured Supabase origin. Failures throw a fixed message with no response body.
 */
import type { PushEnvName, PushPlatform } from "./input.ts";

export type DeviceTokenWrite = {
  installId: string;
  token: string;
  platform: PushPlatform;
  env: PushEnvName;
  enabled: boolean;
};

export type PushStore = {
  upsertToken(row: DeviceTokenWrite): Promise<void>;
  disableInstall(installId: string): Promise<{ disabled: boolean }>;
  disableToken(token: string): Promise<void>;
};

export type WatchedToken = {
  installId: string;
  token: string;
  env: PushEnvName;
};

export type FireWrite = {
  scope: "global";
  symbol: string;
  price: number;
  side: "long" | "short";
};

export type PushWatchStore = {
  listEnabledTokens(): Promise<WatchedToken[]>;
  firedPrices(symbol: string): Promise<number[]>;
  recordFire(row: FireWrite): Promise<void>;
  disableToken(token: string): Promise<void>;
};

const FAILED = "Push storage request failed.";

function headers(serviceRoleKey: string, prefer: string): Headers {
  return new Headers({
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
    "content-type": "application/json",
    prefer,
  });
}

async function rest(fetchImpl: typeof fetch, url: string, serviceRoleKey: string, init: { method: string; body?: string; prefer: string }): Promise<Response> {
  const response = await fetchImpl(url, {
    method: init.method,
    headers: headers(serviceRoleKey, init.prefer),
    body: init.body,
    cache: "no-store",
  });
  if (!response.ok) throw new Error(FAILED);
  return response;
}

export function createSupabasePushStore(
  env: { url: string; serviceRoleKey: string },
  fetchImpl: typeof fetch,
): PushStore {
  const base = `${env.url}/rest/v1/device_tokens`;
  return {
    async upsertToken(row) {
      const others = `${base}?token=eq.${encodeURIComponent(row.token)}&install_id=neq.${encodeURIComponent(row.installId)}`;
      await rest(fetchImpl, others, env.serviceRoleKey, {
        method: "PATCH",
        prefer: "return=minimal",
        body: JSON.stringify({ enabled: false }),
      });
      await rest(fetchImpl, `${base}?on_conflict=install_id`, env.serviceRoleKey, {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: JSON.stringify({
          install_id: row.installId,
          token: row.token,
          platform: row.platform,
          env: row.env,
          enabled: true,
        }),
      });
    },
    async disableInstall(installId) {
      const response = await rest(fetchImpl, `${base}?install_id=eq.${encodeURIComponent(installId)}`, env.serviceRoleKey, {
        method: "PATCH",
        prefer: "return=representation",
        body: JSON.stringify({ enabled: false }),
      });
      const text = await response.text();
      if (!text) return { disabled: false };
      const parsed = JSON.parse(text) as unknown;
      return { disabled: Array.isArray(parsed) && parsed.length > 0 };
    },
    async disableToken(token) {
      await rest(fetchImpl, `${base}?token=eq.${encodeURIComponent(token)}`, env.serviceRoleKey, {
        method: "PATCH",
        prefer: "return=minimal",
        body: JSON.stringify({ enabled: false }),
      });
    },
  };
}

export function createSupabaseWatchStore(
  env: { url: string; serviceRoleKey: string },
  fetchImpl: typeof fetch,
): PushWatchStore {
  const tokens = createSupabasePushStore(env, fetchImpl);
  return {
    async listEnabledTokens() {
      const response = await rest(
        fetchImpl,
        `${env.url}/rest/v1/device_tokens?enabled=eq.true&select=install_id,token,env`,
        env.serviceRoleKey,
        { method: "GET", prefer: "return=representation" },
      );
      const parsed = JSON.parse(await response.text()) as unknown;
      if (!Array.isArray(parsed)) return [];
      const out: WatchedToken[] = [];
      for (const row of parsed) {
        if (!row || typeof row !== "object") continue;
        const item = row as { install_id?: unknown; token?: unknown; env?: unknown };
        if (typeof item.install_id !== "string" || typeof item.token !== "string") continue;
        if (item.env !== "development" && item.env !== "production") continue;
        out.push({ installId: item.install_id, token: item.token, env: item.env });
      }
      return out;
    },
    async firedPrices(symbol) {
      const response = await rest(
        fetchImpl,
        `${env.url}/rest/v1/fired_levels?scope=eq.global&symbol=eq.${encodeURIComponent(symbol)}&select=level_price&order=fired_at.desc&limit=500`,
        env.serviceRoleKey,
        { method: "GET", prefer: "return=representation" },
      );
      const parsed = JSON.parse(await response.text()) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.flatMap((row) => {
        if (!row || typeof row !== "object") return [];
        const price = Number((row as { level_price?: unknown }).level_price);
        return Number.isFinite(price) && price > 0 ? [price] : [];
      });
    },
    async recordFire(row) {
      await rest(fetchImpl, `${env.url}/rest/v1/fired_levels`, env.serviceRoleKey, {
        method: "POST",
        prefer: "return=minimal",
        body: JSON.stringify({
          scope: row.scope,
          symbol: row.symbol,
          level_price: row.price,
          side: row.side,
        }),
      });
    },
    disableToken: (token) => tokens.disableToken(token),
  };
}
