<div align="center">

# CocoDot

把收藏的探店攻略和散落坐标收进自己的地图，规划顺路行程、离线看日落光线，打卡后导出不露坐标的纪念卡。

[简体中文](README.md) · [English](README.en.md)

[![Release](https://img.shields.io/github/v/release/yoruuuchan/cocodot?label=Release&color=2f6ef7)](https://github.com/yoruuuchan/cocodot/releases)
[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-161618)](LICENSE)
[![Web Demo](https://img.shields.io/badge/Web%20Demo-Live-2f6ef7)](https://urbex.yoru-and-akari.dev/)
[![Android](https://img.shields.io/badge/Android-gms%20%7C%20foss-34c759)](https://urbex.yoru-and-akari.dev/download/)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-01-hero-akari.png" alt="CocoDot akari 浅色主题界面，地图搭配底部抽屉和分类标点" width="100%" />
      <br />
      <sub>浅色主题 <code>akari</code>（<code>amap://styles/normal</code>）· 地图伴生抽屉与分类标点</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-02-hero-yoru.png" alt="CocoDot yoru 深色主题界面，夜间底图和行程视图" width="100%" />
      <br />
      <sub>深色主题 <code>yoru</code>（<code>amap://styles/darkblue</code>）· 夜间地图与行程视角</sub>
    </td>
  </tr>
</table>

</div>

CocoDot 是一个本地优先的开源地点收藏和行程工具，有网页版（PWA）和 Android 原生包。不管是周末 Citywalk、咖啡探店，还是城市建筑摄影和户外踩点，你都可以把零散攻略、带定位的照片和坐标收到同一张地图里，走完按站打卡，顺手导出默认隐藏精确坐标的纪念卡。

## 目录

- [先试一下和怎么装](#先试一下和怎么装)
- [动效速览](#动效速览)
- [能拿它干什么](#能拿它干什么)
- [技术细节和实测数据](#技术细节和实测数据)
- [本地开发和自己部署](#本地开发和自己部署)
- [高德服务、数据合规与隐私](#高德服务数据合规与隐私)
- [开源许可与致谢](#开源许可与致谢)

## 先试一下和怎么装

### 网页版直接用（免登录）

打开 [https://urbex.yoru-and-akari.dev/](https://urbex.yoru-and-akari.dev/) 就能直接体验。所有数据存在你当前浏览器的 IndexedDB 里，默认加载带署名的开放矢量底图。

想切到高德底图、用上驾车/步行/公交贴路算路，或者用高德 MCP 查天气找周边，按这 3 步填自己的 Key 就行：

1. 去 [高德开放平台控制台](https://lbs.amap.com/) 做完个人实名认证，建一个应用，添加两把 Key：**Web 端（JS API）**（含 Key 和安全密钥 `jscode`）和 **Web 服务**（Key）。
2. 在 CocoDot 里打开「设置 → 地图与服务 → 高德地图 Key」进入「高德地图设置」，按界面指引填进去。设置页附有可点击的应用内《隐私说明》和高德隐私权政策链接。Key 默认掩码显示，只存在当前设备本地。
3. 填完 Web 端 Key，就能切换高德矢量、卫星、实时路况和 3D 建筑，开启实时贴路算路。在标着「可选 · 解锁高德 MCP 天气与周边」的栏位填上 **Web 服务 Key** 后，CocoDot 会自动复用这把 Key 调高德 MCP（`maps_weather`、`maps_around_search`、`maps_text_search`），不用再单独申请 MCP Key。

> 浏览器定位需要在 HTTPS 或 `localhost` 下运行。精度在 100 米以内时，地图会显示当前位置和误差圈；精度不够时直接在地图上手动点选。你也可以通过浏览器的「添加到主屏幕」把它装成 PWA，离线打开时会给重连入口。

### Android 安装包（`v1.4.0` / `versionCode 7`）

去 [官方下载页](https://urbex.yoru-and-akari.dev/download/) 或 [GitHub Releases](https://github.com/yoruuuchan/cocodot/releases) 下载 APK。每个版本都附带 `SHA256SUMS.txt`，装之前可以核对哈希。

| 安装包 | 体积 | 定位实现 | 含专有 GMS | 开源许可 | 适合谁 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CocoDot-v1.4.0-android-gms.apk`（`gms` 标准版） | `13.29 MiB` | Google Play Services 融合定位 | 包含 `play-services-location` 等客户端库 | `AGPL-3.0-only` + [AGPL §7 额外许可](ADDITIONAL_PERMISSION.md) | 常规带谷歌服务的 Android 手机（日常推荐） |
| `CocoDot-v1.4.0-android-foss.apk`（`foss` 纯净开源版） | `11.89 MiB` | AOSP 原生 `LocationManager` | 零 GMS（DEX `com/google/android/gms/` 命中 `0`） | 全包纯 `AGPL-3.0-only` 自由分发和再构建 | 无谷歌框架设备、纯净开源与隐私偏好用户 |

> 两个版本共用应用 ID `dev.yoruandakari.urbexroute` 和同一把签名证书，可以直接覆盖升级。跨版本升级或互换版本前，建议先去「设置 → 数据与备份」导出一份完整 ZIP 备份。

## 动效速览

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-01-liquid-glass-themes.gif" alt="90 Hz 液态玻璃三档抽屉拖动和 akari/yoru 双主题切换" width="100%" />
      <br />
      <sub>90 Hz 液态玻璃三档抽屉与 <code>akari</code> / <code>yoru</code> 双主题</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-02-guide-mcp-route.gif" alt="整篇攻略批量拆店、高德 MCP 排程和实时贴路折线演示" width="100%" />
      <br />
      <sub>整篇攻略批量拆店 · 高德 MCP 排程 · 贴路折线</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-03-sun-compass-rays.gif" alt="Coco 光影罗盘拖动时间滑杆实时更新太阳射线和阴影线" width="100%" />
      <br />
      <sub>Coco 光影罗盘实时射线与日照扇区</sub>
    </td>
  </tr>
</table>

## 能拿它干什么

### 收集地点，或者把整篇攻略直接拆上地图

你在小红书、群聊、相册和 AI 对话里攒下来的零散线索，都能很快落成带分类、参考图和状态的地图点位。

- **桌面「地点库」和空库引导**：电脑端提供独立「地点库」面板，方便集中浏览、搜索、筛选和管理地点。地点库为空时会给出上手引导入口，首次进入也有四步交互式聚光导览，之后随时能在设置里重看。
- **粘贴链接识别与 Android 系统分享**：在桌面添加地点时直接粘贴链接，或在手机任意 App 点「分享」把链接、文本或照片送进 CocoDot。外部链接默认只在本地解析，只有你明确点了「联网识别」才会发起抓取，不会静默外发。
- **整篇攻略批量拆店**：在添加地点里打开「整篇攻略批量拆店」，粘一整篇探店长文或 Citywalk 清单进去。先点「拆解店铺」提取候选店名，再点「高德校对位置」核对坐标和行政区，最后点「一键批量存入地点库」。
- **外部地点清单与可选私人中转**：在「添加地点 → 整篇攻略批量拆店 · 地点清单」中支持导入 JSON 清单文件、直接粘贴清单，或配对自托管的独立私人中转服务（见 [私人中转手册](backend/RELAY.md)），让外部 AI 助手在手机离线时投递地点草稿。打开应用自动收到「待确认」列表，逐条校对位置、地图落针或查重合并后再入库；草稿和中转凭证仅留本机，不随正式备份导出。
- **外部 AI 落图桥和可选 AI 助手**：内置「复制外部 AI 提示词」按钮，可以把 ChatGPT、豆包等工具写出的行程清单直接接进来落图。如果你在「设置 → AI 助手（可选）」里填了自己的 OpenAI 兼容接口（支持一键调 `/models`「拉取模型」快捷点选模型，凭据只存在当前设备本地、不随备份导出），还能勾选「用 AI 精细拆解」处理复杂长文。
- **照片 EXIF 识位和经纬度秒认**：选图时自动读出 EXIF GPS 坐标和拍摄日期；照片没带定位信息也会保留为参考图，并给温和提示。纯文本坐标支持十进制度、度分、度分秒即时识别，能一键切 WGS-84 / GCJ-02 或对调经纬度。
- **单手速记、去重合并和状态筛选**：出门随手一按就能落点；附近撞到重复点位可以一键「合并补充」，保留原来的备注和参考图不覆盖。地点支持按城市、行政区、距离（按当前定位或地图选点）、最近更新、场景标签和合集筛选，并带已去过、禁行、暂缓、置顶微标。

<p align="center">
  <img src="docs/assets/showcase/fig-03-multi-spot-parse.png" alt="添加地点里的整篇攻略批量拆店、外部 AI 提示词复制和照片 EXIF 识位" width="88%" />
  <br />
  <sub>添加地点「整篇攻略批量拆店」：复制外部 AI 提示词、拆解店铺、高德校对位置与一键批量存入地点库</sub>
</p>

### 顺路排线，顺便用高德 MCP 看天气找周边

路线规划把看天气、找周边、算耗时、看贴路折线和唤起导航接在了一起，已保存的路线也能快速复用和整理。

- 在路线规划页打开 **Citywalk 灵感排程**，勾上「顺手找周边好店（高德 MCP）」点「生成顺路行程」。顶部胶囊会显示「高德 MCP · 实时天气」和「高德 MCP · 周边发现」，站点卡片标出「日落高光」和「高德周边推荐」，确认后一键「应用到当前路线」。
- 支持驾车、步行、公交三种实时贴路算路。拖一拖调顺序，或者点「建议顺序」，每段都会算真实通勤耗时并画出贴路折线；某一段算失败了可以单独重试。
- 实地走的时候按站打卡，打卡会自动把地点标成「已去过」，点导航直接把下一站交给高德地图 App 或浏览器。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-04-citywalk-mcp-planner.png" alt="路线规划 Citywalk 灵感排程，显示高德 MCP 实时天气和周边发现" width="100%" />
      <br />
      <sub>路线规划「Citywalk 灵感排程」：复用 Web 服务 Key 启用高德 MCP 实时天气与周边发现</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-06-amap-routing.png" alt="高德驾车、步行和公交三模式实时贴路算路与按站打卡" width="100%" />
      <br />
      <sub>驾车 / 步行 / 公交全模式实时贴路算路（内存级渲染，永不落盘）</sub>
    </td>
  </tr>
</table>

### 离线看光线、3D 俯瞰和空域参考

给建筑摄影、蹲日落和航拍行前核查准备的工具箱，全部贴着地图展开，不挡操作视口。

- **Coco 光影罗盘（纯离线天文引擎）**：不联网，也不调任何第三方付费接口。按精确太阳天文公式算出任意地点和日期的日出、日落、蓝调时刻、黄金时刻、太阳高度角和真北方位角，地图上实时画太阳入射射线、阴影延伸线和日照扇区。内置苹果风日历与春分/夏至/秋分/冬至快捷日期，时间滑杆自动磁吸日出、黄金时刻、正午与日落，手机端沿用三档液态玻璃抽屉并支持把光线射线常驻地图。
- **3D 俯瞰取景彩蛋 HUD**：在手机端首页底栏连点版本号 10 次可触发高空俯冲彩蛋，切到深炭色 `amap://styles/dark` 3D 建筑和倾斜视角，出发前就能看清机位朝向、视线遮挡和街区纵深。
- **中立合规空域参考叠层**：两套底图都支持本地导入 GeoJSON / KML 矢量参考层，也支持自带认证的 HTTPS XYZ 瓦片层。认证凭证独立隔离存在当前设备本地，**不会**随分享配置或 ZIP 备份外泄。内置美国 FAA UASFM、欧洲 ED-269（支持自定义成员国 NAA 端点和离线导入）以及 OpenAIP BYO-Key 参考层；中国大陆场景提供 WGS-84 坐标一键复制，以及 UOM / DJI GEO 官方核验入口。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-05-sun-compass.png" alt="Coco 光影罗盘离线天文计算，显示日照扇区和六项光照时刻" width="100%" />
      <br />
      <sub>Coco 光影罗盘：纯离线天文引擎，实时叠加入射射线、阴影线与日照扇区</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-08-3d-airspace-flavors.png" alt="3D 俯瞰取景 HUD、空域参考叠层、高德地图设置和双版本下载页" width="100%" />
      <br />
      <sub>3D 俯瞰取景 HUD、空域参考叠层、「高德地图设置」与 <code>foss</code> / <code>gms</code> 双包发行</sub>
    </td>
  </tr>
</table>

### 导出不泄密的分享卡

发朋友圈、小红书或者留档时，默认不暴露精确坐标。

- **完赛纪念卡**：路线全部打卡完成后自动生成，按真实站点数量自适应高度，细线串起整条路线。
- **单地点竖版名片卡**：带封面图、类别、城市和笔记摘要，直接能发。
- **「共享我的位置」位置卡**：只配高德 JS Key 也能逆地理编码。默认打开「隐藏经纬度坐标」并使用通用导出文件名，图上只留地名、行政区、详细地址和记录时间；只有你手动关掉开关，才会附带 GCJ-02 / WGS-84 坐标和定位精度。

<p align="center">
  <img src="docs/assets/showcase/fig-07-redacted-share-cards.png" alt="完赛纪念卡、单地点竖版名片卡和默认隐藏经纬度的位置卡" width="88%" />
  <br />
  <sub>公域友好分享：完赛纪念卡、竖版地点名片卡与默认隐藏经纬度的位置卡</sub>
</p>

### 本地存数据，随时带走

- **本地优先存储**：网页版和 Android 本地模式把地点、照片、路线、进度和设置存在当前设备的 IndexedDB 里，不用注册账号。想要多设备私有同步时，可以接仓库里自带的 FastAPI + SQLite 自托管后端。
- **开放格式双向迁移**：支持 WGS-84 的 GeoJSON 导入导出（单文件上限 16 MiB、20,000 个点），支持 KML / GPX 双向导入导出（导入自动过滤 `<NetworkLink>` 并汇报去重和越界统计），以及打包地点、照片、软删除记录、路线、打卡进度、合集和常用出发点的完整 ZIP 备份（导入前会先校验）。
- **离线数据保护与更新提醒**：界面提示本机持久存储状态，附带温和的 14 天备份提醒，同步提供零 GMS 的 `foss` 纯净开源 Android 包；应用支持在首页底栏和设置页检查新版本（Android 端可应用内下载对应风味安装包、校验 SHA-256 并交由系统安装器原地升级，可在「设置 → 高级」关闭自动检查）。

## 技术细节和实测数据

想看高德各接口的调用方式、合规边界，或者 90 Hz 液态玻璃的真机帧率数据，可以展开下面两块。

<details>
<summary>高德开放平台接口与合规边界明细</summary>

| 高德能力模块 | 调用方式 / 接口 | 在 CocoDot 里的作用 | 合规与存储边界 |
| :--- | :--- | :--- | :--- |
| **高德 MCP（零额外门槛）** | 自动复用已有 **Web 服务 Key** 调用 `maps_weather`、`maps_around_search`、`maps_text_search` | 在「Citywalk 灵感排程」查沿途天气、找周边顺路好店并快速落点，不用单独配 MCP Key | 仅用户显式触发，即时查询展示，服务端零缓存 |
| **多模态底图渲染** | JS API 2.0（矢量 / 卫星 / 实时路况 / 3D 建筑；样式 `amap://styles/normal` / `darkblue` / `dark`） | `akari` 浅色日间矢量默认用官方 `amap://styles/normal`，`yoru` 用 `darkblue`，FPV 3D 用 `dark` | 运行时按需加载，原生完整渲染高德 Logo 与动态审图号，移动端左下角安全抬升避让底部手势条；不打包、不缓存瓦片 |
| **全模式实时贴路算路** | JS API 2.0 算路 / `v5/direction/*`（驾车 / 步行 / 公交） | 拖动调序或一键「建议顺序」后，逐段算真实通勤耗时并画贴路折线；算不出的单段可独立重试 | 严格内存级渲染，临时折线永不落盘、绝不写入备份或导出文件 |
| **地点检索与逆地理** | `v5/place/text`、`v3/geocode/regeo` | 关键词落点、「高德校对位置」批量补全行政区与地址、位置卡纯 JS Key 逆地理 | 仅在用户主动触发检索或逆地理时发送坐标；服务端无缓存 |
| **安全密钥反代** | 同源 `/_AMapService` 反代注入 `jscode` | 自托管模式不在浏览器暴露明文安全密钥 | `/_AMapService` 鉴权保护并剔除客户端透传凭证 |
| **外部导航深链** | `uri.amap.com` / Android Intent Scheme | 行程中到站打卡（一键标为「已去过」），把下一站交给高德地图 App 或浏览器导航 | 仅传递导航所需的目标点信息，不集成专有导航 SDK |

</details>

<details>
<summary>90 Hz 液态玻璃渲染预算与真机实测（vivo V2405A）</summary>

- **三档玻璃分层**：按 `prism`（地图浮动宿主实时折射）、`dew`（轻量控制按钮）、`veil`（阅读面轻雾）分层渲染。整屏拖拽和弹簧归位期间自动切到 `data-glass-motion="true"` 哑光降级，守住 11.1 ms 的 90 Hz 单帧预算。
- **真机实测**：在 vivo V2405A（90 Hz）上，液态玻璃抽屉拖拽卡顿率降到 **2.07%**，`DisplayPresentTime` P95 为 **11.18 ms**。
- **可访问性与系统一致行为**：完整支持 `akari` 浅色和 `yoru` 深色主题、彻底关闭玻璃（全界面哑光高对比度）、系统减少动效（`prefers-reduced-motion`）以及统一的 Android 硬件返回栈。详细规范见 [CocoDot 设计系统](docs/cocodot-design-system.md)。

</details>

## 本地开发和自己部署

> 环境要求：后端需要 `uv` 和 Python 3.12–3.14；前端需要 Node.js 24+ 和 npm；从源码编译 Android 需要 JDK 21、Android SDK Platform 37 和仓库内置 Gradle Wrapper（详见 [构建说明](BUILDING.md)）。

### 跑起 Mock 服务（快速联调）

在仓库根目录运行：

```powershell
uv sync --locked --python 3.12
uv run --locked python -m urbex.mock
```

Mock 服务监听 `http://127.0.0.1:8001`，测试密码是 `urbex-mock-only`，接口文档在 `http://127.0.0.1:8001/docs`。每次启动会生成一套独立的虚构数据，正常退出时自动清理临时数据库。

### 跑起持久化后端（FastAPI + SQLite）

1. 复制 `.env.example` 为 `.env`，填上 `URBEX_SITE_PASSWORD`，再在本地生成一个 `URBEX_SESSION_SECRET`：
   ```powershell
   uv run --locked python -c "import secrets; print(secrets.token_urlsafe(32))"
   ```
2. 本机 HTTP 联调时把 `URBEX_COOKIE_SECURE` 设为 `false`。生产 HTTPS 部署保持 `true`，把 `URBEX_WEB_ORIGIN` 设为站点完整 origin（比如 `https://map.example.com`）。
3. 想在后端统一配高德服务的话，在 `.env` 里填 `URBEX_AMAP_JS_KEY`、`URBEX_AMAP_JS_SECURITY_CODE`（走 `/_AMapService` 反代注入，不下发明文）和 `URBEX_AMAP_WEB_SERVICE_KEY`（可选数字签名 `URBEX_AMAP_WEB_SERVICE_PRIVATE_KEY`）。
4. 在仓库根目录启动：

```powershell
uv run --locked uvicorn urbex.app:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log
```

API 地址在 `http://127.0.0.1:8000/api/v1`，交互文档在 `/docs`，OpenAPI JSON 在 `/openapi.json`。不配高德 Key 也能照常跑地点、图片、路线清单和备份。环境变量含义和上线核对项见：[高德 Key 配置指引](docs/amap-key-guide.md) · [后端架构](docs/backend-architecture.md) · [前端交接](docs/frontend-handoff.md) · [设计系统](docs/cocodot-design-system.md)。

### 构建并同源运行整站

```powershell
npm ci --prefix frontend
npm run build --prefix frontend
```

FastAPI 检测到 `frontend/dist/index.html` 时，会直接在 `http://127.0.0.1:8000/` 托管站点页面，并同源提供 `/api/v1` 和 `/_AMapService`。构建目录和仓库分开时，用 `URBEX_FRONTEND_DIST` 指定路径。

生产环境放一层 HTTPS 反向代理，把整个站点转发给同一个 FastAPI 实例并保留原始 `Host`，同时保持 `URBEX_WEB_ORIGIN` 为公网 HTTPS origin、`URBEX_COOKIE_SECURE=true`。

日常前端开发在 `frontend/` 下运行：
- `npm run dev`：联调本地 Mock（`127.0.0.1:8001`）
- `npm run dev:live`：联调本地持久化后端（`127.0.0.1:8000`）

### 可选 HEIC / HEIF 解码与 Android 编译

后端默认支持 JPEG、PNG、WebP 和 AVIF 解码，不含 `pillow-heif`。需要在自己管的本机环境开启 HEIC / HEIF 解码时，在仓库根目录执行下面任一条：

```sh
uv sync --extra heif
pip install ".[heif]"
```

> 官方不发布捆绑上游 `pillow-heif` 二进制 wheel 的 Docker 镜像或后端预编译包。Android `gms` 和 `foss` 双版本编译步骤见 [构建说明](BUILDING.md)。

### 测试、代码检查和契约生成

当前 `v1.4.0` 自动化测试共 **539 项**（前端 Vitest **398 项** + 后端 Pytest **141 项**），配齐了 Ruff 规范检查、TypeScript 类型检查和 CI 合规门禁：

```powershell
# 后端测试、Lint 与 OpenAPI 原始契约生成
uv run --locked pytest -q
uv run --locked ruff check backend
uv run --locked ruff format --check backend
uv run --locked python -m urbex.contract

# 生成 TypeScript 契约类型（需要 Node.js 与 npm）
npm ci --prefix contracts
npm run generate --prefix contracts

# 前端单测、类型检查与生产构建
npm run test --prefix frontend
npm run typecheck --prefix frontend
npm run build --prefix frontend
```

契约产物：[OpenAPI 3.1](contracts/openapi.json) · [TypeScript 类型](contracts/api.d.ts) · [请求和响应样例](contracts/examples.json)。

## 高德服务、数据合规与隐私

> 下面这些说明只针对第三方地图和开放平台服务的使用合规，不对 CocoDot 开源代码本身附加任何软件许可限制（符合 AGPL §7 边界）。

- **地图来源和独立性**：用高德底图时，地图数据来源于高德地图。`akari` 浅色日间矢量默认用官方 `amap://styles/normal` 样式（`yoru` 用 `amap://styles/darkblue`，FPV 3D 用 `amap://styles/dark`），完整保留高德 JS API 渲染的 Logo 和动态审图号控件，并在移动端左下角安全抬升避开手势条。衍生部署请不要删除、遮挡或改写审图号。CocoDot 是独立开源项目，与高德、Esri、DJI、Google 等第三方服务商没有隶属、赞助或背书关系。
- **个人免费额度和商用许可**：高德开放平台个人认证免费额度仅限个人学习研究等非商业用途。如果你把 CocoDot 面向公众开放、由企业或组织运营，或者用于直接/间接营利场景，部署方和运营方须自行向高德开放平台办理对应技术服务许可。本仓库和官方发行包（Web / Android APK）**不含任何高德 Key**；自建部署或自行编译 APK 时，不要把真实 Key 写进仓库或打包分发。
- **数据使用和存储红线**：后端不缓存任何高德 API 响应，Service Worker 只缓存离线降级页、不缓存地图瓦片；应用不提供高德瓦片或离线地图包下载。驾车、步行、公交的实时贴路折线只在内存即时渲染，永不落盘、不写入导出或备份文件。导出的 GeoJSON / KML / GPX / ZIP 或行程文本里如果含高德逆地理编码地址，仅供个人备份与使用，不得公开再分发、汇编建库或用于模型/算法训练。
- **隐私说明**：公开演示默认用带署名的开放矢量底图（OpenFreeMap / OpenMapTiles / OpenStreetMap）。启用高德服务时，高德软件有限公司作为独立个人信息处理者按其政策处理请求数据。[隐私说明](PRIVACY.md) 写明了高德独立处理者披露、高德 MCP 联网范围、[高德地图开放平台隐私权政策](https://lbs.amap.com/pages/privacy/) 可点击链接，以及未满 14 周岁未成年人监护人条款。

## 开源许可与致谢

- **主许可**：CocoDot 原创源码采用 GNU Affero General Public License v3.0 only（`AGPL-3.0-only`）。官方发行版的对应源码和构建脚本随版本提供；如果你通过网络向他人提供修改版服务，须按 AGPL §13 向该实例用户提供正在运行的修改版对应源码。
- **Android 双版本许可披露**：
  - `foss` 纯净开源版（`CocoDot-v1.4.0-android-foss.apk`，`11.89 MiB`）：不含任何专有 GMS 组件（DEX `com/google/android/gms/` 命中 `0`），全包按 `AGPL-3.0-only` 自由分发和再构建。
  - `gms` 标准版（便利构建，`CocoDot-v1.4.0-android-gms.apk`，`13.29 MiB`）：包含专有 Google Play Services 客户端库（不受 AGPL-3.0 覆盖）。本项目在 [ADDITIONAL_PERMISSION.md](ADDITIONAL_PERMISSION.md) 里按 AGPL §7 授予与 GMS 链接及分发的额外许可，下游接收者可依 AGPL §7 自行移除该额外许可。
- **法务和合规文档**：
  [GNU AGPL v3.0](LICENSE) · [GMS 额外许可](ADDITIONAL_PERMISSION.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [资产许可](ASSET_LICENSE.md) · [商标与项目标识](TRADEMARKS.md) · [隐私说明](PRIVACY.md) · [参与贡献](CONTRIBUTING.md)
- **AI 辅助开发说明**：开发过程使用了 AI 编码助手（包括 OpenAI Codex 和 Google Antigravity）。所有引用和移植的第三方源码都在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 里完整保留了原作者出处和许可条款。
- **开放生态致谢**：感谢 OpenFreeMap / OpenMapTiles / OpenStreetMap 贡献者提供开放矢量底图，感谢 Geist 和 Noto Sans SC 开源字体作者，以及 NASA Earth Observatory / Visible Earth 和 GEBCO 提供的开放地球影像素材（见 [frontend/public/earth/CREDITS.md](frontend/public/earth/CREDITS.md)）。
