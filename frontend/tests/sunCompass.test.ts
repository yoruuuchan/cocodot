// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { haversineMeters } from '../src/local/coords';
import {
  buildSunOverlayGeometry,
  computeSunCompass,
  destinationPointWgs84,
  getSunPosition,
  getSunTimes,
  sampleSunPath,
} from '../src/utils/sunCompass';

// Chongqing Jiefangbei reference coordinates (WGS-84)
const CQ_LAT = 29.563;
const CQ_LNG = 106.5516;

function minutesFromUtcMidnight(date: Date, utcOffsetMinutes = 480): number {
  const shiftedMs = date.getTime() + utcOffsetMinutes * 60_000;
  const dayMs = ((shiftedMs % 86_400_000) + 86_400_000) % 86_400_000;
  return dayMs / 60_000;
}

describe('sunCompass astronomy engine (INNO-02)', () => {
  it('matches known Chongqing spring equinox, summer solstice, and winter solstice times within ±3 min and noon azimuth within ±1°', () => {
    // Expected Chongqing (29.563°N, 106.5516°E, UTC+8) reference values from NOAA Solar Calculator:
    // Spring equinox 2026-03-20: sunrise ~06:58, solar noon ~13:01 (~60.4°), sunset ~19:05
    const spring = getSunTimes(CQ_LAT, CQ_LNG, new Date('2026-03-20T12:00:00+08:00'));
    expect(spring.polarState).toBe('normal');
    expect(spring.sunrise).not.toBeNull();
    expect(spring.sunset).not.toBeNull();
    expect(Math.abs(minutesFromUtcMidnight(spring.sunrise!) - (6 * 60 + 58))).toBeLessThanOrEqual(3);
    expect(Math.abs(minutesFromUtcMidnight(spring.solarNoon) - (13 * 60 + 1))).toBeLessThanOrEqual(3);
    expect(Math.abs(minutesFromUtcMidnight(spring.sunset!) - (19 * 60 + 5))).toBeLessThanOrEqual(3);
    expect(Math.abs(spring.solarNoonAzimuthDeg - 180)).toBeLessThanOrEqual(1);
    expect(Math.abs(spring.solarNoonAltitudeDeg - 60.4)).toBeLessThanOrEqual(1);
    expect(Math.abs(spring.sunriseAzimuthDeg! - 90)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(spring.sunsetAzimuthDeg! - 270)).toBeLessThanOrEqual(1.5);

    // Summer solstice 2026-06-21: sunrise ~05:54, solar noon ~12:55 (~83.9°), sunset ~19:56
    const summer = getSunTimes(CQ_LAT, CQ_LNG, new Date('2026-06-21T12:00:00+08:00'));
    expect(summer.polarState).toBe('normal');
    expect(Math.abs(minutesFromUtcMidnight(summer.sunrise!) - (5 * 60 + 54))).toBeLessThanOrEqual(3);
    expect(Math.abs(minutesFromUtcMidnight(summer.solarNoon) - (12 * 60 + 55))).toBeLessThanOrEqual(3);
    expect(Math.abs(minutesFromUtcMidnight(summer.sunset!) - (19 * 60 + 56))).toBeLessThanOrEqual(3);
    expect(Math.abs(summer.solarNoonAzimuthDeg - 180)).toBeLessThanOrEqual(1);
    expect(Math.abs(summer.solarNoonAltitudeDeg - 83.9)).toBeLessThanOrEqual(1);
    expect(summer.sunriseAzimuthDeg!).toBeGreaterThan(60);
    expect(summer.sunriseAzimuthDeg!).toBeLessThan(66);
    expect(summer.sunsetAzimuthDeg!).toBeGreaterThan(294);
    expect(summer.sunsetAzimuthDeg!).toBeLessThan(300);

    // Winter solstice 2026-12-21: sunrise ~07:45, solar noon ~12:52 (~37.0°), sunset ~17:59
    const winter = getSunTimes(CQ_LAT, CQ_LNG, new Date('2026-12-21T12:00:00+08:00'));
    expect(winter.polarState).toBe('normal');
    expect(Math.abs(minutesFromUtcMidnight(winter.sunrise!) - (7 * 60 + 45))).toBeLessThanOrEqual(3);
    expect(Math.abs(minutesFromUtcMidnight(winter.solarNoon) - (12 * 60 + 52))).toBeLessThanOrEqual(3);
    expect(Math.abs(minutesFromUtcMidnight(winter.sunset!) - (17 * 60 + 59))).toBeLessThanOrEqual(3);
    expect(Math.abs(winter.solarNoonAzimuthDeg - 180)).toBeLessThanOrEqual(1);
    expect(Math.abs(winter.solarNoonAltitudeDeg - 37.0)).toBeLessThanOrEqual(1);
    expect(winter.sunriseAzimuthDeg!).toBeGreaterThan(114);
    expect(winter.sunriseAzimuthDeg!).toBeLessThan(120);
    expect(winter.sunsetAzimuthDeg!).toBeGreaterThan(240);
    expect(winter.sunsetAzimuthDeg!).toBeLessThan(246);
  });

  it('orders full-day photography windows chronologically and classifies lighting phases accurately', () => {
    const times = getSunTimes(CQ_LAT, CQ_LNG, new Date('2026-06-21T12:00:00+08:00'));

    expect(times.civilDawn!.getTime()).toBeLessThan(times.sunrise!.getTime());
    expect(times.sunrise!.getTime()).toBeLessThan(times.morningGoldenHourEnd!.getTime());
    expect(times.morningGoldenHourEnd!.getTime()).toBeLessThan(times.solarNoon.getTime());
    expect(times.solarNoon.getTime()).toBeLessThan(times.eveningGoldenHourStart!.getTime());
    expect(times.eveningGoldenHourStart!.getTime()).toBeLessThan(times.sunset!.getTime());
    expect(times.sunset!.getTime()).toBeLessThan(times.civilDusk!.getTime());

    // Sample midpoint of each phase
    const midnight = getSunPosition(CQ_LAT, CQ_LNG, new Date('2026-06-21T01:00:00+08:00'));
    expect(midnight.isDaylight).toBe(false);
    expect(midnight.phase).toBe('night');
    expect(midnight.phaseLabel).toBe('夜间');

    const blueMid = new Date((times.civilDawn!.getTime() + times.sunrise!.getTime()) / 2);
    const bluePos = getSunPosition(CQ_LAT, CQ_LNG, blueMid);
    expect(bluePos.isDaylight).toBe(false);
    expect(bluePos.phase).toBe('blue_hour');
    expect(bluePos.phaseLabel).toBe('蓝调时刻');

    const goldenMid = new Date(
      (times.sunrise!.getTime() + times.morningGoldenHourEnd!.getTime()) / 2,
    );
    const goldenPos = getSunPosition(CQ_LAT, CQ_LNG, goldenMid);
    expect(goldenPos.isDaylight).toBe(true);
    expect(goldenPos.phase).toBe('golden_hour');
    expect(goldenPos.phaseLabel).toBe('黄金时刻');

    const morningSide = getSunPosition(CQ_LAT, CQ_LNG, new Date('2026-06-21T08:00:00+08:00'));
    expect(morningSide.isDaylight).toBe(true);
    expect(morningSide.phase).toBe('soft_side_light');
    expect(morningSide.phaseLabel).toBe('柔和侧光');

    const noonPos = getSunPosition(CQ_LAT, CQ_LNG, times.solarNoon);
    expect(noonPos.isDaylight).toBe(true);
    expect(noonPos.phase).toBe('harsh_midday');
    expect(noonPos.phaseLabel).toBe('正午强光');
  });

  it('samples sun path between sunrise and sunset and includes solar noon peak', () => {
    const path = sampleSunPath(CQ_LAT, CQ_LNG, new Date('2026-03-20T12:00:00+08:00'), 20);
    expect(path.length).toBeGreaterThanOrEqual(30);

    // Strictly ascending timestamps, azimuth increasing east -> south -> west in Northern Hemisphere
    for (let i = 1; i < path.length; i += 1) {
      expect(path[i].time.getTime()).toBeGreaterThan(path[i - 1].time.getTime());
      expect(path[i].azimuthDeg).toBeGreaterThanOrEqual(path[i - 1].azimuthDeg - 0.1);
      expect(Number.isFinite(path[i].altitudeDeg)).toBe(true);
    }

    const peakAlt = Math.max(...path.map((p) => p.altitudeDeg));
    expect(peakAlt).toBeGreaterThan(59);
  });

  it('generates accurate WGS-84 sun ray, opposite shadow ray, and properly oriented daylight sector in both hemispheres', () => {
    const radius = 400;
    const northSnap = computeSunCompass(CQ_LAT, CQ_LNG, new Date('2026-06-21T16:30:00+08:00'), {
      radiusMeters: radius,
    });
    const { overlay } = northSnap;

    expect(overlay.center).toEqual([CQ_LNG, CQ_LAT]);
    expect(overlay.shadowAzimuthDeg).toBeCloseTo((northSnap.position.azimuthDeg + 180) % 360, 6);

    const sunRayDist = haversineMeters(
      { lng: overlay.sunRay[0][0], lat: overlay.sunRay[0][1] },
      { lng: overlay.sunRay[1][0], lat: overlay.sunRay[1][1] },
    );
    const shadowRayDist = haversineMeters(
      { lng: overlay.shadowRay[0][0], lat: overlay.shadowRay[0][1] },
      { lng: overlay.shadowRay[1][0], lat: overlay.shadowRay[1][1] },
    );
    expect(Math.abs(sunRayDist - radius)).toBeLessThan(3);
    expect(Math.abs(shadowRayDist - radius)).toBeLessThan(3);

    // Closed sector ring starts and ends at center
    expect(overlay.daylightSector).not.toBeNull();
    expect(overlay.daylightSector![0]).toEqual(overlay.center);
    expect(overlay.daylightSector![overlay.daylightSector!.length - 1]).toEqual(overlay.center);
    // Mid-arc point in Northern Hemisphere lies south of center
    const midArcNorth = overlay.daylightArc![Math.floor(overlay.daylightArc!.length / 2)];
    expect(midArcNorth[1]).toBeLessThan(CQ_LAT);

    // Southern Hemisphere (Sydney) midday sun is due North, so daylight sector should sweep North
    const sydneyLat = -33.8688;
    const sydneyLng = 151.2093;
    const southSnap = computeSunCompass(
      sydneyLat,
      sydneyLng,
      new Date('2026-03-20T12:00:00+11:00'),
      { radiusMeters: 500 },
    );
    expect(southSnap.times.solarNoonAzimuthDeg < 5 || southSnap.times.solarNoonAzimuthDeg > 355).toBe(true);
    const midArcSouth =
      southSnap.overlay.daylightArc![Math.floor(southSnap.overlay.daylightArc!.length / 2)];
    expect(midArcSouth[1]).toBeGreaterThan(sydneyLat);
  });

  it('handles polar day, polar night, exact poles, and antimeridian cleanly without any NaN', () => {
    // Svalbard (78.2232°N, 15.6267°E): midnight sun in June, polar night in December
    const polarDay = computeSunCompass(78.2232, 15.6267, new Date('2026-06-21T12:00:00Z'));
    expect(polarDay.times.polarState).toBe('polar_day');
    expect(polarDay.times.sunrise).toBeNull();
    expect(polarDay.times.sunset).toBeNull();
    expect(polarDay.times.daylightMinutes).toBe(1440);
    expect(polarDay.position.isDaylight).toBe(true);
    expect(polarDay.path.length).toBeGreaterThan(24);
    expect(polarDay.overlay.daylightSector).toBeNull();
    expect(Number.isFinite(polarDay.overlay.sunRay[1][0])).toBe(true);
    expect(Number.isFinite(polarDay.overlay.sunRay[1][1])).toBe(true);

    const polarNight = computeSunCompass(78.2232, 15.6267, new Date('2026-12-21T12:00:00Z'));
    expect(polarNight.times.polarState).toBe('polar_night');
    expect(polarNight.times.sunrise).toBeNull();
    expect(polarNight.times.sunset).toBeNull();
    expect(polarNight.times.daylightMinutes).toBe(0);
    expect(polarNight.position.isDaylight).toBe(false);
    expect(polarNight.path).toEqual([]);

    // Exact geographic poles & antimeridian boundary
    for (const [lat, lng] of [
      [90, 0],
      [-90, 0],
      [89.999, 179.999],
      [-89.999, -179.999],
    ] as const) {
      const snap = computeSunCompass(lat, lng, new Date('2026-06-21T06:00:00Z'));
      expect(Number.isFinite(snap.position.altitudeDeg)).toBe(true);
      expect(Number.isFinite(snap.position.azimuthDeg)).toBe(true);
      expect(Number.isFinite(snap.times.solarNoonAltitudeDeg)).toBe(true);
      expect(Number.isFinite(snap.times.solarNoonAzimuthDeg)).toBe(true);
      expect(Number.isFinite(snap.overlay.sunRay[1][0])).toBe(true);
      expect(Number.isFinite(snap.overlay.sunRay[1][1])).toBe(true);
      expect(Number.isFinite(snap.overlay.shadowRay[1][0])).toBe(true);
      expect(Number.isFinite(snap.overlay.shadowRay[1][1])).toBe(true);
    }

    // Destination point across antimeridian stays wrapped within [-180, 180]
    const wrapped = destinationPointWgs84([179.99, 0], 90, 5000);
    expect(wrapped[0]).toBeLessThan(-179);
    expect(wrapped[0]).toBeGreaterThanOrEqual(-180);

    // Direct buildSunOverlayGeometry tolerates missing sunrise/sunset
    const noSector = buildSunOverlayGeometry({
      wgsLng: 15.6267,
      wgsLat: 78.2232,
      currentAzimuthDeg: 180,
      sunriseAzimuthDeg: null,
      sunsetAzimuthDeg: null,
    });
    expect(noSector.sunriseRay).toBeNull();
    expect(noSector.sunsetRay).toBeNull();
    expect(noSector.daylightSector).toBeNull();
  });
});
