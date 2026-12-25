---
trigger: glob
globs: "**/w-trek-guide/sw.js, **/w-trek-guide/manifest.webmanifest, **/w-trek-guide/src/crypto.js, **/w-trek-guide/vault.enc.json, **/w-trek-guide/tests/privacy.test.mjs"
description: "Enforce shared-origin PWA cache isolation, Airplane Mode precaching, and AES-256-GCM personal vault privacy in W Trek Guide."
---
# Offline PWA & Personal Vault Rules

- **Shared-origin cache isolation:** `w-trek-guide` shares `keejinyong.github.io` Cache Storage and the 5 MB `localStorage` quota with `city-flow-app` and `weather`. Keep `CACHE_PREFIX = 'w-trek-guide-shell-'` and never delete caches outside that prefix.
- **Atomic shell and vault precache:** Bump `CACHE_NAME` in `sw.js` and `SW_VERSION` in `src/app.js` on every UI or JS deploy. Every file in `SHELL_ASSETS` must exist on disk (verified by `tests/privacy.test.mjs`), `./vault.enc.json` must remain in `SHELL_ASSETS` and `NETWORK_FIRST`, and install must use `{ cache: 'reload' }`.
- **Vault key hygiene (`src/crypto.js`):** Keep `consumeKeyFromUrl()` scrubbing `#k=` / `?k=` immediately via `window.history.replaceState`, validate 32-byte base64url keys (`isValidVaultKey`), and preserve the iOS 17.2+ `SameSite=Lax; Secure` A2HS cookie handoff that clears the cookie once persisted in standalone mode.
- **Plaintext PII ban:** Never commit unencrypted personal details, booking references, passport strings, policy numbers, or private addresses outside `vault.enc.json`. Keep `vault.enc.json` as a valid `v: 1` `AES-256-GCM` ciphertext envelope.
