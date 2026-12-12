/* Pure trail math, pacing, cutoff safety, GPS Haversine, and SVG projection helpers. */

export const PACE_PROFILES = {
  beginner: {
    id: 'beginner',
    label: 'Beginner + Photos',
    shortLabel: 'Beginner',
    flatKmh: 3.6,
    climbMPerHr: 480,
    descMPerHr: 780,
  },
  steady: {
    id: 'steady',
    label: 'Steady Hiker',
    shortLabel: 'Steady',
    flatKmh: 4.5,
    climbMPerHr: 600,
    descMPerHr: 960,
  },
  brisk: {
    id: 'brisk',
    label: 'Brisk Pace',
    shortLabel: 'Brisk',
    flatKmh: 5.3,
    climbMPerHr: 720,
    descMPerHr: 1150,
  },
};

export function round1(val) {
  return Math.round((Number(val) || 0) * 10) / 10;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function parseClockMinutes(clockStr) {
  const m = String(clockStr || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function formatClock(totalMinutes) {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatDuration(mins) {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

export function formatDurationRange(minMins, maxMins) {
  const lo = Math.max(0, Math.round(minMins));
  const hi = Math.max(lo, Math.round(maxMins));
  if (hi < 90) return `${lo}–${hi} min`;
  const hLo = Math.round((lo / 60) * 2) / 2;
  const hHi = Math.round((hi / 60) * 2) / 2;
  if (hLo === hHi) return `~${hLo} hrs`;
  return `${hLo}–${hHi} hrs`;
}

export function getActiveChoiceForDay(dayId, options = {}) {
  if (dayId === 1) return options.day1Mode || 'standard';
  if (dayId === 2) return options.day1Mode === 'day2_backup' ? 'day2_backup' : 'standard';
  if (dayId === 3) return options.day3Target || 'britanico';
  if (dayId === 5) return options.day5Extra || 'mirador';
  return 'standard';
}

export function getActiveSegments(day, options = {}) {
  const segs = Array.isArray(day && day.segments) ? day.segments : [];
  const choice = getActiveChoiceForDay(day.id, options);
  return segs.filter((seg) => {
    if (!seg.variants || seg.variants.length === 0) return true;
    return seg.variants.includes(choice);
  });
}

export function estimateSegmentMinutes(seg, paceKey = 'beginner') {
  const profile = PACE_PROFILES[paceKey] || PACE_PROFILES.beginner;
  const km = Math.max(0, Number(seg.km) || 0);
  const gain = Math.max(0, Number(seg.gainM) || 0);
  const loss = Math.max(0, Number(seg.lossM) || 0);
  // Damp terrain factor so steep climbs are not double-counted on top of Naismith vertical hours
  const rawTerrain = Number(seg.terrainFactor) || 1.0;
  const terrain = 1 + Math.max(0, rawTerrain - 1) * 0.5;

  const flatHrs = km / profile.flatKmh;
  const climbHrs = gain / profile.climbMPerHr;
  const descHrs = loss > 200 ? (loss / profile.descMPerHr) * 0.35 : (loss / profile.descMPerHr) * 0.12;
  const rawMins = (flatHrs + climbHrs + descHrs) * 60 * terrain;
  return Math.max(5, Math.round(rawMins));
}

export function computeDayMetrics(day, options = {}) {
  const activeSegments = getActiveSegments(day, options);
  let km = 0;
  let officialKm = 0;
  let gainM = 0;
  let lossM = 0;
  let minMins = 0;
  let maxMins = 0;

  for (const seg of activeSegments) {
    km += Number(seg.km) || 0;
    officialKm += Number(seg.officialKm ?? seg.km) || 0;
    gainM += Number(seg.gainM) || 0;
    lossM += Number(seg.lossM) || 0;
    minMins += Number(seg.minMins) || estimateSegmentMinutes(seg, 'steady');
    maxMins += Number(seg.maxMins) || estimateSegmentMinutes(seg, 'beginner');
  }

  return {
    dayId: day.id,
    choice: getActiveChoiceForDay(day.id, options),
    activeSegments,
    km: round1(km),
    officialKm: round1(officialKm),
    gainM: Math.round(gainM),
    lossM: Math.round(lossM),
    minMins: Math.round(minMins),
    maxMins: Math.round(maxMins),
    timeLabel: formatDurationRange(minMins, maxMins),
  };
}

export function computeTrekTotals(days, options = {}) {
  let km = 0;
  let officialKm = 0;
  let gainM = 0;
  let lossM = 0;
  let minMins = 0;
  let maxMins = 0;
  const byDay = {};

  for (const day of days) {
    const m = computeDayMetrics(day, options);
    byDay[day.id] = m;
    km += m.km;
    officialKm += m.officialKm;
    gainM += m.gainM;
    lossM += m.lossM;
    minMins += m.minMins;
    maxMins += m.maxMins;
  }

  return {
    km: round1(km),
    officialKm: round1(officialKm),
    gainM: Math.round(gainM),
    lossM: Math.round(lossM),
    minMins: Math.round(minMins),
    maxMins: Math.round(maxMins),
    byDay,
  };
}

export function computePacePlan({ day, fromIndex = 0, startMinutes = 480, paceKey = 'beginner', options = {} }) {
  const segs = getActiveSegments(day, options);
  const clampedStart = Math.max(0, Math.min(fromIndex, Math.max(0, segs.length - 1)));
  let clock = Number.isFinite(startMinutes) ? startMinutes : 480;
  let cumKm = 0;
  let cumGainM = 0;
  let totalMins = 0;
  let worstStatus = 'go';

  const legs = [];
  for (let i = clampedStart; i < segs.length; i += 1) {
    const seg = segs[i];
    const legMins = estimateSegmentMinutes(seg, paceKey);
    const bufferMins = Number(seg.stopMins) || 0;
    const departMin = clock;
    const arriveMin = departMin + legMins;
    clock = arriveMin + bufferMins;
    cumKm += Number(seg.km) || 0;
    cumGainM += Number(seg.gainM) || 0;
    totalMins += legMins + bufferMins;

    let cutoffStatus = null;
    let cutoffMarginMin = null;
    if (seg.cutoffTime) {
      const cutMin = parseClockMinutes(seg.cutoffTime);
      if (cutMin !== null) {
        // If cutoff applies to reaching this landmark (or departing), compare arrival time
        const checkMin = seg.cutoffMode === 'depart' ? departMin : arriveMin;
        cutoffMarginMin = cutMin - checkMin;
        if (cutoffMarginMin < 0) {
          cutoffStatus = 'turnback';
          worstStatus = 'turnback';
        } else if (cutoffMarginMin < 40) {
          cutoffStatus = 'caution';
          if (worstStatus === 'go') worstStatus = 'caution';
        } else {
          cutoffStatus = 'go';
        }
      }
    }

    legs.push({
      index: i,
      seg,
      departMin,
      departClock: formatClock(departMin),
      arriveMin,
      arriveClock: formatClock(arriveMin),
      legMins,
      bufferMins,
      cumKm: round1(cumKm),
      cumGainM: Math.round(cumGainM),
      cutoffStatus,
      cutoffMarginMin,
    });
  }

  return {
    paceKey,
    startClock: formatClock(startMinutes),
    finishMin: clock,
    finishClock: formatClock(clock),
    totalRemainingKm: round1(cumKm),
    totalRemainingGainM: Math.round(cumGainM),
    totalRemainingMins: totalMins,
    worstStatus,
    legs,
  };
}

export function findNearestWaypoint(lat, lon, waypoints) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Array.isArray(waypoints) || !waypoints.length) {
    return null;
  }
  let best = null;
  let bestDist = Infinity;
  for (const wp of waypoints) {
    const d = haversineKm(lat, lon, wp.lat, wp.lon);
    if (d < bestDist) {
      bestDist = d;
      best = wp;
    }
  }
  const insidePark = bestDist <= 35;
  const camps = waypoints
    .filter((w) => w.type === 'camp')
    .map((w) => ({ waypoint: w, distKm: round1(haversineKm(lat, lon, w.lat, w.lon)) }))
    .sort((a, b) => a.distKm - b.distKm);

  return {
    nearest: best,
    distanceKm: round1(bestDist),
    distanceMeters: Math.round(bestDist * 1000),
    insidePark,
    nearestCamp: camps[0] || null,
  };
}

export function projectLatLonToSvg(lat, lon, bounds, width, height, pad = 28) {
  const midLatRad = (((bounds.minLat + bounds.maxLat) / 2) * Math.PI) / 180;
  const lonScale = Math.cos(midLatRad);
  const dx = (bounds.maxLon - bounds.minLon) * lonScale;
  const dy = bounds.maxLat - bounds.minLat;
  const innerW = Math.max(10, width - pad * 2);
  const innerH = Math.max(10, height - pad * 2);
  const scale = Math.min(innerW / dx, innerH / dy);
  const usedW = dx * scale;
  const usedH = dy * scale;
  const offsetX = pad + (innerW - usedW) / 2;
  const offsetY = pad + (innerH - usedH) / 2;

  const x = offsetX + (lon - bounds.minLon) * lonScale * scale;
  const y = offsetY + (bounds.maxLat - lat) * scale;
  return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
}

export function smoothPathD(pts) {
  if (!Array.isArray(pts) || !pts.length) return '';
  if (pts.length === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

export function gustSeverityTone(kmh) {
  const g = Number(kmh) || 0;
  if (g >= 60) return 'gale';
  if (g >= 40) return 'strong';
  if (g >= 25) return 'breezy';
  return 'calm';
}
