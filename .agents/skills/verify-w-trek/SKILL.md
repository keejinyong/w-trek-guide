---
name: verify-w-trek
description: "Adversarially verify changes in w-trek-guide by running JS syntax checks, unit and privacy tests, headless Chrome offline Airplane Mode smoke.mjs, and vault/cache/copy edge checks before shipping. Use before committing or opening a PR for functional changes, not for docs-only edits."
---
# Verify `w-trek-guide` End-to-End

Run everything from the repository root (`/home/antigravity/keejinyong/w-trek-guide`). Skip this workflow for docs-only edits (except confirming no em dashes or PII entered any `.md` file).

1. **Run syntax, unit/privacy, and headless Chrome Airplane Mode smoke checks (target under 15s local):**
   ```bash
   for f in sw.js src/*.js; do node --check "$f"; done
   node --test tests/*.test.mjs
   node tests/smoke.mjs
   ```
   Confirm `privacy.test.mjs` passes (no PII, no U+2014 em dashes in any `.html`/`.js`/`.mjs`/`.css`/`.md` file, valid AES-256-GCM `vault.enc.json`, all `SHELL_ASSETS` present on disk) and `smoke.mjs` passes iPhone `390x844`, GPS map pin, dynamic route toggles, pace cutoffs, weather ribbon, Night-Vision mode, and SW Airplane Mode reload.
2. **Try to break what you changed:**
   - **Shell / service worker / vault edits:** Confirm `CACHE_NAME` in `sw.js` and `SW_VERSION` in `src/app.js` were both bumped together, `./vault.enc.json` stays in both `SHELL_ASSETS` and `NETWORK_FIRST`, and cache cleanup only touches `w-trek-guide-shell-`.
   - **Trail math / cutoff edits:** Check edge departure times around Day 3 and Day 5 CONAF cutoffs in `America/Punta_Arenas` (`CLT`) and confirm every sub-segment preserves `endElev - startElev === gainM - lossM`.
   - **Visual UI changes (themes, Night-Vision, SVG map/elevation):** Run an AGY `/browser` live check on `390x844` across Light, Dark, and Tent Night-Vision (`night`) modes in addition to `smoke.mjs`.
3. **Report exact evidence:** State commands run, wall-clock duration, test counts, and any edge case or `/browser` check performed.
