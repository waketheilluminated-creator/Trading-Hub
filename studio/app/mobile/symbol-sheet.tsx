"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fallbackCatalog } from "@/lib/market-symbols.js";
import { isMobileSymbol, MOBILE_WATCHLIST_MAX, rankMobileSymbolSearch } from "@/lib/mobile/watchlist.ts";

export type MobileCatalogMarket = {
  symbol: string;
  base: string;
  quote: string;
  kind?: string;
  underlying?: string;
};

type MobileSymbolSheetProps = {
  open: boolean;
  editing: boolean;
  watchlist: readonly string[];
  recent: readonly string[];
  onClose(): void;
  onToggleEdit(): void;
  onSelect(symbol: string): void;
  onToggleFavorite(symbol: string): void;
  onRemove(symbol: string): void;
  onMove(index: number, delta: number): void;
};

function SearchGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="4.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M11.2 11.2 15 15" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function StarGlyph({ filled }: { filled: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill={filled ? "currentColor" : "none"} aria-hidden="true">
      <path d="m8 2.2 1.6 3.3 3.6.5-2.6 2.5.6 3.6L8 10.4 4.8 12.1l.6-3.6L2.8 6l3.6-.5L8 2.2Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

export function MobileSymbolSheet({
  open,
  editing,
  watchlist,
  recent,
  onClose,
  onToggleEdit,
  onSelect,
  onToggleFavorite,
  onRemove,
  onMove,
}: MobileSymbolSheetProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [catalog, setCatalog] = useState<MobileCatalogMarket[] | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(query), 150);
    return () => window.clearTimeout(id);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setDebounced("");
    const focusId = window.setTimeout(() => inputRef.current?.focus(), 0);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusId);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const node = sheetRef.current;
    const viewport = window.visualViewport;
    if (!node || !viewport) return;
    const sync = () => {
      node.style.setProperty("--sheet-top", `${viewport.offsetTop}px`);
      node.style.setProperty("--sheet-vvh", `${viewport.height}px`);
    };
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
    };
  }, [open]);

  useEffect(() => {
    if (!open || catalog) return;
    let live = true;
    void fetch("/api/markets?exchange=binance&include=tradfi", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("catalog"))))
      .then((body: { markets?: MobileCatalogMarket[] }) => {
        if (!live) return;
        setCatalog((body.markets ?? []).filter((market) => isMobileSymbol(market.symbol)));
      })
      .catch(() => {
        if (!live) return;
        const fallback = (fallbackCatalog(["binance"]) as MobileCatalogMarket[]).filter((market) => isMobileSymbol(market.symbol));
        setCatalog(fallback);
      });
    return () => { live = false; };
  }, [catalog, open]);

  const results = useMemo(
    () => rankMobileSymbolSearch(catalog ?? [], debounced).slice(0, 40),
    [catalog, debounced],
  );
  const recentRows = debounced ? [] : recent.filter((symbol) => isMobileSymbol(symbol)).slice(0, 5);

  if (!open) return null;

  return (
    <div
      ref={sheetRef}
      className="m-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-symbol-search-title"
      onClick={onClose}
    >
      <div className="m-sheet-card" onClick={(event) => event.stopPropagation()}>
        <div className="m-sheet-bar">
          <h2 id="mobile-symbol-search-title">Symbols</h2>
          <button type="button" className="m-icon" aria-label={editing ? "Done editing symbols" : "Edit symbols"} aria-pressed={editing} onClick={onToggleEdit}>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path d="m11.4 3.2 3.4 3.4L6.6 14.8H3.2v-3.4L11.4 3.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" className="m-icon" aria-label="Close symbol search" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path d="M4.5 4.5 13.5 13.5M13.5 4.5 4.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <label className="m-sheet-search">
          <SearchGlyph />
          <input
            ref={inputRef}
            aria-label="Symbol query"
            type="search"
            enterKeyHint="search"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            value={query}
            placeholder="Search"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="m-sheet-list">
          {editing && watchlist.map((item, index) => (
            <div key={item} className="m-edit-row">
              <span>{item}</span>
              <button type="button" className="m-icon" aria-label={`Move ${item} up`} disabled={index === 0} onClick={() => onMove(index, -1)}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3.5 12 8H4L8 3.5Z" fill="currentColor" /></svg>
              </button>
              <button type="button" className="m-icon" aria-label={`Move ${item} down`} disabled={index === watchlist.length - 1} onClick={() => onMove(index, 1)}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 12.5 4 8h8L8 12.5Z" fill="currentColor" /></svg>
              </button>
              <button type="button" className="m-icon" aria-label={`Remove ${item} from watchlist`} onClick={() => onRemove(item)}>−</button>
            </div>
          ))}
          {recentRows.length > 0 && <p className="m-sheet-label">Recent</p>}
          {recentRows.map((symbol) => (
            <button key={symbol} type="button" className="m-result-main" aria-label={symbol} onClick={() => onSelect(symbol)}>{symbol}</button>
          ))}
          {catalog && debounced && results.length === 0 && (
            <p className="m-sheet-empty" role="status">No symbols match</p>
          )}
          {results.map((market) => {
            const listed = watchlist.includes(market.symbol);
            const full = !listed && watchlist.length >= MOBILE_WATCHLIST_MAX;
            return (
              <div key={market.symbol} className="m-result">
                <button type="button" className="m-result-main" aria-label={market.symbol} onClick={() => onSelect(market.symbol)}>
                  <b>{market.symbol}</b>
                  <span>{market.base}</span>
                  {market.kind === "tradfi" ? <small className="m-tradfi">TradFi</small> : null}
                </button>
                <button
                  type="button"
                  className="m-icon"
                  aria-pressed={listed}
                  aria-label={listed ? `Remove ${market.symbol} from watchlist` : `Add ${market.symbol} to watchlist`}
                  disabled={full}
                  onClick={() => onToggleFavorite(market.symbol)}
                >
                  <StarGlyph filled={listed} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
