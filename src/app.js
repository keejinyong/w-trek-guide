import {
  GUIDE_META, MAP_BOUNDS, MAP_LAKES, MAP_PEAKS, WAYPOINTS, TRAIL_LEGS,
  DAYS, GREY_BRIDGES, CAMPS, TRAIL_RULES, CUTOFFS, CONTINGENCIES,
  SPANISH_PHRASES, DEFAULT_CHECKLIST, DEFAULT_PACKING_SPLIT,
  MORNING_LAUNCH, PUBLIC_CONTACTS,
} from './data.js';
import {
  VAULT_CACHE_STORAGE, extractVaultKey, isValidVaultKey,
  loadStoredVaultKey, saveStoredVaultKey, consumeKeyFromUrl,
  decryptVaultEnvelope, isStandalonePwa,
} from './crypto.js';
import {
  PACE_PROFILES, computeDayMetrics, computeTrekTotals, computePacePlan,
  findNearestWaypoint, parseClockMinutes, formatClock, formatDuration,
} from './trail.js';
import {
  buildConfidenceRibbonHtml, loadSavedLiveWeather, refreshLiveForecastFromOpenMeteo,
} from './weather-viz.js';
import {
  buildVectorTrailMapSvg, buildProportionalElevationSvg,
} from './map-viz.js';

const CHECKS_STORAGE = 'wtrek_checks_v1';
const THEME_STORAGE = 'wtrek_theme';
const OPTS_STORAGE = 'wtrek_opts_v2';
const SW_VERSION = 'w-trek-guide-shell-v2';

const TABS = [
  { id: 'route', label: 'Route', icon: 'i-mountain' },
  { id: 'weather', label: 'Weather', icon: 'i-cloud' },
  { id: 'checklist', label: 'Checklist', icon: 'i-check' },
  { id: 'camps', label: 'Camps', icon: 'i-tent' },
  { id: 'vault', label: 'Vault', icon: 'i-shield' },
];

const THEME_MODES = ['auto', 'light', 'dark', 'night'];

const state = {
  tab: 'route',
  selectedDay: detectDefaultDay(),
  todayIso: currentChileIsoDate(),
  nowMinsClt: currentChileMinutes(),
  vizMode: 'elevation', // 'elevation' | 'map'
  selectedWpId: '',
  gpsPos: null,
  gpsError: '',
  gpsLoading: false,
  options: loadRouteOptions(),
  pace: {
    paceKey: 'beginner',
    fromByDay: {},
    startByDay: {},
  },
  expandedSteps: {},
  wxFocusByDay: { 1: 2, 2: 2, 3: 2, 4: 2, 5: 3 },
  liveWeather: loadSavedLiveWeather(),
  wxRefreshing: false,
  vaultKey: '',
  vault: null,
  vaultError: '',
  checks: loadChecks(),
  offlineReady: false,
  swVersion: SW_VERSION,
  themePref: loadThemePref(),
  activeSheet: '',
};

/* ---------- Time & Storage Helpers ---------- */
function currentChileIsoDate() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Punta_Arenas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch (_err) {
    return '';
  }
}

function currentChileMinutes() {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/Punta_Arenas',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const hh = Number(parts.find((p) => p.type === 'hour')?.value || 0);
    const mm = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    return hh * 60 + mm;
  } catch (_err) {
    return 480;
  }
}

function detectDefaultDay() {
  const today = currentChileIsoDate();
  const match = DAYS.find((d) => d.isoDate === today);
  return match ? match.id : 1;
}

function loadThemePref() {
  try {
    const t = localStorage.getItem(THEME_STORAGE);
    return THEME_MODES.includes(t) ? t : 'auto';
  } catch (_err) {
    return 'auto';
  }
}

function loadRouteOptions() {
  const defaults = { day1Mode: 'standard', day3Target: 'britanico', day5Extra: 'mirador' };
  try {
    const raw = localStorage.getItem(OPTS_STORAGE);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch (_err) {
    return defaults;
  }
}

function saveRouteOptions() {
  try {
    localStorage.setItem(OPTS_STORAGE, JSON.stringify(state.options));
  } catch (_err) {
    // Private browsing fallback
  }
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

function getEffectiveWeather(day) {
  const live = state.liveWeather && state.liveWeather.days && state.liveWeather.days[String(day.id)];
  if (!live || !Array.isArray(live.hourly) || !live.hourly.length) return day.weather;
  return {
    ...day.weather,
    rainEcmwfMm: live.rainEcmwfMm,
    rainGfsMm: live.rainGfsMm,
    gustEcmwfKmh: live.gustEcmwfKmh,
    gustGfsKmh: live.gustGfsKmh,
    hourly: live.hourly,
    isLiveRefreshed: true,
  };
}

/* ---------- Actionable Pill Toast ---------- */
let toastTimer = 0;
function showToast(msg, action = null) {
  const el = document.getElementById('toast');
  const txt = document.getElementById('toast-text');
  const btn = document.getElementById('toast-action');
  if (!el || !txt || !btn) return;

  txt.textContent = msg;
  if (action && action.label && typeof action.run === 'function') {
    btn.hidden = false;
    btn.textContent = action.label;
    btn.onclick = () => {
      el.classList.remove('show', 'has-action');
      action.run();
    };
    el.classList.add('has-action');
  } else {
    btn.hidden = true;
    btn.onclick = null;
    el.classList.remove('has-action');
  }

  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show', 'has-action');
  }, action ? 7500 : 2500);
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

/* ---------- Navigation & Sticky Day Strip ---------- */
function renderNavs() {
  const desktop = document.getElementById('desktop-nav');
  const mobile = document.getElementById('mobile-nav');
  const activeIdx = Math.max(0, TABS.findIndex((t) => t.id === state.tab));

  desktop.innerHTML = TABS.map(
    (t) => `
      <button type="button" data-tab="${t.id}" class="${state.tab === t.id ? 'active' : ''}" aria-current="${state.tab === t.id ? 'page' : 'false'}">
        <svg class="i" aria-hidden="true"><use href="#${t.icon}"/></svg>
        <span>${esc(t.label)}</span>
      </button>
    `
  ).join('');

  mobile.innerHTML =
    `<div class="tab-indicator" id="tab-indicator" style="--tab-index:${activeIdx}" aria-hidden="true"></div>` +
    TABS.map(
      (t) => `
        <button type="button" data-tab="${t.id}" class="nav-tab ${state.tab === t.id ? 'active' : ''}" aria-current="${state.tab === t.id ? 'page' : 'false'}">
          <svg class="i" aria-hidden="true"><use href="#${t.icon}"/></svg>
          <span>${esc(t.label)}</span>
        </button>
      `
    ).join('');

  [desktop, mobile].forEach((nav) => {
    nav.querySelectorAll('button[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
  });
}

function renderGlobalDayStrip() {
  const strip = document.getElementById('global-day-strip');
  if (!strip) return;
  const totals = computeTrekTotals(DAYS, state.options);

  strip.innerHTML = DAYS.map((d) => {
    const m = totals.byDay[d.id];
    const isToday = d.isoDate === state.todayIso;
    const isStorm = d.id === 4;
    return `
      <button type="button" class="day-chip ${d.id === state.selectedDay ? 'active' : ''} ${isToday ? 'today' : ''} ${isStorm ? 'storm-day' : ''}" data-select-day="${d.id}" role="tab" aria-selected="${d.id === state.selectedDay ? 'true' : 'false'}">
        <span class="d-num">Day ${d.id}</span>
        <span class="d-date">${esc(d.shortDate.replace(' Dec', ''))}</span>
        <span class="d-km">${m.km} km</span>
      </button>
    `;
  }).join('');

  strip.querySelectorAll('[data-select-day]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectDay(Number(btn.dataset.selectDay));
    });
  });
}

function selectDay(dayId) {
  if (!DAYS.some((d) => d.id === dayId)) return;
  state.selectedDay = dayId;
  renderGlobalDayStrip();
  if (state.tab === 'route') renderRoutePanel();
  if (state.tab === 'weather') {
    renderWeatherPanel();
    const target = document.getElementById(`wx-day-card-${dayId}`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function switchTab(tabId) {
  if (!TABS.some((t) => t.id === tabId)) return;
  state.tab = tabId;
  document.body.setAttribute('data-tab', tabId);
  document.body.classList.remove('header-compact');
  document.querySelectorAll('main .panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${tabId}`);
  });
  renderNavs();
  if (tabId === 'route') renderRoutePanel();
  if (tabId === 'weather') renderWeatherPanel();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------- Header Status ---------- */
function updateHeader() {
  const offlinePill = document.getElementById('offline-pill');
  const offlineText = document.getElementById('offline-pill-text');
  if (state.offlineReady) {
    offlinePill.classList.add('ready');
    offlineText.textContent = 'Offline ✓';
  } else {
    offlinePill.classList.remove('ready');
    offlineText.textContent = navigator.onLine ? 'Caching…' : 'Offline';
  }

  const vaultPill = document.getElementById('vault-pill');
  const vaultText = document.getElementById('vault-pill-text');
  if (state.vault) {
    vaultPill.classList.add('unlocked');
    vaultText.textContent = 'Vault Unlocked';
  } else {
    vaultPill.classList.remove('unlocked');
    vaultText.textContent = 'Vault Locked';
  }
}

/* ---------- Route Tab ---------- */
function buildLiveNowBanner() {
  const todayDay = DAYS.find((d) => d.isoDate === state.todayIso);
  if (!todayDay) {
    return {
      eyebrow: 'Sat 12 Dec · 07:00 CLT Bus',
      badge: 'Pre-Trek Ready',
    };
  }
  const mins = state.nowMinsClt;
  const activeStep = todayDay.steps.find((s) => {
    const a = parseClockMinutes(s.time);
    const b = parseClockMinutes(s.endTime);
    return a !== null && b !== null && mins >= a && mins <= b;
  });
  if (activeStep) {
    return {
      eyebrow: `Today · Day ${todayDay.id} · ${formatClock(mins)} CLT`,
      badge: `Now: ${activeStep.title.slice(0, 28)}`,
    };
  }
  return {
    eyebrow: `Today · Day ${todayDay.id} (${todayDay.shortDate}) · ${formatClock(mins)} CLT`,
    badge: `Day ${todayDay.id} Active`,
  };
}

function renderGpsReadout() {
  if (state.gpsLoading) {
    return 'Acquiring iPhone GPS fix (works in Airplane Mode)…';
  }
  if (state.gpsError) {
    return `GPS unavailable: ${esc(state.gpsError)}`;
  }
  if (!state.gpsPos) {
    return 'iPhone hardware GPS works 100% offline in Airplane Mode. Tap to drop your live pin & find nearest landmark.';
  }
  const hit = findNearestWaypoint(state.gpsPos.lat, state.gpsPos.lon, WAYPOINTS);
  if (!hit) return 'GPS locked.';
  const acc = Math.round(state.gpsPos.accuracy || 0);
  if (!hit.insidePark) {
    return `<strong>Outside park</strong> (${hit.distanceKm} km from ${esc(hit.nearest.shortName)} · ±${acc} m). Once inside TdP, your pulsing pin drops live on the map.`;
  }
  const distStr = hit.distanceMeters < 1000 ? `${hit.distanceMeters} m` : `${hit.distanceKm} km`;
  const campStr = hit.nearestCamp ? ` · Nearest camp: <strong>${esc(hit.nearestCamp.waypoint.shortName)}</strong> (${hit.nearestCamp.distKm} km straight-line)` : '';
  return `<strong>Live GPS Fix (±${acc} m):</strong> ${distStr} from <strong>${esc(hit.nearest.name)}</strong>${campStr}`;
}

function renderRoutePanel() {
  const panel = document.getElementById('panel-route');
  const totals = computeTrekTotals(DAYS, state.options);
  const day = DAYS.find((d) => d.id === state.selectedDay) || DAYS[0];
  const dayM = totals.byDay[day.id];
  const wx = getEffectiveWeather(day);
  const liveInfo = buildLiveNowBanner();

  const pct = Math.min(100, Math.round((day.intensity / 5) * 100));
  const fillColor = day.intensity >= 5 ? 'var(--cutoff)' : day.intensity >= 4 ? 'var(--accent)' : 'var(--good)';

  const pkgRef = state.vault ? state.vault.packageRef : 'East-to-West · 5D/4N';
  const heroSub = state.vault
    ? `${state.vault.travellersShort} · ${GUIDE_META.campsLine}`
    : `5D/4N East-to-West · ${GUIDE_META.campsLine}`;

  // Dual Viz: Proportional Elevation OR Offline Vector Trail Map + GPS
  const vizContent =
    state.vizMode === 'map'
      ? `
        <div class="trail-map-wrap">
          ${buildVectorTrailMapSvg({
            waypoints: WAYPOINTS,
            lakes: MAP_LAKES,
            peaks: MAP_PEAKS,
            trailLegs: TRAIL_LEGS,
            bounds: MAP_BOUNDS,
            selectedDay: state.selectedDay,
            options: state.options,
            gpsPos: state.gpsPos,
          })}
        </div>
        ${
          state.selectedWpId
            ? (() => {
                const wp = WAYPOINTS.find((w) => w.id === state.selectedWpId);
                if (!wp) return '';
                return `
                  <div class="wp-inspector">
                    <div><strong>${esc(wp.name)}</strong> · <span class="mono">${wp.elev} m</span><br><span class="sub">Water: ${esc(wp.water)} · WC: ${esc(wp.toilet)}</span></div>
                    <span class="mono sub">${wp.lat.toFixed(4)}, ${wp.lon.toFixed(4)}</span>
                  </div>
                `;
              })()
            : ''
        }
      `
      : `
        ${buildProportionalElevationSvg({
          days: DAYS,
          selectedDay: state.selectedDay,
          options: state.options,
        })}
        <div class="elev-legend">
          <span><i style="background:var(--good)"></i>&lt;6% Gentle</span>
          <span><i style="background:var(--must)"></i>6–10% Climb</span>
          <span><i style="background:var(--cutoff)"></i>11%+ Steep</span>
          <span>True km-scaled · Tap any node to switch day</span>
        </div>
      `;

  // Optional Day Variant Switcher (Days 1, 3, 5)
  const variantHtml = day.variantControl
    ? `
      <div class="variant-bar" role="group" aria-label="${esc(day.variantControl.label)}">
        <span class="variant-label">${esc(day.variantControl.label)}</span>
        ${day.variantControl.choices
          .map((ch) => {
            const active = state.options[day.variantControl.optionKey] === ch.value;
            return `<button type="button" class="pill-toggle ${active ? 'active' : ''}" data-opt-key="${esc(day.variantControl.optionKey)}" data-opt-val="${esc(ch.value)}">${esc(ch.label)}</button>`;
          })
          .join('')}
      </div>
    `
    : '';

  // Sub-segment verified breakdown
  const segRowsHtml = dayM.activeSegments
    .map((seg) => {
      const signDiff =
        seg.officialKm !== undefined && Math.abs(seg.officialKm - seg.km) >= 0.3
          ? `<div class="seg-sign">CONAF sign ~${seg.officialKm} km</div>`
          : '';
      return `
        <div class="seg-row">
          <div>
            <div class="seg-title">${esc(seg.from)} → ${esc(seg.to)}</div>
            <div class="seg-meta">
              <span class="seg-chip">${seg.startElev}m → ${seg.endElev}m</span>
              <span class="seg-chip water">${esc(seg.water)}</span>
              ${seg.cutoffTime ? `<span class="seg-chip cutoff">Cutoff ${esc(seg.cutoffTime)} CLT</span>` : ''}
            </div>
          </div>
          <div class="seg-nums">
            <div class="seg-km">${seg.km.toFixed(1)} km</div>
            <div class="seg-elev">+${seg.gainM}m / -${seg.lossM}m</div>
            ${signDiff}
          </div>
          <div class="seg-note">${esc(seg.signNote)} · <strong>WC:</strong> ${esc(seg.toilet)}</div>
        </div>
      `;
    })
    .join('');

  // Interactive Pace & Cutoff Calculator
  const segs = dayM.activeSegments;
  const fromIdx = Math.min(state.pace.fromByDay[day.id] || 0, Math.max(0, segs.length - 1));
  const startClockStr = state.pace.startByDay[day.id] || day.defaultStartClock || '08:30';
  const startMin = parseClockMinutes(startClockStr) ?? 510;
  const pacePlan = computePacePlan({
    day,
    fromIndex: fromIdx,
    startMinutes: startMin,
    paceKey: state.pace.paceKey,
    options: state.options,
  });
  const statusLabels = {
    go: 'ON TRACK · GO',
    caution: 'TIGHT MARGIN (<40m)',
    turnback: 'MISSES CUTOFF · ADJUST',
  };

  const paceHtml = `
    <div class="calc-card">
      <div class="card-head" style="margin-bottom:4px">
        <div>
          <h3 style="margin:0;color:var(--ink)">Offline Pace &amp; Cutoff Calculator</h3>
          <span class="sub">Pick your current landmark, clock time (CLT), and pace to check CONAF / boat margins</span>
        </div>
        <span class="tag ${esc(pacePlan.worstStatus)}">${esc(statusLabels[pacePlan.worstStatus])}</span>
      </div>
      <div class="calc-controls">
        <div class="calc-field">
          <label for="calc-from">Current Landmark</label>
          <select id="calc-from">
            ${segs
              .map((s, idx) => `<option value="${idx}" ${idx === fromIdx ? 'selected' : ''}>${idx + 1}. ${esc(s.fromShort || s.from)}</option>`)
              .join('')}
          </select>
        </div>
        <div class="calc-field">
          <label for="calc-time">Start / Now (CLT)</label>
          <input type="time" id="calc-time" value="${esc(startClockStr)}">
        </div>
        <div class="calc-field">
          <label for="calc-pace">Hiking Pace</label>
          <select id="calc-pace">
            ${Object.values(PACE_PROFILES)
              .map((p) => `<option value="${p.id}" ${p.id === state.pace.paceKey ? 'selected' : ''}>${esc(p.label)}</option>`)
              .join('')}
          </select>
        </div>
      </div>
      <div class="calc-summary">
        <div>
          <span class="sub">Finish ETA (${pacePlan.totalRemainingKm} km · +${pacePlan.totalRemainingGainM} m left)</span>
          <div class="calc-eta-big mono">${esc(pacePlan.finishClock)} CLT <span class="sub">(${formatDuration(pacePlan.totalRemainingMins)})</span></div>
        </div>
        <button type="button" class="btn sm" id="calc-use-now-btn">
          <svg class="i" style="width:14px;height:14px" aria-hidden="true"><use href="#i-clock"/></svg>
          Use Current CLT
        </button>
      </div>
      <div class="calc-legs">
        ${pacePlan.legs
          .map((leg) => {
            const cutBadge =
              leg.cutoffStatus !== null
                ? `<span class="tag ${esc(leg.cutoffStatus)}">${leg.cutoffMarginMin >= 0 ? `+${leg.cutoffMarginMin}m before ${leg.seg.cutoffTime}` : `${Math.abs(leg.cutoffMarginMin)}m past ${leg.seg.cutoffTime}`}</span>`
                : `<span class="mono sub">${leg.cumKm} km</span>`;
            return `
              <div class="calc-leg-row ${leg.seg.cutoffTime ? 'is-cutoff' : ''}">
                <span><strong class="mono">${esc(leg.arriveClock)}</strong> · ${esc(leg.seg.toShort || leg.seg.to)}</span>
                ${cutBadge}
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;

  // Personal Day Note from decrypted vault
  const personalDayNote =
    state.vault && state.vault.dayNotes && state.vault.dayNotes[String(day.id)]
      ? `<div class="callout info"><strong class="c-title">Your Personal Logistics Note (Day ${day.id})</strong>${esc(state.vault.dayNotes[String(day.id)])}</div>`
      : '';

  // City Flow Timeline Rail with expandable accordions
  const isTodayDay = day.isoDate === state.todayIso;
  const stepsHtml = day.steps
    .map((s, idx) => {
      const stepKey = `${day.id}-${idx}`;
      const startM = parseClockMinutes(s.time);
      const endM = parseClockMinutes(s.endTime);
      const isNow = isTodayDay && startM !== null && endM !== null && state.nowMinsClt >= startM && state.nowMinsClt <= endM;
      const isPast = isTodayDay && endM !== null && state.nowMinsClt > endM;
      const expanded = state.expandedSteps[stepKey] !== undefined ? state.expandedSteps[stepKey] : true;
      return `
        <div class="tl-item ${s.critical ? 'is-critical' : ''} ${isNow ? 'is-now' : ''} ${isPast ? 'is-past' : ''} ${expanded ? 'is-expanded' : ''}" data-step-key="${stepKey}">
          <div class="tl-time">${esc(s.time)}${s.endTime ? `<br><span style="opacity:0.7">${esc(s.endTime)}</span>` : ''}</div>
          <div class="tl-rail"><span class="tl-node" aria-hidden="true"></span></div>
          <div class="stop-card">
            <button type="button" class="stop-head" data-toggle-step="${stepKey}" aria-expanded="${expanded ? 'true' : 'false'}">
              <span class="stop-title">${esc(s.title)}</span>
              <svg class="i stop-chev" aria-hidden="true"><use href="#i-chevron"/></svg>
            </button>
            <div class="stop-body-wrap">
              <div class="stop-body"><p>${esc(s.detail)}</p></div>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  panel.innerHTML = `
    <div class="hero-card">
      <div class="hero-inner">
        <div class="hero-eyebrow">
          <span>${esc(liveInfo.eyebrow)}</span>
          <span class="live-dot-pill">${esc(liveInfo.badge)}</span>
        </div>
        <div class="hero-title">${esc(GUIDE_META.title)}</div>
        <p class="hero-sub" id="hero-sub">${esc(heroSub)}</p>
        <div class="hero-stats">
          <div class="hero-stat"><span>5-Day Total (GPS)</span><strong id="hero-total-km">${totals.km} km</strong></div>
          <div class="hero-stat"><span>Total Climb</span><strong>+${totals.gainM.toLocaleString()} m</strong></div>
          <div class="hero-stat"><span>Daylight (CLT)</span><strong>05:31–22:03</strong></div>
          <div class="hero-stat"><span>Package</span><strong id="meta-ref">${esc(pkgRef)}</strong></div>
        </div>
      </div>
    </div>

    <div class="callout danger" style="margin-top:0">
      <strong class="c-title">Updated 12 Dec 00Z Forecast: Tue Storm + Wed AM Rain → Sunny PM</strong>
      <strong>Tue 15 Dec (Day 4):</strong> 19–41 mm rain &amp; 48–72 km/h headwind gusts. Depart PG at <strong>~10:15 CLT</strong> (after morning gale, before 15:00 Grey dinner check-in &amp; 18:00 peak downpour). <strong>Wed 16 Dec (Day 5):</strong> Front lingers 06:00–11:00 then clears to <strong>bright sun (11–22% clouds) from 12:00 onward</strong> with safe 18:40 catamaran winds!
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <h2>${state.vizMode === 'map' ? 'Offline Vector W Trek Map & GPS' : 'Proportional 5-Day Elevation Profile'}</h2>
          <span class="sub">${state.vizMode === 'map' ? 'True WGS84 scale · Tap any camp or peak for water/WC & coordinates' : 'True km-scaled · Color-coded by gradient steepness'}</span>
        </div>
        <div class="viz-tabs" role="tablist">
          <button type="button" class="viz-tab ${state.vizMode === 'elevation' ? 'active' : ''}" data-viz="elevation">Elevation</button>
          <button type="button" class="viz-tab ${state.vizMode === 'map' ? 'active' : ''}" data-viz="map">Trail Map</button>
        </div>
      </div>
      ${vizContent}
      <div class="gps-bar no-print">
        <div class="gps-status">${renderGpsReadout()}</div>
        <button type="button" class="btn primary sm" id="locate-gps-btn">
          <svg class="i" style="width:15px;height:15px" aria-hidden="true"><use href="#i-gps"/></svg>
          ${state.gpsLoading ? 'Locating…' : 'Locate Me (Offline GPS)'}
        </button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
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

      ${variantHtml}

      <div class="stat-grid">
        <div class="stat-box"><span>GPS Distance</span><strong>${dayM.km} km</strong><small>CONAF ~${dayM.officialKm} km</small></div>
        <div class="stat-box"><span>Elevation</span><strong>+${dayM.gainM}m / -${dayM.lossM}m</strong><small>Net ${dayM.gainM - dayM.lossM >= 0 ? '+' : ''}${dayM.gainM - dayM.lossM} m</small></div>
        <div class="stat-box"><span>Walking Time</span><strong>${esc(dayM.timeLabel)}</strong><small>Excl. long breaks</small></div>
        <div class="stat-box"><span>Sleep Camp</span><strong>${esc(day.camp.split(' (')[0])}</strong><small>${esc(day.camp.includes('(') ? day.camp.slice(day.camp.indexOf('(')) : '')}</small></div>
      </div>

      <div class="callout ${wx.tier === 'danger' ? 'danger' : wx.tier === 'warn' ? 'warn' : 'ok'}">
        <strong class="c-title">Day ${day.id} Weather · ${esc(wx.badge)}${wx.isLiveRefreshed ? ' · Live Refreshed' : ''}</strong>
        <strong>${esc(wx.tempRange)}</strong> · Rain (ECMWF/GFS): <strong>${wx.rainEcmwfMm.toFixed(1)} / ${wx.rainGfsMm.toFixed(1)} mm</strong> · Peak gusts: <strong>${wx.gustEcmwfKmh} / ${wx.gustGfsKmh} km/h</strong>.<br>
        <span>${esc(wx.clothing)}</span>
      </div>

      ${personalDayNote}

      <h3>Verified Sub-Segments (GPS &amp; Water / WC)</h3>
      <div class="seg-list">${segRowsHtml}</div>

      ${paceHtml}

      <h3>Step-by-Step Trail Playbook (CLT)</h3>
      <div class="tl-list">${stepsHtml}</div>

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

  // Wire listeners
  panel.querySelectorAll('[data-viz]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.vizMode = btn.dataset.viz;
      renderRoutePanel();
    });
  });

  panel.querySelectorAll('[data-wp-id]').forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      state.selectedWpId = el.dataset.wpId;
      const targetDay = Number(el.dataset.selectDay);
      if (targetDay && targetDay !== state.selectedDay) state.selectedDay = targetDay;
      renderGlobalDayStrip();
      renderRoutePanel();
    });
  });

  panel.querySelectorAll('[data-select-day]').forEach((el) => {
    if (el.hasAttribute('data-wp-id')) return;
    const activate = () => selectDay(Number(el.dataset.selectDay));
    el.addEventListener('click', activate);
    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        activate();
      }
    });
  });

  panel.querySelectorAll('[data-opt-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.options[btn.dataset.optKey] = btn.dataset.optVal;
      state.pace.fromByDay[day.id] = 0;
      saveRouteOptions();
      renderGlobalDayStrip();
      renderRoutePanel();
    });
  });

  panel.querySelectorAll('[data-toggle-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.toggleStep;
      const item = panel.querySelector(`.tl-item[data-step-key="${k}"]`);
      const next = !(item && item.classList.contains('is-expanded'));
      state.expandedSteps[k] = next;
      if (item) item.classList.toggle('is-expanded', next);
      btn.setAttribute('aria-expanded', next ? 'true' : 'false');
    });
  });

  const calcFrom = document.getElementById('calc-from');
  const calcTime = document.getElementById('calc-time');
  const calcPace = document.getElementById('calc-pace');
  const calcNow = document.getElementById('calc-use-now-btn');
  if (calcFrom) {
    calcFrom.addEventListener('change', () => {
      state.pace.fromByDay[day.id] = Number(calcFrom.value) || 0;
      renderRoutePanel();
    });
  }
  if (calcTime) {
    calcTime.addEventListener('change', () => {
      if (parseClockMinutes(calcTime.value) !== null) {
        state.pace.startByDay[day.id] = calcTime.value;
        renderRoutePanel();
      }
    });
  }
  if (calcPace) {
    calcPace.addEventListener('change', () => {
      state.pace.paceKey = calcPace.value;
      renderRoutePanel();
    });
  }
  if (calcNow) {
    calcNow.addEventListener('click', () => {
      state.nowMinsClt = currentChileMinutes();
      state.pace.startByDay[day.id] = formatClock(state.nowMinsClt);
      renderRoutePanel();
      showToast(`Pace calculator set to ${state.pace.startByDay[day.id]} CLT`);
    });
  }

  const gpsBtn = document.getElementById('locate-gps-btn');
  if (gpsBtn) {
    gpsBtn.addEventListener('click', requestLiveGps);
  }
}

function requestLiveGps() {
  if (!navigator.geolocation) {
    state.gpsError = 'Geolocation unsupported in this browser.';
    renderRoutePanel();
    return;
  }
  state.vizMode = 'map';
  state.gpsLoading = true;
  state.gpsError = '';
  renderRoutePanel();

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.gpsLoading = false;
      state.gpsPos = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      };
      renderRoutePanel();
      showToast('Offline GPS pin updated');
    },
    (err) => {
      state.gpsLoading = false;
      state.gpsError = err.message || 'Location permission denied';
      renderRoutePanel();
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }
  );
}

/* ---------- Weather & Grey Bridges Tab ---------- */
function renderWeatherPanel() {
  const panel = document.getElementById('panel-weather');
  const refreshedLabel = state.liveWeather && state.liveWeather.fetchedAt
    ? `Live refreshed (${new Date(state.liveWeather.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
    : 'Baked Snapshot · 12 Dec 00Z';

  const overviewRows = DAYS.map((d) => {
    const wx = getEffectiveWeather(d);
    const cls = `${d.id === 4 ? 'is-storm' : ''} ${d.id === state.selectedDay ? 'is-selected' : ''}`;
    return `
      <div class="wx-overview-row ${cls}" data-jump-wx="${d.id}">
        <div><strong>Day ${d.id}</strong><br><span class="sub mono">${esc(d.shortDate.replace(' Dec', ''))}</span></div>
        <div>
          <div style="font-size:13.5px;font-weight:650">${esc(wx.tempRange)}</div>
          <div class="sub mono">Rain ${wx.rainEcmwfMm.toFixed(1)}/${wx.rainGfsMm.toFixed(1)} mm · Gust ${wx.gustEcmwfKmh}/${wx.gustGfsKmh} km/h</div>
        </div>
        <span class="tag ${wx.tier === 'danger' ? 'storm' : wx.tier === 'warn' ? 'warn' : 'easy'}">${esc(wx.badge)}</span>
      </div>
    `;
  }).join('');

  const ribbonCards = DAYS.map((d) => {
    const wx = getEffectiveWeather(d);
    const focusIdx = state.wxFocusByDay[d.id] ?? 2;
    return `
      <div class="card" id="wx-day-card-${d.id}">
        <div class="card-head">
          <div>
            <h2>Day ${d.id} (${esc(d.shortDate)}) · ${esc(wx.sector)}</h2>
            <span class="sub">${esc(wx.rainNote)}</span>
          </div>
          <span class="tag ${wx.tier === 'danger' ? 'storm' : wx.tier === 'warn' ? 'warn' : 'easy'}">${esc(wx.badge)}</span>
        </div>
        ${buildConfidenceRibbonHtml(d.id, wx.hourly, focusIdx)}
        <p style="margin:10px 0 0;font-size:13px"><strong>Wind:</strong> ${esc(wx.windNote)}<br><strong>Layers:</strong> ${esc(wx.clothing)}</p>
      </div>
    `;
  }).join('');

  const bridgeCards = GREY_BRIDGES.options
    .map(
      (b) => `
        <div class="spec-row">
          <div class="spec-top">
            <span class="spec-title">${esc(b.name)}</span>
            <span class="tag ${esc(b.tier)}">${esc(b.badge)}</span>
          </div>
          <div class="sub mono" style="margin-bottom:4px">${esc(b.distance)} · ${esc(b.specs)}</div>
          <div class="spec-detail">${esc(b.verdict)}</div>
        </div>
      `
    )
    .join('');

  panel.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>5-Day Weather Confidence (ECMWF + GFS)</h2>
          <span class="sub">${esc(refreshedLabel)} · ${esc(GUIDE_META.daylight)}</span>
        </div>
        <button type="button" class="btn sm no-print" id="refresh-wx-btn" ${state.wxRefreshing ? 'disabled' : ''}>
          <svg class="i" style="width:14px;height:14px" aria-hidden="true"><use href="#i-refresh"/></svg>
          ${state.wxRefreshing ? 'Updating…' : 'Refresh (Wi-Fi)'}
        </button>
      </div>
      <p class="sub" style="margin-bottom:8px">${esc(GUIDE_META.forecastMeta)} Tap any day below to jump to its interactive 3-hour ribbon.</p>
      <div class="wx-overview-list">${overviewRows}</div>
    </div>

    ${ribbonCards}

    <div class="card">
      <h2>Grey Suspension Bridges: Verified Dimensions &amp; Vertigo Verdict</h2>
      <p>${esc(GREY_BRIDGES.intro)}</p>
      <div class="callout ok">
        <strong class="c-title">Recommendation for Heights / Vertigo</strong>
        ${esc(GREY_BRIDGES.recommendation)}
      </div>
      <div class="spec-list">${bridgeCards}</div>
    </div>
  `;

  panel.querySelectorAll('[data-jump-wx]').forEach((row) => {
    row.addEventListener('click', () => {
      const id = Number(row.dataset.jumpWx);
      state.selectedDay = id;
      renderGlobalDayStrip();
      const target = document.getElementById(`wx-day-card-${id}`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  panel.querySelectorAll('[data-wx-day]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dId = Number(btn.dataset.wxDay);
      const idx = Number(btn.dataset.wxIdx);
      state.wxFocusByDay[dId] = idx;
      renderWeatherPanel();
    });
  });

  const refreshBtn = document.getElementById('refresh-wx-btn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      if (!navigator.onLine) {
        showToast('Offline: using saved 12 Dec 00Z forecast snapshot');
        return;
      }
      state.wxRefreshing = true;
      renderWeatherPanel();
      try {
        const specs = DAYS.map((d) => ({
          id: d.id,
          isoDate: d.isoDate,
          lat: d.weather.lat,
          lon: d.weather.lon,
          elev: d.weather.elev,
        }));
        state.liveWeather = await refreshLiveForecastFromOpenMeteo(specs);
        showToast('Live ECMWF + GFS forecast refreshed & saved offline ✓');
      } catch (err) {
        showToast(`Forecast refresh failed (${err.message})`);
      } finally {
        state.wxRefreshing = false;
        renderWeatherPanel();
        if (state.tab === 'route') renderRoutePanel();
      }
    });
  }
}

/* ---------- Checklist & Packing Tab (In-Place Patching!) ---------- */
function renderChecklistPanel() {
  const panel = document.getElementById('panel-checklist');
  const items = (state.vault && state.vault.checklist) || DEFAULT_CHECKLIST;
  const packing = (state.vault && state.vault.packingSplit) || DEFAULT_PACKING_SPLIT;
  const launch = (state.vault && state.vault.morningLaunch) || MORNING_LAUNCH;
  const doneCount = items.filter((it) => Boolean(state.checks[it.id])).length;
  const pct = Math.round((doneCount / Math.max(1, items.length)) * 100);

  const checkRows = items
    .map((it) => {
      const checked = Boolean(state.checks[it.id]);
      return `
        <label class="check-item ${checked ? 'done' : ''}" data-check-row="${esc(it.id)}">
          <input type="checkbox" data-check-id="${esc(it.id)}" ${checked ? 'checked' : ''}>
          <span>${esc(it.text)}</span>
        </label>
      `;
    })
    .join('');

  const packingRows = packing
    .map(
      (row) => `
        <div class="spec-row">
          <div class="spec-title">${esc(row.category)}</div>
          <div class="spec-split">
            <div class="spec-col take"><strong>Take on W Trek</strong>${esc(row.take)}</div>
            <div class="spec-col"><strong>Store in Puerto Natales</strong>${esc(row.store)}</div>
          </div>
        </div>
      `
    )
    .join('');

  const launchRows = launch
    .map(
      (l) => `
        <div class="tl-item ${/SHARP/i.test(l.time) ? 'is-critical' : ''} is-expanded">
          <div class="tl-time">${esc(l.time.replace(' CLT', ''))}</div>
          <div class="tl-rail"><span class="tl-node" aria-hidden="true"></span></div>
          <div class="stop-card" style="padding:8px 10px">
            <div class="spec-detail">${esc(l.action)}</div>
          </div>
        </div>
      `
    )
    .join('');

  panel.innerHTML = `
    <div class="card">
      <h2>Pre-Trek Departure Checklist (Sat 12 Dec)</h2>
      <div style="margin:10px 0 12px">
        <div class="progress-head">
          <span id="check-progress-text">${doneCount} of ${items.length} completed (saved offline on this iPhone)</span>
          <span class="mono" id="check-progress-pct">${pct}%</span>
        </div>
        <div class="intensity-bar" style="margin:0">
          <div class="intensity-fill" id="check-progress-fill" style="width:${pct}%;background:var(--good)"></div>
        </div>
      </div>
      ${checkRows}
      <div class="action-row no-print">
        <button type="button" class="btn sm" id="reset-checks-btn">Reset checkboxes</button>
      </div>
    </div>

    <div class="card">
      <h2>Sat 12 Dec Morning Launch (Puerto Natales, CLT)</h2>
      <div class="tl-list">${launchRows}</div>
    </div>

    <div class="card">
      <h2>Packing Split: Take on Trek (~6–8 kg) vs Store in Town</h2>
      <p class="sub">No tent, sleeping bag, sleeping mat, or stove needed (all provided).${state.vault ? ' Showing your exact packed gear.' : ' Unlock Vault for your personal gear list & storage address.'}</p>
      <div class="callout warn">
        <strong class="c-title">Day 4 &amp; Day 5 AM Rain-Glove Reminder</strong>
        Thin touchscreen liner gloves soak rapidly in sustained rain and chill hands in headwind. Keep spare dry merino socks inside your Welcome Kit dry bag as backup mitts.
      </div>
      <div class="spec-list">${packingRows}</div>
    </div>
  `;

  // Patch progress & row state in place (prevents iOS Safari scroll jump!)
  panel.querySelectorAll('input[data-check-id]').forEach((box) => {
    box.addEventListener('change', () => {
      const id = box.dataset.checkId;
      state.checks[id] = box.checked;
      saveChecks();
      const row = panel.querySelector(`[data-check-row="${id}"]`);
      if (row) row.classList.toggle('done', box.checked);
      const count = items.filter((it) => Boolean(state.checks[it.id])).length;
      const nextPct = Math.round((count / Math.max(1, items.length)) * 100);
      const txt = document.getElementById('check-progress-text');
      const pctEl = document.getElementById('check-progress-pct');
      const fillEl = document.getElementById('check-progress-fill');
      if (txt) txt.textContent = `${count} of ${items.length} completed (saved offline on this iPhone)`;
      if (pctEl) pctEl.textContent = `${nextPct}%`;
      if (fillEl) fillEl.style.width = `${nextPct}%`;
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

/* ---------- Camps, Cutoffs, Rules & Trail Spanish Tab ---------- */
function renderCampsPanel() {
  const panel = document.getElementById('panel-camps');

  const campCards = CAMPS.map(
    (c) => `
      <div class="card">
        <div class="card-head">
          <div>
            <span class="sub mono">${esc(c.night)}</span>
            <h2 style="margin-top:2px">${esc(c.name)}</h2>
          </div>
          <span class="tag easy">${esc(c.operator)} · ${esc(c.elev)}</span>
        </div>
        <div class="spec-list">
          <div class="spec-row"><div class="spec-detail"><strong>Check-In / Out:</strong> ${esc(c.checkInOut)}</div></div>
          <div class="spec-row"><div class="spec-detail"><strong>Meals &amp; Box Lunch:</strong> ${esc(c.meals)}</div></div>
          <div class="spec-row"><div class="spec-detail"><strong>Showers, Power &amp; Wi-Fi:</strong> ${esc(c.facilities)}</div></div>
          <div class="spec-row" style="border-bottom:0"><div class="spec-detail"><strong>Ground Tips:</strong> ${esc(c.tips)}</div></div>
        </div>
      </div>
    `
  ).join('');

  const cutoffRows = CUTOFFS.map(
    (c) => `
      <div class="spec-row">
        <div class="spec-top">
          <span class="spec-title">${esc(c.item)}</span>
          <span class="tag danger mono">${esc(c.when)}</span>
        </div>
        <div class="spec-detail">${esc(c.consequence)}</div>
      </div>
    `
  ).join('');

  const ruleRows = TRAIL_RULES.map(
    (r) => `
      <div class="spec-row">
        <div class="spec-title">${esc(r.title)}</div>
        <div class="spec-detail">${esc(r.detail)}</div>
      </div>
    `
  ).join('');

  const contRows = CONTINGENCIES.map(
    (c) => `
      <div class="spec-row">
        <div class="spec-title">${esc(c.title)}</div>
        <div class="spec-detail">${esc(c.action)}</div>
      </div>
    `
  ).join('');

  const spanishRows = SPANISH_PHRASES.map(
    (p) => `
      <div class="phrase-row">
        <div>
          <span class="tag neutral" style="margin-bottom:4px">${esc(p.cat)}</span>
          <div class="phrase-es">${esc(p.es)}</div>
          <div class="phrase-en">${esc(p.en)}</div>
          <div class="phrase-ph">${esc(p.ph)}</div>
        </div>
        <button type="button" class="btn sm no-print" data-copy-phrase="${esc(p.es)}" aria-label="Copy Spanish phrase">
          <svg class="i" style="width:14px;height:14px" aria-hidden="true"><use href="#i-copy"/></svg>
        </button>
      </div>
    `
  ).join('');

  panel.innerHTML = `
    ${campCards}

    <div class="card">
      <h2>Strict 2026–27 Park, Camp &amp; Transport Cutoffs (CLT)</h2>
      <div class="spec-list">${cutoffRows}</div>
    </div>

    <div class="card">
      <h2>Offline Trail Spanish (Tap to Copy or Show Staff)</h2>
      <p class="sub">Useful at refugio check-ins, Cuernos early breakfast requests, CONAF ranger desks, and emergencies.</p>
      <div class="phrase-grid">${spanishRows}</div>
    </div>

    <div class="card">
      <h2>Universal Trail, Water &amp; Wildlife Rules (Dec 2026)</h2>
      <div class="spec-list">${ruleRows}</div>
    </div>

    <div class="card">
      <h2>Weather &amp; Disruption Contingency Playbook</h2>
      <div class="spec-list">${contRows}</div>
    </div>
  `;

  panel.querySelectorAll('[data-copy-phrase]').forEach((btn) => {
    btn.addEventListener('click', () => copyText(btn.dataset.copyPhrase, 'Spanish phrase'));
  });
}

/* ---------- Vault & Emergency Tab ---------- */
function renderContactRow(c) {
  const telHref = c.tel ? safeHref(`tel:${c.tel}`) : '';
  return `
    <div class="contact-row">
      <div style="min-width:0">
        <div class="spec-title">${esc(c.role)}</div>
        <div class="mono" style="font-size:13px;font-weight:700;color:var(--link);margin:2px 0">${esc(c.contact)}</div>
        <div class="sub">${esc(c.note)}</div>
      </div>
      ${
        telHref
          ? `<a class="btn sm no-print" href="${esc(telHref)}"><svg class="i" style="width:14px;height:14px" aria-hidden="true"><use href="#i-phone"/></svg>Call</a>`
          : ''
      }
    </div>
  `;
}

function renderVaultPanel() {
  const panel = document.getElementById('panel-vault');

  let vaultSection = '';
  if (state.vault) {
    const v = state.vault;
    const preUrl = safeHref(v.preCheckInUrl);
    const waUrl = safeHref(v.lasTorresWhatsApp);
    const bookingCards = (v.bookings || [])
      .map(
        (b) => `
          <div class="ref-box">
            <div style="min-width:0">
              <div class="r-label">${esc(b.label)}</div>
              <div class="r-val">${esc(b.ref)}</div>
              <div class="r-sub">${esc(b.detail)}</div>
            </div>
            <button type="button" class="btn sm no-print" data-copy="${esc(b.copyValue || b.ref)}" data-copy-label="${esc(b.label)}" aria-label="Copy ${esc(b.label)}">
              <svg class="i" style="width:14px;height:14px" aria-hidden="true"><use href="#i-copy"/></svg>
            </button>
          </div>
        `
      )
      .join('');

    const personalContacts = (v.personalContacts || []).map(renderContactRow).join('');

    vaultSection = `
      <div class="card">
        <div class="card-head">
          <div>
            <h2>Personal Bookings &amp; Passports Vault</h2>
            <span class="sub">Decrypted locally on this iPhone · Cached offline</span>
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
        <div>${personalContacts}</div>
      </div>
    `;
  } else {
    vaultSection = `
      <div class="card">
        <div class="card-head">
          <div>
            <h2>Personal Bookings &amp; Passports Vault</h2>
            <span class="sub">AES-256-GCM encrypted in vault.enc.json (no personal data in public code)</span>
          </div>
          <span class="tag warn">Locked</span>
        </div>
        <p>Open your 1-tap Magic Link in Safari, or paste your Magic Link / 32-byte key in Settings to unlock passport numbers, confirmation codes, travel insurance policy, and personalized gear notes offline.</p>
        ${state.vaultError ? `<div class="callout danger"><strong class="c-title">Unlock Error</strong>${esc(state.vaultError)}</div>` : ''}
        <div class="action-row no-print">
          <button type="button" class="btn primary" id="open-unlock-modal-btn">Unlock Personal Vault</button>
        </div>
      </div>
    `;
  }

  panel.innerHTML = `
    <div class="callout warn">
      <strong class="c-title">No Cell Signal Inside Torres del Paine (12–16 Dec)</strong>
      For any trail injury or medical emergency, alert the <strong>nearest refugio reception or CONAF ranger station</strong> immediately. Rangers hold direct VHF emergency radio links to park rescue and Hospital Dr. Augusto Essmann Burgos in Puerto Natales.
    </div>

    ${vaultSection}

    <div class="card">
      <h2>Park, Transport &amp; Consular Emergency Contacts</h2>
      <div>${PUBLIC_CONTACTS.map(renderContactRow).join('')}</div>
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

/* ---------- Slide-Up Sheets (Settings & Global Quick Search) ---------- */
function openSheet(id) {
  state.activeSheet = id;
  document.body.classList.add('has-modal');
  const mainEl = document.getElementById('app-main');
  if (mainEl) mainEl.setAttribute('inert', '');
  const sheet = document.getElementById(id);
  if (sheet) sheet.setAttribute('data-open', 'true');
}

function closeAllSheets() {
  state.activeSheet = '';
  document.body.classList.remove('has-modal');
  const mainEl = document.getElementById('app-main');
  if (mainEl) mainEl.removeAttribute('inert');
  document.querySelectorAll('.sheet-backdrop').forEach((s) => s.setAttribute('data-open', 'false'));
}

function openSettingsModal() {
  const body = document.getElementById('modal-body');
  const standalone = isStandalonePwa();
  const magicLink = state.vaultKey ? `${window.location.origin}${window.location.pathname}#k=${state.vaultKey}` : '';
  const segIdx = Math.max(0, THEME_MODES.indexOf(state.themePref));

  body.innerHTML = `
    <div class="callout ${state.offlineReady ? 'ok' : 'info'}" style="margin:0">
      <strong class="c-title">${state.offlineReady ? 'Offline Cache Active ✓' : 'Preparing Offline Cache…'}</strong>
      Shell: <span class="mono">${esc(state.swVersion)}</span> · Mode: <strong>${standalone ? 'Installed iOS App' : 'Browser Tab'}</strong> · Network: <strong>${navigator.onLine ? 'Online' : 'Offline'}</strong>
    </div>

    <div>
      <h3 style="margin:6px 0 8px">Appearance (Includes Red Tent Night-Vision)</h3>
      <div class="segmented" style="--seg-index:${segIdx}">
        <div class="segmented-thumb" aria-hidden="true"></div>
        <button type="button" class="seg-btn ${state.themePref === 'auto' ? 'active' : ''}" data-set-theme="auto">Auto</button>
        <button type="button" class="seg-btn ${state.themePref === 'light' ? 'active' : ''}" data-set-theme="light">Light</button>
        <button type="button" class="seg-btn ${state.themePref === 'dark' ? 'active' : ''}" data-set-theme="dark">Dark</button>
        <button type="button" class="seg-btn ${state.themePref === 'night' ? 'active' : ''}" data-set-theme="night">Tent</button>
      </div>
    </div>

    <div>
      <h3 style="margin:6px 0 6px">Personal Vault (${state.vault ? 'Unlocked' : 'Locked'})</h3>
      ${
        state.vault
          ? `
            <p class="sub" style="margin:0 0 8px">Your personal bookings, passports, and insurance details are unlocked and saved offline on this device.</p>
            <div class="action-row" style="margin-top:0">
              <button type="button" class="btn primary sm" id="modal-copy-magic">Copy Magic Link</button>
              <button type="button" class="btn sm" id="modal-lock-vault">Lock Vault</button>
            </div>
          `
          : `
            <p class="sub" style="margin:0 0 8px">Paste your Magic Link or 32-byte key to decrypt <code>vault.enc.json</code> locally.</p>
            <input type="text" id="vault-key-input" class="input-field" placeholder="Paste https://.../#k=... or base64url key" autocomplete="off" spellcheck="false">
            <div class="action-row" style="margin-top:8px">
              <button type="button" class="btn primary sm" id="modal-unlock-btn">Unlock Vault</button>
            </div>
          `
      }
    </div>

    <div>
      <h3 style="margin:6px 0 6px">iPhone Offline Setup (Do Once on Wi-Fi)</h3>
      <ol style="margin:0;padding-left:18px;font-size:13px;color:var(--ink-2)">
        <li>Open your Magic Link in <strong>iPhone Safari</strong> until the badge reads <strong>Offline Ready ✓</strong> and <strong>Vault Unlocked</strong>.</li>
        <li>Tap Safari’s <strong>Share</strong> icon → <strong>Add to Home Screen</strong> → <strong>Add</strong>.</li>
        <li>Open the <strong>W Trek</strong> icon once on Wi-Fi, then flip on <strong>Airplane Mode</strong> to verify all 5 tabs load with no signal.</li>
      </ol>
      <div class="action-row">
        <button type="button" class="btn accent sm" id="modal-print-btn">Print / Save Backup PDF</button>
      </div>
    </div>
  `;

  openSheet('settings-modal');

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
        closeAllSheets();
        showToast('Personal Vault Unlocked ✓');
      } else {
        openSettingsModal();
      }
    });
  }

  body.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.setTheme);
      openSettingsModal();
      showToast(`Theme: ${btn.dataset.setTheme}`);
    });
  });

  const printBtn = document.getElementById('modal-print-btn');
  if (printBtn) {
    printBtn.addEventListener('click', () => {
      closeAllSheets();
      setTimeout(() => window.print(), 120);
    });
  }
}

/* ---------- Instant Global Search ---------- */
function buildSearchIndex() {
  const hits = [];
  DAYS.forEach((d) => {
    d.segments.forEach((s) => {
      hits.push({
        tab: 'route',
        day: d.id,
        kind: `Day ${d.id} · ${s.km} km`,
        title: `${s.from} → ${s.to}`,
        detail: `${s.signNote} Water: ${s.water}. WC: ${s.toilet}.`,
      });
    });
    d.steps.forEach((s) => {
      hits.push({
        tab: 'route',
        day: d.id,
        kind: `Day ${d.id} · ${s.time} CLT`,
        title: s.title,
        detail: s.detail,
      });
    });
  });
  CAMPS.forEach((c) => {
    hits.push({ tab: 'camps', kind: c.night, title: c.name, detail: `${c.checkInOut} ${c.meals} ${c.facilities} ${c.tips}` });
  });
  CUTOFFS.forEach((c) => {
    hits.push({ tab: 'camps', kind: `Cutoff · ${c.when}`, title: c.item, detail: c.consequence });
  });
  TRAIL_RULES.forEach((r) => {
    hits.push({ tab: 'camps', kind: 'Park Rule', title: r.title, detail: r.detail });
  });
  SPANISH_PHRASES.forEach((p) => {
    hits.push({ tab: 'camps', kind: `Spanish · ${p.cat}`, title: p.es, detail: p.en });
  });
  GREY_BRIDGES.options.forEach((b) => {
    hits.push({ tab: 'weather', kind: 'Grey Bridges', title: b.name, detail: `${b.distance} · ${b.specs} · ${b.verdict}` });
  });
  if (state.vault && Array.isArray(state.vault.bookings)) {
    state.vault.bookings.forEach((b) => {
      hits.push({ tab: 'vault', kind: 'Personal Booking', title: `${b.label} (${b.ref})`, detail: b.detail });
    });
  }
  return hits;
}

function renderSearchResults(query) {
  const container = document.getElementById('search-results');
  if (!container) return;
  const q = String(query || '').trim().toLowerCase();
  const index = buildSearchIndex();
  const matches = q
    ? index.filter((item) => `${item.kind} ${item.title} ${item.detail}`.toLowerCase().includes(q)).slice(0, 14)
    : index.filter((item) => /Cutoff|Park Rule|Spanish/.test(item.kind)).slice(0, 6);

  if (!matches.length) {
    container.innerHTML = `<p class="sub">No matches for "${esc(query)}". Try: shortcut, PDI, water, catamaran, cutoff, shower, puma, locker.</p>`;
    return;
  }

  container.innerHTML = matches
    .map(
      (m, i) => `
        <button type="button" class="search-hit" data-hit-idx="${i}">
          <div class="search-hit-k">${esc(m.kind)}</div>
          <div class="search-hit-t">${esc(m.title)}</div>
          <div class="search-hit-d">${esc(m.detail.slice(0, 140))}${m.detail.length > 140 ? '…' : ''}</div>
        </button>
      `
    )
    .join('');

  container.querySelectorAll('.search-hit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = matches[Number(btn.dataset.hitIdx)];
      closeAllSheets();
      if (m.day) state.selectedDay = m.day;
      renderGlobalDayStrip();
      switchTab(m.tab);
    });
  });
}

function openSearchModal() {
  const chips = document.getElementById('search-chips');
  const input = document.getElementById('search-input');
  const quickTerms = ['shortcut', 'PDI', 'water', 'cutoff', 'locker', 'catamaran', 'puma', 'breakfast'];
  if (chips) {
    chips.innerHTML = quickTerms
      .map((t) => `<button type="button" class="pill-toggle" data-q="${esc(t)}">${esc(t)}</button>`)
      .join('');
    chips.querySelectorAll('[data-q]').forEach((b) => {
      b.addEventListener('click', () => {
        if (input) {
          input.value = b.dataset.q;
          renderSearchResults(b.dataset.q);
        }
      });
    });
  }
  openSheet('search-modal');
  renderSearchResults(input ? input.value : '');
  if (input) setTimeout(() => input.focus(), 140);
}

/* ---------- Theme Engine (Light / Dark / Tent Night / Auto) ---------- */
function applyTheme(mode) {
  const pref = THEME_MODES.includes(mode) ? mode : 'auto';
  state.themePref = pref;
  try {
    if (pref === 'auto') localStorage.removeItem(THEME_STORAGE);
    else localStorage.setItem(THEME_STORAGE, pref);
  } catch (_err) {
    // Private mode
  }
  const resolved =
    pref === 'auto'
      ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : pref;
  document.documentElement.setAttribute('data-theme', resolved);
  const meta = document.getElementById('theme-color-meta');
  if (meta) {
    meta.setAttribute('content', resolved === 'night' ? '#100A09' : resolved === 'dark' ? '#0B1411' : '#F1EEE6');
  }
}

function cycleThemeQuick() {
  const order = ['light', 'dark', 'night'];
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  const next = order[(order.indexOf(cur) + 1) % order.length];
  applyTheme(next);
  const labels = { light: 'Light Field Notes', dark: 'Dark Mode', night: 'Tent Night-Vision Mode' };
  showToast(labels[next]);
}

/* ---------- Scroll-Compacting Header (City Flow UX) ---------- */
function setupScrollHeader() {
  const topbar = document.getElementById('topbar');
  const row = topbar ? topbar.querySelector('.topbar-row') : null;
  if (row && typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--topbar-slide', `${Math.round(row.offsetHeight + 4)}px`);
    });
    ro.observe(row);
  }

  let lastY = window.scrollY;
  window.addEventListener(
    'scroll',
    () => {
      const y = window.scrollY;
      document.body.classList.toggle('is-scrolled', y > 4);
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (y > maxY - 2) {
        lastY = y;
        return;
      }
      if (y > 96 && y - lastY > 6) {
        document.body.classList.add('header-compact');
      } else if (y < 60 || lastY - y > 8) {
        document.body.classList.remove('header-compact');
      }
      lastY = y;
    },
    { passive: true }
  );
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

/* ---------- Service Worker Registration + Actionable v2 Reload Toast ---------- */
async function registerOfflineWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    showToast('W Trek Guide updated', {
      label: 'Reload',
      run: () => window.location.reload(),
    });
  });

  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    const markReady = () => {
      state.offlineReady = true;
      updateHeader();
    };
    if (reg.active) markReady();
    await navigator.serviceWorker.ready;
    markReady();
    if (isStandalonePwa() && navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
  } catch (_err) {
    // SW unavailable on restricted host
  }
}

function renderAll() {
  updateHeader();
  renderNavs();
  renderGlobalDayStrip();
  renderRoutePanel();
  renderWeatherPanel();
  renderChecklistPanel();
  renderCampsPanel();
  renderVaultPanel();
}

async function init() {
  document.getElementById('theme-btn').addEventListener('click', cycleThemeQuick);
  document.getElementById('settings-btn').addEventListener('click', openSettingsModal);
  document.getElementById('vault-pill').addEventListener('click', openSettingsModal);
  document.getElementById('search-btn').addEventListener('click', openSearchModal);
  document.getElementById('close-modal-btn').addEventListener('click', closeAllSheets);
  document.getElementById('close-search-btn').addEventListener('click', closeAllSheets);

  document.querySelectorAll('.sheet-backdrop').forEach((bd) => {
    bd.addEventListener('click', (ev) => {
      if (ev.target === bd) closeAllSheets();
    });
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && state.activeSheet) closeAllSheets();
  });

  const searchInput = document.getElementById('search-input');
  if (searchInput) {
    searchInput.addEventListener('input', () => renderSearchResults(searchInput.value));
  }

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

  setupScrollHeader();
  renderAll();
  document.body.removeAttribute('data-booting');
  registerOfflineWorker();

  const urlKey = consumeKeyFromUrl();
  const storedKey = urlKey || loadStoredVaultKey();
  if (storedKey) {
    await unlockWithKey(storedKey);
    if (urlKey && state.vault) {
      showToast('Personal Vault Unlocked & Saved Offline ✓');
    }
  }

  // Keep live Chile clock fresh every 60s on trek days
  setInterval(() => {
    state.todayIso = currentChileIsoDate();
    state.nowMinsClt = currentChileMinutes();
  }, 60000);
}

init();
