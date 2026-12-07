import { handleLiqPushRequest } from "../../../studio/lib/push/watch.ts";

const NAMES = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "APNS_KEY_P8",
  "APNS_KEY_ID",
  "APNS_TEAM_ID",
  "APNS_TOPIC",
  "APNS_ENV",
  "LIQ_PUSH_SYMBOLS",
  "LIQ_BREAK_SYMBOLS",
  "LIQ_LOOKBACK_MINUTES",
  "LIQ_PUSH_MIN_USD",
  "LIQ_PUSH_KEY_LEVELS_URL",
  "LIQ_PUSH_KLINES_URL",
] as const;

Deno.serve((request: Request) => {
  const source: Record<string, string | undefined> = {};
  for (const name of NAMES) source[name] = Deno.env.get(name);
  return handleLiqPushRequest(request, source);
});
