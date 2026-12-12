/* Field Notes weather SVG icons, confidence-ribbon chart renderer, and optional Wi-Fi Open-Meteo updater. */

import { gustSeverityTone, smoothPathD } from './trail.js';

export const LIVE_WX_STORAGE = 'wtrek_live_wx_v2';

export function weatherIconSvg(iconKey, size = 24) {
  const cloudPath = (y = 0) =>
    `<path class="wx-cloud" d="M19 ${44 + y} H45 C50.5 ${44 + y} 55 ${39.8 + y} 55 ${34.5 + y} C55 ${29.6 + y} 51.3 ${25.6 + y} 46.5 ${25 + y} C44.8 ${18.3 + y} 38.8 ${13.5 + y} 31.6 ${13.5 + y} C23.6 ${13.5 + y} 17.5 ${19.6 + y} 16.7 ${27.4 + y} C12.4 ${28.1 + y} 9 ${32.2 + y} 9 ${37 + y} C9 ${41 + y} 13 ${44 + y} 19 ${44 + y} Z"/>`;

  const sunMarkup = (cx, cy, r, rays = 8) => {
    let out = `<circle class="wx-sun" cx="${cx}" cy="${cy}" r="${r}"/>`;
    for (let i = 0; i < rays; i += 1) {
      const ang = (i * 2 * Math.PI) / rays - Math.PI / 2;
      out += `<line class="wx-sun-ray" x1="${(cx + Math.cos(ang) * (r + 5)).toFixed(1)}" y1="${(cy + Math.sin(ang) * (r + 5)).toFixed(1)}" x2="${(cx + Math.cos(ang) * (r + 9.5)).toFixed(1)}" y2="${(cy + Math.sin(ang) * (r + 9.5)).toFixed(1)}"/>`;
    }
    return out;
  };

  const dropsMarkup = (count, long) => {
    const startX = count === 4 ? 20 : count === 3 ? 23 : 27;
    let out = '';
    for (let i = 0; i < count; i += 1) {
      const x = startX + i * 9;
      out += `<line class="wx-rain" x1="${x}" y1="48" x2="${x - 3}" y2="${long ? 57 : 53}"/>`;
    }
    return out;
  };

  let inner = '';
  if (iconKey === 'sun') {
    inner = sunMarkup(32, 32, 11, 8);
  } else if (iconKey === 'partly-cloudy') {
    inner = sunMarkup(42, 22, 8, 7) + cloudPath(6);
  } else if (iconKey === 'drizzle') {
    inner = cloudPath(-4) + dropsMarkup(2, false);
  } else if (iconKey === 'rain') {
    inner = cloudPath(-4) + dropsMarkup(3, true);
  } else if (iconKey === 'heavy-rain') {
    inner = cloudPath(-4) + dropsMarkup(4, true);
  } else {
    inner = cloudPath(3);
  }

  return `<svg class="wx-icon wx-k-${iconKey}" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

export function iconKeyForSlot(slot) {
  const rainMax = Math.max(Number(slot.ecmwfRain) || 0, Number(slot.gfsRain) || 0);
  const cloudAvg = ((Number(slot.ecmwfCloud) || 0) + (Number(slot.gfsCloud) || 0)) / 2;
  if (rainMax >= 2.0) return 'heavy-rain';
  if (rainMax >= 0.5) return 'rain';
  if (rainMax >= 0.15) return 'drizzle';
  if (cloudAvg <= 30) return 'sun';
  if (cloudAvg <= 72) return 'partly-cloudy';
  return 'cloud';
}

export function buildConfidenceRibbonHtml(dayId, hourly, focusIdx = 2) {
  if (!Array.isArray(hourly) || !hourly.length) return '';
  const idx = Math.max(0, Math.min(focusIdx, hourly.length - 1));
  const COL = 54;
  const W = hourly.length * COL;
  const hasRain = hourly.some((h) => Math.max(h.ecmwfRain || 0, h.gfsRain || 0) >= 0.1);
  const T_TOP = 10;
  const T_BOT = 56;
  const R_BASE = hasRain ? 98 : T_BOT;
  const R_MAX = 26;
  const W_ARROW = R_BASE + 20;
  const W_TEXT = R_BASE + 40;
  const H = W_TEXT + 8;

  const lows = hourly.map((h) => Math.min(h.ecmwfTemp, h.gfsTemp));
  const highs = hourly.map((h) => Math.max(h.ecmwfTemp, h.gfsTemp));
  const mids = hourly.map((h) => (h.ecmwfTemp + h.gfsTemp) / 2);
  const minV = Math.min(...lows);
  const maxV = Math.max(...highs);
  const span = Math.max(4, maxV - minV);
  const yFor = (v) => T_BOT - ((v - minV) / span) * (T_BOT - T_TOP);
  const xFor = (i) => COL / 2 + i * COL;

  const hiPts = highs.map((v, i) => ({ x: xFor(i), y: yFor(v) }));
  const loPts = lows.map((v, i) => ({ x: xFor(i), y: yFor(v) }));
  const midPts = mids.map((v, i) => ({ x: xFor(i), y: yFor(v) }));

  const lowBack = smoothPathD(loPts.slice().reverse()).replace(/^M/, 'L');
  const bandPath = `${smoothPathD(hiPts)} ${lowBack} Z`;
  const midPath = smoothPathD(midPts);

  const focusX = idx * COL + 3;
  const maxRainScale = Math.max(2.5, ...hourly.map((h) => Math.max(h.ecmwfRain || 0, h.gfsRain || 0)));

  let svgParts = `<rect class="hs-focus" x="${focusX}" y="0" width="${COL - 6}" height="${H}" rx="10"/>`;
  svgParts += `<path class="hs-band" d="${bandPath}"/>`;
  svgParts += `<path class="hs-line" d="${midPath}"/>`;
  if (hasRain) {
    svgParts += `<line class="hs-grid" x1="0" y1="${R_BASE + 0.5}" x2="${W}" y2="${R_BASE + 0.5}"/>`;
  }

  hourly.forEach((h, i) => {
    const x = xFor(i);
    const rainMax = Math.max(h.ecmwfRain || 0, h.gfsRain || 0);
    if (hasRain && rainMax >= 0.05) {
      const bh = Math.max(3, (rainMax / maxRainScale) * R_MAX);
      svgParts += `<rect class="hs-rain" x="${(x - 8).toFixed(1)}" y="${(R_BASE - bh).toFixed(1)}" width="16" height="${bh.toFixed(1)}" rx="3" opacity="${rainMax >= 0.5 ? '0.92' : '0.45'}"/>`;
      svgParts += `<text class="hs-rain-pct" x="${x.toFixed(1)}" y="${(R_BASE - bh - 4).toFixed(1)}">${rainMax.toFixed(1)}mm</text>`;
    }

    const gustMax = Math.max(h.ecmwfGust || 0, h.gfsGust || 0);
    const tone = gustSeverityTone(gustMax);
    const windDeg = Number.isFinite(h.windDir) ? h.windDir : 290;
    svgParts += `<path class="hs-arrow tone-${tone}" d="M0,-6 L0,6 M-3.8,-2 L0,-6 L3.8,-2" transform="translate(${x.toFixed(1)} ${W_ARROW}) rotate(${(windDeg + 180) % 360})"/>`;
    svgParts += `<text class="hs-gust tone-${tone}" x="${x.toFixed(1)}" y="${W_TEXT}">${Math.round(gustMax)}</text>`;
    if (i === idx) {
      svgParts += `<circle class="hs-now-ring" cx="${x.toFixed(1)}" cy="${midPts[i].y.toFixed(1)}" r="7.5"/>`;
      svgParts += `<circle class="hs-now" cx="${x.toFixed(1)}" cy="${midPts[i].y.toFixed(1)}" r="3.6"/>`;
    }
  });

  const stripHtml = hourly
    .map((h, i) => {
      const iconKey = iconKeyForSlot(h);
      const mid = Math.round((h.ecmwfTemp + h.gfsTemp) / 2);
      return `
        <button type="button" class="hour-item ${i === idx ? 'is-focus' : ''}" data-wx-day="${dayId}" data-wx-idx="${i}" aria-pressed="${i === idx ? 'true' : 'false'}">
          <span class="hour-time">${h.time}</span>
          ${weatherIconSvg(iconKey, 22)}
          <span class="hour-temp">${mid}°</span>
        </button>
      `;
    })
    .join('');

  const cur = hourly[idx];
  const gustMax = Math.max(cur.ecmwfGust || 0, cur.gfsGust || 0);
  const gustTone = gustSeverityTone(gustMax);
  const rainMax = Math.max(cur.ecmwfRain || 0, cur.gfsRain || 0);

  return `
    <div class="hourly-readout" data-wx-readout="${dayId}">
      <span class="ro-time">${cur.time} CLT</span>
      <span>ECMWF <strong>${cur.ecmwfTemp.toFixed(0)}°C</strong> (fl ${cur.feels.toFixed(0)}°) · GFS <strong>${cur.gfsTemp.toFixed(0)}°C</strong></span>
      <span>Rain <strong>${cur.ecmwfRain.toFixed(1)}</strong> / ${cur.gfsRain.toFixed(1)} mm/h</span>
      <span class="${gustTone === 'gale' ? 'ro-gale' : gustTone === 'strong' ? 'ro-strong' : ''}">Gusts <strong>${Math.round(cur.ecmwfGust)}</strong> / ${Math.round(cur.gfsGust)} km/h</span>
      <span>Cloud ${Math.round(cur.ecmwfCloud)}%</span>
    </div>
    <div class="hourly-scroll" data-wx-scroll="${dayId}">
      <div class="hourly-strip">${stripHtml}</div>
      <div class="hourly-svg-wrap">
        <svg class="hourly-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Day ${dayId} 3-hourly temperature spread, rainfall, and wind gusts">${svgParts}</svg>
      </div>
    </div>
    <p class="hourly-caption">Shaded band shows ECMWF vs GFS spread · Tap any 3-hour slot · Bottom row = peak gust km/h${rainMax >= 0.5 ? ' · Wet window' : ''}</p>
  `;
}

export function loadSavedLiveWeather() {
  try {
    const raw = localStorage.getItem(LIVE_WX_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.days || !parsed.fetchedAt) return null;
    return parsed;
  } catch (_err) {
    return null;
  }
}

export async function refreshLiveForecastFromOpenMeteo(daySpecs) {
  const results = {};
  const slots = ['06:00', '09:00', '12:00', '15:00', '18:00', '21:00'];

  await Promise.all(
    daySpecs.map(async (spec) => {
      const fetchModel = async (modelParam) => {
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${spec.lat}&longitude=${spec.lon}` +
          `&elevation=${spec.elev}&models=${modelParam}` +
          '&hourly=temperature_2m,apparent_temperature,precipitation,cloud_cover,wind_gusts_10m,wind_direction_10m' +
          '&daily=temperature_2m_min,temperature_2m_max,precipitation_sum,wind_gusts_10m_max,sunrise,sunset' +
          `&timezone=America%2FSantiago&start_date=${spec.isoDate}&end_date=${spec.isoDate}`;
        const resp = await fetch(url, { cache: 'no-store' });
        if (!resp.ok) throw new Error(`Open-Meteo HTTP ${resp.status}`);
        return resp.json();
      };

      const [ec, gf] = await Promise.all([fetchModel('ecmwf_ifs025'), fetchModel('gfs_seamless')]);
      const hourly = slots.map((hh) => {
        const ts = `${spec.isoDate}T${hh}`;
        const ie = ec.hourly.time.indexOf(ts);
        const ig = gf.hourly.time.indexOf(ts);
        return {
          time: hh,
          ecmwfTemp: ie >= 0 ? Number(ec.hourly.temperature_2m[ie]) : 8,
          gfsTemp: ig >= 0 ? Number(gf.hourly.temperature_2m[ig]) : 8,
          feels: ie >= 0 ? Number(ec.hourly.apparent_temperature[ie]) : 6,
          ecmwfRain: ie >= 0 ? Number(ec.hourly.precipitation[ie]) : 0,
          gfsRain: ig >= 0 ? Number(gf.hourly.precipitation[ig]) : 0,
          ecmwfGust: ie >= 0 ? Number(ec.hourly.wind_gusts_10m[ie]) : 15,
          gfsGust: ig >= 0 ? Number(gf.hourly.wind_gusts_10m[ig]) : 15,
          ecmwfCloud: ie >= 0 ? Number(ec.hourly.cloud_cover[ie]) : 50,
          gfsCloud: ig >= 0 ? Number(gf.hourly.cloud_cover[ig]) : 50,
          windDir: ie >= 0 ? Number(ec.hourly.wind_direction_10m[ie]) : 290,
        };
      });

      results[String(spec.id)] = {
        rainEcmwfMm: Number(ec.daily.precipitation_sum[0] || 0),
        rainGfsMm: Number(gf.daily.precipitation_sum[0] || 0),
        gustEcmwfKmh: Math.round(Number(ec.daily.wind_gusts_10m_max[0] || 0)),
        gustGfsKmh: Math.round(Number(gf.daily.wind_gusts_10m_max[0] || 0)),
        tempMin: Math.round(Math.min(ec.daily.temperature_2m_min[0], gf.daily.temperature_2m_min[0])),
        tempMax: Math.round(Math.max(ec.daily.temperature_2m_max[0], gf.daily.temperature_2m_max[0])),
        sunrise: String(ec.daily.sunrise[0] || '').slice(11, 16),
        sunset: String(ec.daily.sunset[0] || '').slice(11, 16),
        hourly,
      };
    })
  );

  const payload = {
    fetchedAt: new Date().toISOString(),
    days: results,
  };
  try {
    localStorage.setItem(LIVE_WX_STORAGE, JSON.stringify(payload));
  } catch (_err) {
    // Ignore storage quota errors
  }
  return payload;
}
