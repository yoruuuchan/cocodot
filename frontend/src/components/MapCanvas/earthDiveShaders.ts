// SPDX-License-Identifier: AGPL-3.0-only
// Custom GLSL shaders for the orbital Earth-to-3D-FPV dive sequence.

export const EARTH_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const EARTH_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uDayMap;
  uniform sampler2D uNightMap;
  uniform sampler2D uWaterMap;
  uniform sampler2D uNormalMap;
  uniform sampler2D uCloudsMap;
  uniform vec3 uSunDir;
  uniform float uCloudOffset;
  uniform float uCloseDetail;
  uniform float uAtmoDensity;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = p * 2.07 + vec2(13.1, 7.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Textures are decoded to linear space by SRGBColorSpace; grade cleanly in linear light.
    vec3 dayTex = texture2D(uDayMap, vUv).rgb;
    vec3 nightTex = texture2D(uNightMap, vUv).rgb;
    float water = texture2D(uWaterMap, vUv).r;
    vec3 normSample = texture2D(uNormalMap, vUv).rgb * 2.0 - 1.0;

    // Terrain relief normal perturbation along spherical tangent basis
    vec3 upAxis = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(upAxis, N));
    vec3 B = cross(N, T);
    vec3 bumpedN = normalize(N + (T * normSample.x + B * normSample.y) * (0.24 * (1.0 - water)));

    // Crisp multi-frequency procedural micro-terrain variation during close descent
    if (uCloseDetail > 0.01) {
      float m1 = fbm3(vUv * vec2(840.0, 420.0));
      float m2 = noise2(vUv * vec2(2600.0, 1300.0));
      float ridge = abs(m1 - 0.5) * 2.0;
      float micro = ((m1 * 0.55 + m2 * 0.30 + ridge * 0.15) - 0.52) * 0.42 * uCloseDetail * (1.0 - water * 0.72);
      dayTex = clamp(dayTex * (1.0 + micro), 0.0, 1.4);
    }

    // Vibrant cinema satellite grading in linear space (rich sapphire ocean + lush land contrast)
    float luma = dot(dayTex, vec3(0.2126, 0.7152, 0.0722));
    dayTex = mix(vec3(luma), dayTex, 1.24);
    dayTex = mix(dayTex, dayTex * vec3(0.92, 1.02, 1.18), water * 0.55);

    float ndl = dot(bumpedN, L);
    float rawNdl = dot(N, L);
    float terminator = smoothstep(-0.14, 0.24, rawNdl);
    float diffuse = max(ndl, 0.0) * 1.28 + terminator * 0.14;

    // Soft orbital cloud shadows cast onto continents and oceans
    vec2 cloudShadowUv = vec2(fract(vUv.x + uCloudOffset - 0.0020), clamp(vUv.y + 0.0012, 0.0, 1.0));
    float cloudShadow = texture2D(uCloudsMap, cloudShadowUv).a;
    float shadowAtten = 1.0 - cloudShadow * 0.34 * smoothstep(-0.02, 0.32, rawNdl);

    // Ocean sun specular glint
    vec3 H = normalize(L + V);
    float specSharp = pow(max(dot(N, H), 0.0), 56.0);
    float specBroad = pow(max(dot(N, H), 0.0), 14.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
    vec3 oceanSpec =
      vec3(1.0, 0.93, 0.82) * water * (specSharp * 0.95 + specBroad * 0.18) * smoothstep(0.0, 0.28, rawNdl);

    // Crisp golden-amber atmospheric scattering hairline along the solar twilight terminator
    float twilight = exp(-pow((rawNdl - 0.01) * 9.5, 2.0));
    vec3 twilightTint = vec3(1.0, 0.42, 0.14) * twilight * 0.12;
    vec3 dayColor = dayTex * (0.018 + diffuse * 1.15) * shadowAtten + oceanSpec + twilightTint;

    // Warm golden urban night-lights across dark hemisphere
    float nightMask = smoothstep(0.10, -0.22, rawNdl);
    vec3 cityLights = pow(max(nightTex, vec3(0.0)), vec3(0.95)) * vec3(1.25, 0.84, 0.38) * 2.2 * nightMask;

    // Rayleigh atmospheric blue-cyan rim scattering (dazzling on sunlit limb, subtle on dark limb)
    float sunFacing = smoothstep(-0.32, 0.55, rawNdl);
    vec3 atmoRim = mix(vec3(0.12, 0.42, 1.0), vec3(0.38, 0.78, 1.0), fresnel) * fresnel * (0.14 + 0.98 * sunFacing);

    // Subtle deep-sky aerial perspective tint only at close atmospheric plunge (keeps ground contrast crisp)
    vec3 aerialBlue = vec3(0.16, 0.36, 0.68);
    vec3 color = dayColor + cityLights + atmoRim;
    color = mix(color, color * 0.88 + aerialBlue * 0.24, uAtmoDensity * 0.32);

    gl_FragColor = vec4(color, 1.0);
  }
`;

export const CLOUDS_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const CLOUDS_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uCloudsMap;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  uniform float uDetailBoost;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.12);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);

    float cloud = texture2D(uCloudsMap, vUv).a;
    if (uDetailBoost > 0.01) {
      float wisp = noise2(vUv * vec2(380.0, 190.0)) * 0.62 + noise2(vUv * vec2(1100.0, 550.0)) * 0.38;
      cloud = clamp(cloud * (0.72 + wisp * 0.64 * uDetailBoost + (1.0 - uDetailBoost) * 0.28), 0.0, 1.0);
    }

    float ndl = dot(N, L);
    float lit = smoothstep(-0.14, 0.34, ndl);
    float twilight = exp(-pow((ndl + 0.01) * 5.0, 2.0));

    // Bright crisp sunlit linear white clouds with deep cool night shadows
    vec3 cloudColor = mix(vec3(0.02, 0.04, 0.09), vec3(1.18, 1.20, 1.24), lit);
    cloudColor += vec3(1.0, 0.45, 0.16) * twilight * 0.34;

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.6);
    cloudColor += vec3(0.24, 0.62, 1.0) * fresnel * 0.22 * lit;

    float alpha = cloud * uOpacity * (0.12 + 0.88 * smoothstep(-0.32, 0.14, ndl));
    if (alpha < 0.008) discard;
    gl_FragColor = vec4(cloudColor, alpha);
  }
`;

export const ATMO_VERT = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const ATMO_FRAG = /* glsl */ `
  precision highp float;

  uniform vec3 uSunDir;
  uniform float uIntensity;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // BackSide outer shell creates a photographic electric-blue atmospheric halo around Earth's limb
    float rim = clamp(0.66 - dot(-N, V), 0.0, 1.0);
    float glow = pow(rim, 3.0) * 1.85;
    float sunPhase = smoothstep(-0.42, 0.45, dot(N, L));
    float horizonTint = pow(rim, 1.5);

    vec3 deepSapphire = vec3(0.08, 0.36, 1.0);
    vec3 electricCyan = vec3(0.40, 0.82, 1.0);
    vec3 col = mix(deepSapphire, electricCyan, horizonTint) * glow * (0.14 + 0.96 * sunPhase) * uIntensity;

    gl_FragColor = vec4(col, clamp(glow * (0.25 + 0.75 * sunPhase), 0.0, 1.0));
  }
`;

export const STARS_VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = aColor;
    float twinkle = 0.76 + 0.24 * sin(uTime * 1.8 + aPhase);
    vAlpha = twinkle;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (340.0 / max(-mvPos.z, 1.0)), 1.0, 6.5);
    gl_Position = projectionMatrix * mvPos;
  }
`;

export const STARS_FRAG = /* glsl */ `
  precision highp float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 4.8);
    gl_FragColor = vec4(vColor * 1.4, core * vAlpha * 0.95);
  }
`;

// Volumetric backlit cumulus rush layers with a semi-open central punch-through vortex so the lens rips THROUGH clouds
export const CLOUD_DECK_VERT = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const CLOUD_DECK_FRAG = /* glsl */ `
  precision highp float;

  uniform float uOpacity;
  uniform float uSeed;
  uniform float uTime;
  uniform float uCenterOpen;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7) + uSeed);
    p += dot(p, p + 34.45);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.06 + vec2(3.7, 1.9);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 centered = vUv * 2.0 - 1.0;
    float radial = length(centered);
    float outerFade = 1.0 - smoothstep(0.46, 0.98, radial);
    if (outerFade <= 0.001) discard;

    // Keep an organic break near the dive axis so terrain flashes through gaps as cumulus whips past edges
    float tunnelGap = mix(1.0, smoothstep(0.06, 0.44, radial), uCenterOpen);

    vec2 p = vUv * 4.2 + vec2(uTime * 0.14 + uSeed, -uTime * 0.09);
    float n = fbm(p);
    float billow = smoothstep(0.36, 0.78, n);
    float density = billow * outerFade * tunnelGap;

    // High-contrast sunlit cumulus (cool deep-sky underside -> brilliant sunlit white-silver crests)
    vec3 shadowCol = vec3(0.34, 0.50, 0.72);
    vec3 highlightCol = vec3(1.25, 1.28, 1.32);
    vec3 col = mix(shadowCol, highlightCol, smoothstep(0.38, 0.76, n));

    float alpha = density * uOpacity;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

// Ultra-restrained precision orbital geo-ping (thin hairline beacon + micro ticks, never a bulky arcade bullseye)
export const TARGET_RING_VERT = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const TARGET_RING_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float thinRing = exp(-pow((r - 0.56) * 58.0, 2.0));
    float pulseR = fract(uTime * 0.78) * 0.92;
    float pulse = exp(-pow((r - pulseR) * 44.0, 2.0)) * (1.0 - pulseR) * 0.75;
    float pinpoint = exp(-r * r * 360.0);

    float angle = atan(p.y, p.x);
    float crossHair =
      (exp(-pow(abs(p.x) * 48.0, 2.0)) + exp(-pow(abs(p.y) * 48.0, 2.0))) *
      smoothstep(0.22, 0.28, r) * (1.0 - smoothstep(0.48, 0.54, r));
    float cornerBracket =
      smoothstep(0.92, 0.98, abs(sin(angle * 2.0))) * exp(-pow((r - 0.72) * 54.0, 2.0));

    float shape = clamp(thinRing * 0.65 + pulse + pinpoint * 1.1 + crossHair * 0.55 + cornerBracket * 0.65, 0.0, 1.0);
    if (shape < 0.01) discard;
    vec3 col = mix(vec3(0.32, 0.84, 1.0), vec3(1.4, 1.45, 1.5), pinpoint);
    gl_FragColor = vec4(col, shape * uOpacity);
  }
`;

export const POST_VERT = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Full-screen DJI O4 Digital Air-Unit Codec, Optical Speed Blur, Filmic ACES->sRGB & Block-Dissolve Handoff
export const POST_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uScene;
  uniform sampler2D uPrevFrame;
  uniform float uTime;
  uniform float uRadialBlur;
  uniform float uChroma;
  uniform float uLensDistort;
  uniform float uBloom;
  uniform float uGlitch;
  uniform float uFreezeMix;
  uniform float uCloudVeil;
  uniform float uScanlines;
  uniform float uNoise;
  uniform float uDissolve;

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  vec2 barrelDistort(vec2 uv, float k) {
    vec2 c = uv - 0.5;
    float r2 = dot(c, c);
    return 0.5 + c * (1.0 + k * r2);
  }

  vec3 sampleBase(vec2 uv, float freezeWeight) {
    vec2 clamped = clamp(uv, vec2(0.001), vec2(0.999));
    vec3 cur = texture2D(uScene, clamped).rgb;
    if (freezeWeight > 0.01) {
      vec3 prev = texture2D(uPrevFrame, clamped).rgb;
      return mix(cur, prev, freezeWeight);
    }
    return cur;
  }

  void main() {
    vec2 uv = barrelDistort(vUv, uLensDistort);

    // 1. Authentic DJI O4 digital H.265 macroblock breakup & horizontal RF slice tearing
    float blockCorruption = 0.0;
    float localFreeze = uFreezeMix;
    vec2 blockGrid = vec2(18.0, 32.0);
    vec2 blockId = floor(uv * blockGrid);
    float quantTime = floor(uTime * 20.0);

    if (uGlitch > 0.01) {
      // Crisp horizontal RF line-sync tears
      float rowSlice = floor(uv.y * 26.0);
      float sliceRnd = hash12(vec2(rowSlice, quantTime));
      if (sliceRnd > 1.0 - uGlitch * 0.36) {
        float shift = (hash12(vec2(rowSlice + 19.0, quantTime)) - 0.5) * 0.16 * uGlitch;
        uv.x += shift;
      }

      // H.265 macroblock stall & motion-vector smear (mixes live tile with frozen previous frame)
      float blockRnd = hash12(blockId + quantTime * 1.73);
      if (blockRnd > 1.0 - uGlitch * 0.38) {
        blockCorruption = 1.0;
        vec2 mvOffset = (vec2(
          hash12(blockId + vec2(3.1, quantTime)),
          hash12(blockId + vec2(9.7, quantTime))
        ) - 0.5) * vec2(0.085, 0.045) * uGlitch;
        uv = (blockId + fract(uv * blockGrid) * 0.28) / blockGrid + mvOffset;
        localFreeze = max(localFreeze, 0.72 * uGlitch);
      }
    }

    // 2. Speed-driven radial motion streaks + optical RGB chromatic split
    vec2 dir = uv - 0.5;
    float dist = length(dir);
    float chromaAmt = uChroma * (0.0018 + dist * 0.016) + blockCorruption * 0.010 * uGlitch;

    vec3 col;
    if (uRadialBlur > 0.005) {
      vec3 acc = vec3(0.0);
      float weightSum = 0.0;
      const int TAPS = 8;
      for (int i = 0; i < TAPS; i++) {
        float fi = float(i) / float(TAPS - 1);
        float w = 1.0 - fi * 0.52;
        vec2 sampleUv = uv - dir * (fi * uRadialBlur * 0.17);
        float r = sampleBase(sampleUv + dir * chromaAmt, localFreeze).r;
        float g = sampleBase(sampleUv, localFreeze).g;
        float b = sampleBase(sampleUv - dir * chromaAmt, localFreeze).b;
        acc += vec3(r, g, b) * w;
        weightSum += w;
      }
      col = acc / weightSum;
    } else {
      float r = sampleBase(uv + dir * chromaAmt, localFreeze).r;
      float g = sampleBase(uv, localFreeze).g;
      float b = sampleBase(uv - dir * chromaAmt, localFreeze).b;
      col = vec3(r, g, b);
    }

    // 3. Soft atmospheric & sunlit highlight bloom (linear space)
    if (uBloom > 0.005) {
      vec3 glow = vec3(0.0);
      float rOff = 0.007;
      glow += sampleBase(uv + vec2(rOff, 0.0), 0.0);
      glow += sampleBase(uv - vec2(rOff, 0.0), 0.0);
      glow += sampleBase(uv + vec2(0.0, rOff), 0.0);
      glow += sampleBase(uv - vec2(0.0, rOff), 0.0);
      glow += sampleBase(uv + vec2(rOff, rOff) * 0.72, 0.0);
      glow += sampleBase(uv - vec2(rOff, rOff) * 0.72, 0.0);
      glow += sampleBase(uv + vec2(rOff, -rOff) * 0.72, 0.0);
      glow += sampleBase(uv - vec2(rOff, -rOff) * 0.72, 0.0);
      glow *= 0.125;
      vec3 bright = max(glow - vec3(0.55), vec3(0.0));
      col += bright * uBloom * 0.85;
    }

    // 4. H.265 macroblock quantization tint (clean digital cyan/emerald chroma shift, NOT analog snow)
    if (blockCorruption > 0.5) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float tintPick = hash11(blockId.y * 1.3 + blockId.x * 0.7 + quantTime);
      vec3 codecTint = tintPick > 0.5 ? vec3(0.72, 1.05, 1.12) : vec3(1.06, 0.86, 1.10);
      col = mix(col, vec3(lum) * codecTint, 0.42 * uGlitch);
    }

    // 5. Bright sunlit cumulus flash veil right at cloud punch-through (luminous, never muddy grey)
    if (uCloudVeil > 0.005) {
      vec3 sunlitCloud = mix(vec3(0.62, 0.80, 1.05), vec3(1.22, 1.28, 1.36), smoothstep(0.1, 0.9, 1.0 - dist));
      col = mix(col, sunlitCloud, clamp(uCloudVeil, 0.0, 0.62));
    }

    // 6. Subtle goggle lens vignette, ACES Filmic tone map & proper Linear -> sRGB gamma encoding
    float vig = smoothstep(1.02, 0.30, dist);
    col *= mix(0.72, 1.0, vig);
    col *= 1.18;
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));

    // 7. Post-gamma ultra-crisp DJI O4 scanlines, traveling RF bar, and restrained digital grain
    if (uScanlines > 0.005) {
      float scan = sin(vUv.y * 560.0) * 0.5 + 0.5;
      col *= 1.0 - (1.0 - scan) * 0.065 * uScanlines;
      float rfBandPos = fract(uTime * 0.85);
      float rfBand = exp(-pow((vUv.y - rfBandPos) * 30.0, 2.0)) * uGlitch;
      col += vec3(0.14, 0.26, 0.34) * rfBand * 0.42;
    }

    if (uNoise > 0.005) {
      float grain = hash12(vUv * vec2(520.0, 900.0) + fract(uTime * 47.3)) - 0.5;
      col += grain * uNoise * 0.055;
    }

    // 8. Digital H.265 macroblock dissolve into live 3D AMap satellite underneath (center & tiles clear briskly)
    float outAlpha = 1.0;
    if (uDissolve > 0.001) {
      float blockSeed = hash12(blockId + vec2(4.2, 11.7));
      // Center clears slightly before screen edges so the 3D terrain punches straight through the cloud/codec frame
      float radialOrder = clamp(dist * 0.65 + blockSeed * 0.55, 0.0, 1.0);
      float tileAlpha = 1.0 - smoothstep(radialOrder * 0.72, radialOrder * 0.72 + 0.28, uDissolve);
      // Smoothly guarantee complete exit by uDissolve = 1.0
      outAlpha = clamp(tileAlpha * (1.0 - smoothstep(0.82, 1.0, uDissolve)), 0.0, 1.0);
    }

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), outAlpha);
  }
`;
