# Product Principles: `w-trek-guide`

## Who This Serves & What "Good" Means
W Trek Guide is an offline-first iOS PWA for the 5-day / 4-night East-to-West Torres del Paine W Trek (`Chileno -> Cuernos -> Paine Grande -> Grey`), designed to work reliably in Airplane Mode inside Patagonia with no cellular signal.

A change is "good" when it:
- **Survives full Airplane Mode cold launches:** Every shell asset and `vault.enc.json` is precached cleanly via `sw.js` with no runtime CDNs.
- **Keeps trail math and CONAF cutoffs trustworthy:** Live clocks anchor to `America/Punta_Arenas` (`CLT`), route toggles recalculate distance/elevation/cutoffs consistently, and GPS pin accuracy stays reliable.
- **Protects night vision and privacy:** Tent Night-Vision mode stays low-glare red/amber, and personal records remain strictly encrypted inside `vault.enc.json`.

## Core Tradeoffs
- **Airplane Mode reliability over dynamic online features:** Baked weather snapshots and self-hosted SVG topo/elevation graphics work offline; Open-Meteo Wi-Fi refresh is strictly optional.
- **No build step and strict privacy automation:** Native ES modules plus `tests/privacy.test.mjs` catch plaintext PII, broken `SHELL_ASSETS`, and stray em dashes automatically in CI.

## Explicit Performance & Quality Targets
| Metric | Target | Baseline (Dec 2026) |
| :--- | :--- | :--- |
| Local syntax + unit/privacy + Chrome `smoke.mjs` | `< 15s` (`< 2m` CI) | `7.5s` local (14 tests + smoke) |
| Offline Airplane Mode cold launch (`smoke.mjs`) | `100%` pass, no network dependency | Passing |
| Uncompressed shell footprint (`index.html`, `styles.css`, `sw.js`, `src/`, `vendor/`) | `< 500 KB` | `~328 KB` |
| Plaintext PII / U+2014 em dashes (`privacy.test.mjs`) | `0` | `0` |
