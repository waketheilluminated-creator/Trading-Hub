/// <reference types="vite/client" />
import liqHeatmapFixture from "../../../fixtures/liq_heatmap_bands.sample.json";
import { liqRefresher, startLiqAutoRefresh } from "@/lib/liq-refresh-server.ts";
import { autoRefreshWatchAllowed } from "@/lib/liq-auto-refresh.ts";
import { allowlistedSymbol } from "@/lib/liq-refresh.ts";
import { LIQ_HEATMAP_NO_SNAPSHOT, buildLiqHeatmapPayload, parseLiqHeatmapQuery, selectLiqSnapshotSource, type LiqHeatmapSnapshot } from "@/lib/liq-heatmap.ts";
import { chooseLiqSource, computeLiveLiqSnapshot } from "@/lib/liq-live.ts";

export const runtime = "nodejs";
/** Public OI + 1h bars plus the H2 pass finish well under this. Vercel Node default is 10s. */
export const maxDuration = 10;

// Bundled per-symbol snapshots (fixtures/liq_heatmap_bands.ZECUSDT.json, …) are the last resort
// after a local estimator file and the on-demand compute. The ZEC sample is not used for other symbols.
const liveFixtures = import.meta.glob("../../../fixtures/liq_heatmap_bands.*.json", { eager: true, import: "default" }) as Record<string, unknown>;

export async function GET(request: Request) {
  const parsed = parseLiqHeatmapQuery(new URL(request.url));
  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  // TH-FEAT-11: a snapshot refreshed on demand (validated before swap-in) wins over the bundled fixture.
  const refreshable = allowlistedSymbol(parsed.symbol);
  let restored: LiqHeatmapSnapshot | null = null;
  if (refreshable) {
    // TH-BUG-06: keep the viewed symbol fresh in the background (same-origin localhost overlay loads only, not the
    // default-on probe; idempotent start). The Python scheduler stays off unless LIQ_ESTIMATOR_CMD is set.
    const watch = autoRefreshWatchAllowed(request) && new URL(request.url).searchParams.get("probe") !== "1";
    void startLiqAutoRefresh().then((auto) => { if (watch) auto?.watch(refreshable); }).catch(() => {});
    restored = await liqRefresher().then((r) => r.restore(refreshable)).catch(() => null);
  }
  // Serverless path: no local estimator file. Compute from public venues (www.binance.com when fapi is 451).
  const live = refreshable && !restored ? await computeLiveLiqSnapshot(refreshable).catch(() => null) : null;
  const selected = selectLiqSnapshotSource(parsed.symbol, liveFixtures, liqHeatmapFixture);
  const chosen = chooseLiqSource({ restored, live, bundled: selected ? { raw: selected.raw } : null });
  if (chosen.kind === "none") {
    if (new URL(request.url).searchParams.get("probe") === "1") return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    return Response.json({ error: LIQ_HEATMAP_NO_SNAPSHOT }, { status: 404 });
  }
  const result = chosen.kind === "snapshot"
    ? buildLiqHeatmapPayload(parsed.symbol, null, chosen.snapshot)
    : buildLiqHeatmapPayload(parsed.symbol, chosen.raw);
  if (!result.ok) {
    return Response.json({ error: "Liquidation heatmap sample is unavailable." }, { status: 500 });
  }
  const cacheControl = restored ? "no-store" : live ? "public, max-age=15, s-maxage=60" : "no-cache";
  return Response.json(result.body, { headers: { "Cache-Control": cacheControl } });
}
