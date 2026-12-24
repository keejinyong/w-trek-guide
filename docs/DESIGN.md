# Design & Architecture Principles: `w-trek-guide`

## Visual System (Field Notes + Tent Night-Vision)
- Shares Field Notes tokens with `city-flow-app` and `weather` (`--bg: #F1EEE6`, `--pine: #173B30`, `--accent: #E4572E`, self-hosted `Bricolage Grotesque`, tabular monospace figures) and supports Light, Dark, and low-glare red/amber Tent Night-Vision (`night`) modes.
- Plain, scannable trail notes with no U+2014 em dashes (enforced across `.html`, `.js`, `.mjs`, `.css`, and `.md` by `tests/privacy.test.mjs`) and no "zero <noun>" phrasing.

## Architecture (`src/`)
- `data.js`: GPS-verified sub-segments, CONAF 2026-2027 cutoffs, camps, and trail Spanish.
- `trail.js`: Route totals, pace and cutoff calculator, and nearest-waypoint locator.
- `map-viz.js` & `weather-viz.js`: WGS84 SVG vector topo map, proportional elevation profile, and ECMWF + GFS confidence ribbons.
- `crypto.js`: Web Crypto AES-256-GCM vault unlock, `#k=` URL scrubbing, and iOS 17.2+ A2HS cookie handoff.
- `app.js`: Tabs, route toggles, `America/Punta_Arenas` clock, offline checklist, and live iPhone GPS pin.
- For changes affecting vault crypto, offline SW caching, or SVG map projections, attach a concise `generative_ui` HTML walkthrough during PR review.
