---
trigger: glob
globs: "**/w-trek-guide/styles.css, **/w-trek-guide/index.html, **/w-trek-guide/src/*.js, **/w-trek-guide/tests/*.mjs"
description: "Maintain W Trek Guide's Field Notes and Tent Night-Vision themes, trail calculation accuracy, plain copy, and CI checks."
---
# Field Notes UI & Testing Rules

- **Design system (`styles.css`):** Follow the Field Notes tokens shared with `city-flow-app` and `weather` (`--bg: #F1EEE6`, `--pine: #173B30`, `--accent: #E4572E`, self-hosted `Bricolage Grotesque`, tabular monospace figures) and preserve Light, Dark, and low-glare red/amber Tent Night-Vision (`night`) modes.
- **Trail & time accuracy:** Keep all live cutoff checks anchored to `America/Punta_Arenas` (`CLT`) and ensure route toggle changes recalculate totals, elevation profiles, vector map highlights, and pace cutoffs consistently (`src/trail.js`, `src/map-viz.js`).
- **Plain copy (enforced in CI):** Write plain, scannable trail notes with no U+2014 em dashes (`tests/privacy.test.mjs` scans all `.html`, `.js`, `.mjs`, `.css`, and `.md` files for `\u2014`) and avoid "zero <noun>" phrasing.
- **Verification before commit:** Run `for f in sw.js src/*.js; do node --check "$f"; done`, `node --test tests/*.test.mjs`, and `node tests/smoke.mjs` (when Chromium is available).
