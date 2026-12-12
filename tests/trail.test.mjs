import assert from 'node:assert/strict';
import test from 'node:test';

import { DAYS, WAYPOINTS, MAP_BOUNDS, MAP_LAKES, MAP_PEAKS, TRAIL_LEGS } from '../src/data.js';
import {
  haversineKm,
  computeDayMetrics,
  computeTrekTotals,
  computePacePlan,
  findNearestWaypoint,
  projectLatLonToSvg,
  parseClockMinutes,
  formatClock,
} from '../src/trail.js';
import { buildConfidenceRibbonHtml } from '../src/weather-viz.js';
import { buildVectorTrailMapSvg, buildProportionalElevationSvg } from '../src/map-viz.js';

test('Every W Trek sub-segment preserves exact elevation math (endElev - startElev === gainM - lossM)', () => {
  for (const day of DAYS) {
    for (const seg of day.segments) {
      // Round-trip convenience segments (Mirador Glaciar Grey RT, Bridge 2 RT) return to start elevation (gain === loss)
      const isRtLoop = /\(Peninsula RT\)|\(Puente Guardas\) RT/.test(seg.to);
      if (isRtLoop) {
        assert.equal(seg.gainM, seg.lossM, `RT segment ${seg.id} should have equal gain and loss`);
      } else {
        const expectedDelta = seg.endElev - seg.startElev;
        const actualDelta = seg.gainM - seg.lossM;
        assert.equal(
          actualDelta,
          expectedDelta,
          `Elevation mismatch on ${seg.id} (${seg.from} -> ${seg.to}): expected ${expectedDelta}m, got ${actualDelta}m`
        );
      }
      assert.ok(seg.km > 0, `Segment ${seg.id} must have positive km`);
    }
  }
});

test('Verified GPS daily & 5-day route totals match audited consensus across all variants', () => {
  // Recommended default: Standard Day 1 + Britanico + Mirador Glaciar Grey
  const rec = computeTrekTotals(DAYS, { day1Mode: 'standard', day3Target: 'britanico', day5Extra: 'mirador' });
  assert.equal(rec.byDay[1].km, 14.2);
  assert.equal(rec.byDay[1].gainM, 883);
  assert.equal(rec.byDay[1].lossM, 583);
  assert.equal(rec.byDay[2].km, 12.1);
  assert.equal(rec.byDay[2].gainM, 284);
  assert.equal(rec.byDay[2].lossM, 619);
  assert.equal(rec.byDay[3].km, 23.3);
  assert.equal(rec.byDay[3].gainM, 862);
  assert.equal(rec.byDay[3].lossM, 898);
  assert.equal(rec.byDay[4].km, 10.5);
  assert.equal(rec.byDay[4].gainM, 359);
  assert.equal(rec.byDay[4].lossM, 324);
  assert.equal(rec.byDay[5].km, 12.3);
  assert.equal(rec.byDay[5].gainM, 388);
  assert.equal(rec.byDay[5].lossM, 423);
  assert.equal(rec.km, 72.4);

  // Core W without peninsula spur (exact 70.6 km)
  const core = computeTrekTotals(DAYS, { day1Mode: 'standard', day3Target: 'britanico', day5Extra: 'direct' });
  assert.equal(core.km, 70.6);
  assert.equal(core.byDay[5].km, 10.5);
  assert.equal(core.byDay[5].gainM, 324);
  assert.equal(core.byDay[5].lossM, 359);

  // Moderate W (Mirador Frances turnaround + Mirador Glaciar Grey = 66.0 km)
  const mod = computeTrekTotals(DAYS, { day1Mode: 'standard', day3Target: 'frances', day5Extra: 'mirador' });
  assert.equal(mod.byDay[3].km, 16.9);
  assert.equal(mod.byDay[3].gainM, 588);
  assert.equal(mod.km, 66.0);

  // Bridge 1 (+4.0 km) & Bridge 2 (+7.0 km)
  const b1 = computeDayMetrics(DAYS[4], { day5Extra: 'bridge1' });
  const b2 = computeDayMetrics(DAYS[4], { day5Extra: 'bridge2' });
  assert.equal(b1.km, 14.5);
  assert.equal(b2.km, 17.5);

  // Day 1 -> Day 2 Backup preserves exact 2-day total (14.2 + 12.1 === 5.4 + 20.9 === 26.3 km)
  const bak = computeTrekTotals(DAYS, { day1Mode: 'day2_backup', day3Target: 'britanico', day5Extra: 'mirador' });
  assert.equal(bak.byDay[1].km, 5.4);
  assert.equal(bak.byDay[2].km, 20.9);
  assert.equal(bak.km, 72.4);
});

test('Main East-to-West waypoint coordinates are monotonically westward and Haversine distances are strictly below trail km', () => {
  const wpById = Object.fromEntries(WAYPOINTS.map((w) => [w.id, w]));
  const eastToWest = ['welcome', 'chileno', 'cuernos', 'frances_camp', 'italiano', 'skottsberg', 'paine_grande', 'grey_lookout', 'refugio_grey'];
  for (let i = 1; i < eastToWest.length; i += 1) {
    const prev = wpById[eastToWest[i - 1]];
    const curr = wpById[eastToWest[i]];
    assert.ok(curr.lon < prev.lon, `${curr.id} (${curr.lon}) should lie west of ${prev.id} (${prev.lon})`);
  }

  // Verify straight-line distance is shorter than actual winding trail distance
  assert.ok(haversineKm(wpById.welcome.lat, wpById.welcome.lon, wpById.chileno.lat, wpById.chileno.lon) < 5.4);
  assert.ok(haversineKm(wpById.chileno.lat, wpById.chileno.lon, wpById.cuernos.lat, wpById.cuernos.lon) < 12.1);
  assert.ok(haversineKm(wpById.cuernos.lat, wpById.cuernos.lon, wpById.italiano.lat, wpById.italiano.lon) < 4.7);
  assert.ok(haversineKm(wpById.italiano.lat, wpById.italiano.lon, wpById.paine_grande.lat, wpById.paine_grande.lon) < 7.4);
  assert.ok(haversineKm(wpById.paine_grande.lat, wpById.paine_grande.lon, wpById.refugio_grey.lat, wpById.refugio_grey.lon) < 10.5);
});

test('Offline pace & cutoff calculator flags GO vs TURN BACK correctly for Day 3 and Day 5 cutoffs', () => {
  const day3 = DAYS[2];
  const earlyPlan = computePacePlan({
    day: day3,
    fromIndex: 0,
    startMinutes: parseClockMinutes('07:30'),
    paceKey: 'steady',
    options: { day3Target: 'britanico' },
  });
  assert.equal(earlyPlan.worstStatus, 'go');
  assert.equal(earlyPlan.totalRemainingKm, 23.3);

  const latePlan = computePacePlan({
    day: day3,
    fromIndex: 0,
    startMinutes: parseClockMinutes('11:30'),
    paceKey: 'beginner',
    options: { day3Target: 'britanico' },
  });
  assert.equal(latePlan.worstStatus, 'turnback');

  const day5 = DAYS[4];
  const missedBoat = computePacePlan({
    day: day5,
    fromIndex: 0,
    startMinutes: parseClockMinutes('15:30'),
    paceKey: 'beginner',
    options: { day5Extra: 'direct' },
  });
  assert.equal(missedBoat.worstStatus, 'turnback');
  assert.equal(formatClock(parseClockMinutes('18:25')), '18:25');
});

test('GPS nearest-waypoint locator identifies inside-park camps vs outside-park Puerto Natales', () => {
  // Near Campamento Italiano
  const inside = findNearestWaypoint(-51.0265, -73.0402, WAYPOINTS);
  assert.equal(inside.insidePark, true);
  assert.equal(inside.nearest.id, 'italiano');
  assert.ok(inside.distanceMeters < 100);

  // Puerto Natales town (~65 km south)
  const natales = findNearestWaypoint(-51.7299, -72.5060, WAYPOINTS);
  assert.equal(natales.insidePark, false);
  assert.ok(natales.distanceKm > 50);
});

test('SVG map, proportional elevation, and weather confidence ribbon render valid SVG markup', () => {
  const p = projectLatLonToSvg(-51.02385, -72.98537, MAP_BOUNDS, 680, 350, 30);
  assert.ok(p.x > 30 && p.x < 650 && p.y > 30 && p.y < 320);

  const mapSvg = buildVectorTrailMapSvg({
    waypoints: WAYPOINTS,
    lakes: MAP_LAKES,
    peaks: MAP_PEAKS,
    trailLegs: TRAIL_LEGS,
    bounds: MAP_BOUNDS,
    selectedDay: 3,
    options: { day3Target: 'britanico', day5Extra: 'mirador' },
    gpsPos: { lat: -51.0269, lon: -73.0404, accuracy: 12 },
  });
  assert.match(mapSvg, /<svg class="trail-map-svg"/);
  assert.match(mapSvg, /map-gps-pin/);

  const elevSvg = buildProportionalElevationSvg({
    days: DAYS,
    selectedDay: 1,
    options: { day1Mode: 'standard', day3Target: 'britanico', day5Extra: 'mirador' },
  });
  assert.match(elevSvg, /72\.4 km total/);

  const wxHtml = buildConfidenceRibbonHtml(4, DAYS[3].weather.hourly, 2);
  assert.match(wxHtml, /hs-band/);
  assert.match(wxHtml, /hs-rain/);
  assert.match(wxHtml, /tone-gale/);
});
