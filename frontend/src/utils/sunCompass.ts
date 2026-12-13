// SPDX-License-Identifier: AGPL-3.0-only
/**
 * CocoDot Sun Compass — 100% offline, zero-dependency pure-math NOAA / SunCalc astronomy engine.
 *
 * Conventions:
 * - Coordinates are strictly WGS-84 `(wgsLat, wgsLng)` for calculation and `[wgsLng, wgsLat]` tuples
 *   for GeoJSON-compatible map overlay geometry.
 * - Solar azimuth is clockwise from true North: 0° = North, 90° = East, 180° = South, 270° = West.
 * - Solar altitude is in degrees `[-90, 90]` with atmospheric refraction applied.
 */

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const UNIX_EPOCH_JD = 2_440_587.5;
const J2000_JD = 2_451_545.0;
const EARTH_MEAN_RADIUS_METERS = 6_371_008.8;

/** Standard NOAA geometric horizon depression for sunrise / sunset (refraction + solar semi-diameter). */
const SUNRISE_ALTITUDE_DEG = -0.833;
/** Civil twilight depression (blue hour boundary). */
const CIVIL_TWILIGHT_ALTITUDE_DEG = -6.0;
/** Golden hour upper altitude boundary. */
const GOLDEN_HOUR_ALTITUDE_DEG = 6.0;
/** Threshold above which overhead sunlight is classified as harsh midday light. */
const HARSH_MIDDAY_ALTITUDE_DEG = 45.0;

export type SunLightPhase =
  | 'night'
  | 'blue_hour'
  | 'golden_hour'
  | 'soft_side_light'
  | 'harsh_midday';

export const SUN_PHASE_LABELS: Record<SunLightPhase, string> = {
  night: '夜间',
  blue_hour: '蓝调时刻',
  golden_hour: '黄金时刻',
  soft_side_light: '柔和侧光',
  harsh_midday: '正午强光',
};

export type PolarState = 'normal' | 'polar_day' | 'polar_night';

export type Wgs84LngLatTuple = [number, number];

export interface SunPosition {
  /** Apparent solar altitude in degrees `[-90, 90]` (includes atmospheric refraction). */
  altitudeDeg: number;
  /** Geometric (unrefracted) solar altitude in degrees `[-90, 90]`. */
  geometricAltitudeDeg: number;
  /** Solar azimuth clockwise from true North `[0, 360)`: 0°=N, 90°=E, 180°=S, 270°=W. */
  azimuthDeg: number;
  /** True when the sun is at or above the sunrise/sunset horizon threshold (`-0.833°` geometric). */
  isDaylight: boolean;
  /** Photography lighting phase key. */
  phase: SunLightPhase;
  /** Localized Chinese lighting phase label. */
  phaseLabel: string;
}

export interface SunTimeWindow {
  start: Date | null;
  end: Date | null;
}

export interface SunTimes {
  /** Civil dawn (geometric altitude `-6°`, rising). */
  civilDawn: Date | null;
  /** Sunrise (geometric altitude `-0.833°`, rising). */
  sunrise: Date | null;
  /** End of morning golden hour (geometric altitude `+6°`, rising). */
  morningGoldenHourEnd: Date | null;
  /** Solar noon (highest sun culmination of the solar day). */
  solarNoon: Date;
  /** Start of evening golden hour (geometric altitude `+6°`, setting). */
  eveningGoldenHourStart: Date | null;
  /** Sunset (geometric altitude `-0.833°`, setting). */
  sunset: Date | null;
  /** Civil dusk (geometric altitude `-6°`, setting). */
  civilDusk: Date | null;

  /** Morning blue hour (`civilDawn -> sunrise`). */
  morningBlueHour: SunTimeWindow;
  /** Morning golden hour (`sunrise -> morningGoldenHourEnd`). */
  morningGoldenHour: SunTimeWindow;
  /** Evening golden hour (`eveningGoldenHourStart -> sunset`). */
  eveningGoldenHour: SunTimeWindow;
  /** Evening blue hour (`sunset -> civilDusk`). */
  eveningBlueHour: SunTimeWindow;

  /** Highest solar altitude (apparent, deg) at solar noon. */
  solarNoonAltitudeDeg: number;
  /** Solar azimuth (deg) at solar noon. */
  solarNoonAzimuthDeg: number;
  /** Azimuth (deg) at sunrise, or null if the sun does not cross the horizon. */
  sunriseAzimuthDeg: number | null;
  /** Azimuth (deg) at sunset, or null if the sun does not cross the horizon. */
  sunsetAzimuthDeg: number | null;
  /** Total daylight duration in minutes (1440 in polar day, 0 in polar night). */
  daylightMinutes: number;
  /** Indicates normal day/night cycle vs polar day / polar night. */
  polarState: PolarState;
}

export interface SunPathSample {
  time: Date;
  altitudeDeg: number;
  azimuthDeg: number;
  isDaylight: boolean;
  phase: SunLightPhase;
  phaseLabel: string;
}

export interface SunOverlayParams {
  wgsLng: number;
  wgsLat: number;
  currentAzimuthDeg: number;
  currentAltitudeDeg?: number;
  sunriseAzimuthDeg: number | null;
  sunsetAzimuthDeg: number | null;
  solarNoonAzimuthDeg?: number | null;
  /** Reference ray radius in meters (default: 350m). */
  radiusMeters?: number;
  /** Number of segments used to approximate the sunrise-to-sunset sector arc (default: 36). */
  sectorSegments?: number;
}

export interface SunOverlayGeometry {
  center: Wgs84LngLatTuple;
  radiusMeters: number;
  /** Incident sunlight ray from the target point toward the current sun azimuth. */
  sunRay: [Wgs84LngLatTuple, Wgs84LngLatTuple];
  /** Cast shadow extension ray opposite to the current sun azimuth. */
  shadowRay: [Wgs84LngLatTuple, Wgs84LngLatTuple];
  /** Cast shadow azimuth in degrees `[0, 360)`. */
  shadowAzimuthDeg: number;
  /** Sunrise bearing ray, or null when there is no sunrise. */
  sunriseRay: [Wgs84LngLatTuple, Wgs84LngLatTuple] | null;
  /** Sunset bearing ray, or null when there is no sunset. */
  sunsetRay: [Wgs84LngLatTuple, Wgs84LngLatTuple] | null;
  /** Closed WGS-84 polygon ring `[center, ...arc, center]` covering the daytime azimuth sector. */
  daylightSector: Wgs84LngLatTuple[] | null;
  /** Open WGS-84 polyline tracing the outer sunrise-to-sunset compass arc. */
  daylightArc: Wgs84LngLatTuple[] | null;
}

export interface SunCompassOptions {
  /** Sampling interval in minutes for the daylight arc (clamped to 5..60, default 20). */
  stepMinutes?: number;
  /** Reference ray radius in meters for the map overlay (default 350). */
  radiusMeters?: number;
  /** Optional explicit civil timezone offset in minutes from UTC for choosing the calendar day. */
  utcOffsetMinutes?: number;
}

export interface SunCompassSnapshot {
  date: Date;
  position: SunPosition;
  times: SunTimes;
  path: SunPathSample[];
  overlay: SunOverlayGeometry;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeDegrees360(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const mod = ((deg % 360) + 360) % 360;
  return mod === 360 ? 0 : mod;
}

function normalizeLongitude(lng: number): number {
  if (!Number.isFinite(lng)) return 0;
  if (lng >= -180 && lng <= 180) return lng === 0 ? 0 : lng;
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

function sanitizeLatLng(wgsLat: number, wgsLng: number): { lat: number; lng: number } {
  return {
    lat: clamp(wgsLat, -90, 90),
    lng: normalizeLongitude(wgsLng),
  };
}

function toTimestampMs(date: Date): number {
  const ms = date instanceof Date ? date.getTime() : Number.NaN;
  return Number.isFinite(ms) ? ms : 0;
}

interface SolarEphemeris {
  declinationRad: number;
  equationOfTimeMin: number;
}

/**
 * NOAA Solar Ephemeris at an exact UTC epoch millisecond timestamp.
 */
function computeSolarEphemeris(timestampMs: number): SolarEphemeris {
  const jd = timestampMs / MS_PER_DAY + UNIX_EPOCH_JD;
  const t = (jd - J2000_JD) / 36525.0;

  const meanLongDeg = normalizeDegrees360(280.46646 + t * (36000.76983 + 0.0003032 * t));
  const meanAnomDeg = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const meanAnomRad = meanAnomDeg * DEG_TO_RAD;
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);

  const eqOfCenterDeg =
    Math.sin(meanAnomRad) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * meanAnomRad) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * meanAnomRad) * 0.000289;

  const trueLongDeg = meanLongDeg + eqOfCenterDeg;
  const omegaRad = (125.04 - 1934.136 * t) * DEG_TO_RAD;
  const apparentLongRad = (trueLongDeg - 0.00569 - 0.00478 * Math.sin(omegaRad)) * DEG_TO_RAD;

  const meanObliqDeg =
    23.0 + (26.0 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60.0) / 60.0;
  const obliqCorrRad = (meanObliqDeg + 0.00256 * Math.cos(omegaRad)) * DEG_TO_RAD;

  const sinDecl = clamp(Math.sin(obliqCorrRad) * Math.sin(apparentLongRad), -1, 1);
  const declinationRad = Math.asin(sinDecl);

  const tanHalfObliq = Math.tan(obliqCorrRad / 2);
  const y = tanHalfObliq * tanHalfObliq;
  const meanLongRad = meanLongDeg * DEG_TO_RAD;

  const eqTimeRad =
    y * Math.sin(2 * meanLongRad) -
    2 * eccentricity * Math.sin(meanAnomRad) +
    4 * eccentricity * y * Math.sin(meanAnomRad) * Math.cos(2 * meanLongRad) -
    0.5 * y * y * Math.sin(4 * meanLongRad) -
    1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomRad);

  return {
    declinationRad,
    equationOfTimeMin: 4 * eqTimeRad * RAD_TO_DEG,
  };
}

/**
 * NOAA atmospheric refraction correction in degrees given geometric solar elevation.
 */
function atmosphericRefractionDeg(geometricAltitudeDeg: number): number {
  if (geometricAltitudeDeg > 85.0 || geometricAltitudeDeg < -89.5) {
    return 0;
  }
  const tanAlt = Math.tan(geometricAltitudeDeg * DEG_TO_RAD);
  if (Math.abs(tanAlt) < 1e-12) {
    return 1735.0 / 3600.0;
  }
  let arcsec: number;
  if (geometricAltitudeDeg > 5.0) {
    arcsec =
      58.1 / tanAlt -
      0.07 / (tanAlt * tanAlt * tanAlt) +
      0.000086 / (tanAlt * tanAlt * tanAlt * tanAlt * tanAlt);
  } else if (geometricAltitudeDeg > -0.575) {
    arcsec =
      1735.0 +
      geometricAltitudeDeg *
        (-518.2 +
          geometricAltitudeDeg *
            (103.4 + geometricAltitudeDeg * (-12.79 + geometricAltitudeDeg * 0.711)));
  } else {
    arcsec = -20.774 / tanAlt;
  }
  return arcsec / 3600.0;
}

export function classifySunLightPhase(geometricAltitudeDeg: number): SunLightPhase {
  if (geometricAltitudeDeg < CIVIL_TWILIGHT_ALTITUDE_DEG) {
    return 'night';
  }
  if (geometricAltitudeDeg < SUNRISE_ALTITUDE_DEG) {
    return 'blue_hour';
  }
  if (geometricAltitudeDeg <= GOLDEN_HOUR_ALTITUDE_DEG) {
    return 'golden_hour';
  }
  if (geometricAltitudeDeg < HARSH_MIDDAY_ALTITUDE_DEG) {
    return 'soft_side_light';
  }
  return 'harsh_midday';
}

/**
 * Calculate the solar position (altitude, clockwise-from-North azimuth, daylight flag, lighting phase)
 * for any WGS-84 coordinate and timestamp.
 */
export function getSunPosition(wgsLat: number, wgsLng: number, date: Date): SunPosition {
  const { lat, lng } = sanitizeLatLng(wgsLat, wgsLng);
  const ms = toTimestampMs(date);
  const { declinationRad, equationOfTimeMin } = computeSolarEphemeris(ms);

  const utcMinutes = ((((ms % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY) / MS_PER_MINUTE);
  const trueSolarTimeMin = (((utcMinutes + equationOfTimeMin + 4 * lng) % 1440) + 1440) % 1440;
  const hourAngleRad = (trueSolarTimeMin / 4 - 180) * DEG_TO_RAD;
  const latRad = lat * DEG_TO_RAD;

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinDec = Math.sin(declinationRad);
  const cosDec = Math.cos(declinationRad);
  const cosHa = Math.cos(hourAngleRad);
  const sinHa = Math.sin(hourAngleRad);

  const sinAlt = clamp(sinLat * sinDec + cosLat * cosDec * cosHa, -1, 1);
  const geometricAltitudeDeg = Math.asin(sinAlt) * RAD_TO_DEG;
  const altitudeDeg = clamp(
    geometricAltitudeDeg + atmosphericRefractionDeg(geometricAltitudeDeg),
    -90,
    90,
  );

  // Singularity-free horizontal vector projection (safe at exact poles and subsolar zenith).
  const east = -cosDec * sinHa;
  const north = cosLat * sinDec - sinLat * cosDec * cosHa;
  const azimuthDeg = normalizeDegrees360(Math.atan2(east, north) * RAD_TO_DEG);

  const phase = classifySunLightPhase(geometricAltitudeDeg);
  return {
    altitudeDeg,
    geometricAltitudeDeg,
    azimuthDeg,
    isDaylight: geometricAltitudeDeg >= SUNRISE_ALTITUDE_DEG,
    phase,
    phaseLabel: SUN_PHASE_LABELS[phase],
  };
}

function wrappedMinuteDelta(targetUtcMin: number, currentTimestampMs: number): number {
  const currentUtcMin =
    ((((currentTimestampMs % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY) / MS_PER_MINUTE);
  const normTarget = ((targetUtcMin % 1440) + 1440) % 1440;
  let diff = normTarget - currentUtcMin;
  if (diff > 720) diff -= 1440;
  if (diff < -720) diff += 1440;
  return diff;
}

function solveSolarNoonMs(wgsLng: number, referenceMs: number, utcOffsetMinutes?: number): number {
  const offsetMin =
    typeof utcOffsetMinutes === 'number' && Number.isFinite(utcOffsetMinutes)
      ? utcOffsetMinutes
      : wgsLng * 4;
  const localMs = referenceMs + offsetMin * MS_PER_MINUTE;
  const localDayIndex = Math.floor(localMs / MS_PER_DAY);
  // Start from local mean solar noon of the target day.
  let noonMs = (localDayIndex + 0.5) * MS_PER_DAY - wgsLng * 4 * MS_PER_MINUTE;

  for (let i = 0; i < 3; i += 1) {
    const { equationOfTimeMin } = computeSolarEphemeris(noonMs);
    const targetUtcMin = 720 - 4 * wgsLng - equationOfTimeMin;
    noonMs += wrappedMinuteDelta(targetUtcMin, noonMs) * MS_PER_MINUTE;
  }
  return noonMs;
}

function solveCrossingMs(
  lat: number,
  lng: number,
  solarNoonMs: number,
  targetGeometricAltitudeDeg: number,
  isRising: boolean,
): Date | null {
  const latRad = lat * DEG_TO_RAD;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinTarget = Math.sin(targetGeometricAltitudeDeg * DEG_TO_RAD);

  // At the exact geographic poles, diurnal rotation does not cross constant altitude circles.
  if (Math.abs(cosLat) < 1e-12) {
    return null;
  }

  let estimateMs = solarNoonMs;
  for (let i = 0; i < 3; i += 1) {
    const { declinationRad, equationOfTimeMin } = computeSolarEphemeris(estimateMs);
    const denom = cosLat * Math.cos(declinationRad);
    if (Math.abs(denom) < 1e-12) {
      return null;
    }
    const cosH0 = (sinTarget - sinLat * Math.sin(declinationRad)) / denom;
    if (!Number.isFinite(cosH0) || cosH0 < -1 || cosH0 > 1) {
      return null;
    }
    const hourAngleDeg = Math.acos(cosH0) * RAD_TO_DEG;
    const noonUtcMin = 720 - 4 * lng - equationOfTimeMin;
    const targetUtcMin = noonUtcMin + (isRising ? -4 * hourAngleDeg : 4 * hourAngleDeg);
    if (i === 0) {
      estimateMs = solarNoonMs + (isRising ? -hourAngleDeg : hourAngleDeg) * 4 * MS_PER_MINUTE;
    }
    estimateMs += wrappedMinuteDelta(targetUtcMin, estimateMs) * MS_PER_MINUTE;
  }

  return Number.isFinite(estimateMs) ? new Date(Math.round(estimateMs)) : null;
}

/**
 * Calculate the full daily photography lighting timetable (blue hour, sunrise, golden hour,
 * solar noon, sunset, dusk) with graceful handling of polar day and polar night.
 */
export function getSunTimes(
  wgsLat: number,
  wgsLng: number,
  date: Date,
  options?: { utcOffsetMinutes?: number },
): SunTimes {
  const { lat, lng } = sanitizeLatLng(wgsLat, wgsLng);
  const refMs = toTimestampMs(date);
  const solarNoonMs = solveSolarNoonMs(lng, refMs, options?.utcOffsetMinutes);
  const solarNoon = new Date(Math.round(solarNoonMs));
  const noonPos = getSunPosition(lat, lng, solarNoon);

  const civilDawn = solveCrossingMs(lat, lng, solarNoonMs, CIVIL_TWILIGHT_ALTITUDE_DEG, true);
  const sunrise = solveCrossingMs(lat, lng, solarNoonMs, SUNRISE_ALTITUDE_DEG, true);
  const morningGoldenHourEnd = solveCrossingMs(
    lat,
    lng,
    solarNoonMs,
    GOLDEN_HOUR_ALTITUDE_DEG,
    true,
  );
  const eveningGoldenHourStart = solveCrossingMs(
    lat,
    lng,
    solarNoonMs,
    GOLDEN_HOUR_ALTITUDE_DEG,
    false,
  );
  const sunset = solveCrossingMs(lat, lng, solarNoonMs, SUNRISE_ALTITUDE_DEG, false);
  const civilDusk = solveCrossingMs(lat, lng, solarNoonMs, CIVIL_TWILIGHT_ALTITUDE_DEG, false);

  let polarState: PolarState = 'normal';
  let daylightMinutes: number;
  if (sunrise && sunset) {
    daylightMinutes = Math.max(0, (sunset.getTime() - sunrise.getTime()) / MS_PER_MINUTE);
  } else if (noonPos.geometricAltitudeDeg >= SUNRISE_ALTITUDE_DEG) {
    polarState = 'polar_day';
    daylightMinutes = 1440;
  } else {
    polarState = 'polar_night';
    daylightMinutes = 0;
  }

  const sunriseAzimuthDeg = sunrise ? getSunPosition(lat, lng, sunrise).azimuthDeg : null;
  const sunsetAzimuthDeg = sunset ? getSunPosition(lat, lng, sunset).azimuthDeg : null;

  return {
    civilDawn,
    sunrise,
    morningGoldenHourEnd,
    solarNoon,
    eveningGoldenHourStart,
    sunset,
    civilDusk,
    morningBlueHour: { start: civilDawn, end: sunrise },
    morningGoldenHour: { start: sunrise, end: morningGoldenHourEnd },
    eveningGoldenHour: { start: eveningGoldenHourStart, end: sunset },
    eveningBlueHour: { start: sunset, end: civilDusk },
    solarNoonAltitudeDeg: noonPos.altitudeDeg,
    solarNoonAzimuthDeg: noonPos.azimuthDeg,
    sunriseAzimuthDeg,
    sunsetAzimuthDeg,
    daylightMinutes,
    polarState,
  };
}

/**
 * Sample the sun's trajectory from sunrise to sunset at `stepMinutes` intervals (default 20 min)
 * for drawing compass arcs and elevation curves.
 * In polar day, samples a full 24h cycle centered on solar noon; in polar night, returns `[]`.
 */
export function sampleSunPath(
  wgsLat: number,
  wgsLng: number,
  date: Date,
  stepMinutes = 20,
  options?: { utcOffsetMinutes?: number },
): SunPathSample[] {
  const { lat, lng } = sanitizeLatLng(wgsLat, wgsLng);
  const clampedStep = clamp(Math.round(stepMinutes), 5, 60);
  const stepMs = clampedStep * MS_PER_MINUTE;
  const times = getSunTimes(lat, lng, date, options);

  if (times.polarState === 'polar_night') {
    return [];
  }

  let startMs: number;
  let endMs: number;
  if (times.sunrise && times.sunset) {
    startMs = times.sunrise.getTime();
    endMs = times.sunset.getTime();
  } else {
    // Polar day: sample full 24h cycle around solar noon.
    startMs = times.solarNoon.getTime() - MS_PER_DAY / 2;
    endMs = times.solarNoon.getTime() + MS_PER_DAY / 2;
  }

  const timestamps: number[] = [];
  for (let t = startMs; t <= endMs; t += stepMs) {
    timestamps.push(t);
  }
  const noonMs = times.solarNoon.getTime();
  if (noonMs > startMs && noonMs < endMs) {
    timestamps.push(noonMs);
  }
  timestamps.push(endMs);
  timestamps.sort((a, b) => a - b);

  // Deduplicate timestamps within 30 seconds while preserving exact start, noon, and end.
  const deduped: number[] = [];
  for (const t of timestamps) {
    if (deduped.length === 0 || t - deduped[deduped.length - 1] >= 30_000) {
      deduped.push(t);
    } else if (t === endMs) {
      deduped[deduped.length - 1] = endMs;
    }
  }

  return deduped.map((ms) => {
    const sampleDate = new Date(ms);
    const pos = getSunPosition(lat, lng, sampleDate);
    return {
      time: sampleDate,
      altitudeDeg: pos.altitudeDeg,
      azimuthDeg: pos.azimuthDeg,
      isDaylight: pos.isDaylight,
      phase: pos.phase,
      phaseLabel: pos.phaseLabel,
    };
  });
}

/**
 * Compute a destination WGS-84 `[lng, lat]` point given an origin, initial bearing (deg clockwise
 * from North), and surface distance in meters on a spherical Earth model.
 */
export function destinationPointWgs84(
  origin: Wgs84LngLatTuple,
  bearingDeg: number,
  distanceMeters: number,
): Wgs84LngLatTuple {
  const { lat, lng } = sanitizeLatLng(origin[1], origin[0]);
  const safeDistance = Number.isFinite(distanceMeters) && distanceMeters > 0 ? distanceMeters : 0;
  if (safeDistance === 0) {
    return [lng, lat];
  }

  const angularDist = safeDistance / EARTH_MEAN_RADIUS_METERS;
  const bearingRad = normalizeDegrees360(bearingDeg) * DEG_TO_RAD;
  const lat1 = lat * DEG_TO_RAD;
  const lng1 = lng * DEG_TO_RAD;

  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinDist = Math.sin(angularDist);
  const cosDist = Math.cos(angularDist);

  const sinLat2 = clamp(sinLat1 * cosDist + cosLat1 * sinDist * Math.cos(bearingRad), -1, 1);
  const lat2 = Math.asin(sinLat2);
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearingRad) * sinDist * cosLat1,
      cosDist - sinLat1 * sinLat2,
    );

  return [normalizeLongitude(lng2 * RAD_TO_DEG), clamp(lat2 * RAD_TO_DEG, -90, 90)];
}

/**
 * Determine the signed angular sweep (in degrees) from `sunriseAz` to `sunsetAz`
 * passing through `solarNoonAz` when provided (handles Northern, Southern, and Tropical skies).
 */
function resolveDaylightSweepDeg(
  sunriseAz: number,
  sunsetAz: number,
  solarNoonAz: number | null | undefined,
): number {
  const cwTotal = normalizeDegrees360(sunsetAz - sunriseAz);
  if (typeof solarNoonAz !== 'number' || !Number.isFinite(solarNoonAz)) {
    return cwTotal;
  }
  const cwToNoon = normalizeDegrees360(solarNoonAz - sunriseAz);
  // If noon lies along the clockwise arc from sunrise to sunset, sweep clockwise (+);
  // otherwise sweep counter-clockwise (-) across North (e.g. Southern Hemisphere / tropics).
  if (cwToNoon <= cwTotal) {
    return cwTotal;
  }
  return cwTotal - 360;
}

/**
 * Build WGS-84 map overlay geometry (incident sunlight ray, cast shadow ray, sunrise/sunset rays,
 * and daytime azimuth sector polygon) ready for MapLibre GL and AMap (via GCJ-02 transform).
 */
export function buildSunOverlayGeometry(params: SunOverlayParams): SunOverlayGeometry {
  const { lat, lng } = sanitizeLatLng(params.wgsLat, params.wgsLng);
  const center: Wgs84LngLatTuple = [lng, lat];
  const radiusMeters =
    typeof params.radiusMeters === 'number' &&
    Number.isFinite(params.radiusMeters) &&
    params.radiusMeters > 0
      ? params.radiusMeters
      : 350;
  const segments = clamp(Math.round(params.sectorSegments ?? 36), 6, 120);

  const sunAz = normalizeDegrees360(params.currentAzimuthDeg);
  const shadowAz = normalizeDegrees360(sunAz + 180);

  const sunRay: [Wgs84LngLatTuple, Wgs84LngLatTuple] = [
    center,
    destinationPointWgs84(center, sunAz, radiusMeters),
  ];
  const shadowRay: [Wgs84LngLatTuple, Wgs84LngLatTuple] = [
    center,
    destinationPointWgs84(center, shadowAz, radiusMeters),
  ];

  const hasRise =
    typeof params.sunriseAzimuthDeg === 'number' && Number.isFinite(params.sunriseAzimuthDeg);
  const hasSet =
    typeof params.sunsetAzimuthDeg === 'number' && Number.isFinite(params.sunsetAzimuthDeg);

  const sunriseAz = hasRise ? normalizeDegrees360(params.sunriseAzimuthDeg!) : null;
  const sunsetAz = hasSet ? normalizeDegrees360(params.sunsetAzimuthDeg!) : null;

  const sunriseRay: [Wgs84LngLatTuple, Wgs84LngLatTuple] | null =
    sunriseAz !== null ? [center, destinationPointWgs84(center, sunriseAz, radiusMeters)] : null;
  const sunsetRay: [Wgs84LngLatTuple, Wgs84LngLatTuple] | null =
    sunsetAz !== null ? [center, destinationPointWgs84(center, sunsetAz, radiusMeters)] : null;

  let daylightArc: Wgs84LngLatTuple[] | null = null;
  let daylightSector: Wgs84LngLatTuple[] | null = null;

  if (sunriseAz !== null && sunsetAz !== null) {
    const sweepDeg = resolveDaylightSweepDeg(sunriseAz, sunsetAz, params.solarNoonAzimuthDeg);
    daylightArc = [];
    for (let i = 0; i <= segments; i += 1) {
      const bearing = normalizeDegrees360(sunriseAz + (sweepDeg * i) / segments);
      daylightArc.push(destinationPointWgs84(center, bearing, radiusMeters));
    }
    daylightSector = [center, ...daylightArc, center];
  }

  return {
    center,
    radiusMeters,
    sunRay,
    shadowRay,
    shadowAzimuthDeg: shadowAz,
    sunriseRay,
    sunsetRay,
    daylightSector,
    daylightArc,
  };
}

/**
 * One-shot helper combining current solar position, full-day timetable, daylight arc samples,
 * and WGS-84 map overlay geometry for a target coordinate and instant.
 */
export function computeSunCompass(
  wgsLat: number,
  wgsLng: number,
  date: Date,
  options?: SunCompassOptions,
): SunCompassSnapshot {
  const safeDate = new Date(toTimestampMs(date));
  const position = getSunPosition(wgsLat, wgsLng, safeDate);
  const times = getSunTimes(wgsLat, wgsLng, safeDate, {
    utcOffsetMinutes: options?.utcOffsetMinutes,
  });
  const path = sampleSunPath(wgsLat, wgsLng, safeDate, options?.stepMinutes ?? 20, {
    utcOffsetMinutes: options?.utcOffsetMinutes,
  });
  const overlay = buildSunOverlayGeometry({
    wgsLng,
    wgsLat,
    currentAzimuthDeg: position.azimuthDeg,
    currentAltitudeDeg: position.altitudeDeg,
    sunriseAzimuthDeg: times.sunriseAzimuthDeg,
    sunsetAzimuthDeg: times.sunsetAzimuthDeg,
    solarNoonAzimuthDeg: times.solarNoonAzimuthDeg,
    radiusMeters: options?.radiusMeters,
  });
  return {
    date: safeDate,
    position,
    times,
    path,
    overlay,
  };
}
