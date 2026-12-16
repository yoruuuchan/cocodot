<div align="center">

# CocoDot

**Pin spots from multi-stop guides straight onto the map, plan weather-aware routes via AMap MCP, scout golden-hour light offline, and share coordinate-redacted trip cards.**

[简体中文](README.md) · [English](README.en.md)

[![Release](https://img.shields.io/github/v/release/yoruuuchan/urbex-route?label=Release&color=2f6ef7)](https://github.com/yoruuuchan/urbex-route/releases)
[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-161618)](LICENSE)
[![Web Demo](https://img.shields.io/badge/Web%20Demo-Live-2f6ef7)](https://urbex.yoru-and-akari.dev/)
[![Android](https://img.shields.io/badge/Android-gms%20%7C%20foss-34c759)](https://urbex.yoru-and-akari.dev/download/)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-01-hero-akari.png" alt="CocoDot akari light theme: liquid-glass sheet and categorized map pins" width="100%" />
      <br />
      <sub>Light theme <code>akari</code> (<code>amap://styles/normal</code>) · Companion map sheet &amp; categorized pins</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-02-hero-yoru.png" alt="CocoDot yoru dark theme: dark vector map and itinerary view" width="100%" />
      <br />
      <sub>Dark theme <code>yoru</code> (<code>amap://styles/darkblue</code>) · Night basemap &amp; itinerary view</sub>
    </td>
  </tr>
</table>

</div>

CocoDot is a local-first, open-source map bookmarking, route-planning, and field-scouting app (Web PWA + Android). Built for both weekend Citywalks and architectural photography or urban scouting, it turns scattered travel guides, geotagged photos, and raw coordinates into an actionable map so you can check off stops on foot and export public-safe recap cards with exact coordinates hidden by default.

---

## Contents

- [Quick Start (30 Seconds)](#quick-start-30-seconds)
- [Motion Highlights](#motion-highlights)
- [Core Features](#core-features)
- [Local Development & Self-Hosting](#local-development--self-hosting)
- [AMap Services, Data Compliance & Privacy](#amap-services-data-compliance--privacy)
- [License, Dual-Flavor Disclosure & Acknowledgments](#license-dual-flavor-disclosure--acknowledgments)

---

## Quick Start (30 Seconds)

### 1. Live Web Demo (No Login, Local-First)

Open **[https://urbex.yoru-and-akari.dev/](https://urbex.yoru-and-akari.dev/)** to try the full local workflow right away. Everything stays in your browser's IndexedDB, backed by an open vector basemap with on-map attribution out of the box.

To turn on AMap basemaps, multi-mode road-snapped routing, and AMap MCP weather and nearby discovery, follow 3 steps:

1. Create an app in the [AMap Open Platform Console](https://lbs.amap.com/) and generate two keys: a **Web (JS API)** key with its security code (`jscode`), and a **Web Service** key.
2. In CocoDot, go to **Settings → Map & Services → AMap Key** to open **AMap Settings** (`高德地图设置`, which includes clickable links to the in-app Privacy Notice and the AMap Privacy Policy) and enter your keys (masked by default and stored only on the current device).
3. Your Web (JS API) key unlocks AMap vector, satellite, live traffic, 3D buildings, and real-time road-snapped routing. Once you enter a **Web Service key** in the field tagged **Optional · Unlocks AMap MCP weather & nearby** (`可选 · 解锁高德 MCP 天气与周边`), CocoDot **automatically reuses that same key for AMap MCP** (`maps_weather`, `maps_around_search`, `maps_text_search`), with **no separate MCP key required**.

> Note: Browser geolocation requires **HTTPS** or `localhost`. When accuracy is within 100 m, the map renders your position and accuracy circle; otherwise you can pick a point manually on the map. Install CocoDot to your home screen as a PWA for quick launch and an offline reconnect screen.

### 2. Android Dual-Flavor APK Downloads (`v1.3.1` / `versionCode 5`)

Grab prebuilt `v1.3.1` APKs from the **[Download Page](https://urbex.yoru-and-akari.dev/download/)** or **[GitHub Releases](https://github.com/yoruuuchan/urbex-route/releases)** (each release ships a `SHA256SUMS.txt` checksum manifest):

| APK Artifact & Flavor | Size | Location Provider | Proprietary GMS | License Scope | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`CocoDot-v1.3.1-android-gms.apk`** (`gms` Standard) | `13.22 MiB` | Google Play Services fused location | Includes `play-services-location` client libraries | `AGPL-3.0-only` + [AGPL §7 additional permission](ADDITIONAL_PERMISSION.md) | Everyday Android devices with Google Play Services (recommended default) |
| **`CocoDot-v1.3.1-android-foss.apk`** (`foss` Pure Open Source) | `11.82 MiB` | AOSP native `LocationManager` | **Zero GMS** (`0` `com/google/android/gms/` DEX entries) | Pure **`AGPL-3.0-only`** across the entire APK | De-Googled devices, F-Droid-style pure open-source & privacy-focused setups |

> Both flavors share the application ID `dev.yoruandakari.urbexroute` and signing certificate, allowing in-place upgrades without uninstalling. Export a full ZIP backup under **Settings → Data & Backup** before upgrading or switching flavors.

---

## Motion Highlights

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-01-liquid-glass-themes.gif" alt="90 Hz liquid-glass three-detent sheet and akari/yoru theme switching" width="100%" />
      <br />
      <sub>90 Hz liquid-glass sheet &amp; <code>akari</code> / <code>yoru</code> themes</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-02-guide-mcp-route.gif" alt="Batch guide splitting, Citywalk AMap MCP planning, and live road-snapped polylines" width="100%" />
      <br />
      <sub>Batch guide splitting · AMap MCP planning · Road-snapped polylines</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-03-sun-compass-rays.gif" alt="Coco Sun Compass live solar rays and shadow lines while scrubbing time" width="100%" />
      <br />
      <sub>Coco Sun Compass real-time rays &amp; daylight sector</sub>
    </td>
  </tr>
</table>

---

## Core Features

### 1. Multi-Source Spot Capture & Batch Guide Splitting

Turn scattered posts, chat snippets, photos, and AI-drafted itineraries into structured map pins in seconds:

- **Android System Share Target**: Share links, text, or photos from any app directly into CocoDot. Shared links are parsed locally first and never fetched over the network until you explicitly tap **Fetch Online**.
- **Add Place → Batch Guide Splitting (`整篇攻略批量拆店`)**: Paste a full Citywalk post or multi-shop guide, tap **Extract Spots** (`拆解店铺`) to parse candidate venues locally, run **Verify Locations via AMap** (`高德校对位置`), and tap **Save All to Places** (`一键批量存入地点库`).
- **External AI Guide Bridge & Settings → AI Assistant (Optional)**: Use **Copy External AI Prompt** (`复制外部 AI 提示词`) to turn itineraries drafted in ChatGPT or Doubao into map-ready lists. If you configure your own OpenAI-compatible model endpoint under **Settings → AI Assistant (Optional)** (`AI 助手（可选）`)—which supports one-tap **Fetch Models** (`拉取模型`) via `/models` for quick model selection, with credentials isolated strictly on-device and excluded from backups—you can also toggle **Refine with AI** (`用 AI 精细拆解`) for complex posts.
- **Photo EXIF Geotagging & Instant Coordinate Parser**: Pick a photo to extract EXIF GPS coordinates and capture date automatically (photos without GPS stay attached as reference images). Paste raw coordinates in DD, DM, or DMS formats with instant WGS-84 / GCJ-02 toggling and lat/lng swap.
- **One-Handed Quick Capture & Nearby Deduplication**: Drop a pin on the move with one thumb; if a nearby duplicate exists, merge notes and reference photos in one tap without overwriting history.
- **Structured Organization & Onboarding**: Filter by city, district, distance (from GPS or any map pin), recency, scene tags, and collections. Track visited, restricted, deferred, and pinned states. New users get a 5-step spotlight tour replayable anytime from Settings.

<p align="center">
  <img src="docs/assets/showcase/fig-03-multi-spot-parse.png" alt="Batch guide splitting, external AI itinerary bridge, and EXIF/coordinate capture" width="88%" />
  <br />
  <sub>Add Place → Batch Guide Splitting: external AI prompt copy, local or AI extraction, AMap location verification &amp; batch save</sub>
</p>

---

### 2. Full-Stack AMap Integration & Zero-Setup AMap MCP

CocoDot combines AMap's mapping, routing, and MCP tooling into a single planning flow. Inside Route Planning, open **Citywalk Itinerary Planner** (`Citywalk 灵感排程`), toggle **Find Nearby Gems (AMap MCP)** (`顺手找周边好店（高德 MCP）`), and tap **Generate Route** (`生成顺路行程`). Status pills show **AMap MCP · Live Weather** (`高德 MCP · 实时天气`) and **AMap MCP · Nearby Discovery** (`高德 MCP · 周边发现`), stop cards mark **Sunset Highlight** (`日落高光`) and **AMap Nearby Pick** (`高德周边推荐`), and **Apply to Current Route** (`应用到当前路线`) loads the sequence straight into routing.

| AMap Capability | Interface / API | What It Powers in CocoDot | Compliance & Storage Boundary |
| :--- | :--- | :--- | :--- |
| **AMap MCP (Zero Extra Setup)** | Automatically reuses your **Web Service Key** for `maps_weather`, `maps_around_search`, and `maps_text_search` | Live weather checks along your plan, nearby stop discovery, and quick text lookup inside Citywalk Itinerary Planner, with no second MCP key | User-triggered on-demand display only; zero server-side caching |
| **Multi-Layer Basemaps** | JS API 2.0 (vector, satellite, live traffic, 3D buildings; styles `amap://styles/normal` / `darkblue` / `dark`) | `akari` light vector maps default to official `amap://styles/normal`, `yoru` uses `darkblue`, and FPV 3D buildings use `dark` | Loaded at runtime; preserves native AMap logo and dynamic review-number attribution, lifted safely above the mobile bottom gesture bar; no bundled or cached tiles |
| **All-Mode Live Road-Snapped Routing** | JS API 2.0 routing / `v5/direction/*` (driving, walking, transit) | Drag-to-reorder stops or apply "Suggested Order", compute real leg durations, and retry any failed leg individually | **Strictly rendered in memory; temporary polylines are never persisted or exported** |
| **POI Search & Reverse Geocoding** | `v5/place/text`, `v3/geocode/regeo` | Keyword pinning, batch location verification, automatic district/address fill on map pick, and JS-key reverse geocoding for Location Cards | Coordinates are transmitted only on explicit user action; zero backend caching |
| **Security Code Reverse Proxy** | Same-origin `/_AMapService` proxy injecting `jscode` | Keeps `jscode` off the browser in self-hosted deployments | Authenticated endpoint that strips client-supplied credentials |
| **External Navigation Deep Links** | `uri.amap.com` / Android Intent schemes | Check off stops on the go (auto-marking places as Visited) and hand off turn-by-turn navigation to AMap | Passes only destination metadata; no proprietary navigation SDK bundled |

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-04-citywalk-mcp-planner.png" alt="Weather-aware Citywalk Itinerary Planner powered by AMap MCP" width="100%" />
      <br />
      <sub>Citywalk Itinerary Planner: automatic AMap MCP reuse via your Web Service Key for live weather &amp; nearby picks</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-06-amap-routing.png" alt="Driving, walking, and transit live road-snapped polylines in AMap" width="100%" />
      <br />
      <sub>Driving / walking / transit real-time road-snapped routing (in-memory only, never persisted)</sub>
    </td>
  </tr>
</table>

---

### 3. Field-Scouting Toolkit: Sun Compass, 3D Framing & Airspace Layers

Built for architectural photography, sunset scouting, and pre-flight airspace checks, every tool docks beside the map so the viewport stays interactive:

- **Coco Sun Compass (Pure Offline Astronomy Engine)**: Zero network calls and zero paid APIs. Computes sunrise, sunset, blue hour, golden hour, solar altitude, and true-north azimuth for any location and date, overlaying live incident sun rays, shadow extensions, and the daylight sector directly on the map. On mobile, it uses the unified three-detent liquid-glass sheet (collapsed keeps rays clear, half opens the live dial and time scrubber, expanded lists all six solar phases).
- **3D Aerial Framing HUD**: Uses AMap's `amap://styles/dark` 3D building view so you can inspect camera heading, building occlusion, and street sightlines before you head out.
- **Neutral, Compliance-First Airspace Reference Layers**: Works across both basemap engines with local GeoJSON / KML vector imports and authenticated HTTPS XYZ tile layers (credentials stay isolated on-device and are **never included in shared configs or ZIP backups**). Includes US FAA UASFM, European ED-269 (with custom member-state NAA endpoints and offline import), and OpenAIP BYO-Key layers, alongside one-tap WGS-84 copy and direct links to official UOM / DJI GEO verification portals for mainland China.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-05-sun-compass.png" alt="Coco Sun Compass offline solar engine with rays and six light phases" width="100%" />
      <br />
      <sub>Coco Sun Compass: pure offline astronomy with live sun rays, shadow lines &amp; solar phases</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-08-3d-airspace-flavors.png" alt="3D framing HUD, airspace reference layers, AMap Settings, and foss/gms Android flavors" width="100%" />
      <br />
      <sub>3D framing HUD, neutral airspace overlays, AMap Settings &amp; <code>foss</code> / <code>gms</code> Android distribution</sub>
    </td>
  </tr>
</table>

---

### 4. Privacy-Safe Share Cards & 90 Hz Liquid Glass

- **Public-Safe Sharing by Default**:
  - **Trip Completion Card**: Generated automatically once every stop is checked off, scaling cleanly to the actual stop count with a connected route spine.
  - **Portrait Place Card**: Combines cover photo, category badge, city, and note excerpt for clean social sharing.
  - **Location Card ("Share My Location")**: Supports reverse geocoding with a JS key alone. **Hide Exact Coordinates** is on by default, keeping place name, district, street address, and timestamp while exporting under a generic filename. Toggle it off only when you intentionally want GCJ-02 / WGS-84 coordinates and GPS accuracy attached.
- **90 Hz Measured Liquid Glass**:
  - Layered optical hierarchy (`prism` real-time refraction for floating map hosts, `dew` micro-controls, `veil` reading sheets) with automatic matte fallback (`data-glass-motion="true"`) during sheet drags and spring settling to stay inside the 11.1 ms frame budget.
  - Measured on a 90 Hz Android device (vivo V2405A): **2.07%** jank rate during glass sheet drag and **11.18 ms** `DisplayPresentTime` P95.
  - Full support for `akari` (light) and `yoru` (dark) themes, complete glass-off matte mode, system reduced motion (`prefers-reduced-motion`), and a unified Android hardware back stack. See [CocoDot Design System](docs/cocodot-design-system.md).

<p align="center">
  <img src="docs/assets/showcase/fig-07-redacted-share-cards.png" alt="Trip completion card, portrait place card, and coordinate-redacted location card" width="88%" />
  <br />
  <sub>Privacy-safe exports: trip completion card, portrait place card &amp; coordinate-redacted location card</sub>
</p>

---

### 5. Local-First Storage, Open Migration & Clean Dual Builds

- **Local-First by Default**: Web and Android store places, photos, routes, check-in progress, and settings locally in IndexedDB with zero account wall. Add the optional FastAPI + SQLite backend whenever you want private multi-device sync.
- **Open Import / Export**:
  - **GeoJSON**: Import and export WGS-84 place collections (up to 16 MiB and 20,000 points per file).
  - **KML / GPX**: Bidirectional import and export, automatically stripping `<NetworkLink>` entries and reporting deduplication and out-of-bounds counts.
  - **Full ZIP Backup**: Bundles places, photos, soft-deleted records, routes, check-in progress, collections, and saved starting points with pre-restore validation.
- **Offline Data Protection**: Surfaces persistent-storage status and a gentle 14-day backup reminder, backed by the GMS-free `foss` Android build.

---

## Local Development & Self-Hosting

> Prerequisites: `uv` and Python 3.12–3.14 for the backend; Node.js 24+ and npm for the frontend; JDK 21, Android SDK Platform 37, and the bundled Gradle Wrapper for Android builds (see [BUILDING.md](BUILDING.md)).

### 1. Run the Mock Server

From the repository root:

```powershell
uv sync --locked --python 3.12
uv run --locked python -m urbex.mock
```

The mock server listens on `http://127.0.0.1:8001` with test password `urbex-mock-only` and interactive docs at `http://127.0.0.1:8001/docs`. Each run creates a fresh synthetic dataset and cleans up its temporary database on clean exit.

### 2. Run the Persistent Backend (FastAPI + SQLite)

1. Copy `.env.example` to `.env`, set `URBEX_SITE_PASSWORD`, and generate `URBEX_SESSION_SECRET` locally:
   ```powershell
   uv run --locked python -c "import secrets; print(secrets.token_urlsafe(32))"
   ```
2. Use `URBEX_COOKIE_SECURE=false` for local HTTP development. Keep `true` over HTTPS and set `URBEX_WEB_ORIGIN` to your full public origin (for example, `https://map.example.com`).
3. To enable server-managed AMap integration, set `URBEX_AMAP_JS_KEY`, `URBEX_AMAP_JS_SECURITY_CODE` (injected via the same-origin `/_AMapService` proxy, never exposed to browsers), and `URBEX_AMAP_WEB_SERVICE_KEY` (plus optional `URBEX_AMAP_WEB_SERVICE_PRIVATE_KEY` for digital signatures).
4. Start the server from the repository root:

```powershell
uv run --locked uvicorn urbex.app:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log
```

The API is served at `http://127.0.0.1:8000/api/v1`, interactive docs at `/docs`, and OpenAPI JSON at `/openapi.json`. Places, photos, routes, and backups work without AMap keys. See [AMap Key Guide](docs/amap-key-guide.md) · [Backend Architecture](docs/backend-architecture.md) · [Frontend Handoff](docs/frontend-handoff.md) · [Design System](docs/cocodot-design-system.md).

### 3. Build & Serve the Full Site from One Origin

```powershell
npm ci --prefix frontend
npm run build --prefix frontend
```

When FastAPI detects `frontend/dist/index.html`, it serves the web app at `http://127.0.0.1:8000/` alongside `/api/v1` and `/_AMapService`. Point `URBEX_FRONTEND_DIST` to your build folder if deployed separately from the repo.

In production, put a single HTTPS reverse proxy in front of the FastAPI instance, preserve the original `Host` header, set `URBEX_WEB_ORIGIN` to the public HTTPS origin, and keep `URBEX_COOKIE_SECURE=true`.

For day-to-day frontend work inside `frontend/`:
- `npm run dev`: proxies against the local mock server (`127.0.0.1:8001`)
- `npm run dev:live`: proxies against the local persistent backend (`127.0.0.1:8000`)

### 4. Optional HEIC / HEIF Decoding & Android Builds

The default backend supports JPEG, PNG, WebP, and AVIF without `pillow-heif`. To enable optional HEIC / HEIF decoding in your own self-hosted environment, run either command from the repository root:

```sh
uv sync --extra heif
pip install ".[heif]"
```

> Note: Official releases do not publish Docker images or precompiled backend binaries bundling the upstream `pillow-heif` wheel. See [BUILDING.md](BUILDING.md) for building both `gms` and `foss` Android APKs from source.

### 5. Testing, Linting & API Contract Generation

The `v1.3.1` automated test suite includes **354 tests** (**229** frontend Vitest + **125** backend Pytest), paired with Ruff checks, TypeScript typechecking, and CI compliance gates:

```powershell
# Backend tests, lint/format check, and OpenAPI schema generation
uv run --locked pytest -q
uv run --locked ruff check backend
uv run --locked ruff format --check backend
uv run --locked python -m urbex.contract

# Generate TypeScript contract types (requires Node.js and npm)
npm ci --prefix contracts
npm run generate --prefix contracts

# Frontend tests, typecheck, and production build
npm run test --prefix frontend
npm run typecheck --prefix frontend
npm run build --prefix frontend
```

Generated artifacts: [OpenAPI 3.1](contracts/openapi.json) · [TypeScript Types](contracts/api.d.ts) · [Request & Response Examples](contracts/examples.json).

---

## AMap Services, Data Compliance & Privacy

> The notices below describe third-party service terms that apply when you choose to connect AMap or external map services. They are **not** additional software restrictions on CocoDot's AGPL-3.0-only source code (consistent with AGPL §7).

- **Attribution & Independence**:
  - When using AMap basemaps, **map data is provided by AMap (高德地图)**. The light `akari` vector theme defaults to AMap's official `amap://styles/normal` style (`yoru` uses `amap://styles/darkblue`, FPV 3D uses `amap://styles/dark`). CocoDot renders AMap's native logo and dynamic map review-number controls unmodified, lifting the bottom-left attribution safely above the mobile gesture bar. Do not hide, remove, or alter them in derived deployments.
  - **CocoDot is an independent open-source project with no affiliation, sponsorship, or endorsement from AMap, Esri, DJI, or Google.**
- **Non-Commercial Personal Quota vs. Public / Commercial Licensing**:
  - AMap's personal free tier is **strictly limited to personal study and research (non-commercial use)**. Before operating a public-facing service, organizational deployment, or any direct/indirect commercial use, the operator must obtain the appropriate technical service license directly from the AMap Open Platform.
  - This repository and official releases (Web / Android APKs) ship with **zero AMap keys**. Never commit real keys or bake them into distributed frontend bundles or APKs.
- **Data Boundaries & Non-Persistence**:
  - The backend performs zero caching of AMap API responses; the Service Worker caches only the offline fallback page and never caches map tiles or offline map packs.
  - Real-time road-snapped polylines (driving / walking / transit) are **rendered strictly in memory and never persisted to disk or included in exports/backups**.
  - If exported files (GeoJSON / KML / GPX / ZIP) or itinerary text contain reverse-geocoded addresses from AMap, they are **for personal backup and personal use only**. Do not redistribute them publicly, compile them into a database, or use them for model/algorithm training.
- **Privacy (Updated for `v1.3.1`)**: The public demo defaults to open vector tiles (OpenFreeMap / OpenMapTiles / OpenStreetMap) with on-map attribution. When AMap services are enabled, AutoNavi Software Co., Ltd. (高德软件有限公司) acts as an independent personal information processor under its own policy. [Privacy Notice](PRIVACY.md) is updated to `v1.3.1` with AMap's independent processor disclosure, AMap MCP network scope, clickable [AMap Open Platform Privacy Policy](https://lbs.amap.com/pages/privacy/) links, and the under-14 guardian consent clause.

---

## License, Dual-Flavor Disclosure & Acknowledgments

- **Core License**: Original CocoDot source code is licensed under **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**. Corresponding Source and build scripts accompany every official release. If you run a modified version over a network, AGPL §13 requires making the Corresponding Source of that running version available to its users.
- **Android Dual-Flavor Disclosure (`v1.3.1` / `versionCode 5`)**:
  - **`foss` (Pure Open Source)** (`CocoDot-v1.3.1-android-foss.apk`, `11.82 MiB`): Contains zero proprietary GMS components (`0` `com/google/android/gms/` DEX entries) and may be distributed and rebuilt purely under `AGPL-3.0-only`.
  - **`gms` (Standard Convenience Build)** (`CocoDot-v1.3.1-android-gms.apk`, `13.22 MiB`): Links proprietary Google Play Services client libraries (not covered by AGPL-3.0). Original copyright holders grant a removable AGPL §7 additional permission in [ADDITIONAL_PERMISSION.md](ADDITIONAL_PERMISSION.md) to link and convey the combination; downstream recipients may remove this additional permission under AGPL §7.
- **Legal & Compliance Documents**:
  [GNU AGPL v3.0](LICENSE) · [GMS Additional Permission](ADDITIONAL_PERMISSION.md) · [Third-Party Notices](THIRD_PARTY_NOTICES.md) · [Asset License](ASSET_LICENSE.md) · [Trademarks](TRADEMARKS.md) · [Privacy Notice](PRIVACY.md) · [Contributing](CONTRIBUTING.md)
- **AI-Assisted Development Disclosure**: AI coding assistants (including OpenAI Codex and Google Antigravity) were used during development. All referenced and adapted third-party code retains its upstream attributions and licenses in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Open-Ecosystem Credits**: Open vector basemaps by OpenFreeMap, OpenMapTiles, and OpenStreetMap contributors; open typefaces by the Geist and Noto Sans SC authors; Earth globe textures derived from NASA Earth Observatory / Visible Earth and GEBCO data (see [frontend/public/earth/CREDITS.md](frontend/public/earth/CREDITS.md)).
