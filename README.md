# W Trek Offline Guide (v2)

An offline-first iOS Progressive Web App (PWA) for the 5-day / 4-night East-to-West Torres del Paine W Trek (`Chileno -> Cuernos -> Paine Grande -> Grey`), styled in the warm Field Notes design system.

**Live App:** https://keejinyong.github.io/w-trek-guide/

## What Is Inside (v2)

- **GPS-Verified Distances & Elevations:** Every sub-segment across all 5 days is cross-checked against OSM/DEM GPX consensus and official CONAF 2026-2027 tables, with exact official sign vs GPS discrepancy notes (e.g., Welcome Center `+1.0 km` approach, `12.1 km` Atajo shortcut saving `4.1-5.7 km`, and the `1.2 km` GPS vs `2.0 km` CONAF sign gap between Frances and Italiano).
- **Interactive Route Toggles:** Dynamically switch Day 1 Base Torres (`Day 1 PM` vs `Sun 06:00 Backup`), Day 3 French Valley (`Mirador Britanico 23.3 km` vs `Mirador Frances 16.9 km`), and Day 5 Grey morning (`Mirador Glaciar Grey 12.3 km` vs `Direct 10.5 km` vs `+Bridge 1 14.5 km` vs `+Bridge 2 17.5 km`) with instant recalculation across all charts and totals.
- **Offline Vector Topographic Map & Live iPhone GPS:** Aspect-accurate WGS84 SVG map of Lago Nordenskjold, Lago Pehoe, Lago Skottsberg, Lago Grey, massif peaks, and all 20 waypoints. Uses the iPhone hardware GPS chip in Airplane Mode to drop a live pin and report distance to the nearest landmark and camp.
- **Proportional Elevation Profile:** True km-scaled elevation chart color-coded by gradient steepness (`<6%`, `6-10%`, `11%+`).
- **Offline Pace & Cutoff Calculator:** Pick your current landmark, Chile clock time (`CLT`), and pace (`Beginner`, `Steady`, `Brisk`) for live ETAs and `GO / CAUTION / TURN BACK` status against CONAF, Vertice, and Lago Pehoe catamaran cutoffs.
- **ECMWF + GFS Weather Confidence Ribbons:** Interactive 3-hourly temperature spread bands, rainfall bars, directional wind gusts, baked 12 Dec 00Z snapshot, plus one-tap Wi-Fi refresh via Open-Meteo.
- **2026 Ground Ops, Trail Spanish & Tent Night-Vision Mode:** Camp check-in desks, meal shifts, shower windows, `00:00-06:00` power shutoffs, free Refugio Grey lockers, verified Grey suspension bridge specs (`52.8 m x 45 m` Puente Guardas), offline trail Spanish phrasebook, instant full-guide search, and low-glare red/amber Tent Night-Vision theme.
- **Private-by-Default Architecture with AES-256-GCM Personal Vault:** Public source contains no personal names, passports, booking codes, or addresses. Personal details live strictly in `vault.enc.json` decrypted client-side via a 32-byte key in the URL `#k=` fragment (never sent to servers, scrubbed immediately from browser history).

## Verification

```bash
for f in sw.js src/*.js; do node --check "$f"; done
node --test tests/*.test.mjs
node tests/smoke.mjs
```
