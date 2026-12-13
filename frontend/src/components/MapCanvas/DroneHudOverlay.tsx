// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Box, Check, Copy, MapPin, Satellite, X } from 'lucide-react';
import type { CoordinateInput, MapLayerMode } from '../../api/types';
import { haversineMeters } from '../../local/coords';
import { formatDistance } from '../../utils/format';
import { glassHaptics } from '../../utils/glassHaptics';
import { writeClipboardText } from '../../utils/nativeBridge';
import type { MapCameraState } from './FallbackCanvasMap';
import type { EarthDiveTelemetry } from './EarthDiveIntro';

interface DroneHudOverlayProps {
  camera: MapCameraState;
  isMoving: boolean;
  scaleLabel: string;
  mapLayerMode: MapLayerMode;
  theme: 'akari' | 'yoru';
  userWgsCoord?: { lng: number; lat: number } | null;
  diveActive?: boolean;
  diveTelemetry?: EarthDiveTelemetry | null;
  handoffSettling?: boolean;
  is3dBuildings?: boolean;
  onToggle3dView?: () => void;
  onToggleSatellite: () => void;
  onOpenAirspaceReference: () => void;
  onDropPin: (coord: CoordinateInput) => void;
  onNotify: (message: string, tone?: 'info' | 'error') => void;
  onExit: () => void;
}

type DeviceOrientationEventCtor = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

export async function requestFpvGyroPermission(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
    return 'unsupported';
  }
  const ctor = window.DeviceOrientationEvent as DeviceOrientationEventCtor;
  if (typeof ctor.requestPermission === 'function') {
    try {
      const result = await ctor.requestPermission();
      return result === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }
  return 'granted';
}

function getScreenOrientationAngle(): number {
  const angle = window.screen?.orientation?.angle;
  if (typeof angle === 'number' && Number.isFinite(angle)) {
    return ((angle % 360) + 360) % 360;
  }
  const legacy = (window as Window & { orientation?: number }).orientation;
  if (typeof legacy === 'number' && Number.isFinite(legacy)) {
    return ((legacy % 360) + 360) % 360;
  }
  return 0;
}

function mapOrientationToRollPitch(beta: number, gamma: number): { roll: number; pitch: number } {
  const angle = getScreenOrientationAngle();
  if (angle === 90) {
    return { roll: -beta, pitch: gamma };
  }
  if (angle === 270) {
    return { roll: beta, pitch: -gamma };
  }
  if (angle === 180) {
    return { roll: -gamma, pitch: -beta };
  }
  return { roll: gamma, pitch: beta };
}

interface FlightDynamics {
  heading: number;
  speedKmh: number;
  rollDeg: number;
  pitchPx: number;
  amps: number;
}

const COMPASS_LABELS: Record<number, string> = {
  0: 'N',
  45: 'NE',
  90: 'E',
  135: 'SE',
  180: 'S',
  225: 'SW',
  270: 'W',
  315: 'NW',
};

function shortestAngleDelta(from: number, to: number): number {
  let diff = ((to - from + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatAltitudeReadout(altMeters: number): { num: string; unit: string } {
  if (altMeters >= 100_000) {
    return { num: String(Math.round(altMeters / 1000)), unit: 'km' };
  }
  if (altMeters >= 10_000) {
    return { num: (altMeters / 1000).toFixed(1), unit: 'km' };
  }
  return { num: String(Math.round(altMeters)), unit: 'm' };
}

function formatLockingCoord(value: number, lockRatio: number, tickSeed: number): string {
  const fixed = Math.abs(value).toFixed(6);
  if (lockRatio >= 0.96) return fixed;
  const lockedCount = Math.floor(lockRatio * fixed.length);
  let out = '';
  for (let i = 0; i < fixed.length; i++) {
    const ch = fixed[i];
    if (ch === '.' || i < lockedCount) {
      out += ch;
    } else {
      const n = Math.abs(Math.floor(Math.sin(tickSeed * 37.3 + i * 19.7) * 1000)) % 10;
      out += String(n);
    }
  }
  return out;
}

async function copyText(text: string): Promise<boolean> {
  try {
    const ok = await writeClipboardText(text);
    if (ok) return true;
  } catch {
    // fall through to textarea fallback
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function DroneHudOverlay({
  camera,
  isMoving,
  scaleLabel,
  mapLayerMode,
  theme,
  userWgsCoord,
  diveActive = false,
  diveTelemetry = null,
  handoffSettling = false,
  is3dBuildings = false,
  onToggle3dView,
  onToggleSatellite,
  onOpenAirspaceReference,
  onDropPin,
  onNotify,
  onExit,
}: DroneHudOverlayProps) {
  const [coordSystem, setCoordSystem] = useState<'WGS84' | 'GCJ02'>('WGS84');
  const [copied, setCopied] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mahUsed, setMahUsed] = useState(318);
  const [rfStats, setRfStats] = useState({ rssi: -54, bitrate: 50.0, latency: 24 });
  const [dynamics, setDynamics] = useState<FlightDynamics>({
    heading: 0,
    speedKmh: 0,
    rollDeg: 0,
    pitchPx: 0,
    amps: 14.2,
  });
  const [gyroAttitude, setGyroAttitude] = useState<{
    active: boolean;
    rollDeg: number;
    pitchPx: number;
  }>({ active: false, rollDeg: 0, pitchPx: 0 });
  const [gyroPermissionNeeded, setGyroPermissionNeeded] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return false;
    const ctor = window.DeviceOrientationEvent as DeviceOrientationEventCtor;
    return typeof ctor.requestPermission === 'function';
  });

  const prevCamRef = useRef<{ lng: number; lat: number; time: number } | null>(null);
  const dynamicsRef = useRef(dynamics);
  dynamicsRef.current = dynamics;
  const gyroBasePitchRef = useRef<number | null>(null);
  const gyroSmoothRef = useRef<{ roll: number; pitchPx: number } | null>(null);
  const gyroLastRawPitchRef = useRef<number | null>(null);
  const horizonLevelLockRef = useRef<'init' | 'armed' | 'locked'>('init');
  const northSnapLockRef = useRef<'init' | 'armed' | 'locked'>('init');
  const lastMagneticHapticAtRef = useRef(0);
  const autoRotateUntilRef = useRef(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onExit]);

  // Bind real device gyroscope (DeviceOrientationEvent) for artificial horizon
  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;

    const handleOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) return;
      if (!Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) return;
      // Ignore dummy all-zero sensor frames emitted by desktop browsers without a gyroscope.
      if (!gyroSmoothRef.current && event.beta === 0 && event.gamma === 0) return;

      const { roll, pitch } = mapOrientationToRollPitch(event.beta, event.gamma);
      gyroLastRawPitchRef.current = pitch;
      if (gyroBasePitchRef.current === null) {
        gyroBasePitchRef.current = pitch;
      }

      // Counter-rotate by -roll so the horizon line stays level with the real physical horizon.
      const targetRoll = Math.max(-45, Math.min(45, -roll));
      const deltaPitch = pitch - gyroBasePitchRef.current;
      const targetPitchPx = Math.max(-28, Math.min(28, deltaPitch * 0.9));

      const prev = gyroSmoothRef.current;
      const smoothRoll = prev ? prev.roll * 0.72 + targetRoll * 0.28 : targetRoll;
      const smoothPitchPx = prev ? prev.pitchPx * 0.72 + targetPitchPx * 0.28 : targetPitchPx;
      gyroSmoothRef.current = { roll: smoothRoll, pitchPx: smoothPitchPx };

      setGyroPermissionNeeded(false);
      setGyroAttitude({ active: true, rollDeg: smoothRoll, pitchPx: smoothPitchPx });
    };

    const handleOrientationChange = () => {
      gyroBasePitchRef.current = null;
      gyroSmoothRef.current = null;
    };

    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener('orientationchange', handleOrientationChange);
    return () => {
      window.removeEventListener('deviceorientation', handleOrientation);
      window.removeEventListener('orientationchange', handleOrientationChange);
    };
  }, []);

  const handleGyroBadgeTap = useCallback(async () => {
    if (gyroAttitude.active) {
      if (gyroLastRawPitchRef.current !== null) {
        gyroBasePitchRef.current = gyroLastRawPitchRef.current;
        if (gyroSmoothRef.current) {
          gyroSmoothRef.current = { roll: gyroSmoothRef.current.roll, pitchPx: 0 };
        }
        setGyroAttitude((prev) => ({ ...prev, pitchPx: 0 }));
        glassHaptics.snap();
        onNotify('已按当前握持角度校准水平基准', 'info');
      }
      return;
    }
    const status = await requestFpvGyroPermission();
    if (status === 'granted') {
      setGyroPermissionNeeded(false);
      glassHaptics.confirm();
      onNotify('陀螺仪已授权，倾斜手机可联动地平线', 'info');
    } else if (status === 'denied') {
      glassHaptics.reject();
      onNotify('未获取陀螺仪权限，当前使用拖图模拟姿态', 'error');
    }
  }, [gyroAttitude.active, onNotify]);

  // 1Hz realistic FPV link / timer / battery telemetry tick
  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
      setMahUsed((prev) => prev + Math.max(1, Math.round(dynamicsRef.current.amps / 14)));
      setRfStats((prev) => ({
        rssi: Math.max(-61, Math.min(-49, prev.rssi + (Math.random() > 0.5 ? 1 : -1))),
        bitrate: Number((49.2 + Math.random() * 0.8).toFixed(1)),
        latency: 22 + Math.floor(Math.random() * 5),
      }));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Derive realistic FPV ground speed, heading, bank/pitch & throttle draw from live map movement
  useEffect(() => {
    const now = performance.now();
    const prev = prevCamRef.current;
    prevCamRef.current = { lng: camera.wgsLng, lat: camera.wgsLat, time: now };
    if (!prev) return;

    const dt = (now - prev.time) / 1000;
    if (dt <= 0.005 || dt > 0.6) return;

    const dLat = camera.wgsLat - prev.lat;
    const cosLat = Math.cos((camera.wgsLat * Math.PI) / 180);
    const dLng = (camera.wgsLng - prev.lng) * cosLat;
    const distM = haversineMeters({ lng: prev.lng, lat: prev.lat }, { lng: camera.wgsLng, lat: camera.wgsLat });
    if (distM < 0.4) return;

    const zoomScale = Math.max(0.5, Math.pow(2, 14.2 - camera.zoom));
    const rawSpeed = ((distM / dt) * 3.6) / zoomScale;
    const targetSpeed = Math.min(168, Math.max(0, rawSpeed));

    const targetHeading = ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360;
    const normSpeedX = ((dLng * 111_320) / dt / zoomScale) * 0.6;
    const normSpeedY = ((dLat * 111_320) / dt / zoomScale) * 0.6;
    const targetRoll = Math.max(-18, Math.min(18, normSpeedX));
    const targetPitch = Math.max(-14, Math.min(14, -normSpeedY * 0.7));

    setDynamics((cur) => {
      const nextHeading = (cur.heading + shortestAngleDelta(cur.heading, targetHeading) * 0.35 + 360) % 360;
      const nextSpeed = cur.speedKmh * 0.55 + targetSpeed * 0.45;
      const nextRoll = cur.rollDeg * 0.55 + targetRoll * 0.45;
      const nextPitch = cur.pitchPx * 0.55 + targetPitch * 0.45;
      const nextAmps = 14.2 + (nextSpeed / 168) * 52.8;
      return {
        heading: nextHeading,
        speedKmh: nextSpeed,
        rollDeg: nextRoll,
        pitchPx: nextPitch,
        amps: nextAmps,
      };
    });
  }, [camera.wgsLng, camera.wgsLat, camera.zoom]);

  // Smoothly return to hover when map drag stops
  useEffect(() => {
    if (isMoving) return;
    setDynamics((cur) => ({
      ...cur,
      speedKmh: 0,
      rollDeg: 0,
      pitchPx: 0,
      amps: 14.2,
    }));
  }, [isMoving]);

  const isDiving = Boolean(diveActive || diveTelemetry !== null);
  const isMagneticMuted = isDiving || handoffSettling;
  const diveP = diveTelemetry ? diveTelemetry.progress : diveActive ? 0 : 1;

  // Mute programmatic rotation transitions (3D buildings toggle / handoff settle) for True North snap
  useEffect(() => {
    autoRotateUntilRef.current = performance.now() + 750;
  }, [is3dBuildings, isMagneticMuted]);

  const tryClaimMagneticHaptic = (windowMs = 140): boolean => {
    const now = performance.now();
    if (now - lastMagneticHapticAtRef.current < windowMs) return false;
    lastMagneticHapticAtRef.current = now;
    return true;
  };

  // Hysteresis-guarded 0 deg gyro horizon level lock (muted during orbital dive and handoff settle)
  useEffect(() => {
    if (isMagneticMuted || !gyroAttitude.active) {
      horizonLevelLockRef.current = 'init';
      return;
    }
    const absRoll = Math.abs(gyroAttitude.rollDeg);
    const state = horizonLevelLockRef.current;
    if (state === 'init') {
      horizonLevelLockRef.current = absRoll <= 5 ? 'locked' : 'armed';
      return;
    }
    if (state === 'armed' && absRoll <= 1.5) {
      horizonLevelLockRef.current = 'locked';
      if (tryClaimMagneticHaptic()) {
        glassHaptics.selection();
      }
    } else if (state === 'locked' && absRoll >= 5) {
      horizonLevelLockRef.current = 'armed';
    }
  }, [isMagneticMuted, gyroAttitude.active, gyroAttitude.rollDeg]);

  // Hysteresis-guarded 000 deg True North snap when manually rotating the 3D buildings view
  useEffect(() => {
    if (isMagneticMuted || !is3dBuildings || !camera.supports3d) {
      northSnapLockRef.current = 'init';
      return;
    }
    const northDist = Math.abs(shortestAngleDelta(-(camera.rotation ?? 0), 0));
    const state = northSnapLockRef.current;
    if (state === 'init') {
      northSnapLockRef.current = northDist <= 6 ? 'locked' : 'armed';
      return;
    }
    if (state === 'armed' && northDist <= 2) {
      northSnapLockRef.current = 'locked';
      const isProgrammatic = performance.now() < autoRotateUntilRef.current;
      if (!isProgrammatic && isMoving && tryClaimMagneticHaptic()) {
        glassHaptics.snap();
      }
    } else if (state === 'locked' && northDist >= 6) {
      northSnapLockRef.current = 'armed';
    }
  }, [isMagneticMuted, is3dBuildings, camera.supports3d, camera.rotation, isMoving]);

  const activeLng = diveTelemetry
    ? diveTelemetry.targetLng
    : coordSystem === 'WGS84'
      ? camera.wgsLng
      : camera.gcjLng;
  const activeLat = diveTelemetry
    ? diveTelemetry.targetLat
    : coordSystem === 'WGS84'
      ? camera.wgsLat
      : camera.gcjLat;
  const latHem = activeLat >= 0 ? 'N' : 'S';
  const lngHem = activeLng >= 0 ? 'E' : 'W';
  const coordCopyText = `${activeLat.toFixed(6)}, ${activeLng.toFixed(6)}`;

  // Altitude linked to orbital dive during intro, then directly to live map zoom (z14 = 120m ceiling)
  const liveAltMeters = Math.max(5, Math.min(4800, Math.round(120 * Math.pow(2, 14 - camera.zoom))));
  const altMeters = diveTelemetry ? diveTelemetry.altitudeMeters : isDiving ? 28_400_000 : liveAltMeters;
  const altReadout = formatAltitudeReadout(altMeters);

  const speedRounded = diveTelemetry ? diveTelemetry.speedKmh : isDiving ? 0 : Math.round(dynamics.speedKmh);
  const map3dHeading = ((Math.round(-(camera.rotation ?? 0)) % 360) + 360) % 360;
  const headingInt = diveTelemetry
    ? diveTelemetry.headingDeg
    : isDiving
      ? 0
      : camera.supports3d
        ? map3dHeading
        : Math.round(dynamics.heading) % 360;

  // Link & RF stats seamlessly transition from dive boot/interference to live telemetry
  const displayLq = diveTelemetry ? diveTelemetry.linkQuality : isDiving ? 0 : 100;
  const displayRssi = diveTelemetry ? diveTelemetry.rssiDbm : isDiving ? -99 : rfStats.rssi;
  const displaySat = diveTelemetry ? diveTelemetry.satellites : isDiving ? 0 : 18;
  const displayBitrate = diveTelemetry ? diveTelemetry.bitrateMbps : isDiving ? 0 : rfStats.bitrate;
  const displayLatency = diveTelemetry ? diveTelemetry.latencyMs : isDiving ? 0 : rfStats.latency;
  const displayAmps = diveTelemetry
    ? 14.2 + (Math.min(diveTelemetry.speedKmh, 1460) / 1460) * 64.5
    : dynamics.amps;

  // 6S LiPo pack voltage (gentle sag under drag/dive throttle + consumption)
  const sag = Math.max(0, (displayAmps - 14.2) * 0.018);
  const packVoltage = Math.max(21.2, 24.62 - (mahUsed - 318) * 0.0025 - sag);
  const cellVoltage = packVoltage / 6;

  const homeDistance = userWgsCoord
    ? formatDistance(haversineMeters(userWgsCoord, { lng: camera.wgsLng, lat: camera.wgsLat }))
    : null;

  const isDarkBackdrop = isDiving || is3dBuildings || mapLayerMode === 'satellite' || theme === 'yoru';
  const isSatellite = mapLayerMode === 'satellite' && !is3dBuildings;
  const is3dTilted = is3dBuildings || (camera.pitch ?? 0) > 12;
  const isGlitching = Boolean(diveTelemetry && diveTelemetry.glitchIntensity > 0.38);
  const isLowBitrate = isDiving && diveP > 0.25 && displayBitrate < 18;
  const isLowLq = isDiving && diveP > 0.25 && displayLq < 85;

  // Progressive OSD boot visibility gates during orbital dive (never flashes prematurely before frame 1)
  const showTopRec = !isDiving || diveP >= 0.08;
  const showLinkCompass = !isDiving || diveP >= 0.20;
  const showAttitude = !isDiving || diveP >= 0.35;
  const showLower = !isDiving || diveP >= 0.46;
  const showDock = !isDiving || diveP >= 0.90;

  const displayLatStr = diveTelemetry
    ? formatLockingCoord(activeLat, diveTelemetry.gpsLockRatio, diveP * 100)
    : Math.abs(activeLat).toFixed(6);
  const displayLngStr = diveTelemetry
    ? formatLockingCoord(activeLng, diveTelemetry.gpsLockRatio, diveP * 100 + 7)
    : Math.abs(activeLng).toFixed(6);

  const handleCopy = useCallback(async () => {
    const ok = await copyText(coordCopyText);
    if (ok) {
      setCopied(true);
      glassHaptics.confirm();
      onNotify(`已复制 ${coordSystem === 'WGS84' ? 'WGS84' : 'GCJ-02'} 坐标：${coordCopyText}`, 'info');
      window.setTimeout(() => setCopied(false), 1600);
    } else {
      glassHaptics.reject();
      onNotify('复制失败，请手动复制坐标', 'error');
    }
  }, [coordCopyText, coordSystem, onNotify]);

  const handleDropPin = useCallback(() => {
    onExit();
    onDropPin({
      lng: camera.wgsLng,
      lat: camera.wgsLat,
      coordinateSystem: 'WGS84',
    });
  }, [camera.wgsLng, camera.wgsLat, onDropPin, onExit]);

  // Build rolling compass ribbon ticks around current heading (-75° .. +75°, step 15°)
  const baseTick = Math.floor(headingInt / 15) * 15;
  const fracOffset = (headingInt - baseTick) / 15;
  const compassTicks = Array.from({ length: 11 }, (_, idx) => {
    const deg = ((baseTick + (idx - 5) * 15) % 360 + 360) % 360;
    const label = COMPASS_LABELS[deg];
    const xOffset = (idx - 5 - fracOffset) * 24;
    return { key: `${idx}-${deg}`, deg, label, xOffset };
  });

  const horizonRoll = diveTelemetry
    ? diveTelemetry.rollDeg
    : isDiving
      ? 0
      : gyroAttitude.active
        ? gyroAttitude.rollDeg
        : dynamics.rollDeg;
  const horizonPitchPx = diveTelemetry
    ? diveTelemetry.pitchPx
    : isDiving
      ? 0
      : gyroAttitude.active
        ? gyroAttitude.pitchPx
        : dynamics.pitchPx;

  return (
    <motion.div
      className={`fpv-osd-layer ya-mono${isDiving ? ' is-diving' : ''}${isGlitching ? ' is-glitching' : ''}`}
      data-hud-tone={isDarkBackdrop ? 'light' : 'dark'}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      aria-label="FPV 图传取景器"
    >
      {/* Subtle goggle optical vignette + ultra-faint digital transmission scanlines (live mode; dive renders its own in WebGL) */}
      {!isDiving && (
        <>
          <div className="fpv-osd-vignette" aria-hidden="true" />
          <div className="fpv-osd-scanlines" aria-hidden="true" />
        </>
      )}

      {/* Progressive Air-Unit boot & RF link status banner during dive */}
      {diveTelemetry?.bootStatus && (
        <div
          className={`fpv-osd-boot-banner${isLowBitrate ? ' warn' : ''}`}
          aria-hidden="true"
        >
          <span className="fpv-osd-boot-dot" />
          <span>{diveTelemetry.bootStatus}</span>
        </div>
      )}

      {/* Top row: REC timer + Quick mode/exit buttons (exit always available for instant abort) */}
      <div className="fpv-osd-topbar">
        <div className={`fpv-osd-rec fpv-boot-slot${showTopRec ? ' on' : ''}`}>
          <span className="fpv-osd-rec-dot" aria-hidden="true" />
          <span>REC {formatTimer(elapsedSec)}</span>
          <span className="fpv-osd-dim">4K/60</span>
        </div>

        <div className="fpv-osd-top-actions">
          {!isDiving && onToggle3dView && (
            <button
              type="button"
              className={`fpv-osd-chip ${is3dBuildings ? 'active' : ''}`}
              onClick={() => {
                glassHaptics.selection();
                onToggle3dView();
              }}
              aria-pressed={is3dBuildings}
            >
              <Box size={12} strokeWidth={2} />
              <span>{is3dBuildings ? '3D楼' : '3D'}</span>
            </button>
          )}
          {!isDiving && (
            <button
              type="button"
              className={`fpv-osd-chip ${isSatellite ? 'active' : ''}`}
              onClick={() => {
                glassHaptics.selection();
                onToggleSatellite();
              }}
              aria-pressed={isSatellite}
            >
              <Satellite size={12} strokeWidth={2} />
              <span>{isSatellite ? '卫星' : '标准'}</span>
            </button>
          )}
          <button
            type="button"
            className="fpv-osd-chip exit"
            onClick={onExit}
            aria-label="退出 FPV 图传"
          >
            <X size={12} strokeWidth={2.4} />
            <span>退出</span>
          </button>
        </div>
      </div>

      {/* Top-center live rolling compass heading tape */}
      <div className={`fpv-osd-compass fpv-boot-slot${showLinkCompass ? ' on' : ''}`} aria-hidden="true">
        <div className="fpv-osd-compass-readout">{String(headingInt).padStart(3, '0')}°</div>
        <div className="fpv-osd-compass-tape">
          <span className="fpv-osd-compass-caret">▼</span>
          {compassTicks.map((tick) => (
            <span
              key={tick.key}
              className={`fpv-osd-compass-tick ${tick.label ? 'cardinal' : ''}`}
              style={{ transform: `translateX(${tick.xOffset}px)` }}
            >
              {tick.label ? tick.label : '·'}
            </span>
          ))}
        </div>
      </div>

      {/* Upper telemetry rows: Left = RC / GPS, Right = Digital Video Link */}
      <div className={`fpv-osd-upper-grid fpv-boot-slot${showLinkCompass ? ' on' : ''}`} aria-hidden="true">
        <div className="fpv-osd-col left">
          <div className={`fpv-osd-line${isLowLq ? ' fpv-warn-text' : ''}`}>
            <span className="fpv-osd-k">LQ</span>
            <span>2:{displayLq}</span>
            <span className="fpv-osd-sub">{displayRssi}dBm</span>
          </div>
          <div className="fpv-osd-line">
            <span className="fpv-osd-k">SAT</span>
            <span>{String(displaySat).padStart(2, '0')}</span>
            <span className="fpv-osd-sub">
              {isDiving
                ? 'ORBIT'
                : is3dTilted
                  ? `3D ${Math.round(camera.pitch ?? 0)}°`
                  : `Z${camera.zoom.toFixed(1)}`}
            </span>
          </div>
        </div>

        <div className="fpv-osd-col right">
          <div className={`fpv-osd-line${isLowBitrate ? ' fpv-warn-text' : ''}`}>
            <span>{displayBitrate.toFixed(1)}Mbps</span>
            <span className="fpv-osd-sub">{displayLatency > 0 ? `${displayLatency}ms` : '--ms'}</span>
          </div>
          <div className="fpv-osd-line">
            <span className="fpv-osd-sub">5.8G CH4</span>
            <span>{isDiving ? 'FPV LINK' : scaleLabel}</span>
          </div>
        </div>
      </div>

      {/* Side vertical telemetry ladders (Left = Ground Speed, Right = Altitude) */}
      <div className={`fpv-osd-side left fpv-boot-slot${showAttitude ? ' on' : ''}`} aria-hidden="true">
        <div className="fpv-osd-ladder">
          <span className="fpv-osd-tick" />
          <span className="fpv-osd-tick short" />
          <span className="fpv-osd-tick" />
          <span className="fpv-osd-tick short" />
          <span className="fpv-osd-tick" />
        </div>
        <div className="fpv-osd-box">
          <span className="fpv-osd-box-label">SPD</span>
          <span className="fpv-osd-box-num">{String(speedRounded).padStart(3, '0')}</span>
          <span className="fpv-osd-box-unit">km/h</span>
        </div>
      </div>

      <div className={`fpv-osd-side right fpv-boot-slot${showLinkCompass ? ' on' : ''}`} aria-hidden="true">
        <div className={`fpv-osd-box ${altMeters > 120 ? 'warn' : ''}`}>
          <span className="fpv-osd-box-label">ALT</span>
          <span className="fpv-osd-box-num">{altReadout.num}</span>
          <span className="fpv-osd-box-unit">{altReadout.unit}</span>
        </div>
        <div className="fpv-osd-ladder">
          <span className="fpv-osd-tick" />
          <span className="fpv-osd-tick short" />
          <span className="fpv-osd-tick" />
          <span className="fpv-osd-tick short" />
          <span className="fpv-osd-tick" />
        </div>
      </div>

      {/* Center Betaflight crosshair + live banking artificial horizon (dive / real gyro / drag fallback) */}
      <div className={`fpv-osd-center fpv-boot-slot${showAttitude ? ' on' : ''}`} aria-hidden="true">
        <div
          className={`fpv-osd-horizon ${gyroAttitude.active || isDiving ? 'gyro-live' : ''}`}
          style={{
            transform: `translateY(${horizonPitchPx.toFixed(1)}px) rotate(${horizonRoll.toFixed(1)}deg)`,
          }}
        >
          <span className="fpv-osd-ah-wing left" />
          <span className="fpv-osd-ah-wing right" />
          <span className="fpv-osd-ah-pitch top" />
          <span className="fpv-osd-ah-pitch bottom" />
        </div>
        <svg className="fpv-osd-reticle" width="64" height="64" viewBox="0 0 64 64" fill="none">
          <path
            d="M14 32h11M39 32h11M32 16v9M32 39v9"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M25 32l7 5 7-5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="32" cy="32" r="1.8" fill="currentColor" />
        </svg>
      </div>

      {/* Lower telemetry rows: Left = 6S Battery / Amps / Flight Mode, Right = Live GPS Coordinates */}
      <div className={`fpv-osd-lower-grid fpv-boot-slot${showLower ? ' on' : ''}`}>
        <div className="fpv-osd-col left">
          <div className="fpv-osd-line">
            <span className="fpv-osd-batt-tag">6S</span>
            <span>{packVoltage.toFixed(1)}V</span>
            <span className="fpv-osd-sub">{cellVoltage.toFixed(2)}V</span>
          </div>
          <div className="fpv-osd-line">
            <span>{displayAmps.toFixed(1)}A</span>
            <span className="fpv-osd-sub">{String(mahUsed).padStart(4, '0')}mAh</span>
          </div>
          <div className="fpv-osd-line">
            <span className="fpv-osd-mode">ACRO</span>
            {(gyroAttitude.active || gyroPermissionNeeded) && (
              <button
                type="button"
                className={`fpv-osd-gyro-btn ${gyroAttitude.active ? 'live' : ''}`}
                onClick={() => void handleGyroBadgeTap()}
                title={gyroAttitude.active ? '点击以当前握姿重新校准水平' : '点击授权开启手机陀螺仪地平线'}
              >
                GYRO
              </button>
            )}
            <span className="fpv-osd-craft">HASH BROWN</span>
          </div>
        </div>

        <button
          type="button"
          className="fpv-osd-col right fpv-osd-gps-btn"
          onClick={() => {
            if (!isDiving) {
              glassHaptics.selection();
              setCoordSystem((prev) => (prev === 'WGS84' ? 'GCJ02' : 'WGS84'));
            }
          }}
          title="点击切换 WGS84 / GCJ-02"
        >
          <div className="fpv-osd-line">
            <span>{displayLatStr}</span>
            <span className="fpv-osd-k">{latHem}</span>
          </div>
          <div className="fpv-osd-line">
            <span>{displayLngStr}</span>
            <span className="fpv-osd-k">{lngHem}</span>
          </div>
          <div className="fpv-osd-line">
            <span className="fpv-osd-crs-tag">{isDiving ? 'WGS84' : coordSystem === 'WGS84' ? 'WGS84' : 'GCJ-02'}</span>
            {diveTelemetry ? (
              <span className="fpv-osd-sub">
                {diveTelemetry.gpsLockRatio >= 0.92 ? 'LOCKED' : 'LOCKING'}
              </span>
            ) : isDiving ? (
              <span className="fpv-osd-sub">LOCKING</span>
            ) : homeDistance ? (
              <span className="fpv-osd-sub">H {homeDistance}</span>
            ) : (
              <span className="fpv-osd-sub">ARMED</span>
            )}
          </div>
        </button>
      </div>

      {/* Bottom compact interactive OSD strip (slides in smoothly as signal stabilizes onto live map) */}
      <div className={`fpv-osd-dock-wrap fpv-boot-slot${showDock ? ' on' : ''}`}>
        <motion.div
          className="fpv-osd-dock"
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 14, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 400, damping: 30 }}
        >
          <button
            type="button"
            className="fpv-osd-btn"
            onClick={() => void handleCopy()}
          >
            {copied ? <Check size={13} strokeWidth={2.3} /> : <Copy size={13} strokeWidth={2} />}
            <span>{copied ? '已复制' : '复制坐标'}</span>
          </button>
          <button
            type="button"
            className="fpv-osd-btn"
            onClick={() => {
              glassHaptics.selection();
              onOpenAirspaceReference();
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 9 6 6M15 9l3-3M9 15l-3 3m9-3 3 3" />
              <circle cx="5" cy="5" r="3" />
              <circle cx="19" cy="5" r="3" />
              <circle cx="5" cy="19" r="3" />
              <circle cx="19" cy="19" r="3" />
              <rect x="9" y="8" width="6" height="8" rx="3" />
            </svg>
            <span>空域参考</span>
          </button>
          <button type="button" className="fpv-osd-btn primary" onClick={handleDropPin}>
            <MapPin size={13} strokeWidth={2.1} />
            <span>在此落点</span>
          </button>
        </motion.div>
      </div>
    </motion.div>
  );
}
