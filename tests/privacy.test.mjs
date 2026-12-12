import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

test('No personal booking refs, passport formats, or private addresses leak in plaintext repo files', () => {
  const files = walkFiles(ROOT).filter((f) => !f.endsWith('.png') && !f.endsWith('.woff2'));
  const forbiddenPatterns = [
    /\bK\d{7}[A-Z]\b/,          // Singapore passport pattern
    /\bFSPK\d{6}\b/,            // Las Torres booking ref pattern
    /\bHM[A-Z0-9]{8}\b/,        // Airbnb reservation code pattern
    /\bHLN-\d{6}\b/,            // Howlanders ref pattern
    /\b5172497205\b/,           // Insurance policy number
    /Ladrilleros\s+160/i,       // Personal stay address
    /Bandurria/i,               // Specific cabin name
    /rcpcicoapi\.indeone\.app/i // Pre-check-in link with ref
  ];

  for (const file of files) {
    if (path.basename(file) === 'vault.enc.json' || path.basename(file) === 'privacy.test.mjs') continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const pat of forbiddenPatterns) {
      assert.doesNotMatch(text, pat, `Plaintext PII pattern ${pat} found in ${path.relative(ROOT, file)}`);
    }
  }
});

test('vault.enc.json is valid AES-256-GCM ciphertext envelope with no plaintext leakage', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'vault.enc.json'), 'utf8');
  const env = JSON.parse(raw);
  assert.equal(env.v, 1);
  assert.equal(env.alg, 'AES-256-GCM');
  assert.ok(typeof env.iv === 'string' && Buffer.from(env.iv, 'base64').length === 12);
  assert.ok(typeof env.ct === 'string' && Buffer.from(env.ct, 'base64').length > 64);
  assert.doesNotMatch(raw, /Ladrilleros|Passport|Income Travel/i);
});

test('Every file listed in sw.js SHELL_ASSETS exists on disk', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const block = sw.match(/const SHELL_ASSETS = \[([\s\S]*?)\];/);
  assert.ok(block, 'SHELL_ASSETS array not found in sw.js');
  const entries = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(entries.includes('./vault.enc.json'), 'sw.js must precache vault.enc.json for offline use');
  for (const rel of entries) {
    if (rel === './') continue;
    const full = path.join(ROOT, rel.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(full), `Missing precached asset: ${rel}`);
  }
});

test('No em dashes (U+2014) appear in user-facing app files', () => {
  const files = walkFiles(ROOT).filter((f) => /\.(html|js|mjs|css|md)$/.test(f));
  for (const file of files) {
    if (path.basename(file) === 'privacy.test.mjs') continue;
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text.includes('\u2014'), false, `Em dash U+2014 found in ${path.relative(ROOT, file)}`);
  }
});

