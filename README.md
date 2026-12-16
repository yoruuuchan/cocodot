<div align="center">

# CocoDot

**把刷到的探店攻略和 AI 行程钉上地图，借高德 MCP 看天气找周边、离线看日落光线，实地按站打卡并输出不泄密的纪念卡。**

[简体中文](README.md) · [English](README.en.md)

[![Release](https://img.shields.io/github/v/release/yoruuuchan/urbex-route?label=Release&color=2f6ef7)](https://github.com/yoruuuchan/urbex-route/releases)
[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-161618)](LICENSE)
[![Web Demo](https://img.shields.io/badge/Web%20Demo-Live-2f6ef7)](https://urbex.yoru-and-akari.dev/)
[![Android](https://img.shields.io/badge/Android-gms%20%7C%20foss-34c759)](https://urbex.yoru-and-akari.dev/download/)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-01-hero-akari.png" alt="CocoDot akari 浅色主题：液态玻璃抽屉与地图标点" width="100%" />
      <br />
      <sub>浅色主题 <code>akari</code>（<code>amap://styles/normal</code>）· 地图伴生抽屉与分类标点</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-02-hero-yoru.png" alt="CocoDot yoru 深色主题：夜间底图与行程视角" width="100%" />
      <br />
      <sub>深色主题 <code>yoru</code>（<code>amap://styles/darkblue</code>）· 夜间地图与行程视角</sub>
    </td>
  </tr>
</table>

</div>

CocoDot 是一款本地优先的开源地点收藏、行程排程与时空踩点工具（Web PWA + Android 原生封装）。无论是周末 Citywalk 与咖啡探店，还是城市建筑摄影与户外探索，都可以把零散的文字攻略、照片位置和灵感坐标收进同一张地图，在线下按站打卡并输出默认隐藏精确坐标的纪念卡片。

---

## 目录

- [立即体验（30 秒上手）](#立即体验30-秒上手)
- [动效速览](#动效速览)
- [核心功能一览](#核心功能一览)
- [本地开发与自托管部署](#本地开发与自托管部署)
- [高德服务、数据合规与隐私说明](#高德服务数据合规与隐私说明)
- [开源许可、双风味披露与致谢](#开源许可双风味披露与致谢)

---

## 立即体验（30 秒上手）

### 1. 在线 Web Demo（免登录、本地优先）

直接打开 **[https://urbex.yoru-and-akari.dev/](https://urbex.yoru-and-akari.dev/)** 即可体验完整本地工作流。数据存在你自己的浏览器 IndexedDB 中，默认加载带署名的开放矢量底图。

想体验高德底图、全模式实时贴路算路与高德 MCP 查天气和找周边，只需 3 步：

1. 前往 [高德开放平台控制台](https://lbs.amap.com/) 完成个人实名认证，创建应用并添加两把 Key：**Web 端（JS API）**（含 Key 与安全密钥 `jscode`）和 **Web 服务**（Key）。
2. 在 CocoDot 打开 **「设置 → 地图与服务 → 高德地图 Key」** 进入 **「高德地图设置」**（界面内附可点击的应用内《隐私说明》与高德隐私权政策链接），按三步指引填入自己的 Key（默认掩码保护，仅存在当前设备本地配置中）。
3. 填入 Web 端 Key 即可切换高德矢量 / 卫星 / 路况 / 3D 建筑并开启驾车 / 步行 / 公交实时贴路算路；在标有 **「可选 · 解锁高德 MCP 天气与周边」** 的栏位填入 **Web 服务 Key** 后，CocoDot 会**自动复用这把 Key 调用高德 MCP**（实时天气 `maps_weather`、周边发现 `maps_around_search`、文本检点 `maps_text_search`），**无需再单独申请或配置 MCP Key**。

> 提示：浏览器设备定位需在 **HTTPS** 或 `localhost` 下运行。定位精度在 100 米以内时地图会显示当前位置与误差圈，精度不足时可直接在地图手动选点。支持通过浏览器「添加到主屏幕」安装为 PWA，离线打开时提供重连入口。

### 2. Android 双风味安装包下载（`v1.3.1` / `versionCode 5`）

从 **[官方下载页](https://urbex.yoru-and-akari.dev/download/)** 或 **[GitHub Releases](https://github.com/yoruuuchan/urbex-route/releases)** 获取 `v1.3.1` APK（随版本附 `SHA256SUMS.txt` 校验清单，安装前可核对哈希）：

| 安装包与风味 | 体积 | 定位实现 | 是否含专有 GMS | 开源许可范围 | 适用人群 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`CocoDot-v1.3.1-android-gms.apk`**（`gms` 标准版） | `13.22 MiB` | Google Play Services 融合定位 | 包含 `play-services-location` 等客户端库 | 代码为 `AGPL-3.0-only` + [AGPL §7 额外许可](ADDITIONAL_PERMISSION.md) | 常规带谷歌服务的 Android 手机（日常推荐） |
| **`CocoDot-v1.3.1-android-foss.apk`**（`foss` 纯净开源版） | `11.82 MiB` | AOSP 原生 `LocationManager` | **零 GMS**（DEX `com/google/android/gms/` 命中 `0`） | 全包纯 **`AGPL-3.0-only`** 自由分发与再构建 | 无谷歌框架设备、纯净开源与隐私偏好用户 |

> 两个风味共用应用 ID `dev.yoruandakari.urbexroute` 与同一签名证书，支持不卸载原地覆盖升级；跨版本升级或互换风味前，建议先在 **「设置 → 数据与备份」** 导出一份完整 ZIP 备份。

---

## 动效速览

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-01-liquid-glass-themes.gif" alt="90 Hz 液态玻璃三档抽屉与 akari/yoru 双主题切换" width="100%" />
      <br />
      <sub>90 Hz 液态玻璃三档抽屉与 <code>akari</code> / <code>yoru</code> 双主题</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-02-guide-mcp-route.gif" alt="整篇攻略批量拆店、Citywalk 灵感排程（高德 MCP）与实时贴路折线" width="100%" />
      <br />
      <sub>整篇攻略批量拆店 · 高德 MCP 排程 · 贴路折线</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/showcase/gif-03-sun-compass-rays.gif" alt="Coco 光影罗盘拖动时间滑杆实时更新太阳入射射线与阴影线" width="100%" />
      <br />
      <sub>Coco 光影罗盘实时射线与日照扇区</sub>
    </td>
  </tr>
</table>

---

## 核心功能一览

### 1. 多源收点与整篇攻略批量拆店

把你在社媒、群聊、相册和 AI 对话里攒下的零碎线索，用最短路径变成带分类、参考图和状态的地图点位：

- **Android 系统分享直达**：在任意 App 点「分享」，直接把链接、文本或照片送进 CocoDot；外部链接默认仅在本地解析，必须由你显式点击「联网识别」才会发起抓取，绝不静默外发。
- **添加地点 →「整篇攻略批量拆店」**：粘贴一整篇小红书探店长文或 Citywalk 清单，点 **「拆解店铺」** 批量提取候选店名，点 **「高德校对位置」** 核验坐标与行政区，再点 **「一键批量存入地点库」** 批量落图。
- **外部 AI 落图桥 + 「设置 → AI 助手（可选）」**：内置 **「复制外部 AI 提示词」** 按钮，方便直接承接 ChatGPT、豆包等外部工具生成的行程清单；如已在 **「设置 → AI 助手（可选）」** 配置个人 OpenAI 兼容模型接口（支持一键调用 `/models` **「拉取模型」** 快捷点选可用模型，凭据仅隔离保存在当前设备本地、不随备份导出），也可按需勾选 **「用 AI 精细拆解」** 提升复杂长文提取精度。
- **照片 EXIF 识位与经纬度秒认**：选图自动提取 EXIF GPS 坐标与拍摄日期（无定位信息时保留为参考图并温和提示）；纯前端即时识别十进制度、度分、度分秒格式坐标，支持 WGS-84 / GCJ-02 切换与经纬度一键对调。
- **单手闪电速记与重复点合并**：户外随手一按即可落点入库；附近命中重复点位时一键「合并补充」，保留原备注与原参考图不覆盖。
- **分类、状态与筛选体系**：支持按城市、行政区、距离（基于当前定位或地图选点）、最近更新、场景标签与合集筛选；点位带已去过、禁行、暂缓、置顶状态微标；首次进入提供五步交互式聚光新手导览，随时可在设置里重看。

<p align="center">
  <img src="docs/assets/showcase/fig-03-multi-spot-parse.png" alt="整篇攻略批量拆店、外部 AI 落图桥与照片 EXIF 识位" width="88%" />
  <br />
  <sub>添加地点「整篇攻略批量拆店」：复制外部 AI 提示词、拆解店铺、高德校对位置与一键批量存入地点库</sub>
</p>

---

### 2. 高德开放平台全栈能力 × 零门槛高德 MCP

CocoDot 整合高德开放平台全栈服务，把「看天气、找周边、算耗时、贴路预览、唤起导航」收进同一条操作链。在路线规划页打开 **「Citywalk 灵感排程」**，勾选 **「顺手找周边好店（高德 MCP）」** 后点击 **「生成顺路行程」**，顶部轨迹胶囊呈现 **「高德 MCP · 实时天气」** 与 **「高德 MCP · 周边发现」**，卡片标出 **「日落高光」** 与 **「高德周边推荐」** 徽标，确认后一键 **「应用到当前路线」**。

| 高德能力模块 | 调用方式 / 接口 | 在 CocoDot 中的具体作用 | 合规与存储边界 |
| :--- | :--- | :--- | :--- |
| **高德 MCP（零额外门槛）** | 自动复用已有 **Web 服务 Key** 调用 `maps_weather`、`maps_around_search`、`maps_text_search` | 在「Citywalk 灵感排程」查沿途天气、找周边顺路好店并快速落点，无需单独配置 MCP Key | 仅用户显式触发，即时查询展示，服务端零缓存 |
| **多模态底图渲染** | JS API 2.0（矢量 / 卫星 / 实时路况 / 3D 建筑；样式 `amap://styles/normal` / `darkblue` / `dark`） | `akari` 浅色日间矢量默认用官方 `amap://styles/normal`，`yoru` 用 `darkblue`，FPV 3D 用 `dark` | 运行时按需加载，原生完整渲染高德 Logo 与动态审图号，移动端左下角安全抬升避让底部手势条；不打包、不缓存瓦片 |
| **全模式实时贴路算路** | JS API 2.0 算路 / `v5/direction/*`（驾车 / 步行 / 公交） | 拖动调序或一键「建议顺序」后，逐段估算真实通勤耗时并绘制贴路折线；算不出的单段可独立重试 | **严格内存级渲染，临时折线永不落盘、绝不写入备份或导出文件** |
| **地点检索与逆地理** | `v5/place/text`、`v3/geocode/regeo` | 关键词落点、「高德校对位置」批量补全行政区与地址、位置卡纯 JS Key 逆地理 | 仅在用户主动触发检索或逆地理时发送坐标；服务端无缓存 |
| **安全密钥反代** | 同源 `/_AMapService` 反代注入 `jscode` | 自托管模式不在浏览器暴露明文安全密钥 | `/_AMapService` 鉴权保护并剔除客户端透传凭证 |
| **外部导航深链** | `uri.amap.com` / Android Intent Scheme | 行程中到站打卡（一键联动标为「已去过」），并把下一站交给高德地图 App 或浏览器导航 | 仅传递导航所需的目标点信息，不集成专有导航 SDK |

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-04-citywalk-mcp-planner.png" alt="路线规划 Citywalk 灵感排程：高德 MCP 实时天气与周边发现" width="100%" />
      <br />
      <sub>路线规划「Citywalk 灵感排程」：复用 Web 服务 Key 启用高德 MCP 实时天气与周边发现</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-06-amap-routing.png" alt="高德驾车、步行、公交三模式实时贴路算路与按站打卡" width="100%" />
      <br />
      <sub>驾车 / 步行 / 公交全模式实时贴路算路（内存级渲染，永不落盘）</sub>
    </td>
  </tr>
</table>

---

### 3. 时空踩点工具箱（光影罗盘 · 3D 俯瞰 · 空域参考）

面向建筑摄影、日落踩点与航拍行前核查，工具箱全部与地图伴生协同，不遮挡操作视口：

- **Coco 光影罗盘（纯离线天文引擎）**：零外网请求、零第三方付费接口。基于精确太阳天文公式计算任意地点与日期的日出、日落、蓝调时刻、黄金时刻、太阳高度角与真北方位角；地图实时叠加太阳入射射线、阴影延伸线与日照扇区。手机端沿用统一三档液态玻璃抽屉，折叠态只显关键时间与方位不挡射线，半开拖拽实时时间滑杆，全展查阅六项光照时刻。
- **3D 俯瞰取景 HUD**：在深炭色 `amap://styles/dark` 3D 建筑与倾斜视角下辅助判断机位朝向、视线遮挡与街区纵深，提前演练构图。
- **中立合规空域参考叠层**：两套底图均支持本地导入 GeoJSON / KML 矢量参考层与自带认证的 HTTPS XYZ 瓦片层（认证凭证独立隔离存储，**绝不随分享配置或 ZIP 备份外泄**）；内置美国 FAA UASFM、欧洲 ED-269（支持自定义成员国 NAA 端点与离线导入）及 OpenAIP BYO-Key 参考层；中国大陆场景提供 WGS-84 坐标一键复制及 UOM / DJI GEO 官方核验入口。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-05-sun-compass.png" alt="Coco 光影罗盘：离线天文计算、日照扇区与六项光照时刻" width="100%" />
      <br />
      <sub>Coco 光影罗盘：纯离线天文引擎，实时叠加入射射线、阴影线与日照扇区</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/fig-08-3d-airspace-flavors.png" alt="3D 俯瞰取景 HUD、空域参考叠层、高德地图设置与双风味下载" width="100%" />
      <br />
      <sub>3D 俯瞰取景 HUD、空域参考叠层、「高德地图设置」与 <code>foss</code> / <code>gms</code> 双包发行</sub>
    </td>
  </tr>
</table>

---

### 4. 公域友好脱敏分享与 90 Hz 液态玻璃质感

- **默认脱敏的三类分享卡**：
  - **完赛纪念卡**：路线全部打卡完成后自动生成，随真实站点数量自适应高度，细线串联整条行程。
  - **单地点竖版名片卡**：保留封面图、类别、城市与笔记摘要，适合发朋友圈、小红书或留档。
  - **「共享我的位置」位置卡**：支持纯高德 JS Key 逆地理编码，默认开启 **「隐藏经纬度坐标」** 并使用通用导出文件名，图上仅保留地名、行政区、详细地址与记录时间；手动关闭开关后才附带 GCJ-02 / WGS-84 坐标与定位精度。
- **90 Hz 真机实测的液态玻璃动效**：
  - 按 `prism`（地图浮动宿主实时折射）、`dew`（轻量控制按钮）、`veil`（阅读面轻雾）三档分层渲染，整屏拖拽与弹簧归位期间自动切换 `data-glass-motion="true"` 哑光降级，守住 11.1 ms 的 90 Hz 单帧预算。
  - 在 vivo V2405A（90 Hz）真机实测中，液态玻璃抽屉拖拽卡顿率降至 **2.07%**，DisplayPresentTime P95 为 **11.18 ms**。
  - 完整支持 `akari` 浅色 / `yoru` 深色主题、彻底关闭玻璃（全界面哑光高对比度）、系统减少动效（`prefers-reduced-motion`）以及统一的 Android 硬件返回栈。详细视觉与交互规范见 [CocoDot 设计系统](docs/cocodot-design-system.md)。

<p align="center">
  <img src="docs/assets/showcase/fig-07-redacted-share-cards.png" alt="完赛纪念卡、单地点竖版名片卡与默认隐藏经纬度的位置卡" width="88%" />
  <br />
  <sub>公域友好分享：完赛纪念卡、竖版地点名片卡与默认隐藏经纬度的位置卡</sub>
</p>

---

### 5. 本地优先、自由迁移与纯净双包

- **本地优先存储**：Web 与 Android 本地模式把地点、照片、路线、进度与设置保存在当前设备的 IndexedDB 中，无需注册账号；同时提供可选的 FastAPI + SQLite 私有自托管后端，适合多设备同步。
- **开放格式双向迁移**：
  - **GeoJSON**：支持 WGS-84 地点导入导出（单文件上限 16 MiB、20,000 个点）。
  - **KML / GPX**：双向导入导出，导入自动过滤 `<NetworkLink>` 并反馈去重与越界统计。
  - **完整 ZIP 备份**：打包地点、照片、软删除记录、路线与打卡进度、合集及常用出发点，支持导入前校验与跨阶段恢复。
- **离线数据保护**：内置本机持久存储状态提示与温和的 14 天备份提醒，并同步提供零 GMS 的 `foss` 纯净开源 Android 包。

---

## 本地开发与自托管部署

> 环境要求：后端使用 `uv` 与 Python 3.12–3.14；前端需要 Node.js 24+ 与 npm；Android 源码构建需要 JDK 21、Android SDK Platform 37 与仓库内置 Gradle Wrapper（详见 [构建说明](BUILDING.md)）。

### 1. 启动 Mock（快速联调）

在仓库根目录运行：

```powershell
uv sync --locked --python 3.12
uv run --locked python -m urbex.mock
```

Mock 服务监听 `http://127.0.0.1:8001`，测试密码为 `urbex-mock-only`，可在 `http://127.0.0.1:8001/docs` 直接调试接口。每次启动会生成独立虚构数据，正常退出时自动清理临时数据库。

### 2. 启动持久化后端（FastAPI + SQLite）

1. 复制 `.env.example` 为 `.env`，设置 `URBEX_SITE_PASSWORD`，并在本地生成 `URBEX_SESSION_SECRET`：
   ```powershell
   uv run --locked python -c "import secrets; print(secrets.token_urlsafe(32))"
   ```
2. 本机 HTTP 联调时设置 `URBEX_COOKIE_SECURE=false`；生产 HTTPS 部署保持 `true`，并将 `URBEX_WEB_ORIGIN` 设为站点完整 origin（例如 `https://map.example.com`）。
3. 如需在后端统一配置高德服务，在 `.env` 填入 `URBEX_AMAP_JS_KEY`、`URBEX_AMAP_JS_SECURITY_CODE`（经 `/_AMapService` 反代注入，不下发明文）与 `URBEX_AMAP_WEB_SERVICE_KEY`（可选数字签名 `URBEX_AMAP_WEB_SERVICE_PRIVATE_KEY`）。
4. 从仓库根目录启动服务：

```powershell
uv run --locked uvicorn urbex.app:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log
```

API 地址为 `http://127.0.0.1:8000/api/v1`，交互文档位于 `/docs`，OpenAPI JSON 位于 `/openapi.json`。地点、图片、路线清单和备份均可独立于高德 Key 运行。各环境变量含义与上线核对项见：[高德 Key 配置指引](docs/amap-key-guide.md) · [后端架构](docs/backend-architecture.md) · [前端交接](docs/frontend-handoff.md) · [设计系统](docs/cocodot-design-system.md)。

### 3. 构建前端并同源运行整站

```powershell
npm ci --prefix frontend
npm run build --prefix frontend
```

FastAPI 检测到 `frontend/dist/index.html` 时，会在 `http://127.0.0.1:8000/` 直接托管站点页面，并同源提供 `/api/v1` 与 `/_AMapService`。如果构建目录与仓库分离，通过 `URBEX_FRONTEND_DIST` 指定路径。

生产环境由 HTTPS 反向代理将整个站点转发给同一个 FastAPI 实例并保留原始 `Host`，同时保持 `URBEX_WEB_ORIGIN` 为公网 HTTPS origin、`URBEX_COOKIE_SECURE=true`。

日常前端开发可在 `frontend/` 目录下运行：
- `npm run dev`：联调本地 Mock（`127.0.0.1:8001`）
- `npm run dev:live`：联调本地持久化后端（`127.0.0.1:8000`）

### 4. 可选 HEIC / HEIF 解码扩展与 Android 构建

后端默认安装支持 JPEG、PNG、WebP 与 AVIF 解码，不包含 `pillow-heif`。如需在自管本机环境开启 HEIC / HEIF 解码，在仓库根目录执行以下任一命令：

```sh
uv sync --extra heif
pip install ".[heif]"
```

> 说明：官方不发布捆绑上游 `pillow-heif` 二进制 wheel 的 Docker 镜像或后端预编译包。Android `gms` 与 `foss` 双风味源码构建步骤详见 [构建说明](BUILDING.md)。

### 5. 测试、代码检查与接口契约生成

当前 `v1.3.1` 自动化测试套件共 **354 项**（前端 Vitest **229 项** + 后端 Pytest **125 项**），配套 Ruff 规范检查、TypeScript 类型检查与 CI 合规门禁：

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

---

## 高德服务、数据合规与隐私说明

> 以下说明是针对**使用第三方地图与开放平台服务**时的合规提示，并非对 CocoDot 开源代码本身附加的软件许可限制（遵循 AGPL §7 边界）。

- **地图来源与独立性声明**：
  - 使用高德底图时，**地图数据来源于高德地图**。`akari` 浅色日间矢量默认采用高德官方 `amap://styles/normal` 样式（`yoru` 为 `amap://styles/darkblue`，FPV 3D 为 `amap://styles/dark`），完整保留高德 JS API 渲染的 Logo 与动态审图号控件，并在移动端左下角安全抬升避让手势条。请勿在衍生部署中删除、遮挡或擅自改写审图号。
  - **CocoDot 是独立开源项目，与高德、Esri、DJI、Google 等第三方服务商无隶属、赞助或背书关系。**
- **个人免费额度与商用许可提示**：
  - 高德开放平台个人认证免费额度**仅限个人学习研究等非商业用途**。若将 CocoDot 面向公众提供服务、由企业/组织运营或用于任何直接/间接获取收益的场景，部署方与运营方须自行向高德开放平台办理相应技术服务许可。
  - 本仓库与官方发行包（Web / Android APK）**不包含任何高德 Key**；自建部署或自行编译 APK 时，请勿将真实 Key 写入仓库或通过构建期变量打包分发。
- **数据使用与存储红线**：
  - 后端不缓存任何高德 API 响应，Service Worker 仅缓存离线降级页、不缓存地图瓦片；应用不提供高德瓦片或离线地图包下载。
  - 驾车 / 步行 / 公交**实时贴路折线仅在内存即时渲染，绝不落盘、绝不写入导出或备份文件**。
  - 导出物（GeoJSON / KML / GPX / ZIP）或行程文本中若包含来自高德逆地理编码的地址信息，**仅供个人备份与使用，不得公开再分发、汇编建库或用于模型/算法训练**。
- **隐私政策（已同步至 `v1.3.1`）**：公开演示默认使用带署名的开放底图（OpenFreeMap / OpenMapTiles / OpenStreetMap）；启用高德服务时，高德软件有限公司作为独立个人信息处理者按其政策处理请求数据。[隐私说明](PRIVACY.md) 已同步升级至 `v1.3.1`，完整包含高德独立处理者披露、高德 MCP 联网范围、[高德地图开放平台隐私权政策](https://lbs.amap.com/pages/privacy/) 可点击链接及未满 14 周岁未成年人监护人条款。

---

## 开源许可、双风味披露与致谢

- **主许可**：CocoDot 原创源码采用 **GNU Affero General Public License v3.0 only（`AGPL-3.0-only`）**。官方发行版的对应源码和构建脚本均随版本提供；通过网络向他人提供修改版服务时，须依 AGPL §13 向该实例用户提供正在运行的修改版对应源码。
- **Android 双风味许可披露**：
  - **`foss` 纯净开源版**（`CocoDot-v1.3.1-android-foss.apk`，`11.82 MiB`）：不含任何专有 GMS 组件（DEX `com/google/android/gms/` 命中 `0`），全包可纯按 `AGPL-3.0-only` 自由分发与再构建。
  - **`gms` 标准版（便利构建）**（`CocoDot-v1.3.1-android-gms.apk`，`13.22 MiB`）：包含专有 Google Play Services 客户端库（不受 AGPL-3.0 覆盖）。本项目通过 [ADDITIONAL_PERMISSION.md](ADDITIONAL_PERMISSION.md) 依 AGPL §7 授予与 GMS 链接及分发的额外许可，下游接收者可依 AGPL §7 自行移除该额外许可。
- **配套法务与合规文档**：
  [GNU AGPL v3.0](LICENSE) · [GMS 额外许可](ADDITIONAL_PERMISSION.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [资产许可](ASSET_LICENSE.md) · [商标与项目标识](TRADEMARKS.md) · [隐私说明](PRIVACY.md) · [参与贡献](CONTRIBUTING.md)
- **AI 辅助开发透明说明**：CocoDot 的开发过程使用了 AI 编码助手（包括 OpenAI Codex 与 Google Antigravity）。所有引用和移植的第三方源码均在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 中完整保留原作者出处与许可条款。
- **开放生态致谢**：感谢 OpenFreeMap / OpenMapTiles / OpenStreetMap 贡献者提供开放矢量底图，感谢 Geist 与 Noto Sans SC 开源字体作者，以及 NASA Earth Observatory / Visible Earth 与 GEBCO 提供的开放地球影像素材（见 [frontend/public/earth/CREDITS.md](frontend/public/earth/CREDITS.md)）。
