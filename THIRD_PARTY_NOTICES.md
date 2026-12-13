# Third-Party Notices

CocoDot's original source is licensed under [AGPL-3.0-only](LICENSE).
Upstream components retain their own licenses and notices. Distribution of the Android convenience APK also involves the [Google Play Services additional permission](ADDITIONAL_PERMISSION.md).

## Copied and adapted source

Read the copyright notices below with the full [MIT terms](licenses/MIT.txt).
File names refer to the source tree under `frontend/src/`.

| Upstream | Copyright | CocoDot use |
| --- | --- | --- |
| [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass/tree/785f3d1c4f44) · MIT | Copyright (c) 2026 Bilal Abdullah Gürşen | Modified `components/liquid-glass/engine.ts`, `glass-layer.tsx` and `dom-snapshot.ts`. CocoDot adds shared map rendering, scroll bands and lens controls. |
| [0kzh/glisse](https://github.com/0kzh/glisse) · MIT | Copyright (c) 2026 Kelvin Zhang | Bezel refraction and chromatic split in the engine and layer, via bilalgursen/liquid-glass. |
| [Glass-HQ/liquid-glass](https://github.com/Glass-HQ/liquid-glass) · MIT | Copyright (c) 2026 Glass HQ | `LIGHT` and `PULL` spring parameters in the engine. |
| [iyinchao/liquid-glass-studio](https://github.com/iyinchao/liquid-glass-studio) · MIT | Copyright (c) 2024 Charles Yin | SDF fusion reference for the engine. |
| [9und30/glassy-liquid](https://github.com/9und30/glassy-liquid) · MIT | Copyright (c) 2026 thirtynine | Adapted optics and spring behavior in `components/glass/liquidGlassOptics.ts`, `LiquidGlassSwitch.tsx` and `LiquidGlassSegmented.tsx`. |
| [ibelick/motion-primitives](https://github.com/ibelick/motion-primitives/blob/main/LICENCE.md) · MIT | Copyright (c) 2024 ibelick | Upstream for `components/glass/Magnetic.tsx` and `TextMorph.tsx`, via the GLASS design system. |
| [yoru-design-systems](https://github.com/yoruuuchan/yoru-design-systems) · MIT | Copyright (c) 2026 Yoru | GLASS design system adaptations of `Magnetic.tsx` and `TextMorph.tsx`. |
| [tweeedlex/react-magic-ui](https://github.com/tweeedlex/react-magic-ui) · MIT | Copyright (c) 2025 tweeedlex | Reference for the SVG refraction in `utils/liquidGlass.ts` (inspired by / adapted from). |

## Frontend npm

The lockfile inventory below includes direct and transitive packages used for the web build, Android shell, and development, including platform-specific entries.

CocoDot selects **MIT** for **JSZip**. The upstream package offers MIT or GPL-3.0-or-later. **pako** is distributed under **MIT AND Zlib**. Its package license reads “Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn”. The ported zlib source also carries “(C) 1995-2013 Jean-loup Gailly and Mark Adler” and “(C) 2014-2017 Vitaly Puzrin and Andrey Tupitsin”. [pako MIT notice](licenses/Pako-MIT.txt) · [Zlib notice](licenses/Zlib.txt)

| Component | License and copyright notice |
| --- | --- |
| React, React DOM and Scheduler | MIT. Copyright (c) Meta Platforms, Inc. and affiliates. |
| Three.js | MIT. Copyright © 2010-2026 three.js authors |
| MapLibre GL JS | BSD-3-Clause. Copyright (c) 2023, MapLibre contributors. Contains code from mapbox-gl-js v1.13 and earlier (BSD-3-Clause, Copyright (c) 2020, Mapbox), glfx.js (MIT, Copyright (C) 2011 by Evan Wallace), and d3-color (BSD-3-Clause, Copyright 2010-2016 Mike Bostock). [BSD-3-Clause](licenses/BSD-3-Clause.txt) |
| OpenFreeMap / OpenMapTiles / OpenStreetMap (open vector basemap tiles) | Map rendering uses public OpenFreeMap vector styles (`liberty` / `dark`) with required on-map attribution `© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors` (ODbL for OpenStreetMap data). |
| JSZip | MIT (selected). Copyright (c) 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso |
| Lucide React | ISC, with MIT-licensed Feather portions. Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022. [Lucide license](licenses/Lucide.txt) |
| motion, motion-dom and motion-utils | MIT. Copyright (c) 2024 Motion B.V. |
| framer-motion | MIT. Copyright (c) 2018 Framer B.V. |
| @number-flow/react and number-flow | MIT. Copyright (c) 2024 Maxwell Barvian |
| @capacitor/android, @capacitor/core and @capacitor/cli | MIT. Copyright (c) 2017-present Drifty Co. |
| @capacitor/app, @capacitor/clipboard, @capacitor/share and @capacitor/status-bar | MIT. Copyright 2020-present Ionic (https://ionic.io) |
| @capacitor/filesystem and @capacitor/geolocation | MIT. Copyright (c) 2025 Ionic |
| @capacitor/synapse | The bundled [license text](licenses/Capacitor-Synapse.txt) is MIT, Copyright (c) 2025 Ionic. The package manifest lists ISC. |
| @tweenjs/tween.js | MIT. Copyright (c) 2010-2012 Tween.js authors. Easing equations Copyright (c) 2001 Robert Penner http://robertpenner.com/easing/ |
| core-util-is, readable-stream and string_decoder | MIT. Copyright Node.js contributors. All rights reserved. |
| esm-env | MIT. Copyright 2022 Benjamin McCann |
| fflate | MIT. Copyright (c) 2026 Arjun Barrett |
| immediate | MIT. Copyright (c) 2012 Barnesandnoble.com, llc, Donavon West, Domenic Denicola, Brian Cavalier |
| inherits | ISC. Copyright (c) Isaac Z. Schlueter |
| lie | MIT. Copyright (c) 2014-2018 Calvin Metcalf, Jordan Harband |
| meshoptimizer | MIT. Copyright (c) 2016-2026 Arseny Kapoulkine |
| process-nextick-args | MIT. Copyright (c) 2015 Calvin Metcalf |
| safe-buffer | MIT. Copyright (c) Feross Aboukhadijeh |
| setimmediate | MIT. Copyright (c) 2012 Barnesandnoble.com, llc, Donavon West, and Domenic Denicola |
| tslib | 0BSD. Copyright (c) Microsoft Corporation. |
| util-deprecate | MIT. Copyright (c) 2014 Nathan Rajlich |
| Vite | MIT. Copyright (c) 2019-present, VoidZero Inc. and Vite contributors |
| @vitejs/plugin-react | MIT. Copyright (c) 2019-present, Yuxi (Evan) You and Vite contributors |
| TypeScript and DefinitelyTyped type packages | Apache-2.0 for TypeScript. MIT for the type packages, Copyright (c) Microsoft Corporation. |

[MIT](licenses/MIT.txt) · [BSD-2-Clause](licenses/BSD-2-Clause.txt) · [BSD-3-Clause](licenses/BSD-3-Clause.txt) · [ISC](licenses/ISC.txt) · [0BSD](licenses/0BSD.txt) · [Apache-2.0](licenses/Apache-2.0.txt)

## Android / Gradle

The audited Android release dependency snapshot comprised 125 Maven artifacts. AndroidX is listed by family. For the versions in any given build, see the resolved `releaseRuntimeClasspath` and the Android Gradle Plugin release SDK dependency report.

| Component | Version or scope | License / copyright |
| --- | --- | --- |
| AndroidX (106 artifacts, including Activity, annotations, AppCompat, Arch Core, Autofill, Collection, Compose, CoordinatorLayout, Core, Core Splashscreen, CursorAdapter, CustomView, DrawerLayout, Emoji2, Fragment, Graphics, Interpolator, Lifecycle, Loader, Navigation Event, ProfileInstaller, ResourceInspection, SavedState, Startup, VectorDrawable, ViewPager, WebKit and Window) | Release runtime. Key versions include AppCompat 1.8.0, Core 1.19.1, WebKit 1.17.1, Fragment 1.9.1, Lifecycle 2.10.0 and Compose 1.12.1. | Apache-2.0, Android Open Source Project. |
| `org.jetbrains.kotlin:kotlin-stdlib` | 2.2.20 | Apache-2.0, JetBrains. |
| `org.jetbrains.kotlinx:kotlinx-coroutines-core`, `-core-jvm`, `-android`, `-play-services` and `-bom` | 1.11.0 | Apache-2.0, JetBrains. |
| `org.jetbrains.kotlinx:kotlinx-serialization-core`, `-core-jvm` and `-bom` | 1.7.3 | Apache-2.0, JetBrains. |
| `org.jetbrains:annotations` | 23.0.0 | Apache-2.0, JetBrains. |
| `io.ionic.libs:ionnativeislands-android` | 1.1.0 | MIT. Copyright (c) 2026 Ionic |
| `io.ionic.libs:ionfilesystem-android` | 2.0.0 | MIT. Copyright (c) 2025 Ionic |
| `io.ionic.libs:iongeolocation-android` | 4.1.0 | MIT. Copyright (c) 2025 Ionic |
| `com.google.guava:listenablefuture` | 1.0 | Apache-2.0, Google. |
| `org.jspecify:jspecify` | 1.0.0 | Apache-2.0, JSpecify contributors. |
| Android Gradle Plugin and Google Services Gradle plugin | 9.4.1 and 4.5.0, build tools | Apache-2.0, Google. |
| Gradle Wrapper and distribution | 9.8.2, build tool | Apache-2.0, Gradle. |
| `org.apache.cordova:framework` | 15.1.0, optional Capacitor compatibility module | Apache-2.0, Apache Software Foundation. |
| `junit:junit` and its `org.hamcrest:hamcrest-core` dependency | 4.13.2 and 1.3, tests | [EPL-1.0](https://www.eclipse.org/legal/epl-v10.html) and [BSD-3-Clause](licenses/BSD-3-Clause.txt), respectively. |
| `androidx.test.ext:junit` and `androidx.test.espresso:espresso-core` | 1.3.0 and 3.7.0, instrumentation tests | Apache-2.0, Android Open Source Project. |

[Apache-2.0](licenses/Apache-2.0.txt) · [AndroidX sources](https://android.googlesource.com/platform/frameworks/support/) · [MIT](licenses/MIT.txt)

### Proprietary Google Play Services in the Android convenience APK

The Android convenience APK includes the Google Play Services client libraries below. Google LLC supplies these proprietary components under the [Android SDK License Agreement](https://developer.android.com/studio/terms).
The [AGPL §7 additional permission](ADDITIONAL_PERMISSION.md) governs the covered CocoDot code.

| Maven coordinate | Version |
| --- | --- |
| `com.google.android.gms:play-services-base` | 18.9.0 |
| `com.google.android.gms:play-services-basement` | 18.9.0 |
| `com.google.android.gms:play-services-location` | 21.4.0 |
| `com.google.android.gms:play-services-tasks` | 18.4.0 |

## Python

The inventory uses the versions in `uv.lock` and the license metadata from the corresponding distributions. These packages run on the server or in development.

Pillow uses [MIT-CMU](licenses/MIT-CMU.txt). Upstream Pillow wheels carry their own bundled-library notices. The optional `pillow-heif` extra uses BSD-3-Clause at source level. Its upstream binary wheels include libraries with separate terms, and the wheel's bundled license notice identifies the binary as GPLv2. CocoDot publishes no images or binary bundles containing that official wheel.

[MIT](licenses/MIT.txt) · [BSD-2-Clause](licenses/BSD-2-Clause.txt) · [BSD-3-Clause](licenses/BSD-3-Clause.txt) · [MPL-2.0](licenses/MPL-2.0.txt) · [PSF-2.0](licenses/PSF-2.0.txt) · [Apache-2.0](licenses/Apache-2.0.txt)

| Package | Version | License | Scope |
| --- | --- | --- | --- |
| `annotated-doc` | 0.0.7 | MIT | Server |
| `annotated-types` | 0.8.0 | MIT | Server |
| `anyio` | 4.16.0 | MIT | Server |
| `attrs` | 26.1.0 | MIT | Development |
| `certifi` | 2026.11.20 | MPL-2.0 | Server |
| `click` | 8.5.1 | BSD-3-Clause | Server |
| `colorama` | 0.4.6 | BSD-3-Clause | Development |
| `coordtransform` | 0.2.1 | MIT | Server |
| `fastapi` | 0.165.2 | MIT | Server |
| `h11` | 0.16.0 | MIT | Server |
| `httpcore` | 1.0.9 | BSD-3-Clause | Server |
| `httpcore2` | 2.18.0 | BSD-3-Clause | Development |
| `httpx` | 0.29.0 | BSD-3-Clause | Server |
| `httpx2` | 2.18.0 | BSD-3-Clause | Development |
| `httpx2-jsfetch` | 1.0 | BSD-3-Clause | Development |
| `idna` | 3.21 | BSD-3-Clause | Server |
| `iniconfig` | 2.3.1 | MIT | Development |
| `itsdangerous` | 2.2.0 | BSD-3-Clause | Server |
| `jsonschema` | 4.26.0 | MIT | Development |
| `jsonschema-path` | 0.5.0 | Apache-2.0 | Development |
| `jsonschema-specifications` | 2025.9.1 | MIT | Development |
| `lazy-object-proxy` | 1.13.0 | BSD-2-Clause | Development |
| `openapi-schema-validator` | 0.9.0 | BSD-3-Clause | Development |
| `openapi-spec-validator` | 0.9.0 | Apache-2.0 | Development |
| `opentelemetry-api` | 1.46.1 | Apache-2.0 | Server |
| `packaging` | 26.4 | Apache-2.0 OR BSD-2-Clause | Development |
| `pathable` | 0.6.0 | Apache-2.0 | Development |
| `pillow` | 13.0.0 | MIT-CMU | Server |
| `pillow-heif` | 1.9.0 | BSD-3-Clause | Optional HEIF extra |
| `pluggy` | 1.7.0 | MIT | Development |
| `pydantic` | 2.14.4 | MIT | Server |
| `pydantic-core` | 2.50.5 | MIT | Server |
| `pydantic-settings` | 2.16.4 | MIT | Server |
| `pygments` | 2.21.0 | BSD-2-Clause | Development |
| `pytest` | 9.2.0 | MIT | Development |
| `python-dotenv` | 1.2.4 | BSD-3-Clause | Server |
| `python-multipart` | 0.0.34 | Apache-2.0 | Server |
| `pyyaml` | 6.0.4 | MIT | Development |
| `referencing` | 0.37.0 | MIT | Development |
| `rfc3339-validator` | 0.1.4 | MIT | Development |
| `rpds-py` | 2026.9.1 | MIT | Development |
| `ruff` | 0.17.6 | MIT | Development |
| `six` | 1.17.0 | MIT | Development |
| `starlette` | 1.10.0 | BSD-3-Clause | Server |
| `truststore` | 0.10.5 | MIT | Development |
| `typing-extensions` | 4.16.0 | PSF-2.0 | Server |
| `typing-inspection` | 0.4.5 | MIT | Server |
| `uvicorn` | 0.55.0 | BSD-3-Clause | Server |
| `hatchling` | >=1.27,<2 | MIT | Build backend |

## Fonts

| Family | Copyright | License |
| --- | --- | --- |
| Geist and Geist Mono | Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font.git) | SIL OFL 1.1. The bundled full text is `fonts/OFL-Geist.txt`. [Upstream OFL](https://github.com/google/fonts/blob/main/ofl/geist/OFL.txt) |
| Noto Sans SC | (c) 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'. | SIL OFL 1.1. The bundled full text is `fonts/OFL-NotoSansSC.txt`. [Upstream OFL](https://github.com/google/fonts/blob/main/ofl/notosanssc/OFL.txt) |

[OFL 1.1 text](licenses/OFL-1.1.txt)

## Earth imagery

Earth textures are derived from NASA Earth Observatory / Visible Earth imagery for Blue Marble: Next Generation, Black Marble and Blue Marble Clouds. Thanks to NASA's Goddard Space Flight Center, Reto Stöckli, Robert Simmon, Joshua Stevens, Miguel Román and the Suomi NPP VIIRS team. Topography and bathymetry imagery by Jesse Allen (NASA Earth Observatory) uses GEBCO data produced by the British Oceanographic Data Centre.

The bundled `earth/CREDITS.md` records the source URL, credit and conversion for each texture. [NASA Earth imagery reuse guidance](https://science.nasa.gov/earth/faq/) · [GEBCO terms of use](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use)

## External services

Map imagery and SDKs requested at runtime have their own attribution and service terms. See [Asset License](ASSET_LICENSE.md), [Trademarks](TRADEMARKS.md) and [Privacy](PRIVACY.md).

## npm lockfile inventory

Package versions and license expressions come from `frontend/package-lock.json`. The JSZip, pako and synapse entries reflect the license choices or upstream notices described above. Build and test dependencies carry their own notices in the upstream packages.

| Package | Version | License | Scope |
| --- | --- | --- | --- |
| `@babel/code-frame` | 7.29.17 | MIT | Build / dev |
| `@babel/compat-data` | 7.29.17 | MIT | Build / dev |
| `@babel/core` | 7.29.17 | MIT | Build / dev |
| `@babel/generator` | 7.29.17 | MIT | Build / dev |
| `@babel/helper-compilation-targets` | 7.29.17 | MIT | Build / dev |
| `@babel/helper-globals` | 7.29.17 | MIT | Build / dev |
| `@babel/helper-module-imports` | 7.29.17 | MIT | Build / dev |
| `@babel/helper-module-transforms` | 7.29.17 | MIT | Build / dev |
| `@babel/helper-plugin-utils` | 7.29.17 | MIT | Build / dev |
| `@babel/helper-string-parser` | 7.29.17 | MIT | Build / dev |
| `@babel/helper-validator-identifier` | 7.29.17 | MIT | Build / dev |
| `@babel/helper-validator-option` | 7.29.17 | MIT | Build / dev |
| `@babel/helpers` | 7.29.17 | MIT | Build / dev |
| `@babel/parser` | 7.29.17 | MIT | Build / dev |
| `@babel/plugin-transform-react-jsx-self` | 7.29.7 | MIT | Build / dev |
| `@babel/plugin-transform-react-jsx-source` | 7.29.7 | MIT | Build / dev |
| `@babel/template` | 7.29.17 | MIT | Build / dev |
| `@babel/traverse` | 7.29.17 | MIT | Build / dev |
| `@babel/types` | 7.29.17 | MIT | Build / dev |
| `@capacitor/android` | 9.1.1 | MIT | Runtime tree |
| `@capacitor/app` | 9.0.2 | MIT | Runtime tree |
| `@capacitor/cli` | 9.1.1 | MIT | Build / dev |
| `@capacitor/clipboard` | 9.0.2 | MIT | Runtime tree |
| `@capacitor/core` | 9.1.1 | MIT | Runtime tree |
| `@capacitor/filesystem` | 9.0.0 | MIT | Runtime tree |
| `@capacitor/geolocation` | 9.0.0 | MIT | Runtime tree |
| `@capacitor/share` | 9.0.2 | MIT | Runtime tree |
| `@capacitor/status-bar` | 9.0.2 | MIT | Runtime tree |
| `@capacitor/synapse` | 1.0.4 | MIT text bundled, ISC in manifest | Runtime tree |
| `@dimforge/rapier3d-compat` | 0.12.0 | Apache-2.0 | Runtime tree |
| `@esbuild/aix-ppc64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/android-arm` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/android-arm64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/android-x64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/darwin-arm64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/darwin-x64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/freebsd-arm64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/freebsd-x64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-arm` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-arm64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-ia32` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-loong64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-mips64el` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-ppc64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-riscv64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-s390x` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/linux-x64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/netbsd-arm64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/netbsd-x64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/openbsd-arm64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/openbsd-x64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/openharmony-arm64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/sunos-x64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/win32-arm64` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/win32-ia32` | 0.25.12 | MIT | Build / dev (optional) |
| `@esbuild/win32-x64` | 0.25.12 | MIT | Build / dev (optional) |
| `@ionic/cli-framework-output` | 2.2.8 | MIT | Build / dev |
| `@ionic/utils-array` | 2.1.6 | MIT | Build / dev |
| `@ionic/utils-fs` | 3.1.7 | MIT | Build / dev |
| `@ionic/utils-object` | 2.1.6 | MIT | Build / dev |
| `@ionic/utils-process` | 2.1.12 | MIT | Build / dev |
| `@ionic/utils-stream` | 3.1.7 | MIT | Build / dev |
| `@ionic/utils-subprocess` | 3.0.1 | MIT | Build / dev |
| `@ionic/utils-terminal` | 2.3.5 | MIT | Build / dev |
| `@isaacs/fs-minipass` | 4.0.1 | ISC | Build / dev |
| `@isaacs/nonrecursive-glob-match` | 1.1.0 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `@jridgewell/gen-mapping` | 0.3.13 | MIT | Build / dev |
| `@jridgewell/remapping` | 2.3.5 | MIT | Build / dev |
| `@jridgewell/resolve-uri` | 3.1.3 | MIT | Build / dev |
| `@jridgewell/sourcemap-codec` | 1.6.0 | MIT | Build / dev |
| `@jridgewell/trace-mapping` | 0.3.31 | MIT | Build / dev |
| `@mapbox/jsonlint-lines-primitives` | 2.0.3 | MIT | Runtime tree |
| `@mapbox/point-geometry` | 1.1.0 | ISC | Runtime tree |
| `@mapbox/tiny-sdf` | 2.3.0 | BSD-2-Clause | Runtime tree |
| `@mapbox/unitbezier` | 1.0.0 | BSD-2-Clause | Runtime tree |
| `@mapbox/vector-tile` | 3.0.0 | BSD-3-Clause | Runtime tree |
| `@maplibre/geojson-vt` | 7.0.1 | ISC | Runtime tree |
| `@maplibre/maplibre-gl-style-spec` | 27.2.0 | ISC | Runtime tree |
| `@maplibre/mlt` | 1.4.0 | MIT (selected; dual MIT OR Apache-2.0) | Runtime tree |
| `@maplibre/vt-pbf` | 4.3.4 | MIT | Runtime tree |
| `@number-flow/react` | 0.6.2 | MIT | Runtime tree |
| `@rolldown/pluginutils` | 1.0.0-beta.27 | MIT | Build / dev |
| `@rollup/rollup-android-arm-eabi` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-android-arm64` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-android-x64` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-darwin-arm64` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-darwin-x64` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-freebsd-arm64` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-freebsd-x64` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-arm-gnueabihf` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-arm-musleabihf` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-arm64-gnu` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-arm64-musl` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-loong64-gnu` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-loong64-musl` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-ppc64-gnu` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-ppc64-musl` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-riscv64-gnu` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-riscv64-musl` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-s390x-gnu` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-x64-gnu` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-linux-x64-musl` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-openbsd-x64` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-openharmony-arm64` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-win32-arm64-msvc` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-win32-ia32-msvc` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-win32-x64-gnu` | 4.70.0 | MIT | Build / dev (optional) |
| `@rollup/rollup-win32-x64-msvc` | 4.70.0 | MIT | Build / dev (optional) |
| `@tweenjs/tween.js` | 23.1.3 | MIT | Runtime tree |
| `@types/babel__core` | 7.20.5 | MIT | Build / dev |
| `@types/babel__generator` | 7.27.0 | MIT | Build / dev |
| `@types/babel__template` | 7.4.4 | MIT | Build / dev |
| `@types/babel__traverse` | 7.28.0 | MIT | Build / dev |
| `@types/estree` | 1.0.11 | MIT | Build / dev |
| `@types/fs-extra` | 8.1.5 | MIT | Build / dev |
| `@types/geojson` | 7946.0.16 | MIT | Runtime tree |
| `@types/node` | 26.6.11 | MIT | Build / dev |
| `@types/react` | 19.3.3 | MIT | Build / dev |
| `@types/react-dom` | 19.3.0 | MIT | Build / dev |
| `@types/slice-ansi` | 4.0.0 | MIT | Build / dev |
| `@types/stats.js` | 0.17.4 | MIT | Runtime tree |
| `@types/three` | 0.187.0 | MIT | Build / dev |
| `@types/webxr` | 0.5.24 | MIT | Runtime tree |
| `@vitejs/plugin-react` | 4.7.0 | MIT | Build / dev |
| `@xmldom/xmldom` | 0.9.12 | MIT | Build / dev |
| `agent-cli-detector` | 0.1.8 | MIT | Build / dev |
| `ansi-regex` | 5.0.1 | MIT | Build / dev |
| `ansi-styles` | 4.3.0 | MIT | Build / dev |
| `astral-regex` | 2.0.0 | MIT | Build / dev |
| `at-least-node` | 1.0.0 | ISC | Build / dev |
| `balanced-match` | 4.0.4 | MIT | Build / dev |
| `base64-js` | 1.5.1 | MIT | Build / dev |
| `baseline-browser-mapping` | 2.11.42 | Apache-2.0 | Build / dev |
| `bidi-js` | 1.1.0 | MIT | Runtime tree |
| `big-integer` | 1.6.52 | [Unlicense](https://unlicense.org/) | Build / dev |
| `bplist-creator` | 0.1.0 | MIT | Build / dev |
| `bplist-parser` | 0.3.1 | MIT | Build / dev |
| `bplist-parser` | 0.3.2 | MIT | Build / dev |
| `brace-expansion` | 5.1.4 | MIT | Build / dev |
| `browserslist` | 4.29.6 | MIT | Build / dev |
| `buffer-crc32` | 0.2.13 | MIT | Build / dev |
| `caniuse-lite` | 1.0.30001830 | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | Build / dev |
| `chownr` | 3.0.0 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `color-convert` | 2.0.1 | MIT | Build / dev |
| `color-name` | 1.1.4 | MIT | Build / dev |
| `commander` | 12.1.0 | MIT | Build / dev |
| `convert-source-map` | 2.0.0 | MIT | Build / dev |
| `core-util-is` | 1.0.3 | MIT | Runtime tree |
| `cross-spawn` | 7.1.2 | MIT | Build / dev |
| `csstype` | 3.2.4 | MIT | Build / dev |
| `debug` | 4.4.3 | MIT | Build / dev |
| `define-lazy-prop` | 2.0.0 | MIT | Build / dev |
| `earcut` | 3.2.4 | ISC | Runtime tree |
| `electron-to-chromium` | 1.5.501 | ISC | Build / dev |
| `elementtree` | 0.1.7 | Apache-2.0 | Build / dev |
| `emoji-regex` | 8.0.0 | MIT | Build / dev |
| `env-paths` | 2.2.1 | MIT | Build / dev |
| `esbuild` | 0.25.12 | MIT | Build / dev |
| `escalade` | 3.2.0 | MIT | Build / dev |
| `esm-env` | 1.2.2 | MIT | Runtime tree |
| `fd-slicer` | 1.1.0 | MIT | Build / dev |
| `fdir` | 6.5.0 | MIT | Build / dev |
| `fflate` | 0.8.4 | MIT | Runtime tree |
| `framer-motion` | 15.0.1 | MIT | Runtime tree |
| `fs-extra` | 11.4.1 | MIT | Build / dev |
| `fs-extra` | 9.1.0 | MIT | Build / dev |
| `fsevents` | 2.3.3 | MIT | Build / dev (optional) |
| `gensync` | 1.0.0-beta.2 | MIT | Build / dev |
| `gl-matrix` | 3.4.4 | MIT | Runtime tree |
| `glob` | 14.0.8 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `graceful-fs` | 4.2.12 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `immediate` | 3.0.6 | MIT | Runtime tree |
| `inherits` | 2.0.4 | ISC | Runtime tree |
| `ini` | 4.1.3 | ISC | Build / dev |
| `is-docker` | 2.2.1 | MIT | Build / dev |
| `is-fullwidth-code-point` | 3.0.0 | MIT | Build / dev |
| `is-wsl` | 2.2.0 | MIT | Build / dev |
| `isarray` | 1.0.0 | MIT | Runtime tree |
| `isexe` | 2.0.0 | ISC | Build / dev |
| `js-tokens` | 4.0.0 | MIT | Build / dev |
| `jsesc` | 3.1.0 | MIT | Build / dev |
| `json-stringify-pretty-compact` | 4.0.0 | MIT | Runtime tree |
| `json5` | 2.2.3 | MIT | Build / dev |
| `jsonfile` | 6.2.1 | MIT | Build / dev |
| `jszip` | 3.10.2 | MIT | Runtime tree |
| `kdbush` | 4.1.0 | ISC | Runtime tree |
| `kleur` | 3.0.3 | MIT | Build / dev |
| `kleur` | 4.1.5 | MIT | Build / dev |
| `lie` | 3.3.0 | MIT | Runtime tree |
| `lru-cache` | 11.5.4 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `lru-cache` | 5.1.1 | ISC | Build / dev |
| `lucide-react` | 0.469.0 | ISC | Runtime tree |
| `maplibre-gl` | 6.22.0 | BSD-3-Clause | Runtime tree |
| `meshoptimizer` | 1.1.1 | MIT | Runtime tree |
| `minimatch` | 11.0.11 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `minimist` | 1.2.8 | MIT | Runtime tree |
| `minipass` | 7.1.3 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `minizlib` | 3.1.0 | MIT | Build / dev |
| `motion` | 15.0.1 | MIT | Runtime tree |
| `motion-dom` | 15.0.1 | MIT | Runtime tree |
| `motion-utils` | 15.0.0 | MIT | Runtime tree |
| `ms` | 2.1.3 | MIT | Build / dev |
| `murmurhash-js` | 1.0.0 | MIT | Runtime tree |
| `nanoid` | 3.3.20 | MIT | Build / dev |
| `native-run` | 2.1.0 | MIT | Build / dev |
| `node-releases` | 2.0.67 | MIT | Build / dev |
| `number-flow` | 0.6.2 | MIT | Runtime tree |
| `open` | 8.4.2 | MIT | Build / dev |
| `package-json-from-dist` | 1.0.1 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `pako` | 1.0.11 | MIT AND Zlib | Runtime tree |
| `path-key` | 3.1.1 | MIT | Build / dev |
| `path-scurry` | 3.0.3 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `pbf` | 5.2.1 | BSD-3-Clause | Runtime tree |
| `pend` | 1.2.0 | MIT | Build / dev |
| `picocolors` | 1.1.1 | ISC | Build / dev |
| `picomatch` | 4.0.7 | MIT | Build / dev |
| `plist` | 3.1.1 | MIT | Build / dev |
| `postcss` | 8.5.34 | MIT | Build / dev |
| `potpack` | 2.1.0 | ISC | Runtime tree |
| `process-nextick-args` | 2.0.1 | MIT | Runtime tree |
| `prompts` | 2.4.2 | MIT | Build / dev |
| `protocol-buffers-schema` | 3.6.1 | MIT | Runtime tree |
| `quickselect` | 3.0.0 | ISC | Runtime tree |
| `react` | 19.3.1 | MIT | Runtime tree |
| `react-dom` | 19.3.1 | MIT | Runtime tree |
| `react-refresh` | 0.17.0 | MIT | Build / dev |
| `readable-stream` | 2.3.8 | MIT | Runtime tree |
| `readable-stream` | 3.6.2 | MIT | Build / dev |
| `require-from-string` | 2.0.2 | MIT | Runtime tree |
| `rimraf` | 6.1.4 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `rollup` | 4.70.0 | MIT | Build / dev |
| `safe-buffer` | 5.1.2 | MIT | Runtime tree |
| `sax` | 1.1.4 | ISC | Build / dev |
| `scheduler` | 0.28.0 | MIT | Runtime tree |
| `semver` | 6.3.2 | ISC | Build / dev |
| `semver` | 7.8.6 | ISC | Build / dev |
| `setimmediate` | 1.0.5 | MIT | Runtime tree |
| `shebang-command` | 2.0.0 | MIT | Build / dev |
| `shebang-regex` | 3.0.0 | MIT | Build / dev |
| `signal-exit` | 3.0.7 | ISC | Build / dev |
| `simple-plist` | 1.3.1 | MIT | Build / dev |
| `sisteransi` | 1.0.5 | MIT | Build / dev |
| `slice-ansi` | 4.0.0 | MIT | Build / dev |
| `source-map-js` | 1.3.0 | BSD-3-Clause | Build / dev |
| `split2` | 4.2.0 | ISC | Build / dev |
| `stream-buffers` | 2.2.0 | [Unlicense](https://unlicense.org/) | Build / dev |
| `string-width` | 4.2.3 | MIT | Build / dev |
| `string_decoder` | 1.1.1 | MIT | Runtime tree |
| `strip-ansi` | 6.0.1 | MIT | Build / dev |
| `tar` | 7.5.24 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `three` | 0.187.0 | MIT | Runtime tree |
| `through2` | 4.0.2 | MIT | Build / dev |
| `tinyglobby` | 0.2.17 | MIT | Build / dev |
| `tinyqueue` | 3.0.0 | ISC | Runtime tree |
| `tree-kill` | 1.2.2 | MIT | Build / dev |
| `tslib` | 2.9.1 | 0BSD | Runtime tree |
| `typescript` | 5.9.3 | Apache-2.0 | Build / dev |
| `undici-types` | 8.9.0 | MIT | Build / dev |
| `universalify` | 2.0.1 | MIT | Build / dev |
| `untildify` | 4.0.0 | MIT | Build / dev |
| `update-browserslist-db` | 1.4.0 | MIT | Build / dev |
| `util-deprecate` | 1.0.2 | MIT | Runtime tree |
| `vite` | 6.4.6 | MIT | Build / dev |
| `which` | 2.0.2 | ISC | Build / dev |
| `wrap-ansi` | 7.0.0 | MIT | Build / dev |
| `xcode` | 4.0.0 | Apache-2.0 | Build / dev |
| `xml2js` | 0.6.2 | MIT | Build / dev |
| `xmlbuilder` | 11.0.1 | MIT | Build / dev |
| `xmlbuilder` | 15.1.1 | MIT | Build / dev |
| `yallist` | 3.1.1 | ISC | Build / dev |
| `yallist` | 5.0.0 | [BlueOak-1.0.0](https://blueoakcouncil.org/license/1.0.0) | Build / dev |
| `yauzl` | 2.10.0 | MIT | Build / dev |
| `zustand` | 5.1.0 | MIT | Runtime tree |
