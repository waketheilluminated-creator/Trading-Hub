# TradingHub Desktop Design System

**Obsidian Hairline** is the locked visual language for the TradingHub desktop workspace. Future desktop UI work uses this file as the single source of truth.

Approved direction: Concept A (`方案 A · Obsidian Hairline`), grounded in live `app.hyperliquid.xyz` and `tradingview.com` dark-terminal tokens. Dark mode is the default.

`/mobile` is out of scope for this system until its own redesign lands.

## Color tokens

| Token | Value | Role |
| --- | --- | --- |
| `--th-bg` | `#0B0E11` | Canvas / workspace background |
| `--th-pane` | `#0B0E11` | Header, toolbar, left rail, chart pane, GEX pane |
| `--th-elevated` | `#12161C` | Popovers, menus, modals |
| `--th-divider` | `rgba(255,255,255,0.06)` | 1px hairline pane separators |
| `--th-grid` | `rgba(255,255,255,0.035)` | Chart gridlines |
| `--th-text` | `#EAECEF` | Primary text, active controls |
| `--th-text-secondary` | `#848E9C` | Resting control labels, axis text |
| `--th-text-muted` | `#5E6673` | Quiet metadata, delayed-feed badge |
| `--th-hover` | `rgba(255,255,255,0.05)` | Control hover fill |
| `--th-active` | `rgba(255,255,255,0.08)` | Control active fill |
| `--th-up` | `#0ECB81` | Bullish candles, positive delta, positive Call/Net Gamma |
| `--th-down` | `#F6465D` | Bearish candles, negative delta, negative Put/Net Gamma |
| `--th-radius` | `4px` | Controls and compact chips |
| Popover radius | `6px` | Menus and dialogs |
| Popover border | `1px solid rgba(255,255,255,0.08)` | Elevated surfaces |
| Popover shadow | `0 12px 32px rgba(0,0,0,0.45)` | Dark elevation |
| Crosshair | `rgba(255,255,255,0.18)` | Chart crosshair hairline |
| Spot | `#EAECEF` | Last price / spot readout |

Market colors (`#0ECB81`, `#F6465D`) are reserved for data: candles, price delta, and signed Gamma. UI chrome stays monochrome.

Light mode, when toggled, stays clean and functional. Dark Obsidian Hairline remains the default.

## Typography

- Sans: `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans SC", sans-serif`
- Mono: `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace`

Every numeric readout uses `font-variant-numeric: tabular-nums`. Prefer monospace for spot price, percent change, OHLC, volume, strikes, gamma values, countdown, and axis ticks so figures never jitter.

| Role | Size | Weight |
| --- | --- | --- |
| Brand | 13px | 600 |
| Header / toolbar controls | 12px | 400 resting, 500 active |
| Pane titles | 13px | 600 |
| Axis / GEX ticks | 10.5–11px | 400 |
| Delayed-feed badge | 11px | 400, `--th-text-muted` |

## Layout geometry

| Surface | Size |
| --- | --- |
| Top header | `44px`, single row, no wrap from 1920px down to 1024px |
| Chart sub-toolbar / GEX header | `36px` |
| Left drawing rail | `44px` |
| Workspace gutters | `0px` flush panes |
| Control radius | `4px` |
| Pane radius | `0px` |

Panes share `#0B0E11` and separate only with `1px solid rgba(255,255,255,0.06)`.

## Chrome and border discipline

- Zero boxed chrome: toolbar buttons, timeframe selectors, dropdown triggers, and GEX tabs rest as borderless text or icons in `#848E9C`.
- Hover: `background: rgba(255,255,255,0.05)`, `color: #EAECEF`.
- Active: `background: rgba(255,255,255,0.08)`, `color: #EAECEF`, `font-weight: 500`, `border-radius: 4px`.
- No decorative gradients, thick outlines, harsh pills, or card wrappers around workspace controls.
- Left rail icons: 16px, 1.5 stroke, monochrome `#848E9C` → `#EAECEF` on hover/active with a 4px subtle fill.
- **Single-entry-point rule:** every feature has exactly one button or entry across the desktop workspace. The GEX add-on toggle lives only inside the `⚙` settings menu. Do not add a GEX button to the top header.
- Keyboard focus rings stay visible and quiet: `1px` hairline, not a saturated accent glow.

## Chart

- Background `#0B0E11`, grid `rgba(255,255,255,0.035)`, axis text `#848E9C`.
- Up candles `#0ECB81`, down candles `#F6465D`, volume opacity `0.32`.
- OHLC legend is compact and sits on the chart without a boxed card.
- Delayed US-equity feed metadata is a quiet inline badge (`#5E6673` / `#848E9C`, 11px) beside the symbol/OHLC legend. Do not overlay a loud amber banner on the candles.
- GEX level lines on the chart, when the add-on is on:
  - Spot: `#EAECEF` / `#848E9C`, dotted
  - Call Wall: `#0ECB81`, dashed
  - Put Wall: `#F6465D`, dashed
  - Gamma Flip: `#848E9C`, dashed
  - Max Pin: `#5E6673`, dotted
- Price-axis chips stay compact, high-contrast enough to read, and must not collide.

Toggles must never move or rescale the chart.

## GEX add-on panel

- Same `#0B0E11` surface, flush `1px` left hairline, no outer card, no rounded margin, no lighter inset box.
- `36px` header: `GEX` title, signed Net Gamma in tabular-nums (`+$2.27B` in `#0ECB81` or `-$1.10B` in `#F6465D`; no `+γ` / `-γ`), close `×`.
- Expiry tabs (`0DTE / This Week / 30D / All`) and view tabs (`Ladder / Strikes / Expiry / Curve / Snapshots`) are borderless, with active fill `rgba(255,255,255,0.08)` or a 1.5px bottom indicator.
- Native `<select>` controls are restyled to the same quiet chrome.
- Horizontal gamma bars use `#0ECB81` / `#F6465D`, muted ticks `#5E6673` / `#848E9C`, and non-colliding Spot / CW / PW / Flip / Pin labels.
- Closing `×` dismisses the add-on; enabling it remains a settings-only action.

## Popovers, menus, and `/news`

Symbol Search, `Data ▾`, `⚙`, Indicators, Alerts, and the `/news` desktop shell use:

- Surface `#12161C`
- Border `1px solid rgba(255,255,255,0.08)`
- Radius `6px`
- Shadow `rgba(0,0,0,0.45)`
- Hover `rgba(255,255,255,0.05)`
- Tabular-nums prices
- Quiet keyboard focus rings

## Implementation map

- Tokens: `studio/app/globals.css` (`--th-*`)
- Chart palette: `studio/lib/chart-theme.ts`
- Desktop workspace: `studio/app/trading-workspace.tsx`
- GEX add-on: `studio/app/gex/gex-attached-panel.tsx`, `studio/app/gex/gex-chart.tsx`
