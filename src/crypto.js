/* Web Crypto AES-256-GCM personal vault unlock + iOS 17.2+ A2HS cookie handoff. */

export const VAULT_KEY_STORAGE = 'wtrek_vault_key_v1';
export const VAULT_CACHE_STORAGE = 'wtrek_vault_decrypted_v1';
const COOKIE_MAX_AGE_SEC = 60 * 60 * 24 * 14;

export function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function base64UrlToBytes(b64u) {
  let norm = String(b64u || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!norm) {
    throw new Error('Empty base64url key');
  }
  while (norm.length % 4) {
    norm += '=';
  }
  return base64ToBytes(norm);
}

export function isValidVaultKey(rawKey) {
  try {
    return base64UrlToBytes(rawKey).byteLength === 32;
  } catch (_err) {
    return false;
  }
}

export function extractVaultKey(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return '';
  if (isValidVaultKey(text)) return text;

  const urlMatch = text.match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    try {
      const u = new URL(urlMatch[0]);
      const hashParams = new URLSearchParams((u.hash || '').replace(/^#/, ''));
      const fromUrl = (hashParams.get('k') || u.searchParams.get('k') || '').trim();
      if (fromUrl && isValidVaultKey(fromUrl)) return fromUrl;
    } catch (_err) {
      // Fall through to fragment regex
    }
  }

  const fragMatch = text.match(/(?:^|[#?&])k=([^&\s]+)/);
  if (fragMatch) {
    let candidate = fragMatch[1];
    try {
      candidate = decodeURIComponent(candidate);
    } catch (_err) {
      // Keep raw candidate if not percent-encoded
    }
    candidate = candidate.trim();
    if (isValidVaultKey(candidate)) return candidate;
  }
  return '';
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    || window.navigator.standalone === true
  );
}

function cookieBasePath() {
  const p = (typeof window !== 'undefined' && window.location && window.location.pathname) || '/';
  return p.replace(/[^/]*$/, '') || '/';
}

function readCookie(name) {
  if (typeof document === 'undefined') return '';
  try {
    const prefix = `${name}=`;
    const parts = String(document.cookie || '').split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
  } catch (_err) {
    // Ignore malformed cookie
  }
  return '';
}

function writeCookie(name, value) {
  if (typeof document === 'undefined') return;
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${encodeURIComponent(value)}; path=${cookieBasePath()}; max-age=${COOKIE_MAX_AGE_SEC}; SameSite=Lax${secure}`;
  } catch (_err) {
    // Ignore blocked cookies
  }
}

function clearCookie(name) {
  if (typeof document === 'undefined') return;
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=; path=${cookieBasePath()}; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${secure}`;
  } catch (_err) {
    // Ignore blocked cookies
  }
}

export function loadStoredVaultKey() {
  if (typeof window === 'undefined') return '';
  const standalone = isStandalonePwa();
  try {
    const k = (localStorage.getItem(VAULT_KEY_STORAGE) || '').trim();
    if (k && isValidVaultKey(k)) {
      if (standalone) clearCookie(VAULT_KEY_STORAGE);
      else writeCookie(VAULT_KEY_STORAGE, k);
      return k;
    }
  } catch (_err) {
    // Fall back to iOS A2HS handoff cookie
  }
  const ck = readCookie(VAULT_KEY_STORAGE).trim();
  if (ck && isValidVaultKey(ck)) {
    try {
      localStorage.setItem(VAULT_KEY_STORAGE, ck);
    } catch (_err) {
      // Private mode: still usable for this session
    }
    if (standalone) clearCookie(VAULT_KEY_STORAGE);
    return ck;
  }
  return '';
}

export function saveStoredVaultKey(key) {
  if (typeof window === 'undefined') return;
  const cleaned = String(key || '').trim();
  if (cleaned && isValidVaultKey(cleaned)) {
    try {
      localStorage.setItem(VAULT_KEY_STORAGE, cleaned);
    } catch (_err) {
      // Ignore private mode storage errors
    }
    if (isStandalonePwa()) clearCookie(VAULT_KEY_STORAGE);
    else writeCookie(VAULT_KEY_STORAGE, cleaned);
  } else {
    try {
      localStorage.removeItem(VAULT_KEY_STORAGE);
      localStorage.removeItem(VAULT_CACHE_STORAGE);
    } catch (_err) {
      // Ignore storage errors
    }
    clearCookie(VAULT_KEY_STORAGE);
  }
}

export function consumeKeyFromUrl() {
  if (typeof window === 'undefined') return '';
  const hash = window.location.hash || '';
  const search = window.location.search || '';
  const fromHash = extractVaultKey(hash);
  const fromSearch = fromHash ? '' : extractVaultKey(search);
  const key = fromHash || fromSearch;
  if (!key) return '';

  // Scrub secret key from browser history & URL bar immediately
  try {
    const cleanUrl = `${window.location.pathname}`;
    window.history.replaceState(null, '', cleanUrl);
  } catch (_err) {
    // Ignore history API restrictions
  }
  return key;
}

export async function decryptVaultEnvelope(envelope, keyB64u) {
  if (!envelope || envelope.alg !== 'AES-256-GCM' || !envelope.iv || !envelope.ct) {
    throw new Error('Invalid encrypted vault envelope');
  }
  if (!isValidVaultKey(keyB64u)) {
    throw new Error('Invalid 32-byte vault key');
  }
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new Error('Web Crypto API unavailable (requires HTTPS or localhost)');
  }
  const keyBytes = base64UrlToBytes(keyB64u);
  const ivBytes = base64ToBytes(envelope.iv);
  const ctBytes = base64ToBytes(envelope.ct);
  const cryptoKey = await cryptoObj.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const plainBuf = await cryptoObj.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBytes },
    cryptoKey,
    ctBytes
  );
  const text = new TextDecoder().decode(plainBuf);
  return JSON.parse(text);
}
