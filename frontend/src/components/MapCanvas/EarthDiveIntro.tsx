// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { fpvHaptics } from '../../utils/glassHaptics';
import {
  ATMO_FRAG,
  ATMO_VERT,
  CLOUD_DECK_FRAG,
  CLOUD_DECK_VERT,
  CLOUDS_FRAG,
  CLOUDS_VERT,
  EARTH_FRAG,
  EARTH_VERT,
  POST_FRAG,
  POST_VERT,
  STARS_FRAG,
  STARS_VERT,
  TARGET_RING_FRAG,
  TARGET_RING_VERT,
} from './earthDiveShaders';

export interface EarthDiveTelemetry {
  progress: number;
  phase: 'orbit' | 'dive' | 'cloud_glitch' | 'handoff';
  altitudeMeters: number;
  speedKmh: number;
  headingDeg: number;
  rollDeg: number;
  pitchPx: number;
  linkQuality: number;
  rssiDbm: number;
  satellites: number;
  bitrateMbps: number;
  latencyMs: number;
  glitchIntensity: number;
  gpsLockRatio: number;
  bootStatus: string | null;
  targetLat: number;
  targetLng: number;
}

interface EarthDiveIntroProps {
  targetWgs: { lng: number; lat: number };
  onTelemetry: (telemetry: EarthDiveTelemetry) => void;
  onHandoffStart: () => void;
  onComplete: () => void;
}

const EARTH_RADIUS = 10.0;
const DIVE_DURATION_MS = 5100;
const HANDOFF_TRIGGER_P = 0.77;
const FINAL_LIVE_ALT_METERS = 8;

const EARTH_TEXTURE_URLS = [
  '/earth/day.webp',
  '/earth/night.webp',
  '/earth/water.webp',
  '/earth/normal.webp',
  '/earth/clouds.webp',
] as const;

let preloaded = false;
const preloadedImages = new Map<string, HTMLImageElement>();

export function preloadEarthDiveAssets(): void {
  if (preloaded || typeof window === 'undefined') return;
  preloaded = true;
  for (const url of EARTH_TEXTURE_URLS) {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        void img.decode().catch(() => {}).finally(() => {
          preloadedImages.set(url, img);
        });
      } else {
        preloadedImages.set(url, img);
      }
    };
    img.src = url;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Convert geographic WGS84 (lat, lng) to unit sphere vector matching Three.js SphereGeometry UVs.
function latLngToUnitVector(latDeg: number, lngDeg: number): THREE.Vector3 {
  const phi = ((90 - latDeg) * Math.PI) / 180;
  const theta = ((lngDeg + 180) * Math.PI) / 180;
  return new THREE.Vector3(
    -Math.sin(phi) * Math.cos(theta),
    Math.cos(phi),
    Math.sin(phi) * Math.sin(theta),
  ).normalize();
}

// Build local East-North-Up (ENU) basis on the sphere surface at unit normal U.
function buildEnuBasis(upNormal: THREE.Vector3): {
  east: THREE.Vector3;
  north: THREE.Vector3;
  up: THREE.Vector3;
} {
  const up = upNormal.clone().normalize();
  const worldUp = Math.abs(up.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const east = new THREE.Vector3().crossVectors(worldUp, up).normalize();
  const north = new THREE.Vector3().crossVectors(up, east).normalize();
  return { east, north, up };
}

// Non-linear cinematic speed ramp:
// 0.00..0.28 iconic orbital hover & lock -> 0.28..0.78 explosive exponential FPV plunge -> 0.78..1.00 pull-out deceleration.
function diveRamp(p: number): number {
  const orbitPart = smoothstep(0.0, 0.34, p) * 0.12;
  const plungeT = clamp((p - 0.22) / 0.64, 0, 1);
  const plungePart = Math.pow(plungeT, 2.45) * 0.80;
  const tailT = smoothstep(0.76, 1.0, p);
  const tailPart = tailT * 0.08;
  return clamp(orbitPart + plungePart + tailPart, 0, 1);
}

// Aspect-aware starting orbital altitude so the ENTIRE Earth globe + blue atmosphere + starry margin fit cleanly
// on both narrow portrait phones (390x844) and widescreen desktops.
function computeOrbitalStartAltitude(aspect: number, startFovDeg: number): number {
  const halfTanY = Math.tan(THREE.MathUtils.degToRad(startFovDeg * 0.5));
  const minHalfTan = Math.min(halfTanY, halfTanY * Math.max(0.36, aspect));
  // Globe occupies ~67% of the narrower screen dimension at p = 0, framing the full orb in deep space
  const distFromCenter = EARTH_RADIUS / (0.67 * minHalfTan);
  return clamp(distFromCenter - EARTH_RADIUS, 22.0, 72.0);
}

function createStarfield(): THREE.Points {
  const count = 3600;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const phases = new Float32Array(count);

  const palette = [
    new THREE.Color('#bfd4ff'),
    new THREE.Color('#e6f0ff'),
    new THREE.Color('#ffffff'),
    new THREE.Color('#ffeed2'),
    new THREE.Color('#ffc994'),
  ];

  let seed = 42197;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < count; i++) {
    const u = rnd();
    const v = rnd();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const radius = 135 + rnd() * 65;

    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi);
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

    const mag = Math.pow(rnd(), 3.0);
    sizes[i] = 0.8 + mag * 2.8;

    const c = palette[Math.floor(rnd() * palette.length)];
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    phases[i] = rnd() * Math.PI * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: STARS_VERT,
    fragmentShader: STARS_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  return new THREE.Points(geometry, material);
}

function makeFallbackTexture(colorHex: string): THREE.DataTexture {
  const c = new THREE.Color(colorHex);
  const data = new Uint8Array([
    Math.round(c.r * 255),
    Math.round(c.g * 255),
    Math.round(c.b * 255),
    255,
  ]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

export function EarthDiveIntro({
  targetWgs,
  onTelemetry,
  onHandoffStart,
  onComplete,
}: EarthDiveIntroProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const targetRef = useRef(targetWgs);
  targetRef.current = targetWgs;
  const callbacksRef = useRef({ onTelemetry, onHandoffStart, onComplete });
  callbacksRef.current = { onTelemetry, onHandoffStart, onComplete };

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
        premultipliedAlpha: false,
      });
    } catch {
      callbacksRef.current.onHandoffStart();
      callbacksRef.current.onComplete();
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const width = Math.max(container.clientWidth, window.innerWidth || 390);
    const height = Math.max(container.clientHeight, window.innerHeight || 844);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x020612, 1);
    renderer.domElement.className = 'earth-dive-canvas';
    container.appendChild(renderer.domElement);

    // Ping-pong off-screen render targets for zero-double-render H.265 codec frame-hold & post-FX
    const rtWidth = Math.max(2, Math.round(width * dpr));
    const rtHeight = Math.max(2, Math.round(height * dpr));
    const rtOpts: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    };
    let rtWrite = new THREE.WebGLRenderTarget(rtWidth, rtHeight, rtOpts);
    let rtPrev = new THREE.WebGLRenderTarget(rtWidth, rtHeight, rtOpts);

    const scene = new THREE.Scene();
    const startFovDeg = 44;
    const camera = new THREE.PerspectiveCamera(startFovDeg, width / height, 0.1, 320);

    const fallbackDay = makeFallbackTexture('#1b4578');
    const fallbackBlack = makeFallbackTexture('#000000');
    const fallbackNormal = makeFallbackTexture('#8080ff');
    const loadedTextures: THREE.Texture[] = [];

    const loader = new THREE.TextureLoader();
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    let dayReady = false;

    const configureTexture = (tex: THREE.Texture, isSrgb: boolean): THREE.Texture => {
      tex.anisotropy = maxAniso;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      if (isSrgb) tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    };

    const loadTex = (
      url: string,
      isSrgb: boolean,
      onReady?: (tex: THREE.Texture) => void,
    ): THREE.Texture => {
      const cached = preloadedImages.get(url);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        const tex = configureTexture(new THREE.Texture(cached), isSrgb);
        loadedTextures.push(tex);
        onReady?.(tex);
        return tex;
      }
      const tex = loader.load(url, (loaded) => {
        if (disposed) {
          loaded.dispose();
          return;
        }
        configureTexture(loaded, isSrgb);
        onReady?.(loaded);
      });
      loadedTextures.push(tex);
      return tex;
    };

    let currentTargetVec = latLngToUnitVector(targetRef.current.lat, targetRef.current.lng);
    const initialEnu = buildEnuBasis(currentTargetVec);
    // Dramatic golden grazing sun from east-northeast so target is crisp & sunlit while western crescent shows golden city lights
    const sunDir = new THREE.Vector3()
      .addScaledVector(initialEnu.up, 0.54)
      .addScaledVector(initialEnu.east, 0.78)
      .addScaledVector(initialEnu.north, 0.31)
      .normalize();

    const earthUniforms = {
      uDayMap: { value: fallbackDay as THREE.Texture },
      uNightMap: { value: fallbackBlack as THREE.Texture },
      uWaterMap: { value: fallbackBlack as THREE.Texture },
      uNormalMap: { value: fallbackNormal as THREE.Texture },
      uCloudsMap: { value: fallbackBlack as THREE.Texture },
      uSunDir: { value: sunDir.clone() },
      uCloudOffset: { value: 0 },
      uCloseDetail: { value: 0 },
      uAtmoDensity: { value: 0 },
    };

    const cloudsUniforms = {
      uCloudsMap: { value: fallbackBlack as THREE.Texture },
      uSunDir: { value: sunDir.clone() },
      uOpacity: { value: 0.88 },
      uDetailBoost: { value: 0 },
    };

    loadTex('/earth/day.webp', true, (t) => {
      earthUniforms.uDayMap.value = t;
      dayReady = true;
    });
    loadTex('/earth/night.webp', true, (t) => {
      earthUniforms.uNightMap.value = t;
    });
    loadTex('/earth/water.webp', false, (t) => {
      earthUniforms.uWaterMap.value = t;
    });
    loadTex('/earth/normal.webp', false, (t) => {
      earthUniforms.uNormalMap.value = t;
    });
    loadTex('/earth/clouds.webp', false, (t) => {
      earthUniforms.uCloudsMap.value = t;
      cloudsUniforms.uCloudsMap.value = t;
    });

    // 1. Deep Starfield
    const stars = createStarfield();
    scene.add(stars);

    // 2. High-detail Earth Sphere
    const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS, 96, 64);
    const earthMat = new THREE.ShaderMaterial({
      vertexShader: EARTH_VERT,
      fragmentShader: EARTH_FRAG,
      uniforms: earthUniforms,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    scene.add(earthMesh);

    // 3. Orbital Cloud Shell
    const cloudsGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.0065, 84, 56);
    const cloudsMat = new THREE.ShaderMaterial({
      vertexShader: CLOUDS_VERT,
      fragmentShader: CLOUDS_FRAG,
      uniforms: cloudsUniforms,
      transparent: true,
      depthWrite: false,
    });
    const cloudsMesh = new THREE.Mesh(cloudsGeo, cloudsMat);
    scene.add(cloudsMesh);

    // 4. Outer Volumetric Rayleigh/Mie Atmosphere Halo
    const atmoGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.048, 72, 48);
    const atmoMat = new THREE.ShaderMaterial({
      vertexShader: ATMO_VERT,
      fragmentShader: ATMO_FRAG,
      uniforms: {
        uSunDir: { value: sunDir.clone() },
        uIntensity: { value: 1.24 },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
    scene.add(atmoMesh);

    // 5. Restrained Precision Geo-Lock Ping on Target Coordinate
    const targetRingGeo = new THREE.PlaneGeometry(1, 1);
    const targetRingMat = new THREE.ShaderMaterial({
      vertexShader: TARGET_RING_VERT,
      fragmentShader: TARGET_RING_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const targetRingMesh = new THREE.Mesh(targetRingGeo, targetRingMat);
    scene.add(targetRingMesh);

    // 6. Sunlit Volumetric Cumulus Rush Sheets (semi-open vortex center so terrain peeks between cloud bursts)
    const cloudDeckConfigs = [
      { alt: 0.28, size: 2.6, seed: 1.7, centerOpen: 0.85 },
      { alt: 0.165, size: 1.55, seed: 4.3, centerOpen: 0.72 },
      { alt: 0.098, size: 0.92, seed: 7.9, centerOpen: 0.60 },
      { alt: 0.056, size: 0.52, seed: 11.4, centerOpen: 0.48 },
      { alt: 0.032, size: 0.30, seed: 15.8, centerOpen: 0.35 },
    ];
    const cloudDeckGeo = new THREE.PlaneGeometry(1, 1);
    const cloudDeckLayers = cloudDeckConfigs.map((cfg) => {
      const mat = new THREE.ShaderMaterial({
        vertexShader: CLOUD_DECK_VERT,
        fragmentShader: CLOUD_DECK_FRAG,
        uniforms: {
          uOpacity: { value: 0 },
          uSeed: { value: cfg.seed },
          uTime: { value: 0 },
          uCenterOpen: { value: cfg.centerOpen },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(cloudDeckGeo, mat);
      mesh.scale.set(cfg.size, cfg.size, 1);
      scene.add(mesh);
      return { cfg, mat, mesh };
    });

    // 7. Full-screen Post-Processing Quad
    const postScene = new THREE.Scene();
    const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const postGeo = new THREE.PlaneGeometry(2, 2);
    const postUniforms = {
      uScene: { value: rtWrite.texture },
      uPrevFrame: { value: rtPrev.texture },
      uTime: { value: 0 },
      uRadialBlur: { value: 0 },
      uChroma: { value: 0 },
      uLensDistort: { value: 0 },
      uBloom: { value: 0.38 },
      uGlitch: { value: 0 },
      uFreezeMix: { value: 0 },
      uCloudVeil: { value: 0 },
      uScanlines: { value: 0 },
      uNoise: { value: 0 },
      uDissolve: { value: 0 },
    };
    const postMat = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: POST_FRAG,
      uniforms: postUniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const postQuad = new THREE.Mesh(postGeo, postMat);
    postScene.add(postQuad);

    const placeSurfaceOrientedObjects = (targetNormal: THREE.Vector3, altUnits: number) => {
      const { east, north, up } = buildEnuBasis(targetNormal);
      const basisMatrix = new THREE.Matrix4().makeBasis(east, north, up);
      const quat = new THREE.Quaternion().setFromRotationMatrix(basisMatrix);

      targetRingMesh.position.copy(up).multiplyScalar(EARTH_RADIUS + 0.02);
      targetRingMesh.quaternion.copy(quat);
      // Ultra-refined small precision reticle (never covers continents)
      const ringScale = clamp(altUnits * 0.048, 0.05, 1.35);
      targetRingMesh.scale.set(ringScale, ringScale, 1);

      for (const layer of cloudDeckLayers) {
        layer.mesh.position.copy(up).multiplyScalar(EARTH_RADIUS + layer.cfg.alt);
        layer.mesh.quaternion.copy(quat);
      }
    };

    const handleResize = () => {
      if (disposed) return;
      const w = Math.max(container.clientWidth, window.innerWidth || 390);
      const h = Math.max(container.clientHeight, window.innerHeight || 844);
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.75);
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const nw = Math.max(2, Math.round(w * nextDpr));
      const nh = Math.max(2, Math.round(h * nextDpr));
      rtWrite.setSize(nw, nh);
      rtPrev.setSize(nw, nh);
      (stars.material as THREE.ShaderMaterial).uniforms.uPixelRatio.value = nextDpr;
    };
    window.addEventListener('resize', handleResize);

    const mountTime = performance.now();
    let diveStartTime: number | null = dayReady ? mountTime : null;
    let handoffFired = false;
    const firedCues = {
      orbitLock: false,
      diveSurge: false,
      cloudGlitch: false,
      handoffLevel: false,
    };
    let frameIndex = 0;
    let lastTelemetryPush = 0;
    let prevAltUnits = computeOrbitalStartAltitude(width / height, startFovDeg);

    const animate = (now: number) => {
      if (disposed) return;

      // Wait briefly (up to 180ms only on cold uncached launch) for NASA day.webp while painting deep space
      if (diveStartTime === null) {
        if (dayReady || now - mountTime > 180) {
          diveStartTime = now;
        } else {
          renderer.setRenderTarget(null);
          renderer.setClearColor(0x020612, 1);
          renderer.clear();
          rafId = window.requestAnimationFrame(animate);
          return;
        }
      }

      const elapsedMs = now - diveStartTime;
      const p = clamp(elapsedMs / DIVE_DURATION_MS, 0, 1);
      const tSec = elapsedMs / 1000;
      frameIndex += 1;

      // Skip expired dive cues on frame stalls or background resume; play at most one fresh cue per frame.
      const diveCues: Array<{
        key: keyof typeof firedCues;
        at: number;
        maxLag: number;
      }> = [
        { key: 'orbitLock', at: 0.14, maxLag: 0.08 },
        { key: 'diveSurge', at: 0.34, maxLag: 0.08 },
        { key: 'cloudGlitch', at: 0.74, maxLag: 0.08 },
        { key: 'handoffLevel', at: 0.87, maxLag: 0.12 },
      ];
      let cueToPlay: keyof typeof firedCues | null = null;
      for (const cue of diveCues) {
        if (!firedCues[cue.key] && p >= cue.at) {
          firedCues[cue.key] = true;
          if (p - cue.at <= cue.maxLag) {
            cueToPlay = cue.key;
          }
        }
      }
      if (cueToPlay) {
        fpvHaptics.play(cueToPlay);
      }

      const desiredVec = latLngToUnitVector(targetRef.current.lat, targetRef.current.lng);
      currentTargetVec.lerp(desiredVec, p < 0.35 ? 0.14 : 0.04).normalize();

      const enu = buildEnuBasis(currentTargetVec);
      sunDir
        .set(0, 0, 0)
        .addScaledVector(enu.up, 0.54)
        .addScaledVector(enu.east, 0.78)
        .addScaledVector(enu.north, 0.31)
        .normalize();
      earthUniforms.uSunDir.value.copy(sunDir);
      cloudsUniforms.uSunDir.value.copy(sunDir);
      atmoMat.uniforms.uSunDir.value.copy(sunDir);

      // Aspect-aware full-globe orbital altitude -> hypersonic exponential plunge -> terminal pull-out
      const ramp = diveRamp(p);
      const hStart = computeOrbitalStartAltitude(camera.aspect, startFovDeg);
      const hEnd = 0.024;
      const altUnits = hStart * Math.pow(hEnd / hStart, ramp);
      const speedUnits = Math.max(0, (prevAltUnits - altUnits) * 60);
      prevAltUnits = altUnits;

      const speedCurve =
        smoothstep(0.22, 0.58, p) * (1.0 - smoothstep(0.76, 0.99, p) * 0.78);

      // Curved orbital slew -> aggressive slanted FPV dive -> dead-vertical nadir meteor plunge straight to street level
      const orbitSweep = 1.0 - smoothstep(0.0, 0.50, p);
      const diveArc = smoothstep(0.18, 0.54, p) * (1.0 - smoothstep(0.66, 0.86, p));
      const pilotCorrection = Math.sin(clamp((p - 0.28) / 0.48, 0, 1) * Math.PI * 1.55) * diveArc;

      const lateralEast = (-0.54 * orbitSweep + 0.14 * pilotCorrection) * altUnits;
      const lateralNorth = (-0.28 * orbitSweep - 0.42 * diveArc) * altUnits;

      const camPos = new THREE.Vector3()
        .copy(enu.up)
        .multiplyScalar(EARTH_RADIUS + altUnits)
        .addScaledVector(enu.east, lateralEast)
        .addScaledVector(enu.north, lateralNorth);

      // Tighten look-at dead-center on user's coordinate for pure nadir vertical plunge into Z18 satellite
      const orbitLead = (1.0 - smoothstep(0.0, 0.62, p)) * 0.05 * altUnits;
      const lookTarget = new THREE.Vector3()
        .copy(enu.up)
        .multiplyScalar(EARTH_RADIUS)
        .addScaledVector(enu.east, -orbitLead * 0.28)
        .addScaledVector(enu.north, orbitLead * 0.45);

      // Skilled FPV pilot bank / roll choreography (majestic orbital cant -> aggressive bank -> crisp S-lineup -> level pull-out)
      const orbitCant = -8.0 * (1.0 - smoothstep(0.0, 0.28, p));
      const bank1 = Math.sin(clamp((p - 0.20) / 0.36, 0, 1) * Math.PI) * 18.5;
      const bank2 = -Math.sin(clamp((p - 0.50) / 0.32, 0, 1) * Math.PI) * 12.5;
      const settleSnap = Math.sin(clamp((p - 0.78) / 0.16, 0, 1) * Math.PI) * 3.0;
      const buffetAmp = smoothstep(0.56, 0.80, p) * (1.0 - smoothstep(0.84, 0.98, p));
      const buffetRoll =
        (Math.sin(tSec * 43.0) * 0.45 + Math.cos(tSec * 71.0) * 0.32) * buffetAmp * 1.8;
      const rollDeg = orbitCant + bank1 + bank2 + settleSnap + buffetRoll;

      // Dynamic wide-angle FOV stretch: 44° cinema orbit -> 84° wide FPV plunge -> 64° pull-out lock
      const fovSurge = smoothstep(0.24, 0.66, p) * (1.0 - smoothstep(0.75, 1.0, p) * 0.50);
      const fov = startFovDeg + fovSurge * 40;

      camera.fov = fov;
      camera.near = clamp(altUnits * 0.05, 0.002, 0.35);
      camera.far = Math.max(280, altUnits * 4.5 + 180);
      camera.updateProjectionMatrix();

      camera.position.copy(camPos);
      const viewDir = new THREE.Vector3().subVectors(lookTarget, camPos).normalize();
      const baseUp = enu.north.clone();
      baseUp.addScaledVector(viewDir, -baseUp.dot(viewDir)).normalize();
      baseUp.applyAxisAngle(viewDir, THREE.MathUtils.degToRad(rollDeg));
      camera.up.copy(baseUp);
      camera.lookAt(lookTarget);

      earthUniforms.uCloudOffset.value = tSec * 0.0020;
      earthUniforms.uCloseDetail.value = smoothstep(0.46, 0.80, p);
      earthUniforms.uAtmoDensity.value = smoothstep(0.58, 0.86, p);
      cloudsMesh.rotation.y = tSec * 0.010;
      cloudsUniforms.uDetailBoost.value = smoothstep(0.38, 0.78, p);
      cloudsUniforms.uOpacity.value = 0.88 * (1.0 - smoothstep(0.80, 0.95, p) * 0.45);
      atmoMat.uniforms.uIntensity.value = 1.24 + smoothstep(0.32, 0.70, p) * 0.42;
      (stars.material as THREE.ShaderMaterial).uniforms.uTime.value = tSec;

      placeSurfaceOrientedObjects(currentTargetVec, altUnits);
      targetRingMat.uniforms.uTime.value = tSec;
      targetRingMat.uniforms.uOpacity.value =
        smoothstep(0.08, 0.16, p) * (1.0 - smoothstep(0.32, 0.46, p)) * 0.88;

      // Volumetric cumulus rush sheets during cloud punch-through (p = 0.60..0.90)
      const deckEnvelope = smoothstep(0.60, 0.76, p) * (1.0 - smoothstep(0.84, 0.96, p));
      for (let i = 0; i < cloudDeckLayers.length; i++) {
        const layer = cloudDeckLayers[i];
        const distToLayer = altUnits - layer.cfg.alt;
        const proximity =
          smoothstep(layer.cfg.alt * 4.2, layer.cfg.alt * 0.42, Math.abs(distToLayer)) *
          smoothstep(-layer.cfg.alt * 0.14, layer.cfg.alt * 0.08, distToLayer);
        layer.mat.uniforms.uTime.value = tSec;
        layer.mat.uniforms.uOpacity.value = clamp(deckEnvelope * proximity * (0.45 + i * 0.09), 0, 0.82);
      }

      // Digital video signal takeover & cloud punch-through RF breakup (peaks cleanly at handoff p = 0.80)
      const rfRamp = smoothstep(0.38, 0.76, p);
      const handoffPeak = Math.exp(-Math.pow((p - 0.805) / 0.085, 2));
      const microBurst =
        p > 0.52 && p < 0.92 && Math.sin(tSec * 31.0) * Math.cos(tSec * 14.3) > 0.76 ? 0.34 : 0;
      const glitchIntensity = clamp(rfRamp * 0.22 + handoffPeak * 0.94 + microBurst * rfRamp, 0, 1);

      // Authentic brief 2-frame H.265 packet-loss stutter during peak RF breakup
      const isDroppedFrame =
        p > 0.71 && p < 0.87 && (frameIndex % 10 === 0 || frameIndex % 10 === 1);

      // Brief bright sunlit cloud punch luminance bloom (never muddy grey!)
      const cloudVeil = Math.exp(-Math.pow((p - 0.80) / 0.055, 2)) * 0.54;

      // Trigger underlying AMap vertical max-zoom plunge (Z13.0 -> Z18.0) right under peak cloud/codec cover
      if (!handoffFired && p >= HANDOFF_TRIGGER_P) {
        handoffFired = true;
        callbacksRef.current.onHandoffStart();
      }

      // Block-wise digital H.265 dissolve reveals the high-velocity zooming satellite cleanly (p = 0.79..0.985)
      const dissolve = smoothstep(0.79, 0.985, p);

      // Render 3D scene into ping-pong off-screen target on non-dropped frames
      if (!isDroppedFrame) {
        // Swap targets so rtPrev always holds the last clean rendered frame for zero-cost H.265 freeze/smear!
        const tmp = rtPrev;
        rtPrev = rtWrite;
        rtWrite = tmp;

        renderer.setRenderTarget(rtWrite);
        renderer.setClearColor(0x020612, 1);
        renderer.clear();
        renderer.render(scene, camera);
      }

      postUniforms.uScene.value = rtWrite.texture;
      postUniforms.uPrevFrame.value = rtPrev.texture;
      postUniforms.uTime.value = tSec;
      postUniforms.uRadialBlur.value = clamp(speedCurve * 0.72 + handoffPeak * 0.38, 0, 1);
      postUniforms.uChroma.value = clamp(speedCurve * 0.58 + glitchIntensity * 1.15, 0, 1.5);
      postUniforms.uLensDistort.value = 0.025 + fovSurge * 0.14;
      postUniforms.uBloom.value = 0.36 + handoffPeak * 0.28;
      postUniforms.uGlitch.value = glitchIntensity;
      postUniforms.uFreezeMix.value = isDroppedFrame ? 0.86 : 0.0;
      postUniforms.uCloudVeil.value = cloudVeil;
      postUniforms.uScanlines.value = smoothstep(0.28, 0.68, p) * 0.85;
      postUniforms.uNoise.value = clamp(smoothstep(0.32, 0.72, p) * 0.35 + glitchIntensity * 0.45, 0, 0.85);
      postUniforms.uDissolve.value = dissolve;

      renderer.setRenderTarget(null);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(postScene, postCamera);

      // Push live progressive telemetry to DroneHudOverlay (~30Hz)
      if (now - lastTelemetryPush >= 32 || p >= 1) {
        lastTelemetryPush = now;
        const altMeters = Math.max(
          FINAL_LIVE_ALT_METERS,
          Math.round(28_400_000 * Math.pow(FINAL_LIVE_ALT_METERS / 28_400_000, ramp)),
        );
        const displaySpeed = Math.round(
          clamp(speedCurve * 1280 + speedUnits * 14, 0, 1460) *
            (1 - smoothstep(0.80, 1.0, p) * 0.94),
        );
        const phase: EarthDiveTelemetry['phase'] =
          p < 0.28 ? 'orbit' : p < 0.68 ? 'dive' : p < 0.82 ? 'cloud_glitch' : 'handoff';

        const linkBase = Math.round(smoothstep(0.14, 0.42, p) * 100);
        const linkDip = Math.round(handoffPeak * 30);
        const linkQuality = clamp(linkBase - linkDip, 0, 100);

        const rssiBase = Math.round(-99 + smoothstep(0.14, 0.48, p) * 45);
        const rssiDbm = Math.round(rssiBase - handoffPeak * 22);

        const satellites = Math.min(18, Math.round(smoothstep(0.16, 0.56, p) * 18));
        const bitrateBase = smoothstep(0.16, 0.46, p) * 49.8;
        const bitrateMbps = Number(
          clamp(bitrateBase - handoffPeak * 39.2, p > 0.18 ? 7.8 : 0, 50.0).toFixed(1),
        );
        const latencyMs =
          p < 0.18 ? 0 : Math.round(23 + (1 - smoothstep(0.18, 0.45, p)) * 36 + handoffPeak * 44);

        // Converge heading smoothly to 000° (North) right as 3D AMap pulls out to rotation = 0°
        const rawHeading = (1 - smoothstep(0.0, 0.88, p)) * 34 - bank1 * 0.55;
        const headingDeg = ((Math.round(rawHeading * (1 - smoothstep(0.82, 0.96, p))) % 360) + 360) % 360;
        const pitchPx = clamp(-speedCurve * 16 + smoothstep(0.76, 0.96, p) * 16, -18, 12);

        let bootStatus: string | null = null;
        if (p >= 0.08 && p < 0.24) bootStatus = 'VIDEO LINK · ACQUIRING';
        else if (p >= 0.24 && p < 0.44) bootStatus = 'GPS ACQUIRING · ORBIT LOCK';
        else if (p >= 0.44 && p < 0.68) bootStatus = 'HOME LOCK · TERMINAL DIVE';
        else if (p >= 0.68 && p < 0.86) bootStatus = 'LOW BITRATE · RF INTERFERENCE';
        else if (p >= 0.86 && p < 0.99) bootStatus = 'SIGNAL LOCK · ACRO READY';

        callbacksRef.current.onTelemetry({
          progress: p,
          phase,
          altitudeMeters: altMeters,
          speedKmh: displaySpeed,
          headingDeg,
          rollDeg,
          pitchPx,
          linkQuality,
          rssiDbm,
          satellites,
          bitrateMbps,
          latencyMs,
          glitchIntensity,
          gpsLockRatio: smoothstep(0.32, 0.72, p),
          bootStatus,
          targetLat: targetRef.current.lat,
          targetLng: targetRef.current.lng,
        });
      }

      if (p < 1) {
        rafId = window.requestAnimationFrame(animate);
      } else {
        callbacksRef.current.onComplete();
      }
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      disposed = true;
      fpvHaptics.cancel();
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      rtWrite.dispose();
      rtPrev.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      cloudsGeo.dispose();
      cloudsMat.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      targetRingGeo.dispose();
      targetRingMat.dispose();
      cloudDeckGeo.dispose();
      for (const layer of cloudDeckLayers) layer.mat.dispose();
      stars.geometry.dispose();
      (stars.material as THREE.Material).dispose();
      postGeo.dispose();
      postMat.dispose();
      fallbackDay.dispose();
      fallbackBlack.dispose();
      fallbackNormal.dispose();
      for (const tex of loadedTextures) tex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={hostRef} className="earth-dive-stage" aria-hidden="true" />;
}
