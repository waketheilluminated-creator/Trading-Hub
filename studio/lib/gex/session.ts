"use client";

import { useCallback, useEffect, useState } from "react";
import type { GexBucket, GexBucketId, GexPayload } from "./calc.ts";

export type GexSession = {
  symbol: string;
  expiry: GexBucketId;
  payload: GexPayload | null;
  bucket: GexBucket | null;
  error: string | null;
  setSymbol: (symbol: string) => void;
  setExpiry: (expiry: GexBucketId) => void;
  reload: () => void;
};

export function useGexSession(enabled: boolean): GexSession {
  const [symbol, setSymbolState] = useState("SPX");
  const [expiry, setExpiry] = useState<GexBucketId>("all");
  const [payload, setPayload] = useState<GexPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextSymbol: string) => {
    setError(null);
    try {
      const response = await fetch(`/api/gex?symbol=${encodeURIComponent(nextSymbol)}`, { cache: "no-store" });
      const body = await response.json() as GexPayload & { error?: string };
      if (!response.ok) throw new Error(body.error || "GEX request failed");
      setPayload(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "GEX request failed");
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const start = window.setTimeout(() => {
      void load(symbol);
    }, 0);
    return () => window.clearTimeout(start);
  }, [enabled, load, symbol]);

  const setSymbol = (next: string) => {
    const symbolNext = next.trim().toUpperCase();
    if (!/^[A-Z]{1,6}$/.test(symbolNext)) {
      setError("Symbol must be 1–6 letters.");
      return;
    }
    setSymbolState(symbolNext);
  };

  return {
    symbol,
    expiry,
    payload,
    bucket: payload ? payload.buckets[expiry] : null,
    error,
    setSymbol,
    setExpiry,
    reload: () => { void load(symbol); },
  };
}
