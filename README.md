# W Trek Offline Guide (iOS PWA)

An offline-first iOS Progressive Web App guide for the 5-day East-to-West Torres del Paine W Trek (`Chileno -> Cuernos -> Paine Grande -> Grey`), built in the **Field Notes** design system shared with [`city-flow-app`](https://github.com/keejinyong/city-flow-app) and [`weather`](https://github.com/keejinyong/weather).

## Privacy & Offline Architecture

- **Zero plaintext personal data in git:** This public repository holds only the general W Trek trail guide, live 12-16 Dec 2026 ECMWF + GFS sector weather snapshot, Grey suspension bridges safety comparison, camp logistics, CONAF cutoffs, and park emergency numbers. All personal booking references, passport numbers, insurance details, host addresses, and tailored gear notes are stored in **`vault.enc.json`**, encrypted with **AES-256-GCM** using a 32-byte key that never enters the repository.
- **1-Tap Magic Link + iOS 17.2+ Home Screen Handoff (`#k=...`):** Open your private Magic Link once in iPhone Safari to decrypt `vault.enc.json` locally via the Web Crypto API, save the passkey to `localStorage`, scrub `#k=` from the URL bar, and mirror it to a path-scoped `SameSite=Lax; Secure` cookie so **Add to Home Screen** on iOS 17.2+ carries the unlock into the standalone PWA automatically.
- **100% Airplane Mode Offline Cache (`sw.js`):** Precaches every HTML, CSS, JS, font, SVG, icon, and `vault.enc.json` asset under its own isolated cache prefix (`w-trek-guide-shell-v1`) so it safely shares the `keejinyong.github.io` origin with `city-flow-app` and `weather` without interfering with their caches.

## iPhone Setup Before Entering the Park

1. Open your Magic Link in **iPhone Safari** while on Wi-Fi and wait for the header pills to show **`Offline Ready ✓`** and **`Vault Unlocked`**.
2. Tap Safari's **Share** icon -> **Add to Home Screen** -> **Add**.
3. Open the **W Trek** icon from your Home Screen once, then toggle **Airplane Mode** to verify all 5 tabs (`Route`, `Weather`, `Checklist`, `Camps`, `Vault`) load with no signal.

## Verification & Tests

```bash
node --check sw.js
node --check src/crypto.js
node --check src/data.js
node --check src/app.js
node --test tests/*.test.mjs
node tests/smoke.mjs
```
