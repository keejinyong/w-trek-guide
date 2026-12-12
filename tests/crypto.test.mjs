import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  isValidVaultKey,
  extractVaultKey,
  decryptVaultEnvelope,
} from '../src/crypto.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeSyntheticEnvelope(payload) {
  const keyBuf = crypto.randomBytes(32);
  const keyB64u = keyBuf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    keyB64u,
    envelope: {
      v: 1,
      alg: 'AES-256-GCM',
      iv: iv.toString('base64'),
      ct: Buffer.concat([ct, tag]).toString('base64'),
    },
  };
}

test('isValidVaultKey accepts 32-byte base64url keys and rejects malformed inputs', () => {
  const valid = crypto.randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(isValidVaultKey(valid), true);
  assert.equal(isValidVaultKey(''), false);
  assert.equal(isValidVaultKey('short-key'), false);
  assert.equal(isValidVaultKey('not!base64!at!all'), false);
});

test('extractVaultKey parses raw key, full Magic Link, and message text', () => {
  const key = crypto.randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(extractVaultKey(key), key);
  assert.equal(extractVaultKey(`https://keejinyong.github.io/w-trek-guide/#k=${key}`), key);
  assert.equal(extractVaultKey(`Open this link: https://example.com/w-trek-guide/?k=${key} now`), key);
  assert.equal(extractVaultKey(`#k=${key}`), key);
  assert.equal(extractVaultKey('no key here'), '');
});

test('decryptVaultEnvelope decrypts valid AES-256-GCM payload and rejects wrong key', async () => {
  const sample = { packageRef: 'TEST-1234', bookings: [{ label: 'Camp', ref: 'REF99' }] };
  const { keyB64u, envelope } = makeSyntheticEnvelope(sample);
  const decoded = await decryptVaultEnvelope(envelope, keyB64u);
  assert.deepEqual(decoded, sample);

  const wrongKey = crypto.randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await assert.rejects(() => decryptVaultEnvelope(envelope, wrongKey));
});

test('Service Worker isolates its cache prefix from sibling GitHub Pages apps', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_PREFIX = 'w-trek-guide-shell-'/);
  assert.match(sw, /key\.startsWith\(CACHE_PREFIX\)/);
  assert.doesNotMatch(sw, /city-flow-shell-/);
});
