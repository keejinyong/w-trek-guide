# AGENTS.md: W Trek Offline Guide PWA

Offline-first iOS Progressive Web App for the 5-day / 4-night East-to-West Torres del Paine W Trek (`Chileno -> Cuernos -> Paine Grande -> Grey`), hosted on GitHub Pages with no build step.

## Architecture
- **Entry & UI:** `index.html`, `styles.css` (Field Notes design system with Light, Dark, and red/amber Tent Night-Vision modes), `manifest.webmanifest`, `sw.js`, `topo.svg`.
- **Native ES modules (`src/`):** `app.js` (tabs, interactive route toggles, `America/Punta_Arenas` clock, offline checklist, live iPhone GPS pin), `data.js` (GPS-verified sub-segments, CONAF 2026-2027 cutoffs, camps, trail Spanish), `trail.js` (route metric totals, pace and cutoff calculator, nearest waypoint), `map-viz.js` (WGS84 SVG vector topographic map and proportional elevation profile), `weather-viz.js` (ECMWF + GFS confidence ribbons, baked snapshot, Open-Meteo Wi-Fi refresh), `crypto.js` (Web Crypto AES-256-GCM personal vault unlock and iOS 17.2+ A2HS cookie handoff).
- **Data & vendor:** `vault.enc.json` (AES-256-GCM encrypted personal vault envelope), `vendor/fonts/bricolage-grotesque.woff2`.

## Required Verification Commands
Run these after code edits (identical to `.github/workflows/ci.yml`):
```bash
for f in sw.js src/*.js; do node --check "$f"; done
node --test tests/*.test.mjs
node tests/smoke.mjs
```
To iterate quickly on one module, run a single test file (for example `node --test tests/privacy.test.mjs`). `tests/smoke.mjs` requires local Chrome or Chromium (`CHROME_BIN`, `google-chrome`, or `chromium`).

## Hard Invariants
- **Shared GitHub Pages origin with `city-flow-app` and `weather`:** All three apps share Cache Storage and the 5 MB `localStorage` quota on `keejinyong.github.io`. In `sw.js`, delete only caches starting with `CACHE_PREFIX` (`w-trek-guide-shell-`). Never clear all caches.
- **Airplane Mode offline precache:** Whenever adding, removing, or modifying shell files or `vault.enc.json`, keep `SHELL_ASSETS` in sync and bump `CACHE_NAME` in `sw.js` (along with `SW_VERSION` in `src/app.js`). Keep `./vault.enc.json` in both `SHELL_ASSETS` and `NETWORK_FIRST` (`NETWORK_TIMEOUT_MS = 5000`) so Airplane Mode cold launches work reliably.
- **Private-by-default public repository (`tests/privacy.test.mjs`):** Never commit personal names, passport numbers, Las Torres / Airbnb / Howlanders booking codes, insurance policy numbers, street addresses, or pre-check-in URLs in plaintext files. Keep personal records strictly inside `vault.enc.json`, decrypted client-side via a 32-byte `#k=` fragment scrubbed immediately from browser history.
- **No build step, runtime CDNs, or em dashes:** Keep native ES modules and self-hosted fonts under `vendor/` for offline launches. `tests/privacy.test.mjs` enforces that no U+2014 em dash appears in any `.html`, `.js`, `.mjs`, `.css`, or `.md` file.

## Scoped Rules (`.agents/rules/`)
- `offline-pwa-and-vault.md` (service worker precache, shared-origin isolation, AES-256-GCM vault privacy)
- `field-notes-ui-and-testing.md` (Field Notes + Tent Night-Vision styling, trail data integrity, verification)
