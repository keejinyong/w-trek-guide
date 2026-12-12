import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCREENSHOT_DIR = process.env.WTREK_SCREENSHOT_DIR || '';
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

  const snap = async (filename) => {
    if (!SCREENSHOT_DIR) return;
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const res = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCREENSHOT_DIR, filename), Buffer.from(res.data, 'base64'));
  };

  const cleanup = () => {
    try { ws.close(); } catch (_e) {}
    try { proc.kill('SIGKILL'); } catch (_e) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_e) {}
  };

  return { send, evalJs, snap, events, cleanup };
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
    await cdp.send('Browser.grantPermissions', {
      origin: baseUrl,
      permissions: ['geolocation'],
    });
    await cdp.send('Emulation.setGeolocationOverride', {
      latitude: -51.0268,
      longitude: -73.0405,
      accuracy: 10,
    });

    // 1. Load locked public view
    await cdp.send('Page.navigate', { url: `${baseUrl}/` });
    await sleep(900);

    const lockedState = await cdp.evalJs(`({
      title: document.getElementById('brand-title')?.textContent,
      vaultPill: document.getElementById('vault-pill-text')?.textContent,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      dayChips: document.querySelectorAll('#global-day-strip .day-chip').length,
      totalKm: document.getElementById('hero-total-km')?.textContent,
      elevSvg: Boolean(document.querySelector('.elev-svg'))
    })`);
    assert.equal(lockedState.title, 'W Trek Offline Guide');
    assert.equal(lockedState.vaultPill, 'Vault Locked');
    assert.equal(lockedState.dayChips, 5);
    assert.equal(lockedState.totalKm, '72.4 km');
    assert.equal(lockedState.elevSvg, true);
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
    assert.equal(unlocked.offlinePill, 'Offline ✓');
    assert.equal(unlocked.hasCookie, true, 'iOS A2HS handoff cookie should be written in browser tab');
    assert.match(unlocked.vaultText, /SYNTH-9999/);

    await cdp.snap('01_route_elev.png');

    // 3. Test v2 features: Vector Trail Map + live Offline GPS pin, Route toggles, Pace Calc, Weather Ribbon, Search, Spanish, Tent Night theme, Checklist in-place check
    const v2Flow = await cdp.evalJs(`(async () => {
      // Trigger live Offline GPS (mocked at Campamento Italiano!)
      document.getElementById('locate-gps-btn').click();
      await new Promise((r) => setTimeout(r, 400));
      const hasMap = Boolean(document.querySelector('.trail-map-svg'));
      const hasGpsPin = Boolean(document.querySelector('.map-gps-pin'));
      const gpsText = document.querySelector('.gps-status')?.textContent || '';

      // Switch to Day 3 & toggle Mirador Frances vs Britanico -> confirm live km recalculation!
      document.querySelector('#global-day-strip .day-chip[data-select-day="3"]').click();
      const day3BritKm = document.getElementById('hero-total-km')?.textContent;
      document.querySelector('button[data-opt-key="day3Target"][data-opt-val="frances"]').click();
      const day3FranKm = document.getElementById('hero-total-km')?.textContent;

      // Test Pace Calculator cutoff detection on Day 3
      const timeInput = document.getElementById('calc-time');
      timeInput.value = '12:15';
      timeInput.dispatchEvent(new Event('change'));
      const paceHasCutoffWarn = document.querySelector('.calc-card')?.textContent.includes('MISSES CUTOFF') || false;

      // Restore Britanico & scroll map into view for visual audit
      document.querySelector('button[data-opt-key="day3Target"][data-opt-val="britanico"]').click();
      document.querySelector('.trail-map-wrap')?.scrollIntoView({ behavior: 'instant', block: 'center' });

      return { hasMap, hasGpsPin, gpsText, day3BritKm, day3FranKm, paceHasCutoffWarn };
    })()`);
    assert.equal(v2Flow.hasMap, true, 'Vector trail map should render');
    assert.equal(v2Flow.hasGpsPin, true, 'Mocked GPS inside park should render pulsing pin');
    assert.match(v2Flow.gpsText, /Italiano/);
    assert.equal(v2Flow.day3BritKm, '72.4 km');
    assert.equal(v2Flow.day3FranKm, '66 km');
    assert.equal(v2Flow.paceHasCutoffWarn, true, 'Late departure must trigger cutoff alert');

    await sleep(300);
    await cdp.snap('02_route_map_gps.png');

    await cdp.evalJs(`document.querySelector('.calc-card')?.scrollIntoView({ behavior: 'instant', block: 'center' });`);
    await sleep(250);
    await cdp.snap('02b_pace_calc.png');

    // 4. Test Weather Confidence Ribbon, Camps Spanish, Search Sheet, Checklist in-place patch, and Tent Night theme
    const tabsCheck = await cdp.evalJs(`(() => {
      document.querySelector('#mobile-nav button[data-tab="weather"]').click();
      const hasRibbon = Boolean(document.querySelector('.hourly-svg .hs-band'));
      const hasBridge52 = document.getElementById('panel-weather').textContent.includes('52.8 m');
      const overflowWx = document.documentElement.scrollWidth - window.innerWidth;

      document.querySelector('#mobile-nav button[data-tab="camps"]').click();
      const hasSpanish = document.getElementById('panel-camps').textContent.includes('tarjetas PDI');

      document.querySelector('#mobile-nav button[data-tab="checklist"]').click();
      const firstBox = document.querySelector('input[data-check-id="c1"]');
      firstBox.click();
      const c1Saved = JSON.parse(localStorage.getItem('wtrek_checks_v1') || '{}').c1 === true;
      const pctText = document.getElementById('check-progress-pct')?.textContent;

      // Test Global Search Sheet
      document.getElementById('search-btn').click();
      const searchIn = document.getElementById('search-input');
      searchIn.value = 'locker';
      searchIn.dispatchEvent(new Event('input'));
      const searchHits = document.querySelectorAll('#search-results .search-hit').length;
      document.getElementById('close-search-btn').click();

      // Switch to Weather Day 4 Storm Ribbon for visual audit
      document.querySelector('#mobile-nav button[data-tab="weather"]').click();
      document.getElementById('wx-day-card-4')?.scrollIntoView({ behavior: 'instant', block: 'center' });
      return { hasRibbon, hasBridge52, overflowWx, hasSpanish, c1Saved, pctText, searchHits };
    })()`);
    assert.equal(tabsCheck.hasRibbon, true, 'Weather tab must render smooth SVG confidence ribbon');
    assert.equal(tabsCheck.hasBridge52, true, 'Verified 52.8 m Puente Guardas dimension must appear');
    assert.ok(tabsCheck.overflowWx <= 1, `Weather tab horizontal overflow: ${tabsCheck.overflowWx}px`);
    assert.equal(tabsCheck.hasSpanish, true, 'Camps tab must include offline Spanish phrasebook');
    assert.equal(tabsCheck.c1Saved, true);
    assert.notEqual(tabsCheck.pctText, '0%');
    assert.ok(tabsCheck.searchHits >= 1, 'Search for "locker" should find Grey locker tip');

    await sleep(300);
    await cdp.snap('03_weather_ribbon.png');

    // Screenshot Vault unlocked & Tent Night mode (wait 350ms for CSS transition)
    await cdp.evalJs(`document.querySelector('#mobile-nav button[data-tab="vault"]').click();`);
    await sleep(350);
    await cdp.snap('04_vault_unlocked.png');

    // Verify Tent Night-Vision theme toggle works cleanly
    const nightTheme = await cdp.evalJs(`(() => {
      document.getElementById('theme-btn').click(); // dark
      document.getElementById('theme-btn').click(); // night
      return document.documentElement.getAttribute('data-theme');
    })()`);
    assert.equal(nightTheme, 'night');
    await sleep(400);
    await cdp.snap('05_tent_night_mode.png');

    // Reset to light theme before offline reload
    await cdp.evalJs(`document.getElementById('theme-btn').click();`);

    // 5. TRUE AIRPLANE MODE TEST: kill network completely, reload from scratch, verify full offline render!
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
      totalKm: document.getElementById('hero-total-km')?.textContent,
      c1Persisted: JSON.parse(localStorage.getItem('wtrek_checks_v1') || '{}').c1 === true,
      vaultHasRef: (document.getElementById('panel-vault')?.textContent || '').includes('SYNTH-9999')
    })`);
    assert.equal(offlineCheck.title, 'W Trek Offline Guide');
    assert.equal(offlineCheck.vaultPill, 'Vault Unlocked');
    assert.equal(offlineCheck.metaRef, 'SYNTH-9999 · PAID');
    assert.equal(offlineCheck.totalKm, '72.4 km');
    assert.equal(offlineCheck.c1Persisted, true);
    assert.equal(offlineCheck.vaultHasRef, true);

    const jsErrors = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    assert.equal(jsErrors.length, 0, `Uncaught JS exceptions: ${JSON.stringify(jsErrors)}`);

    console.log('PASS: W Trek PWA v2 smoke test passed (iPhone 390x844, GPS map pin, dynamic km toggles, pace cutoffs, weather ribbon, search, night mode, SW v2 Airplane Mode reload).');
  } finally {
    cdp.cleanup();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
