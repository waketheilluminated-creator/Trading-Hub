"use client";

import { useEffect, useState } from "react";

type BreakRow = {
  ts: string;
  symbol: string;
  levelPrice: number;
  side: "long" | "short";
  direction: "up" | "down" | "touch" | "sweep";
  triggerPrice: number;
  nearestShortPrice: number | null;
  nearestShortIntensityUsd: number | null;
  nearestLongPrice: number | null;
  nearestLongIntensityUsd: number | null;
};

const DEFAULTS = ["BTCUSDT", "PENGUUSDT", "ANTUSDT"];

function priceText(value: number | null): string {
  if (value == null) return "—";
  return value >= 1000 ? value.toLocaleString("en-US", { maximumFractionDigits: 1 }) : String(Math.round(value * 10000) / 10000);
}

function intensityText(value: number | null): string {
  if (value == null) return "";
  if (value >= 1_000_000) return ` $${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return ` $${Math.round(value / 1_000)}k`;
  return ` $${Math.round(value)}`;
}

function stamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString().slice(5, 16).replace("T", " ");
}

/** Icon button and list. It never touches the chart time scale or price scale. */
export function LiqBreaksPanel({ symbol, variant = "studio" }: { symbol?: string; variant?: "studio" | "mobile" | "tile" }) {
  const tiled = variant === "tile";
  const [open, setOpen] = useState(tiled);
  const [filter, setFilter] = useState("");
  const [rows, setRows] = useState<BreakRow[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const choices = symbol && /^[A-Z0-9]{2,20}USDT$/.test(symbol) && !DEFAULTS.includes(symbol) ? [symbol, ...DEFAULTS] : DEFAULTS;

  useEffect(() => {
    if (!open) return;
    const params = new URLSearchParams({ limit: "50" });
    if (filter) params.set("symbol", filter);
    const controller = new AbortController();
    setStatus("loading");
    fetch(`/api/liq/breaks?${params}`, { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { breaks?: BreakRow[] } | null) => {
        setRows(Array.isArray(body?.breaks) ? body.breaks : []);
        setStatus(body ? "idle" : "error");
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setStatus("error");
      });
    return () => controller.abort();
  }, [open, filter]);

  return (
    <div className={`liq-breaks-host${variant === "mobile" ? " is-mobile" : ""}${tiled ? " is-tile" : ""}`} data-liq-breaks={open || tiled ? "open" : "closed"}>
      {!tiled && (
      <button
        type="button"
        className={variant === "mobile" ? `m-icon${open ? " is-on" : ""}` : `tool-button${open ? " active" : ""}`}
        aria-label="Liquidation breaks"
        aria-pressed={open}
        data-rail-tool="liq-breaks"
        title="Liquidation breaks"
        onClick={() => setOpen((value) => !value)}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M3 12.5h12M3 8.5h12" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2 2" />
          <path d="M5 14.5 9 3.5l4 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      )}
      {(open || tiled) && (
        <section className="liq-breaks" aria-label="Liquidation break list">
          <header>
            <strong>Liquidation breaks</strong>
            {!tiled && <button type="button" aria-label="Close liquidation breaks" onClick={() => setOpen(false)}>×</button>}
          </header>
          <label>
            Symbol
            <select aria-label="Break symbol" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="">All</option>
              {choices.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          {status === "loading" && <p>Loading</p>}
          {status === "error" && <p>Break log is unavailable.</p>}
          {status === "idle" && rows.length === 0 && <p>No breaks.</p>}
          <ol>
            {rows.map((row) => (
              <li key={`${row.ts}:${row.symbol}:${row.side}:${row.levelPrice}`}>
                <time dateTime={row.ts}>{stamp(row.ts)} UTC</time>
                <span>{row.symbol} {row.side} {priceText(row.levelPrice)} {row.direction}</span>
                <span>trigger {priceText(row.triggerPrice)}</span>
                <span>short above {priceText(row.nearestShortPrice)}{intensityText(row.nearestShortIntensityUsd)}</span>
                <span>long below {priceText(row.nearestLongPrice)}{intensityText(row.nearestLongIntensityUsd)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
