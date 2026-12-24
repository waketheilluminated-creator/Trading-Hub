"use client";

import { useCallback, useEffect, useState } from "react";
import type { GexBucket, GexBucketId, GexPayload } from "./calc.ts";
import { chartSymbolToGex, type GexChartMarket } from "./chart-symbol.ts";

export type GexSession = {
  symbol: string;
  chartLabel: string;
  supported: boolean;
  expiry: GexBucketId;
  payload: GexPayload | null;
  bucket: GexBucket | null;
  error: string | null;
  setExpiry: (expiry: GexBucketId) => void;
  reload: () => void;
};

export function useGexSession(enabled: boolean, chartSymbol: string, market?: GexChartMarket | null): GexSession {
  const mapped = chartSymbolToGex(chartSymbol, market);
  const symbol = mapped.ok ? mapped.symbol : "";
  const [expiry, setExpiry] = useState<GexBucketId>("all");
  const [loaded, setLoaded] = useState<{ symbol: string; payload: GexPayload | null; error: string | null }>({
    symbol: "",
    payload: null,
    error: null,
  });

  const load = useCallback(async (nextSymbol: string) => {
    try {
      const response = await fetch(`/api/gex?symbol=${encodeURIComponent(nextSymbol)}`, { cache: "no-store" });
      const body = await response.json() as GexPayload & { error?: string };
      if (!response.ok) throw new Error(body.error || "GEX request failed");
      setLoaded({ symbol: nextSymbol, payload: body, error: null });
    } catch (cause) {
      setLoaded({
        symbol: nextSymbol,
        payload: null,
        error: cause instanceof Error ? cause.message : "GEX request failed",
      });
    }
  }, []);

  useEffect(() => {
    if (!enabled || !symbol) return;
    const start = window.setTimeout(() => {
      void load(symbol);
    }, 0);
    return () => window.clearTimeout(start);
  }, [enabled, load, symbol]);

  const payload = enabled && mapped.ok && loaded.symbol === symbol ? loaded.payload : null;
  const error = enabled && mapped.ok && loaded.symbol === symbol ? loaded.error : null;

  return {
    symbol,
    chartLabel: mapped.label,
    supported: mapped.ok,
    expiry,
    payload,
    bucket: payload ? payload.buckets[expiry] : null,
    error,
    setExpiry,
    reload: () => { if (symbol) void load(symbol); },
  };
}
