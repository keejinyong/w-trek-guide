import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function findChrome() {
  for (const bin of [process.env.CHROME_BIN, 'google-chrome', 'chromium', 'chromium-browser']) {
    if (!bin) continue;
    if (bin.startsWith('/') && fs.existsSync(bin)) return bin;
    for (const dir of (process.env.PATH || '').split(':')) {
      const full = path.join(dir, bin);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

function makeSyntheticVault() {
  const keyBuf = crypto.randomBytes(32);
  const keyB64u = keyBuf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const iv = crypto.randomBytes(12);
  const payload = {
    travellersShort: 'Test Hikers',
    packageRef: 'SYNTH-9999 · PAID',
    preCheckInUrl: 'https://example.com/checkin',
    lasTorresWhatsApp: 'https://example.com/wa',
    dayNotes: { '1': 'Synthetic Day 1 personal note.' },
    bookings: [{ label: 'Synthetic Package', ref: 'SYNTH-9999', detail: 'Synthetic test booking' }],
    personalContacts: [{ role: 'Test Insurer', contact: '+65 0000 0000', tel: '+6500000000', note: 'Policy SYNTH-POL' }],
  };
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  const enc = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    keyB64u,
    envelopeJson: JSON.stringify({
      v: 1,
      alg: 'AES-256-GCM',
      iv: iv.toString('base64'),
      ct: Buffer.concat([enc, tag]).toString('base64'),
    }),
  };
}

function startStaticServer(rootDir, overrides = {}) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = new URL(req.url, 'http://localhost').pathname;
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      if (Object.prototype.hasOwnProperty.call(overrides, rel)) {
        const ext = path.extname(rel);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(overrides[rel]);
        return;
      }
      const full = path.resolve(rootDir, rel);
      if (!full.startsWith(rootDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://localhost:${port}` });
    });
  });
}

async function launchCdp(chromePath) {
  const userDataDir = fs.mkdtempSync('/tmp/wtrek-smoke-');
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome DevTools failed to start')), 15000);
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });

  const targetList = await fetch(wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '/json/list')).then((r) => r.json());
  const pageTarget = targetList.find((t) => t.type === 'page');
  assert.ok(pageTarget && pageTarget.webSocketDebuggerUrl, 'No page target found');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let seq = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evalJs = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${res.exceptionDetails.text} ${JSON.stringify(res.exceptionDetails.exception || {})}`);
    }
    return res.result ? res.result.value : undefined;
  };

  const cleanup = () => {
    try { ws.close(); } catch (_e) {}
    try { proc.kill('SIGKILL'); } catch (_e) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_e) {}
  };

  return { send, evalJs, events, cleanup };
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  const chromePath = findChrome();
  assert.ok(chromePath, 'Chrome/Chromium binary not found');

  const { keyB64u, envelopeJson } = makeSyntheticVault();
  const { server, baseUrl } = await startStaticServer(ROOT, { 'vault.enc.json': envelopeJson });
  const cdp = await launchCdp(chromePath);

  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 3,
      mobile: true,
    });

    // 1. Load locked public view
    await cdp.send('Page.navigate', { url: `${baseUrl}/` });
    await sleep(900);

    const lockedState = await cdp.evalJs(`({
      title: document.getElementById('brand-title')?.textContent,
      vaultPill: document.getElementById('vault-pill-text')?.textContent,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      dayChips: document.querySelectorAll('.day-chip').length,
      elevNodes: document.querySelectorAll('.elev-node').length
    })`);
    assert.equal(lockedState.title, 'W Trek Offline Guide');
    assert.equal(lockedState.vaultPill, 'Vault Locked');
    assert.equal(lockedState.dayChips, 5);
    assert.equal(lockedState.elevNodes, 13);
    assert.ok(lockedState.overflowX <= 1, `Horizontal overflow on iPhone width: ${lockedState.overflowX}px`);

    // 2. Navigate with Magic Link -> unlock vault, scrub hash, set cookie, wait for SW precache
    await cdp.send('Page.navigate', { url: `${baseUrl}/#k=${keyB64u}` });
    await sleep(1400);

    const unlocked = await cdp.evalJs(`(async () => {
      if ('serviceWorker' in navigator) await navigator.serviceWorker.ready;
      return {
        hashAfterScrub: window.location.hash,
        vaultPill: document.getElementById('vault-pill-text')?.textContent,
        metaRef: document.getElementById('meta-ref')?.textContent,
        offlinePill: document.getElementById('offline-pill-text')?.textContent,
        hasCookie: document.cookie.includes('wtrek_vault_key_v1='),
        vaultText: document.getElementById('panel-vault')?.textContent || ''
      };
    })()`);
    assert.equal(unlocked.hashAfterScrub, '', 'Magic Link #k= must be scrubbed from URL bar');
    assert.equal(unlocked.vaultPill, 'Vault Unlocked');
    assert.equal(unlocked.metaRef, 'SYNTH-9999 · PAID');
    assert.equal(unlocked.offlinePill, 'Offline Ready ✓');
    assert.equal(unlocked.hasCookie, true, 'iOS A2HS handoff cookie should be written in browser tab');
    assert.match(unlocked.vaultText, /SYNTH-9999/);

    // 3. Test tab switching, day selection, and persistent checklist
    const interactions = await cdp.evalJs(`(() => {
      document.querySelector('#mobile-nav button[data-tab="checklist"]').click();
      const firstBox = document.querySelector('input[data-check-id="c1"]');
      firstBox.click();
      document.querySelector('#mobile-nav button[data-tab="weather"]').click();
      const weatherHasStorm = document.getElementById('panel-weather').textContent.includes('41–87 mm');
      document.querySelector('#mobile-nav button[data-tab="route"]').click();
      document.querySelector('.day-chip[data-select-day="4"]').click();
      const day4Title = document.querySelector('#panel-route h2 + div, #panel-route .card h2')?.textContent || '';
      return {
        checkedSaved: JSON.parse(localStorage.getItem('wtrek_checks_v1') || '{}').c1 === true,
        weatherHasStorm,
        routeText: document.getElementById('panel-route').textContent
      };
    })()`);
    assert.equal(interactions.checkedSaved, true);
    assert.equal(interactions.weatherHasStorm, true);
    assert.match(interactions.routeText, /Day 4 \(Tue 15 Dec\)/);

    // 4. TRUE AIRPLANE MODE TEST: kill network completely, reload from scratch, verify full offline render!
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });
    await cdp.send('Page.reload', { ignoreCache: false });
    await sleep(1200);

    const offlineCheck = await cdp.evalJs(`({
      onLine: navigator.onLine,
      title: document.getElementById('brand-title')?.textContent,
      vaultPill: document.getElementById('vault-pill-text')?.textContent,
      metaRef: document.getElementById('meta-ref')?.textContent,
      c1Persisted: JSON.parse(localStorage.getItem('wtrek_checks_v1') || '{}').c1 === true,
      vaultHasRef: (document.getElementById('panel-vault')?.textContent || '').includes('SYNTH-9999')
    })`);
    assert.equal(offlineCheck.title, 'W Trek Offline Guide');
    assert.equal(offlineCheck.vaultPill, 'Vault Unlocked');
    assert.equal(offlineCheck.metaRef, 'SYNTH-9999 · PAID');
    assert.equal(offlineCheck.c1Persisted, true);
    assert.equal(offlineCheck.vaultHasRef, true);

    const jsErrors = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    assert.equal(jsErrors.length, 0, `Uncaught JS exceptions: ${JSON.stringify(jsErrors)}`);

    console.log('PASS: W Trek PWA smoke test passed (iPhone 390x844, Magic Link unlock, SW precache, true Airplane Mode reload).');
  } finally {
    cdp.cleanup();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
