import type { KeyLevelIcon, KeyLevelLadderRow } from "@/lib/key-levels.ts";

function glyph(icon: KeyLevelIcon): string {
  switch (icon) {
    case "liq-short":
      return "▲";
    case "liq-long":
      return "▼";
    case "wall-sell":
      return "▪";
    case "wall-buy":
      return "▪";
    case "pain":
      return "◎";
    default: {
      const unexpected: never = icon;
      return unexpected;
    }
  }
}

function formatLadderPrice(price: number): string {
  const digits = price >= 1000 ? 1 : price >= 1 ? 2 : 4;
  return price.toLocaleString("en-US", { maximumFractionDigits: digits });
}

/** Compact price ladder. Absolutely positioned by CSS so showing it does not resize the chart. */
export function KeyLevelsLadder({ rows, asOf, docked = false }: { rows: KeyLevelLadderRow[]; asOf: string | null; docked?: boolean }) {
  const stamp = asOf && asOf.length >= 16 ? `${asOf.slice(11, 16)}Z` : null;
  return (
    <section
      className={`key-levels${docked ? " key-levels-docked" : ""}`}
      aria-label="Key levels"
      data-key-levels={rows.length}
      title="Liquidation intensity is a model estimate from 24h open-interest changes and volume, not an exchange-reported amount. Walls are the largest resting orders within 10% of price."
    >
      <header>
        <strong>Key levels</strong>
        {stamp ? <time dateTime={asOf ?? undefined}>{stamp}</time> : null}
      </header>
      <ol>
        {rows.map((row, index) => row.kind === "mark" ? (
          <li key="mark" className="key-levels-mark" data-key-level="mark">
            <span aria-hidden="true">◆</span>
            <span>{row.label}</span>
            <strong>{formatLadderPrice(row.price)}</strong>
          </li>
        ) : (
          <li key={`${row.icon}-${row.price}-${index}`} data-key-level={row.icon}>
            <span aria-hidden="true">{glyph(row.icon)}</span>
            <span className="key-levels-price">{formatLadderPrice(row.price)}</span>
            <span className="key-levels-label">{row.label}</span>
            <strong>{row.sizeText}</strong>
          </li>
        ))}
      </ol>
    </section>
  );
}
