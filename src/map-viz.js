/* Interactive offline vector W Trek topo map (true WGS84 projection + live GPS pin) and km-proportional elevation profile. */

import { computeDayMetrics, projectLatLonToSvg, round1 } from './trail.js';

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildVectorTrailMapSvg({
  waypoints,
  lakes,
  peaks,
  trailLegs,
  bounds,
  selectedDay,
  options,
  gpsPos,
}) {
  const W = 680;
  const H = 350;
  const PAD = 30;
  const proj = (lat, lon) => projectLatLonToSvg(lat, lon, bounds, W, H, PAD);
  const wpById = Object.fromEntries(waypoints.map((w) => [w.id, w]));

  // Compute exact 5 km scale bar width in SVG px from projection
  const pA = proj(bounds.minLat + 0.02, bounds.minLon + 0.02);
  // At ~51S, 5 km longitude ~= 5 / (111.32 * cos(51 deg)) = 0.07137 deg
  const pB = proj(bounds.minLat + 0.02, bounds.minLon + 0.02 + 0.07137);
  const scale5kmPx = Math.max(36, Math.round(Math.abs(pB.x - pA.x)));

  const lakesSvg = lakes
    .map((lake) => {
      const pts = lake.poly.map(([lat, lon]) => {
        const p = proj(lat, lon);
        return `${p.x},${p.y}`;
      });
      const lbl = proj(lake.labelPos[0], lake.labelPos[1]);
      return `
        <polygon class="map-lake ${esc(lake.style || '')}" points="${pts.join(' ')}"/>
        <text class="map-lake-lbl" x="${lbl.x}" y="${lbl.y}" text-anchor="middle">${esc(lake.name)}</text>
      `;
    })
    .join('');

  const peaksSvg = peaks
    .map((pk) => {
      const p = proj(pk.lat, pk.lon);
      return `
        <g class="map-peak">
          <polygon points="${p.x},${p.y - 7} ${p.x - 6},${p.y + 4} ${p.x + 6},${p.y + 4}"/>
          <text x="${p.x}" y="${p.y - 10}" text-anchor="middle">${esc(pk.name)}</text>
          <text class="map-peak-m" x="${p.x}" y="${p.y + 13}" text-anchor="middle">${pk.elev}m</text>
        </g>
      `;
    })
    .join('');

  const legsSvg = trailLegs
    .map((leg) => {
      const pts = leg.points.map((pt) => {
        if (typeof pt === 'string' && wpById[pt]) {
          const p = proj(wpById[pt].lat, wpById[pt].lon);
          return `${p.x},${p.y}`;
        }
        const p = proj(pt[0], pt[1]);
        return `${p.x},${p.y}`;
      });
      const isSelected = leg.day === selectedDay;
      const isBoat = leg.mode === 'boat';
      const isOptional = Boolean(leg.optional);
      let isEnabled = true;
      if (leg.variantKey === 'britanico') {
        isEnabled = (options.day3Target || 'britanico') === 'britanico';
      } else if (leg.variantKey === 'bridges') {
        isEnabled = options.day5Extra === 'bridge1' || options.day5Extra === 'bridge2';
      }

      const cls = [
        'map-leg',
        isSelected ? 'is-selected' : '',
        isBoat ? 'is-boat' : '',
        isOptional && !isEnabled ? 'is-optional-off' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `<polyline class="${cls}" points="${pts.join(' ')}" data-select-day="${leg.day}"/>`;
    })
    .join('');

  const wpSvg = waypoints
    .map((wp) => {
      const p = proj(wp.lat, wp.lon);
      const isSelectedDay = wp.days.includes(selectedDay);
      const isCamp = wp.type === 'camp';
      const isPeak = wp.type === 'viewpoint';
      const cls = `map-wp ${isSelectedDay ? 'is-active' : ''} wp-${wp.type}`;
      const dx = wp.labelDx || 0;
      const dy = wp.labelDy !== undefined ? wp.labelDy : -11;
      const anchor = wp.anchor || 'middle';

      let shape = `<circle class="map-wp-dot" cx="${p.x}" cy="${p.y}" r="${isSelectedDay ? 4.8 : 3.8}"/>`;
      if (isCamp) {
        const s = isSelectedDay ? 5.6 : 4.6;
        shape = `<rect class="map-wp-camp" x="${(p.x - s).toFixed(1)}" y="${(p.y - s).toFixed(1)}" width="${(s * 2).toFixed(1)}" height="${(s * 2).toFixed(1)}" rx="2.5"/>`;
      } else if (isPeak) {
        const r = isSelectedDay ? 6 : 4.8;
        shape = `<polygon class="map-wp-peak" points="${p.x},${(p.y - r).toFixed(1)} ${(p.x + r).toFixed(1)},${p.y} ${p.x},${(p.y + r).toFixed(1)} ${(p.x - r).toFixed(1)},${p.y}"/>`;
      }

      return `
        <g class="${cls}" data-wp-id="${esc(wp.id)}" data-select-day="${wp.days[0]}" tabindex="0" role="button" aria-label="${esc(wp.name)} (${wp.elev}m)">
          <circle cx="${p.x}" cy="${p.y}" r="14" fill="transparent"/>
          ${shape}
          <text class="map-wp-lbl" x="${p.x + dx}" y="${p.y + dy}" text-anchor="${anchor}">${esc(wp.shortName || wp.name)}</text>
        </g>
      `;
    })
    .join('');

  let gpsSvg = '';
  if (gpsPos && Number.isFinite(gpsPos.lat) && Number.isFinite(gpsPos.lon)) {
    const insideBounds =
      gpsPos.lat >= bounds.minLat - 0.03 &&
      gpsPos.lat <= bounds.maxLat + 0.03 &&
      gpsPos.lon >= bounds.minLon - 0.04 &&
      gpsPos.lon <= bounds.maxLon + 0.04;
    if (insideBounds) {
      const gp = proj(gpsPos.lat, gpsPos.lon);
      gpsSvg = `
        <g class="map-gps-pin" aria-label="Your live GPS location">
          <circle class="map-gps-pulse" cx="${gp.x}" cy="${gp.y}" r="14"/>
          <circle class="map-gps-dot" cx="${gp.x}" cy="${gp.y}" r="5.5"/>
        </g>
      `;
    }
  }

  return `
    <svg class="trail-map-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Offline Torres del Paine W Trek topographic trail map">
      <defs>
        <pattern id="topoGrid" width="34" height="34" patternUnits="userSpaceOnUse">
          <path d="M 34 0 L 0 0 0 34" fill="none" stroke="var(--line)" stroke-width="0.6"/>
        </pattern>
      </defs>
      <rect x="0" y="0" width="${W}" height="${H}" fill="var(--surface-2)"/>
      <rect x="0" y="0" width="${W}" height="${H}" fill="url(#topoGrid)" opacity="0.65"/>
      ${lakesSvg}
      ${peaksSvg}
      ${legsSvg}
      ${wpSvg}
      ${gpsSvg}
      <!-- Compass Rose -->
      <g class="map-compass" transform="translate(${W - 32}, 30)">
        <circle cx="0" cy="0" r="14"/>
        <polygon points="0,-10 3.5,2 0,-1 -3.5,2" class="map-compass-n"/>
        <text x="0" y="10" text-anchor="middle">N</text>
      </g>
      <!-- Scale Bar -->
      <g class="map-scale" transform="translate(18, ${H - 18})">
        <line x1="0" y1="0" x2="${scale5kmPx}" y2="0"/>
        <line x1="0" y1="-4" x2="0" y2="2"/>
        <line x1="${scale5kmPx}" y1="-4" x2="${scale5kmPx}" y2="2"/>
        <text x="${Math.round(scale5kmPx / 2)}" y="-5" text-anchor="middle">5 km</text>
      </g>
    </svg>
  `;
}

export function buildProportionalElevationSvg({ days, selectedDay, options }) {
  const W = 820;
  const H = 176;
  const PAD_L = 34;
  const PAD_R = 26;
  const PAD_T = 22;
  const BASE_Y = 142;

  const nodes = [];
  let cumKm = 0;

  days.forEach((day) => {
    const metrics = computeDayMetrics(day, options);
    metrics.activeSegments.forEach((seg, idx) => {
      if (nodes.length === 0) {
        nodes.push({
          day: day.id,
          km: 0,
          elev: seg.startElev,
          label: seg.fromShort || seg.from,
          type: seg.startType || 'trail',
          grade: 0,
        });
      }
      cumKm = round1(cumKm + seg.km);
      const gradePct = seg.km > 0 ? Math.round((seg.gainM / (seg.km * 1000)) * 100) : 0;
      nodes.push({
        day: day.id,
        km: cumKm,
        elev: seg.endElev,
        label: seg.toShort || seg.to,
        type: seg.endType || (idx === metrics.activeSegments.length - 1 ? 'camp' : 'trail'),
        grade: gradePct,
        segKm: seg.km,
      });
    });
  });

  if (nodes.length < 2) return '';

  const totalKm = Math.max(1, cumKm);
  const maxElev = Math.max(900, ...nodes.map((n) => n.elev));
  const xForKm = (km) => PAD_L + (km / totalKm) * (W - PAD_L - PAD_R);
  const yForElev = (m) => BASE_Y - (m / maxElev) * (BASE_Y - PAD_T);

  const pts = nodes.map((n) => ({
    ...n,
    x: Number(xForKm(n.km).toFixed(1)),
    y: Number(yForElev(n.elev).toFixed(1)),
  }));

  // Highlight band for selected day
  const dayPts = pts.filter((p) => p.day === selectedDay);
  let dayHighlight = '';
  if (dayPts.length >= 1) {
    const firstIdx = Math.max(0, pts.indexOf(dayPts[0]) - 1);
    const slice = pts.slice(firstIdx, pts.indexOf(dayPts[dayPts.length - 1]) + 1);
    const bandCoords = `${slice[0].x},${BASE_Y} ${slice.map((p) => `${p.x},${p.y}`).join(' ')} ${slice[slice.length - 1].x},${BASE_Y}`;
    dayHighlight = `<polygon points="${bandCoords}" class="elev-day-band"/>`;
  }

  // Overall muted area fill
  const areaCoords = `${pts[0].x},${BASE_Y} ${pts.map((p) => `${p.x},${p.y}`).join(' ')} ${pts[pts.length - 1].x},${BASE_Y}`;

  // Grade-colored segments
  const segLines = [];
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const isSel = b.day === selectedDay;
    const tone = b.grade >= 11 ? 'steep' : b.grade >= 6 ? 'moderate' : 'gentle';
    segLines.push(
      `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="elev-seg tone-${tone} ${isSel ? 'is-sel' : ''}" data-select-day="${b.day}"/>`
    );
  }

  // Only label major landmarks (camps, peaks, start, end) so labels never collide
  const lastLabeledX = { top: -999, bot: -999 };
  const nodeSvg = pts
    .map((p, idx) => {
      const isMajor = idx === 0 || idx === pts.length - 1 || p.type === 'camp' || p.type === 'peak';
      if (!isMajor) {
        return `<circle class="elev-minor" cx="${p.x}" cy="${p.y}" r="2.3" data-select-day="${p.day}"/>`;
      }
      const isSel = p.day === selectedDay;
      const r = p.type === 'peak' ? 5.5 : p.type === 'camp' ? 5 : 4;
      const putBelow = p.y > 118;
      const lane = putBelow ? 'bot' : 'top';
      const showText = p.x - lastLabeledX[lane] >= 54 || p.type === 'peak' || idx === 0 || idx === pts.length - 1;
      if (showText) lastLabeledX[lane] = p.x;
      const labelY = putBelow ? p.y + 15 : p.y - 11;
      const elevY = putBelow ? p.y + 25 : p.y - 2;
      return `
        <g class="elev-node ${isSel ? 'is-sel' : ''} type-${p.type}" data-select-day="${p.day}" tabindex="0" role="button" aria-label="Day ${p.day}: ${esc(p.label)} (${p.elev}m, ${p.km} km)">
          <circle cx="${p.x}" cy="${p.y}" r="14" fill="transparent"/>
          <circle class="elev-dot" cx="${p.x}" cy="${p.y}" r="${r}"/>
          ${showText ? `<text x="${p.x}" y="${labelY}" text-anchor="middle" class="elev-label">${esc(p.label)}</text>` : ''}
          ${showText ? `<text x="${p.x}" y="${elevY}" text-anchor="middle" class="elev-m">${p.elev}m</text>` : ''}
        </g>
      `;
    })
    .join('');

  // Grid altitude lines (0m, 400m, 800m)
  const y400 = yForElev(400).toFixed(1);
  const y800 = yForElev(800).toFixed(1);

  return `
    <svg class="elev-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Kilometer-proportional 5-day W Trek elevation profile (${totalKm} km total)">
      <line x1="${PAD_L}" y1="${BASE_Y}" x2="${W - PAD_R}" y2="${BASE_Y}" stroke="var(--line-2)" stroke-width="1"/>
      <line x1="${PAD_L}" y1="${y400}" x2="${W - PAD_R}" y2="${y400}" stroke="var(--line)" stroke-dasharray="3 4" stroke-width="1"/>
      <line x1="${PAD_L}" y1="${y800}" x2="${W - PAD_R}" y2="${y800}" stroke="var(--line)" stroke-dasharray="3 4" stroke-width="1"/>
      <text x="${PAD_L - 6}" y="${y800}" text-anchor="end" class="elev-axis">800m</text>
      <text x="${PAD_L - 6}" y="${y400}" text-anchor="end" class="elev-axis">400m</text>
      <text x="${PAD_L - 6}" y="${BASE_Y + 3}" text-anchor="end" class="elev-axis">0m</text>
      <polygon points="${areaCoords}" class="elev-area"/>
      ${dayHighlight}
      ${segLines.join('')}
      ${nodeSvg}
      <text x="${PAD_L}" y="${H - 3}" class="elev-axis">0 km</text>
      <text x="${((PAD_L + W - PAD_R) / 2).toFixed(1)}" y="${H - 3}" text-anchor="middle" class="elev-axis">${round1(totalKm / 2)} km</text>
      <text x="${W - PAD_R}" y="${H - 3}" text-anchor="end" class="elev-axis">${totalKm} km total</text>
    </svg>
  `;
}
