import {
  GUIDE_META, ELEVATION_PROFILE, DAYS, GREY_BRIDGES, CAMPS, TRAIL_RULES,
  CUTOFFS, CONTINGENCIES, DEFAULT_CHECKLIST, DEFAULT_PACKING_SPLIT,
  MORNING_LAUNCH, PUBLIC_CONTACTS,
} from './data.js';
import {
  VAULT_CACHE_STORAGE, extractVaultKey, isValidVaultKey,
  loadStoredVaultKey, saveStoredVaultKey, consumeKeyFromUrl,
  decryptVaultEnvelope, isStandalonePwa,
} from './crypto.js';

const CHECKS_STORAGE = 'wtrek_checks_v1';
const THEME_STORAGE = 'wtrek_theme';
const TABS = [
  { id: 'route', label: 'Route', icon: 'i-mountain' },
  { id: 'weather', label: 'Weather', icon: 'i-cloud' },
  { id: 'checklist', label: 'Checklist', icon: 'i-check' },
  { id: 'camps', label: 'Camps', icon: 'i-tent' },
  { id: 'vault', label: 'Vault', icon: 'i-shield' },
];

const state = {
  tab: 'route',
  selectedDay: detectDefaultDay(),
  todayIso: currentChileIsoDate(),
  vaultKey: '',
  vault: null,
  vaultError: '',
  checks: loadChecks(),
  offlineReady: false,
  swVersion: 'w-trek-guide-shell-v1',
};

function currentChileIsoDate() {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Punta_Arenas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(new Date());
  } catch (_err) {
    return '';
  }
}

function detectDefaultDay() {
  const today = currentChileIsoDate();
  const match = DAYS.find((d) => d.isoDate === today);
  return match ? match.id : 1;
}

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'tel:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
  } catch (_err) {
    return '';
  }
  return '';
}

function loadChecks() {
  try {
    const raw = localStorage.getItem(CHECKS_STORAGE);
    return raw ? JSON.parse(raw) : {};
  } catch (_err) {
    return {};
  }
}

function saveChecks() {
  try {
    localStorage.setItem(CHECKS_STORAGE, JSON.stringify(state.checks));
  } catch (_err) {
    // Private browsing fallback
  }
}

let toastTimer = 0;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

async function copyText(text, label) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(label ? `Copied ${label}` : 'Copied');
  } catch (_err) {
    showToast('Copy failed: select manually');
  }
}

/* ---------- Navigation ---------- */
function renderNavs() {
  const desktop = document.getElementById('desktop-nav');
  const mobile = document.getElementById('mobile-nav');
  const buildBtn = (t) => `
    <button type="button" data-tab="${t.id}" class="${state.tab === t.id ? 'active' : ''}" aria-current="${state.tab === t.id ? 'page' : 'false'}">
      <svg class="i" aria-hidden="true"><use href="#${t.icon}"/></svg>
      <span>${esc(t.label)}</span>
    </button>
  `;
  desktop.innerHTML = TABS.map(buildBtn).join('');
  mobile.innerHTML = TABS.map(buildBtn).join('');

  [desktop, mobile].forEach((nav) => {
    nav.querySelectorAll('button[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
  });
}

function switchTab(tabId) {
  if (!TABS.some((t) => t.id === tabId)) return;
  state.tab = tabId;
  document.querySelectorAll('main .panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${tabId}`);
  });
  renderNavs();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------- Header Status & Vault Meta ---------- */
function updateHeader() {
  const offlinePill = document.getElementById('offline-pill');
  const offlineText = document.getElementById('offline-pill-text');
  if (state.offlineReady) {
    offlinePill.classList.add('ready');
    offlineText.textContent = 'Offline Ready ✓';
  } else {
    offlinePill.classList.remove('ready');
    offlineText.textContent = navigator.onLine ? 'Caching offline…' : 'Offline Mode';
  }

  const vaultPill = document.getElementById('vault-pill');
  const vaultText = document.getElementById('vault-pill-text');
  const metaRef = document.getElementById('meta-ref');
  const sub = document.getElementById('brand-sub');
  if (state.vault) {
    vaultPill.classList.add('unlocked');
    vaultText.textContent = 'Vault Unlocked';
    metaRef.textContent = state.vault.packageRef || 'East-to-West · 5D/4N';
    sub.textContent = `${state.vault.travellersShort || 'Personal Guide'} · ${GUIDE_META.campsLine}`;
  } else {
    vaultPill.classList.remove('unlocked');
    vaultText.textContent = 'Vault Locked';
    metaRef.textContent = 'East-to-West · 5D/4N';
    sub.textContent = `5D/4N East-to-West · ${GUIDE_META.campsLine}`;
  }
}

/* ---------- Route Tab ---------- */
function buildElevationSvg() {
  const pts = ELEVATION_PROFILE.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPts = `24,142 ${pts} 796,142`;

  const nodes = ELEVATION_PROFILE.map((p) => {
    const isSelected = p.day === state.selectedDay;
    const r = p.peak ? 6 : (p.camp ? 5.5 : 4.2);
    const fill = isSelected ? '#E4572E' : (p.camp ? '#173B30' : '#707C76');
    const labelY = p.y < 50 ? p.y - 11 : (p.y > 115 ? p.y + 18 : p.y - 10);
    return `
      <g class="elev-node" data-select-day="${p.day}" tabindex="0" role="button" aria-label="Day ${p.day}: ${esc(p.label)} (${p.elev} m)">
        <circle cx="${p.x}" cy="${p.y}" r="${r + 7}" fill="transparent"></circle>
        <circle cx="${p.x}" cy="${p.y}" r="${r}" fill="${fill}" stroke="#FFFDF8" stroke-width="2"></circle>
        <text x="${p.x}" y="${labelY}" text-anchor="middle" class="elev-label">${esc(p.label)}</text>
        <text x="${p.x}" y="${labelY + 10}" text-anchor="middle" class="elev-m">${p.elev}m</text>
      </g>
    `;
  }).join('');

  return `
    <div class="card elev-card">
      <div class="elev-head">
        <div>
          <h2 style="font-size:15.5px;margin:0">W Trek Elevation Profile (East → West)</h2>
          <span class="sub">Tap any landmark or day chip to jump straight to that day’s playbook</span>
        </div>
        <span class="mono sub">${esc(GUIDE_META.totalDistance)}</span>
      </div>
      <svg class="elev-svg" viewBox="0 0 820 164" role="img" aria-label="W Trek 5-day elevation profile from Welcome Center to Paine Grande">
        <defs>
          <linearGradient id="elevFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#173B30" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#173B30" stop-opacity="0.03"/>
          </linearGradient>
        </defs>
        <line x1="20" y1="142" x2="802" y2="142" stroke="var(--line-2)" stroke-width="1"/>
        <line x1="20" y1="84" x2="802" y2="84" stroke="var(--line)" stroke-dasharray="3 4" stroke-width="1"/>
        <line x1="20" y1="26" x2="802" y2="26" stroke="var(--line)" stroke-dasharray="3 4" stroke-width="1"/>
        <polygon points="${areaPts}" fill="url(#elevFill)"/>
        <polyline points="${pts}" fill="none" stroke="#173B30" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round"/>
        ${nodes}
      </svg>
    </div>
  `;
}

function renderRoutePanel() {
  const panel = document.getElementById('panel-route');
  const day = DAYS.find((d) => d.id === state.selectedDay) || DAYS[0];
  const pct = Math.min(100, Math.round((day.intensity / 5) * 100));
  const fillColor = day.intensity >= 5 ? '#C2362B' : (day.intensity >= 4 ? '#E4572E' : '#2F7D5B');

  const chipsHtml = DAYS.map((d) => {
    const isToday = d.isoDate === state.todayIso;
    const isStorm = d.id === 4;
    return `
      <button type="button" class="day-chip ${d.id === state.selectedDay ? 'active' : ''} ${isToday ? 'today' : ''} ${isStorm ? 'storm-day' : ''}" data-select-day="${d.id}">
        <span class="d-num">Day ${d.id}</span>
        <span class="d-date">${esc(d.shortDate.replace(' Dec', ''))}</span>
        <span class="d-badge">${d.intensity}/5</span>
      </button>
    `;
  }).join('');

  const personalDayNote = state.vault && state.vault.dayNotes && state.vault.dayNotes[String(day.id)]
    ? `<div class="callout info"><strong class="c-title">Your Personal Logistics Note (Day ${day.id})</strong>${esc(state.vault.dayNotes[String(day.id)])}</div>`
    : '';

  const stepsHtml = day.steps.map((s) => {
    const isCrit = /SHARP|CRITICAL|GATE/i.test(s.time);
    return `
      <li class="${isCrit ? 'critical' : ''}">
        <div class="step-time">${esc(s.time)}</div>
        <div class="step-title">${esc(s.title)}</div>
        <p class="step-detail">${esc(s.detail)}</p>
      </li>
    `;
  }).join('');

  panel.innerHTML = `
    <div class="callout danger">
      <strong class="c-title">Live Forecast Alert: Day 4 (Tue 15 Dec) Heavy Rain &amp; Gale</strong>
      Both ECMWF and GFS forecast <strong>25–87 mm rain</strong> and <strong>40–83 km/h headwind gusts</strong> on Paine Grande → Grey (peaking 06:00–12:00 CLT). Keep waterproof rain pants, pack liner, and dry bag packed tonight, wait out the morning gale before departing (~10:00–11:30 CLT), and enjoy clear sun + tailwind on Day 5!
    </div>

    ${buildElevationSvg()}

    <div class="day-strip" role="tablist" aria-label="Select W Trek day">${chipsHtml}</div>

    <div class="card">
      <div class="day-top">
        <div>
          <h2>Day ${day.id} (${esc(day.shortDate)}): ${esc(day.shortName)}</h2>
          <div class="sub">${esc(day.route)}</div>
        </div>
        <span class="tag ${esc(day.intensityTier)}">${esc(day.intensityLabel)}</span>
      </div>

      <p>${esc(day.summary)}</p>

      <div class="intensity-bar" aria-label="Intensity ${day.intensity} out of 5">
        <div class="intensity-fill" style="width:${pct}%;background:${fillColor}"></div>
      </div>

      <div class="stat-grid">
        <div class="stat-box"><span>Distance</span><strong>${esc(day.distance)}</strong></div>
        <div class="stat-box"><span>Elevation</span><strong>${esc(day.elevation)}</strong></div>
        <div class="stat-box"><span>Hiking Time</span><strong>${esc(day.hikingTime)}</strong></div>
        <div class="stat-box"><span>Sleep Camp</span><strong>${esc(day.camp)}</strong></div>
      </div>

      <div class="callout ${day.weather.tier === 'danger' ? 'danger' : (day.weather.tier === 'warn' ? 'warn' : 'ok')}">
        <strong class="c-title">Day ${day.id} Weather · ${esc(day.weather.badge)}</strong>
        <strong>${esc(day.weather.tempRange)}</strong> · Rain (ECMWF/GFS): <strong>${esc(day.weather.rainEcmwf)} / ${esc(day.weather.rainGfs)}</strong> · Peak gusts: <strong>${esc(day.weather.gustEcmwf)} / ${esc(day.weather.gustGfs)}</strong>.<br>
        <span style="opacity:0.9">${esc(day.weather.clothing)}</span>
      </div>

      ${personalDayNote}

      <h3>Step-by-Step Trail Playbook (CLT)</h3>
      <ol class="timeline">${stepsHtml}</ol>

      <div class="callout ${esc(day.callout.type)}">
        <strong class="c-title">${esc(day.callout.title)}</strong>
        ${esc(day.callout.body)}
      </div>

      <div class="action-row no-print">
        ${day.id > 1 ? `<button type="button" class="btn sm" data-select-day="${day.id - 1}">← Day ${day.id - 1}</button>` : ''}
        ${day.id < 5 ? `<button type="button" class="btn primary sm" data-select-day="${day.id + 1}">Next: Day ${day.id + 1} →</button>` : ''}
      </div>
    </div>
  `;

  panel.querySelectorAll('[data-select-day]').forEach((el) => {
    const activate = () => {
      state.selectedDay = Number(el.dataset.selectDay);
      renderRoutePanel();
    };
    el.addEventListener('click', activate);
    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        activate();
      }
    });
  });
}

/* ---------- Weather & Grey Bridges Tab ---------- */
function renderWeatherPanel() {
  const panel = document.getElementById('panel-weather');

  const rowsHtml = DAYS.map((d) => `
    <tr class="${d.id === 4 ? 'row-storm' : (d.id === 5 ? 'row-clear' : '')}">
      <td><strong>Day ${d.id}</strong><br><span class="sub">${esc(d.shortDate)}</span></td>
      <td><strong>${esc(d.weather.tempRange)}</strong><br><span class="sub">${esc(d.weather.campNight)}</span></td>
      <td class="mono"><strong>${esc(d.weather.rainEcmwf)}</strong> / ${esc(d.weather.rainGfs)}</td>
      <td class="mono"><strong>${esc(d.weather.gustEcmwf)}</strong> / ${esc(d.weather.gustGfs)}</td>
      <td><span class="tag ${d.weather.tier === 'danger' ? 'storm' : (d.weather.tier === 'warn' ? 'warn' : 'easy')}">${esc(d.weather.badge)}</span><br><span class="sub">${esc(d.weather.windNote)}</span></td>
    </tr>
  `).join('');

  const hourlyCards = DAYS.map((d) => `
    <div class="card">
      <div class="day-top" style="margin-bottom:6px;padding-bottom:6px">
        <div>
          <h3 style="margin:0;color:var(--ink)">Day ${d.id} (${esc(d.shortDate)}) · ${esc(d.weather.sector)}</h3>
          <span class="sub">${esc(d.weather.rainNote)}</span>
        </div>
        <span class="tag ${d.weather.tier === 'danger' ? 'storm' : (d.weather.tier === 'warn' ? 'warn' : 'easy')}">${esc(d.weather.badge)}</span>
      </div>
      <div class="hourly-strip">
        ${d.weather.hourly.map((h) => `
          <div class="hour-cell">
            <div class="h-t">${esc(h.time)}</div>
            <div class="h-temp">${esc(h.temp)}</div>
            <div class="sub">fl ${esc(h.feels)}</div>
            <div class="h-rain">${esc(h.rain)}</div>
            <div class="h-gust">g ${esc(h.gust)}</div>
            <div class="sub">cld ${esc(h.cloud)}</div>
          </div>
        `).join('')}
      </div>
      <p style="margin:8px 0 0;font-size:12.5px"><strong>Layer call:</strong> ${esc(d.weather.clothing)}</p>
    </div>
  `).join('');

  const bridgeCards = GREY_BRIDGES.options.map((b) => `
    <tr>
      <td><strong>${esc(b.name)}</strong><br><span class="tag ${esc(b.tier)}" style="margin-top:4px">${esc(b.badge)}</span></td>
      <td class="mono">${esc(b.distance)}</td>
      <td>${esc(b.specs)}</td>
      <td>${esc(b.verdict)}</td>
    </tr>
  `).join('');

  panel.innerHTML = `
    <div class="card">
      <h2>5-Day Sector Weather Matrix (12–16 Dec 2026)</h2>
      <p class="sub">${esc(GUIDE_META.forecastMeta)} ${esc(GUIDE_META.daylight)}. Always double-check the printed ranger board at each refugio.</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Day</th>
              <th>Temps (Feels Like)</th>
              <th>Rain (ECMWF / GFS)</th>
              <th>Gusts (ECMWF / GFS)</th>
              <th>Verdict</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>

    ${hourlyCards}

    <div class="card">
      <h2>Grey Suspension Bridges: What They Are &amp; Safety Verdict</h2>
      <p>${esc(GREY_BRIDGES.intro)}</p>
      <div class="callout ok">
        <strong class="c-title">Recommendation for Heights / Vertigo</strong>
        ${esc(GREY_BRIDGES.recommendation)}
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Option North of Refugio Grey</th><th>Distance (RT)</th><th>Dimensions &amp; Feel</th><th>Safety &amp; Vertigo Verdict</th></tr></thead>
          <tbody>${bridgeCards}</tbody>
        </table>
      </div>
    </div>
  `;
}

/* ---------- Checklist & Packing Tab ---------- */
function renderChecklistPanel() {
  const panel = document.getElementById('panel-checklist');
  const items = (state.vault && state.vault.checklist) || DEFAULT_CHECKLIST;
  const packing = (state.vault && state.vault.packingSplit) || DEFAULT_PACKING_SPLIT;
  const launch = (state.vault && state.vault.morningLaunch) || MORNING_LAUNCH;
  const doneCount = items.filter((it) => Boolean(state.checks[it.id])).length;
  const pct = Math.round((doneCount / Math.max(1, items.length)) * 100);

  const checkRows = items.map((it) => {
    const checked = Boolean(state.checks[it.id]);
    return `
      <label class="check-item ${checked ? 'done' : ''}">
        <input type="checkbox" data-check-id="${esc(it.id)}" ${checked ? 'checked' : ''}>
        <span>${esc(it.text)}</span>
      </label>
    `;
  }).join('');

  const packingRows = packing.map((row) => `
    <tr>
      <td><strong>${esc(row.category)}</strong></td>
      <td>${esc(row.take)}</td>
      <td>${esc(row.store)}</td>
    </tr>
  `).join('');

  const launchRows = launch.map((l) => `
    <li class="${/SHARP/i.test(l.time) ? 'critical' : ''}">
      <div class="step-time">${esc(l.time)}</div>
      <p class="step-detail">${esc(l.action)}</p>
    </li>
  `).join('');

  panel.innerHTML = `
    <div class="card">
      <h2>Tonight’s Pre-Trek Checklist (Fri 11 Dec)</h2>
      <div class="progress-bar-wrap">
        <div class="progress-head">
          <span>${doneCount} of ${items.length} completed (saved offline on this iPhone)</span>
          <span class="mono">${pct}%</span>
        </div>
        <div class="intensity-bar" style="margin:0">
          <div class="intensity-fill" style="width:${pct}%;background:#2F7D5B"></div>
        </div>
      </div>
      ${checkRows}
      <div class="action-row no-print">
        <button type="button" class="btn sm" id="reset-checks-btn">Reset checkboxes</button>
      </div>
    </div>

    <div class="card">
      <h2>Sat 12 Dec Morning Departure (Puerto Natales, CLT)</h2>
      <ol class="timeline">${launchRows}</ol>
    </div>

    <div class="card">
      <h2>Packing Split: Take on Trek (~6–8 kg) vs Store in Town</h2>
      <p class="sub">No tent, sleeping bag, sleeping mat, or stove needed (all provided by Las Torres / Vértice).${state.vault ? ' Showing your exact packed gear.' : ' Unlock Vault for your exact packed gear brands & storage address.'}</p>
      <div class="callout warn">
        <strong class="c-title">Day 4 Glove Warning</strong>
        Thin touchscreen liner gloves soak rapidly in Tuesday’s 25–87 mm rain and chill hands in headwind. Keep spare dry merino socks inside your dry bag as backup mitts (or grab waterproof shell over-mitts before departing).
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Category</th><th>Take on W Trek (12–16 Dec)</th><th>Leave Stored in Town</th></tr></thead>
          <tbody>${packingRows}</tbody>
        </table>
      </div>
    </div>
  `;

  panel.querySelectorAll('input[data-check-id]').forEach((box) => {
    box.addEventListener('change', () => {
      state.checks[box.dataset.checkId] = box.checked;
      saveChecks();
      renderChecklistPanel();
    });
  });

  const resetBtn = document.getElementById('reset-checks-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state.checks = {};
      saveChecks();
      renderChecklistPanel();
      showToast('Checklist cleared');
    });
  }
}

/* ---------- Camps, Cutoffs & Contingencies Tab ---------- */
function renderCampsPanel() {
  const panel = document.getElementById('panel-camps');

  const campCards = CAMPS.map((c) => `
    <div class="card">
      <div class="day-top" style="margin-bottom:8px;padding-bottom:8px">
        <div>
          <span class="sub mono">${esc(c.night)}</span>
          <h2 style="margin:2px 0 0">${esc(c.name)}</h2>
        </div>
        <span class="tag easy">${esc(c.operator)} · ${esc(c.elev)}</span>
      </div>
      <p><strong>Meals &amp; Box Lunch:</strong> ${esc(c.meals)}</p>
      <p><strong>Showers, Power &amp; Wi-Fi:</strong> ${esc(c.facilities)}</p>
      <p style="margin-bottom:0"><strong>Camp Tips:</strong> ${esc(c.tips)}</p>
    </div>
  `).join('');

  const cutoffRows = CUTOFFS.map((c) => `
    <tr>
      <td class="mono"><strong>${esc(c.when)}</strong></td>
      <td><strong>${esc(c.item)}</strong></td>
      <td>${esc(c.consequence)}</td>
    </tr>
  `).join('');

  const ruleItems = TRAIL_RULES.map((r) => `
    <li>
      <div class="step-title">${esc(r.title)}</div>
      <p class="step-detail">${esc(r.detail)}</p>
    </li>
  `).join('');

  const contItems = CONTINGENCIES.map((c) => `
    <li>
      <div class="step-title">${esc(c.title)}</div>
      <p class="step-detail">${esc(c.action)}</p>
    </li>
  `).join('');

  panel.innerHTML = `
    ${campCards}

    <div class="card">
      <h2>Strict Park &amp; Transport Cutoffs (CLT)</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Cutoff</th><th>Checkpoint</th><th>If Missed</th></tr></thead>
          <tbody>${cutoffRows}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>Universal Trail &amp; Wildlife Rules</h2>
      <ol class="timeline">${ruleItems}</ol>
    </div>

    <div class="card">
      <h2>Weather &amp; Disruption Contingency Playbook</h2>
      <ol class="timeline">${contItems}</ol>
    </div>
  `;
}

/* ---------- Vault & Emergency Tab ---------- */
function renderVaultPanel() {
  const panel = document.getElementById('panel-vault');

  let vaultSection = '';
  if (state.vault) {
    const v = state.vault;
    const preUrl = safeHref(v.preCheckInUrl);
    const waUrl = safeHref(v.lasTorresWhatsApp);
    const bookingCards = (v.bookings || []).map((b) => `
      <div class="ref-box">
        <div>
          <div class="r-label">${esc(b.label)}</div>
          <div class="r-val">${esc(b.ref)}</div>
          <div class="r-sub">${esc(b.detail)}</div>
        </div>
        <button type="button" class="btn sm no-print" data-copy="${esc(b.copyValue || b.ref)}" data-copy-label="${esc(b.label)}">
          <svg class="i" style="width:14px;height:14px" aria-hidden="true"><use href="#i-copy"/></svg>
        </button>
      </div>
    `).join('');

    const personalContacts = (v.personalContacts || []).map((c) => {
      const telHref = c.tel ? safeHref(`tel:${c.tel}`) : '';
      return `
        <tr>
          <td><strong>${esc(c.role)}</strong></td>
          <td class="mono">${esc(c.contact)}${telHref ? `<br><a class="btn sm no-print" style="margin-top:4px" href="${esc(telHref)}">Call</a>` : ''}</td>
          <td>${esc(c.note)}</td>
        </tr>
      `;
    }).join('');

    vaultSection = `
      <div class="card">
        <div class="day-top">
          <div>
            <h2>Personal Bookings &amp; Passports Vault</h2>
            <span class="sub">Decrypted locally on this device · Cached offline</span>
          </div>
          <span class="tag easy">Unlocked</span>
        </div>

        <div class="callout danger">
          <strong class="c-title">Mandatory at Every Check-In (+19% VAT Warning)</strong>
          Carry <strong>ORIGINAL Passports + ORIGINAL Paper Chile PDI Tourist Slips</strong> for both travellers on your body (never inside stored bags). Missing the paper PDI card triggers a +19% VAT charge at check-in.
        </div>

        <div class="ref-grid">${bookingCards}</div>

        <div class="action-row no-print">
          ${preUrl ? `<a class="btn primary sm" href="${esc(preUrl)}" target="_blank" rel="noopener noreferrer">Las Torres Pre-Check-In</a>` : ''}
          ${waUrl ? `<a class="btn sm" href="${esc(waUrl)}" target="_blank" rel="noopener noreferrer">Las Torres WhatsApp</a>` : ''}
          <button type="button" class="btn sm" id="copy-magic-inline-btn">Copy Magic Link for Partner</button>
        </div>
      </div>

      <div class="card">
        <h2>Personal Insurance, Hosts &amp; Next-Stop Contacts</h2>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Role / Service</th><th>Contact</th><th>Refs &amp; Notes</th></tr></thead>
            <tbody>${personalContacts}</tbody>
          </table>
        </div>
      </div>
    `;
  } else {
    vaultSection = `
      <div class="card">
        <div class="day-top">
          <div>
            <h2>Personal Bookings &amp; Passports Vault</h2>
            <span class="sub">AES-256-GCM encrypted in vault.enc.json (zero personal data in public source)</span>
          </div>
          <span class="tag warn">Locked</span>
        </div>
        <p>Open your 1-tap Magic Link in Safari, or paste your Magic Link / 32-byte key below to unlock passport numbers, confirmation codes, travel insurance policy, and personalized gear notes offline.</p>
        ${state.vaultError ? `<div class="callout danger"><strong class="c-title">Unlock Error</strong>${esc(state.vaultError)}</div>` : ''}
        <div class="action-row no-print">
          <button type="button" class="btn primary" id="open-unlock-modal-btn">Unlock Personal Vault</button>
        </div>
      </div>
    `;
  }

  const publicRows = PUBLIC_CONTACTS.map((c) => {
    const telHref = c.tel ? safeHref(`tel:${c.tel}`) : '';
    return `
      <tr>
        <td><strong>${esc(c.role)}</strong></td>
        <td class="mono">${esc(c.contact)}${telHref ? `<br><a class="btn sm no-print" style="margin-top:4px" href="${esc(telHref)}">Call</a>` : ''}</td>
        <td>${esc(c.note)}</td>
      </tr>
    `;
  }).join('');

  panel.innerHTML = `
    <div class="callout warn">
      <strong class="c-title">No Cell Signal Inside Torres del Paine (12–16 Dec)</strong>
      For any trail injury or medical emergency, alert the <strong>nearest refugio reception or CONAF ranger station</strong> immediately. Rangers have VHF emergency radio links to park rescue and Hospital Dr. Augusto Essmann Burgos in Puerto Natales.
    </div>

    ${vaultSection}

    <div class="card">
      <h2>Park, Transport &amp; Consular Emergency Contacts</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Service</th><th>Phone / Email</th><th>Notes</th></tr></thead>
          <tbody>${publicRows}</tbody>
        </table>
      </div>
    </div>
  `;

  panel.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => copyText(btn.dataset.copy, btn.dataset.copyLabel));
  });

  const unlockBtn = document.getElementById('open-unlock-modal-btn');
  if (unlockBtn) unlockBtn.addEventListener('click', openSettingsModal);

  const copyMagicInline = document.getElementById('copy-magic-inline-btn');
  if (copyMagicInline && state.vaultKey) {
    copyMagicInline.addEventListener('click', () => {
      const link = `${window.location.origin}${window.location.pathname}#k=${state.vaultKey}`;
      copyText(link, 'Magic Link');
    });
  }
}

/* ---------- Settings / Offline Modal ---------- */
function openSettingsModal() {
  const modal = document.getElementById('settings-modal');
  const body = document.getElementById('modal-body');
  const standalone = isStandalonePwa();
  const magicLink = state.vaultKey ? `${window.location.origin}${window.location.pathname}#k=${state.vaultKey}` : '';

  body.innerHTML = `
    <div class="callout ${state.offlineReady ? 'ok' : 'info'}">
      <strong class="c-title">${state.offlineReady ? 'Offline Cache Active ✓' : 'Preparing Offline Cache…'}</strong>
      Cache: <span class="mono">${esc(state.swVersion)}</span> · Mode: <strong>${standalone ? 'Installed iOS App' : 'Browser Tab'}</strong> · Network: <strong>${navigator.onLine ? 'Online' : 'Offline'}</strong>
    </div>

    <h3 style="margin:12px 0 6px;font-family:var(--font-display)">iPhone Offline Setup (Do Once on Wi-Fi)</h3>
    <ol style="margin:0 0 12px;padding-left:18px;font-size:13px;color:var(--ink-2)">
      <li>Open your Magic Link in <strong>iPhone Safari</strong> so the badge reads <strong>Offline Ready ✓</strong> and <strong>Vault Unlocked</strong>.</li>
      <li>Tap Safari’s <strong>Share</strong> icon → <strong>Add to Home Screen</strong> → <strong>Add</strong> (iOS 17.2+ carries your unlock automatically).</li>
      <li>Open the new <strong>W Trek</strong> Home Screen icon once, then switch on <strong>Airplane Mode</strong> to verify all 5 tabs load with no signal.</li>
    </ol>

    <h3 style="margin:12px 0 6px;font-family:var(--font-display)">Personal Vault (${state.vault ? 'Unlocked' : 'Locked'})</h3>
    ${state.vault ? `
      <p class="sub">Your personal bookings, passports, and insurance details are unlocked and saved offline on this device.</p>
      <div class="action-row">
        <button type="button" class="btn primary sm" id="modal-copy-magic">Copy Magic Link (for Partner)</button>
        <button type="button" class="btn sm" id="modal-lock-vault">Lock &amp; Clear Vault Key</button>
      </div>
    ` : `
      <p class="sub">Paste your Magic Link or 32-byte key to decrypt <code>vault.enc.json</code> locally.</p>
      <input type="text" id="vault-key-input" class="input-field" placeholder="Paste https://.../#k=... or base64url key" autocomplete="off" spellcheck="false">
      <div class="action-row">
        <button type="button" class="btn primary sm" id="modal-unlock-btn">Unlock Vault</button>
      </div>
    `}

    <h3 style="margin:16px 0 6px;font-family:var(--font-display)">Appearance &amp; Backup PDF</h3>
    <div class="action-row">
      <button type="button" class="btn sm" data-set-theme="light">Light</button>
      <button type="button" class="btn sm" data-set-theme="dark">Dark</button>
      <button type="button" class="btn sm" data-set-theme="auto">Auto</button>
      <button type="button" class="btn accent sm" id="modal-print-btn">Print / Save PDF</button>
    </div>
  `;

  modal.classList.add('open');

  const copyBtn = document.getElementById('modal-copy-magic');
  if (copyBtn && magicLink) {
    copyBtn.addEventListener('click', () => copyText(magicLink, 'Magic Link'));
  }

  const lockBtn = document.getElementById('modal-lock-vault');
  if (lockBtn) {
    lockBtn.addEventListener('click', () => {
      state.vaultKey = '';
      state.vault = null;
      state.vaultError = '';
      saveStoredVaultKey('');
      renderAll();
      openSettingsModal();
      showToast('Vault locked');
    });
  }

  const unlockBtn = document.getElementById('modal-unlock-btn');
  if (unlockBtn) {
    unlockBtn.addEventListener('click', async () => {
      const raw = (document.getElementById('vault-key-input') || {}).value || '';
      const key = extractVaultKey(raw);
      if (!key) {
        showToast('Invalid Magic Link or 32-byte key');
        return;
      }
      await unlockWithKey(key);
      if (state.vault) {
        closeSettingsModal();
        showToast('Personal Vault Unlocked ✓');
      } else {
        openSettingsModal();
      }
    });
  }

  body.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.setTheme);
      showToast(`Theme: ${btn.dataset.setTheme}`);
    });
  });

  const printBtn = document.getElementById('modal-print-btn');
  if (printBtn) {
    printBtn.addEventListener('click', () => {
      closeSettingsModal();
      setTimeout(() => window.print(), 100);
    });
  }
}

function closeSettingsModal() {
  document.getElementById('settings-modal').classList.remove('open');
}

/* ---------- Theme ---------- */
function applyTheme(mode) {
  try {
    if (mode === 'auto') localStorage.removeItem(THEME_STORAGE);
    else localStorage.setItem(THEME_STORAGE, mode);
  } catch (_err) {
    // Ignore private mode
  }
  const dark = mode === 'dark' || (mode === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const meta = document.getElementById('theme-color-meta');
  if (meta) meta.setAttribute('content', dark ? '#0D221B' : '#173B30');
}

function toggleThemeQuick() {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  applyTheme(cur === 'dark' ? 'light' : 'dark');
  showToast(cur === 'dark' ? 'Light theme' : 'Dark theme');
}

/* ---------- Vault Unlock & Offline Cache ---------- */
async function unlockWithKey(key) {
  if (!isValidVaultKey(key)) {
    state.vaultError = 'Invalid passkey format.';
    return;
  }
  state.vaultKey = key;
  saveStoredVaultKey(key);
  state.vaultError = '';

  try {
    const resp = await fetch('./vault.enc.json', { cache: 'no-cache' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const envelope = await resp.json();
    const decrypted = await decryptVaultEnvelope(envelope, key);
    state.vault = decrypted;
    try {
      localStorage.setItem(VAULT_CACHE_STORAGE, JSON.stringify(decrypted));
    } catch (_err) {
      // Private mode
    }
  } catch (err) {
    // Fallback to locally cached decrypted vault if offline before SW cached vault.enc.json
    try {
      const cached = localStorage.getItem(VAULT_CACHE_STORAGE);
      if (cached) {
        state.vault = JSON.parse(cached);
        state.vaultError = '';
      } else {
        state.vault = null;
        state.vaultError = `Could not decrypt personal vault (${err.message}).`;
      }
    } catch (_cacheErr) {
      state.vault = null;
      state.vaultError = `Could not decrypt personal vault (${err.message}).`;
    }
  }
  renderAll();
}

/* ---------- Service Worker Registration ---------- */
async function registerOfflineWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    const markReady = () => {
      state.offlineReady = true;
      updateHeader();
    };
    if (reg.active) {
      markReady();
    }
    await navigator.serviceWorker.ready;
    markReady();
  } catch (_err) {
    // SW unavailable (e.g. non-secure context or restricted test host)
  }
}

function renderAll() {
  updateHeader();
  renderNavs();
  renderRoutePanel();
  renderWeatherPanel();
  renderChecklistPanel();
  renderCampsPanel();
  renderVaultPanel();
}

async function init() {
  document.getElementById('theme-btn').addEventListener('click', toggleThemeQuick);
  document.getElementById('settings-btn').addEventListener('click', openSettingsModal);
  document.getElementById('vault-pill').addEventListener('click', openSettingsModal);
  document.getElementById('vault-pill').style.cursor = 'pointer';
  document.getElementById('close-modal-btn').addEventListener('click', closeSettingsModal);
  document.getElementById('settings-modal').addEventListener('click', (ev) => {
    if (ev.target.id === 'settings-modal') closeSettingsModal();
  });
  window.addEventListener('online', updateHeader);
  window.addEventListener('offline', updateHeader);
  window.addEventListener('hashchange', async () => {
    const hashKey = consumeKeyFromUrl();
    if (hashKey) {
      await unlockWithKey(hashKey);
      if (state.vault) {
        showToast('Personal Vault Unlocked & Saved Offline ✓');
      }
    }
  });

  renderAll();
  registerOfflineWorker();

  const urlKey = consumeKeyFromUrl();
  const storedKey = urlKey || loadStoredVaultKey();
  if (storedKey) {
    await unlockWithKey(storedKey);
    if (urlKey && state.vault) {
      showToast('Personal Vault Unlocked & Saved Offline ✓');
    }
  }
}

init();
