# Mobile touch drawing e2e — not run in this change

Wake asked to skip the Playwright suite for this pass (budget). Do not treat this file as a passing test.

Still to add, when a touch run is affordable:

- `studio/e2e/mobile-draw-touch.spec.ts` plus `playwright.config.ts`
- devDependency `@playwright/test`, script `test:e2e`
- CI job `mobile-touch-e2e` (node 22, chromium + webkit, iPhone 14, `hasTouch`)
- Real touch (`page.touchscreen` / CDP `Input.dispatchTouchEvent`), not mouse clicks, for every `MOBILE_TOOLS` id
- Fixtures for `/api/klines`, `/api/liq-heatmap`, `/api/key-levels` so the page never hits the network
- `window.__thTest` is already installed when `?e2e=1` or `NODE_ENV !== "production"`

Cases the suite must cover: crosshair visible before touch, relative drag does not pan or create a drawing, tap places at the crosshair, 1-point tools exit to select, 2-point tools show an anchor and a ghost, rapid taps under 150 ms both count, whitespace left and right of the data extrapolates time, cancelling a tool clears the draft, a 600 ms press does not place, select still moves a handle, overlay toggles do not change `visibleRange()` / `priceRange()`, clusters default on with `data-key-lines > 0`, and `/api/key-levels` 500 does not throw.
