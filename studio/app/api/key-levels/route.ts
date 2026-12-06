import { loadKeyLevels } from "@/lib/key-levels-live.ts";
import { parseKeyLevelsSymbol } from "@/lib/key-levels.ts";

export const runtime = "nodejs";
/** Public books + OI + Deribit. Each HTTP call is capped at 2.5s. Gate may take a second book, and Bybit may try a second host. Vercel Node default is 10s. */
export const maxDuration = 10;

export async function GET(request: Request) {
  const symbol = parseKeyLevelsSymbol(new URL(request.url).searchParams.get("symbol"));
  if (!symbol) {
    return Response.json({ error: "Use a compact USDT perpetual such as BTCUSDT." }, { status: 400 });
  }
  try {
    const snapshot = await loadKeyLevels(symbol);
    if (!snapshot) return Response.json({ error: "Key levels are unavailable." }, { status: 502 });
    return Response.json(snapshot, { headers: { "Cache-Control": "public, max-age=30, s-maxage=45" } });
  } catch {
    return Response.json({ error: "Key levels are unavailable." }, { status: 502 });
  }
}
