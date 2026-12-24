# Security & Threat Model: `w-trek-guide`

## Trust Boundaries
- **Public / Untrusted:** Every file in this public GitHub Pages repo is world-readable; URL parameters (`#k=`, `?k=`) and optional Wi-Fi Open-Meteo responses are untrusted external inputs.
- **Private / Trusted:** The 32-byte base64url vault key held by the traveller and decrypted personal booking/passport/insurance records inside client-side memory after AES-256-GCM decryption.

## Top 3 Real Security Boundaries
1. **Plaintext PII ban (`tests/privacy.test.mjs`):** Never commit personal names, passport numbers, Las Torres / Airbnb / Howlanders booking codes, insurance policy numbers, street addresses, or pre-check-in URLs outside `vault.enc.json`. Keep `vault.enc.json` as a valid `v: 1` `AES-256-GCM` ciphertext envelope.
2. **Vault key hygiene (`src/crypto.js`):** Validate 32-byte base64url keys (`isValidVaultKey`), scrub `#k=` / `?k=` immediately via `window.history.replaceState`, and clear the iOS 17.2+ `SameSite=Lax; Secure` A2HS cookie once persisted in standalone mode.
3. **Shared-origin cache isolation (`sw.js`):** Shares `keejinyong.github.io` Cache Storage and the 5 MB `localStorage` quota with `city-flow-app` and `weather`. Delete only caches prefixed with `w-trek-guide-shell-` and keep `./vault.enc.json` in `SHELL_ASSETS` and `NETWORK_FIRST`.

## Safe Commands That Should Not Be Over-Refused
- `node --check`, `node --test tests/*.test.mjs`, `node tests/smoke.mjs`, and read-only `git` / `gh` commands.
