<div align="center">

# CocoDot

Save spots and full travel guides onto your own map, plan routes with weather and sunset light, and export trip cards without leaking coordinates.

[简体中文](README.md) · [English](README.en.md)

[![Release](https://img.shields.io/github/v/release/yoruuuchan/cocodot?label=Release&color=2f6ef7)](https://github.com/yoruuuchan/cocodot/releases)
[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-161618)](LICENSE)
[![Web Demo](https://img.shields.io/badge/Web%20Demo-Live-2f6ef7)](https://urbex.yoru-and-akari.dev/)
[![Android](https://img.shields.io/badge/Android-gms%20%7C%20foss-34c759)](https://urbex.yoru-and-akari.dev/download/)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-01-hero-akari.png" alt="CocoDot akari light theme with map, companion sheet, and categorized pins" width="100%" />
      <br />
      <sub>Light theme <code>akari</code> (<code>amap://styles/normal</code>) · Companion map sheet &amp; categorized pins</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-02-hero-yoru.png" alt="CocoDot yoru dark theme with night vector basemap and itinerary view" width="100%" />
      <br />
      <sub>Dark theme <code>yoru</code> (<code>amap://styles/darkblue</code>) · Night basemap &amp; itinerary view</sub>
    </td>
  </tr>
</table>

</div>

CocoDot is a local-first, open-source map bookmarking and route-planning app for the web (PWA) and Android. Use it for weekend Citywalks, cafe lists, architectural photography, or urban scouting. Put scattered travel notes, geotagged photos, and raw coordinates onto one map, check off stops on foot, and export share cards with exact coordinates hidden by default.

## Contents

- [Try it or install](#try-it-or-install)
- [Motion preview](#motion-preview)
- [What you can do with it](#what-you-can-do-with-it)
- [Technical details and real-device numbers](#technical-details-and-real-device-numbers)
- [Local development and self-hosting](#local-development-and-self-hosting)
- [AMap services, compliance, and privacy](#amap-services-compliance-and-privacy)
- [License and credits](#license-and-credits)

## Try it or install

### Live Web Demo (no login)

Open [https://urbex.yoru-and-akari.dev/](https://urbex.yoru-and-akari.dev/) and start right away. Your data stays in your browser's IndexedDB, backed by an open vector basemap with on-map attribution.

To switch on AMap basemaps, road-snapped routing, and AMap MCP weather or nearby picks, add your own keys in 3 steps:

1. Create an app in the [AMap Open Platform Console](https://lbs.amap.com/) after personal verification, and generate two keys: a **Web (JS API)** key with its security code (`jscode`), and a **Web Service** key.
2. In CocoDot, open Settings → Map & Services → AMap Key to reach AMap Settings (`高德地图设置`). The screen includes clickable links to the in-app Privacy Notice and the AMap Privacy Policy. Keys are masked by default and stored only on the current device.
3. Your Web (JS API) key turns on AMap vector, satellite, live traffic, 3D buildings, and real-time road-snapped routing. Put your **Web Service key** in the field marked Optional · Unlocks AMap MCP weather & nearby (`可选 · 解锁高德 MCP 天气与周边`), and CocoDot automatically reuses that same key for AMap MCP (`maps_weather`, `maps_around_search`, `maps_text_search`). No second MCP key is needed.

> Browser geolocation requires HTTPS or `localhost`. When accuracy is within 100 m, the map draws your position and accuracy circle; otherwise pick a point manually on the map. You can also install CocoDot to your home screen as a PWA, with an offline reconnect screen when opened without a network.

### Android APKs (`v1.4.0` / `versionCode 7`)

Download prebuilt APKs from the [Download Page](https://urbex.yoru-and-akari.dev/download/) or [GitHub Releases](https://github.com/yoruuuchan/cocodot/releases). Each release includes `SHA256SUMS.txt` so you can verify hashes before installing.

| APK & Flavor | Size | Location Provider | Proprietary GMS | License Scope | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CocoDot-v1.4.0-android-gms.apk` (`gms` Standard) | `13.29 MiB` | Google Play Services fused location | Includes `play-services-location` client libraries | `AGPL-3.0-only` + [AGPL §7 additional permission](ADDITIONAL_PERMISSION.md) | Everyday Android devices with Google Play Services (recommended default) |
| `CocoDot-v1.4.0-android-foss.apk` (`foss` Pure Open Source) | `11.89 MiB` | AOSP native `LocationManager` | Zero GMS (`0` `com/google/android/gms/` DEX entries) | Pure `AGPL-3.0-only` across the entire APK | De-Googled devices, pure open-source and privacy-focused setups |

> Both flavors share the application ID `dev.yoruandakari.urbexroute` and the same signing certificate, so you can upgrade in place without uninstalling. Export a full ZIP backup in Settings → Data & Backup before upgrading or switching flavors.

## Motion preview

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

## What you can do with it

### Collect places and split full guides onto the map

Turn scattered posts, chat snippets, photos, and AI-written itineraries into map pins with categories, reference photos, and visit status.

- **Desktop Place Library and empty-state guide**: Desktop includes a dedicated Place Library (`地点库`) panel for browsing, searching, filtering, and managing spots alongside the map. When your library is empty, a quick-start prompt helps you add your first spots, and new users also get a four-step spotlight tour that can be replayed anytime in Settings.
- **Link intake and Android System Share**: Paste a link while adding a spot on desktop, or share links, text, and photos from any Android app directly into CocoDot. Shared and pasted links are parsed locally first. Nothing is fetched over the network until you explicitly tap Fetch Online (`联网识别`).
- **Batch Guide Splitting (`整篇攻略批量拆店`)**: Paste a full Citywalk post or multi-shop guide into Add Place. Tap Extract Spots (`拆解店铺`) to pull candidate venues locally, run Verify Locations via AMap (`高德校对位置`) to check coordinates and districts, then tap Save All to Places (`一键批量存入地点库`).
- **External place lists & optional private relay**: Under Add Place → Batch Guide Splitting / Place Lists, import JSON list files, paste structured lists, or pair with the standalone self-hosted private relay (see [Private Relay Guide](backend/RELAY.md)) so external AI assistants can deliver draft spots while your phone is offline. Drafts land in a Pending Review inbox for per-item verification, manual map pinning, and duplicate merging before entering your main library; drafts and relay tokens stay local and are excluded from backups.
- **External AI prompt bridge and optional AI Assistant**: Tap Copy External AI Prompt (`复制外部 AI 提示词`) to bring itineraries drafted in ChatGPT or Doubao straight onto the map. If you add your own OpenAI-compatible endpoint under Settings → AI Assistant (Optional) (`AI 助手（可选）`), you can use Fetch Models (`拉取模型`) via `/models` to pick a model and toggle Refine with AI (`用 AI 精细拆解`) for messy posts. Credentials stay on-device and are excluded from backups.
- **Photo EXIF geotagging and instant coordinate parsing**: Pick a photo to read EXIF GPS coordinates and capture date automatically; photos without GPS stay attached as reference images with a gentle note. Paste raw coordinates in DD, DM, or DMS formats with instant WGS-84 / GCJ-02 switching and lat/lng swap.
- **One-handed quick capture, deduplication, and filters**: Drop a pin on the move with one thumb. If a nearby duplicate exists, merge notes and reference photos in one tap without overwriting history. Filter by city, district, distance (from GPS or a picked point), recency, scene tags, and collections, and mark places as visited, restricted, deferred, or pinned.

<p align="center">
  <img src="docs/assets/showcase/fig-03-multi-spot-parse.png" alt="Batch guide splitting, external AI itinerary bridge, and EXIF/coordinate capture" width="88%" />
  <br />
  <sub>Add Place → Batch Guide Splitting: external AI prompt copy, local or AI extraction, AMap location verification &amp; batch save</sub>
</p>

### Plan routes with AMap MCP weather and nearby stops

Route planning puts weather checks, nearby discovery, travel times, road-snapped polylines, and navigation handoff into one flow, with quick actions for saved routes.

- Open **Citywalk Itinerary Planner** (`Citywalk 灵感排程`) in Route Planning, toggle Find Nearby Gems (AMap MCP) (`顺手找周边好店（高德 MCP）`), and tap Generate Route (`生成顺路行程`). Status pills show AMap MCP · Live Weather (`高德 MCP · 实时天气`) and AMap MCP · Nearby Discovery (`高德 MCP · 周边发现`), stop cards tag Sunset Highlight (`日落高光`) and AMap Nearby Pick (`高德周边推荐`), and Apply to Current Route (`应用到当前路线`) loads the plan right away.
- Driving, walking, and transit routing all render live road-snapped polylines. Drag stops to reorder or apply Suggested Order (`建议顺序`) to compute real leg durations; retry any failed leg on its own.
- Check off stops as you go to auto-mark places as Visited, and hand off turn-by-turn navigation to the AMap app or browser.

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

### Scout light offline, check 3D sightlines, and view airspace layers

Field tools for architectural photography, sunset timing, and pre-flight airspace checks all dock alongside the map so the viewport stays usable.

- **Coco Sun Compass (offline astronomy engine)**: Zero network calls and zero paid APIs. It computes sunrise, sunset, blue hour, golden hour, solar altitude, and true-north azimuth for any spot and date, drawing live incident sun rays, shadow lines, and the daylight sector on the map. Includes an inline calendar with equinox/solstice shortcuts, magnetic time-slider snap points for sunrise/golden hour/solar noon/sunset, and a toggle to pin solar rays onto the map while keeping the three-detent mobile liquid-glass sheet.
- **3D Aerial Framing Easter egg HUD**: Tap the version number 10 times in the mobile home footer to trigger the orbital dive Easter egg into AMap's `amap://styles/dark` 3D buildings and tilted view to check camera heading, building occlusion, and street depth before heading out.
- **Neutral airspace reference layers**: Both basemap engines support local GeoJSON / KML vector imports and authenticated HTTPS XYZ tile layers. Access credentials stay isolated on-device and are **never included in shared configs or ZIP backups**. Built-in presets cover US FAA UASFM, European ED-269 (with custom member-state NAA endpoints and offline import), and OpenAIP BYO-Key layers; mainland China workflows include one-tap WGS-84 copy and links to official UOM / DJI GEO verification portals.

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

### Export share cards that hide exact coordinates

Share trips publicly without publishing exact pin coordinates by default.

- **Trip Completion Card**: Generated automatically once every stop is checked off, scaling to the real stop count with a connected route line.
- **Portrait Place Card**: Combines the cover photo, category badge, city, and note excerpt.
- **Location Card ("Share My Location")**: Works with reverse geocoding via an AMap JS key alone. Hide Exact Coordinates is on by default and exports with a generic filename, keeping only place name, district, street address, and timestamp. Turn the switch off only when you want GCJ-02 / WGS-84 coordinates and GPS accuracy included.

<p align="center">
  <img src="docs/assets/showcase/fig-07-redacted-share-cards.png" alt="Trip completion card, portrait place card, and coordinate-redacted location card" width="88%" />
  <br />
  <sub>Privacy-safe exports: trip completion card, portrait place card &amp; coordinate-redacted location card</sub>
</p>

### Keep your data local and portable

- **Local-first storage**: Web and Android store places, photos, routes, check-in progress, and settings locally in IndexedDB with no account required. Run the optional FastAPI + SQLite backend if you want private sync across devices.
- **Open import and export**: Import and export WGS-84 GeoJSON (up to 16 MiB and 20,000 points per file) and bidirectional KML / GPX (which strips `<NetworkLink>` entries and reports duplicate and out-of-bounds counts). Full ZIP backups bundle places, photos, soft-deleted records, routes, check-in progress, collections, and saved starting points with validation before restore.
- **Offline protection & in-app updates**: The app shows persistent-storage status, gives a gentle 14-day backup reminder, and ships the GMS-free `foss` Android build. It also checks the public release manifest for new versions (with manual triggers in the home footer and Settings, an opt-out toggle in Settings → Advanced, and in-app SHA-256 verified APK download + system installer handoff on Android).

## Technical details and real-device numbers

Expand the sections below for AMap endpoint boundaries and 90 Hz Android frame-time measurements.

<details>
<summary>AMap Open Platform endpoints and compliance boundaries</summary>

| AMap Capability | Interface / API | What It Powers in CocoDot | Compliance & Storage Boundary |
| :--- | :--- | :--- | :--- |
| **AMap MCP (zero extra setup)** | Automatically reuses your **Web Service Key** for `maps_weather`, `maps_around_search`, and `maps_text_search` | Live weather checks along your plan, nearby stop discovery, and quick text lookup inside Citywalk Itinerary Planner, with no second MCP key | User-triggered on-demand display only; zero server-side caching |
| **Multi-layer basemaps** | JS API 2.0 (vector, satellite, live traffic, 3D buildings; styles `amap://styles/normal` / `darkblue` / `dark`) | `akari` light vector maps default to official `amap://styles/normal`, `yoru` uses `darkblue`, and FPV 3D buildings use `dark` | Loaded at runtime; preserves native AMap logo and dynamic review-number attribution, lifted safely above the mobile bottom gesture bar; no bundled or cached tiles |
| **All-mode live road-snapped routing** | JS API 2.0 routing / `v5/direction/*` (driving, walking, transit) | Drag-to-reorder stops or apply Suggested Order, compute real leg durations, and retry any failed leg individually | Strictly rendered in memory; temporary polylines are never persisted or exported |
| **POI search & reverse geocoding** | `v5/place/text`, `v3/geocode/regeo` | Keyword pinning, batch location verification, automatic district/address fill on map pick, and JS-key reverse geocoding for Location Cards | Coordinates are transmitted only on explicit user action; zero backend caching |
| **Security code reverse proxy** | Same-origin `/_AMapService` proxy injecting `jscode` | Keeps `jscode` off the browser in self-hosted deployments | Authenticated endpoint that strips client-supplied credentials |
| **External navigation deep links** | `uri.amap.com` / Android Intent schemes | Check off stops on the go (auto-marking places as Visited) and hand off turn-by-turn navigation to AMap | Passes only destination metadata; no proprietary navigation SDK bundled |

</details>

<details>
<summary>90 Hz liquid-glass frame budget and vivo V2405A measurements</summary>

- **Three optical tiers**: `prism` (real-time refraction for floating map hosts), `dew` (lightweight controls), and `veil` (reading sheets). During sheet drags and spring settling, the UI switches to matte fallback (`data-glass-motion="true"`) to stay inside the 11.1 ms frame budget at 90 Hz.
- **Real-device benchmark**: Measured on a 90 Hz vivo V2405A, sheet-drag jank rate dropped to **2.07%** with a `DisplayPresentTime` P95 of **11.18 ms**.
- **Themes and accessibility**: Supports `akari` (light) and `yoru` (dark) themes, full glass-off matte mode, system reduced motion (`prefers-reduced-motion`), and a unified Android hardware back stack. See [CocoDot Design System](docs/cocodot-design-system.md).

</details>

## Local development and self-hosting

> Prerequisites: `uv` and Python 3.12–3.14 for the backend; Node.js 24+ and npm for the frontend; JDK 21, Android SDK Platform 37, and the bundled Gradle Wrapper for Android builds (see [BUILDING.md](BUILDING.md)).

### Run the mock server

From the repository root:

```powershell
uv sync --locked --python 3.12
uv run --locked python -m urbex.mock
```

The mock server listens on `http://127.0.0.1:8001` with test password `urbex-mock-only` and interactive docs at `http://127.0.0.1:8001/docs`. Each run creates fresh synthetic data and cleans up its temporary database on clean exit.

### Run the persistent backend (FastAPI + SQLite)

1. Copy `.env.example` to `.env`, set `URBEX_SITE_PASSWORD`, and generate `URBEX_SESSION_SECRET` locally:
   ```powershell
   uv run --locked python -c "import secrets; print(secrets.token_urlsafe(32))"
   ```
2. Set `URBEX_COOKIE_SECURE=false` for local HTTP development. Keep `true` over HTTPS and set `URBEX_WEB_ORIGIN` to your full public origin (for example, `https://map.example.com`).
3. To manage AMap keys on the server, set `URBEX_AMAP_JS_KEY`, `URBEX_AMAP_JS_SECURITY_CODE` (injected through the same-origin `/_AMapService` proxy, never sent to browsers), and `URBEX_AMAP_WEB_SERVICE_KEY` (plus optional `URBEX_AMAP_WEB_SERVICE_PRIVATE_KEY` for digital signatures).
4. Start the server from the repository root:

```powershell
uv run --locked uvicorn urbex.app:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log
```

The API runs at `http://127.0.0.1:8000/api/v1`, with interactive docs at `/docs` and OpenAPI JSON at `/openapi.json`. Places, photos, routes, and backups work without AMap keys. See [AMap Key Guide](docs/amap-key-guide.md) · [Backend Architecture](docs/backend-architecture.md) · [Frontend Handoff](docs/frontend-handoff.md) · [Design System](docs/cocodot-design-system.md).

### Build and serve the full site from one origin

```powershell
npm ci --prefix frontend
npm run build --prefix frontend
```

When FastAPI finds `frontend/dist/index.html`, it serves the web app at `http://127.0.0.1:8000/` alongside `/api/v1` and `/_AMapService`. Set `URBEX_FRONTEND_DIST` if your build directory lives outside the repo.

In production, put one HTTPS reverse proxy in front of the FastAPI instance, preserve the original `Host` header, set `URBEX_WEB_ORIGIN` to the public HTTPS origin, and keep `URBEX_COOKIE_SECURE=true`.

For day-to-day frontend work inside `frontend/`:
- `npm run dev`: proxies against the local mock server (`127.0.0.1:8001`)
- `npm run dev:live`: proxies against the local persistent backend (`127.0.0.1:8000`)

### Optional HEIC / HEIF decoding and Android builds

The default backend supports JPEG, PNG, WebP, and AVIF without `pillow-heif`. To add HEIC / HEIF decoding in your own self-hosted setup, run either command from the repository root:

```sh
uv sync --extra heif
pip install ".[heif]"
```

> Official releases do not ship Docker images or precompiled backend binaries bundling the upstream `pillow-heif` wheel. See [BUILDING.md](BUILDING.md) to build both `gms` and `foss` Android APKs from source.

### Tests, linting, and API contract generation

The `v1.4.0` automated test suite has **539 tests** (**398** frontend Vitest + **141** backend Pytest), alongside Ruff checks, TypeScript typechecking, and CI compliance gates:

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

## AMap services, compliance, and privacy

> These notes cover third-party service terms when you choose to connect AMap or other map services. They do not add any software restrictions to CocoDot's `AGPL-3.0-only` source code (consistent with AGPL §7).

- **Attribution and independence**: When using AMap basemaps, map data is provided by AMap (高德地图). The light `akari` vector theme defaults to `amap://styles/normal` (`yoru` uses `amap://styles/darkblue`, FPV 3D uses `amap://styles/dark`). CocoDot renders AMap's native logo and dynamic review-number controls unmodified, lifting the bottom-left attribution above the mobile gesture bar. Do not hide, remove, or alter them in derived deployments. CocoDot is an independent open-source project with no affiliation, sponsorship, or endorsement from AMap, Esri, DJI, or Google.
- **Personal free tier vs. public or commercial licensing**: AMap's personal free quota is strictly for personal study and research (non-commercial use). Before running a public service, an organizational deployment, or any direct or indirect commercial use, the operator must obtain the required technical service license from the AMap Open Platform. This repository and official releases (Web and Android APKs) ship with **zero AMap keys**. Never commit real keys or bake them into frontend bundles or APKs.
- **Data boundaries and non-persistence**: The backend caches zero AMap API responses. The Service Worker caches only the offline fallback page and never caches map tiles or offline map packs. Driving, walking, and transit road-snapped polylines are rendered strictly in memory and never persisted to disk or included in exports or backups. If exported files (GeoJSON / KML / GPX / ZIP) or itinerary text contain reverse-geocoded addresses from AMap, they are for personal backup and personal use only. Do not redistribute them publicly, compile them into a database, or use them for model or algorithm training.
- **Privacy**: The public demo defaults to open vector tiles (OpenFreeMap / OpenMapTiles / OpenStreetMap) with on-map attribution. When AMap services are enabled, AutoNavi Software Co., Ltd. (高德软件有限公司) acts as an independent personal information processor under its own policy. [Privacy Notice](PRIVACY.md) covers AMap's independent processor disclosure, AMap MCP network scope, clickable [AMap Open Platform Privacy Policy](https://lbs.amap.com/pages/privacy/) links, and the under-14 guardian consent clause.

## License and credits

- **Core license**: Original CocoDot source code is licensed under GNU Affero General Public License v3.0 only (`AGPL-3.0-only`). Corresponding Source and build scripts accompany every official release. If you run a modified version over a network, AGPL §13 requires making the Corresponding Source of that running version available to its users.
- **Android dual-flavor disclosure (`v1.4.0` / `versionCode 7`)**:
  - `foss` (Pure Open Source, `CocoDot-v1.4.0-android-foss.apk`, `11.89 MiB`): Contains zero proprietary GMS components (`0` `com/google/android/gms/` DEX entries) and can be distributed and rebuilt purely under `AGPL-3.0-only`.
  - `gms` (Standard Convenience Build, `CocoDot-v1.4.0-android-gms.apk`, `13.29 MiB`): Links proprietary Google Play Services client libraries (not covered by AGPL-3.0). Original copyright holders grant a removable AGPL §7 additional permission in [ADDITIONAL_PERMISSION.md](ADDITIONAL_PERMISSION.md) to link and convey the combination; downstream recipients may remove this additional permission under AGPL §7.
- **Legal and compliance documents**:
  [GNU AGPL v3.0](LICENSE) · [GMS Additional Permission](ADDITIONAL_PERMISSION.md) · [Third-Party Notices](THIRD_PARTY_NOTICES.md) · [Asset License](ASSET_LICENSE.md) · [Trademarks](TRADEMARKS.md) · [Privacy Notice](PRIVACY.md) · [Contributing](CONTRIBUTING.md)
- **AI-assisted development disclosure**: AI coding assistants (including OpenAI Codex and Google Antigravity) were used during development. All referenced and adapted third-party code keeps its upstream attributions and licenses in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Open-ecosystem credits**: Open vector basemaps by OpenFreeMap, OpenMapTiles, and OpenStreetMap contributors; open typefaces by the Geist and Noto Sans SC authors; Earth globe textures derived from NASA Earth Observatory / Visible Earth and GEBCO data (see [frontend/public/earth/CREDITS.md](frontend/public/earth/CREDITS.md)).
