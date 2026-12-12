# 2026-12-07 晚间交接｜GLASS 玻璃动效改造 + 安卓打包 + 线上发布

> 「路线清单快捷导出」在本次交接中已完成验收并合入 `main`。当时计划依次进行三项工作。**① 用 `GLASS Design System` 重做前端玻璃与交互动效并提交 → ② 部署到线上 → ③ 打包成安卓 App 装手机上（解决浏览器反复请求定位权限的问题）**。

---

## 一、当前仓库与已完成状态

- **已完成并验收的新功能｜路线清单快捷导出**：
  - 共用数据模型与纯文本导出：`frontend/src/utils/routeExport.ts`
  - 复用现有客户端分享/剪贴板/下载链路：`frontend/src/utils/sharing.ts`
  - `yoru-and-akari Console` 风格竖版行程卡 Canvas 渲染器：`frontend/src/utils/routeCardCanvas.ts`（支持 `PNG` / `JPG`、`akari` 浅色 / `yoru` 深色、自动加载所需 `Geist` / `Geist Mono` / `Noto Sans SC` 字符切片、16 站 + 超长地名动态高度完整换行）
  - 导出弹窗/抽屉 UI：`frontend/src/components/routes/RouteExportSheet.tsx`
  - 入口全部接通：`frontend/src/components/routes/RoutePanel.tsx`（规划路线/编辑草稿底栏 `导出`、已保存路线列表行快捷 `导出`、已保存路线详情页 `导出`）
  - 浏览器 5 组实测全部通过（0 console error、0 failed request）：已保存算路图文核对、手动重排实时同步、未算路草稿、16 站长地名（`1080 × 3948` 浅/深双版 PNG 原图已人工目检）、移动端 `390×844` 布局。

---

## 二、下一步任务 1｜按 `GLASS Design System` 重做玻璃与交互动效

**唯一设计事实来源**：`GLASS Design System`（先读 `SKILL.md`、`README.md`、`tokens/optics.json`、`tokens/glass.css`、`tokens/colors.css`、`tokens/shadow.css`、`tokens/motion.css`、`web/optics.ts`、`web/Magnetic.tsx`、`web/TextMorph.tsx`）。

### 为什么现有玻璃需要按 GLASS 升级
当前前端玻璃（`frontend/src/utils/liquidGlass.ts` + `frontend/src/styles/tokens.css`）是之前手调的一版：中心仍留有 `stdDeviation="0.45"` 轻微模糊、折射/色散与弹簧参数未对齐 `GLASS` 规范、缺少 `dew / prism / veil` 三档光学分层与 `Magnetic` / `TextMorph` 微交互。

### 落地要点（保留实景地图兼容性！）
> **关键工程提醒**：`urbex-route` 底层是实时交互的高德 2.0 WebGL 地图，**不要**用依赖截屏 DOM 纹理的 `bilalgursen/liquid-glass` 或 `liquidGL` 直接覆盖高德 WebGL canvas（会有 CORS / `preserveDrawingBuffer` 空白和拖动错位问题）。保留 `liquidGlass.ts` 的实时 Chromium SVG `feDisplacementMap` 方案，**将其光学参数与 CSS 降级方案 100% 对齐 `GLASS Design System/tokens/optics.json`**（若后续做原生 Android Compose 版，再用 `GLASS Design System/android/` 的 `Kyant0/AndroidLiquidGlass` + `GyroHighlight.kt`）。

具体改造清单：
1. **新建 `frontend/src/utils/glassOptics.ts`**：从 `web/optics.ts` 与 `tokens/optics.json` 引入权威常量：
   - 三档光学预设：`dew`（`blur: 0px`, `refraction: 0.85`, `dispersion: 0.65`, `tintAlpha: 0.05`, `bevelDepth: 0.72`）、`prism`（`blur: 0px`, `refraction: 1.0`, `dispersion: 1.0`, `tintAlpha: 0.0`, `bevelDepth: 0.92`）、`veil`（`blur: 4px`, `refraction: 0.55`, `dispersion: 0.2`, `tintAlpha: 0.18`, `bevelDepth: 0.42`）
   - 权威弹簧与按压物理：`GLASS_SPRING`（`stiffness: 380, damping: 28, mass: 0.85`）、`GLASS_TAP_SPRING`（`stiffness: 460, damping: 22, mass: 0.75`）、`GLASS_PRESS_SQUASH`（`scaleX: 1.07, scaleY: 0.91`）、`GLASS_MAGNETIC`（`intensity: 0.42, range: 120`）、`GLASS_DRAG_RUBBER_BAND`（`0.32`）
2. **升级 `frontend/src/utils/liquidGlass.ts`**：
   - `dew` 与 `prism` 彻底做到 **0px 零模糊**（移除 `feGaussianBlur stdDeviation="0.45"`！仅 `veil` 走 `4px` 轻纱保护）。
   - 按元素的 `data-glass-tier="prism" | "dew" | "veil"` 读取对应 `GLASS_TIERS` 参数生成 SDF 凸倒角折射 + RGB 色散 + Fresnel 边缘高光：
     - `prism`：顶部搜索胶囊、灵动岛路线清单胶囊、可拖拽分段透镜 `.ya-seg-thumb`、地图模式切换胶囊
     - `dew`：地图角落控制按钮、缩放组、次级玻璃按钮 `.ya-btn-secondary`、打卡胶囊 `.trip-check-btn`
     - `veil`：搜索下拉列表、筛选弹窗、Toast 提示、卫星图层下的可读性保护层（保留 `data-map-layer="satellite"` 对比度护栏）
3. **对齐 `tokens.css` & `app.css` 光学与可读性变量**：
   - 接入 `GLASS` 的 `--rim-dew` / `--rim-prism` / `--rim-veil`（冷青 `--rim-prism-cool` + 暖玫 `--rim-prism-warm` 微色散边缘高光 + 亮白顶沿）和 `--ink-shadow`（浅色 `0 1px 0 rgba(255,255,255,0.72)`、深色 `0 1px 10px rgba(0,0,0,0.58)`），同时保留 `yoru-and-akari Console` 面板主体的浅/深色调与内凹材质层级（注意：`GLASS` 用于浮在地图和交互控件上的玻璃与动效，不要把长表单/详情面板改成 0 模糊透明玻璃）。
4. **移植 `GLASS` 微交互组件并统一全站弹簧**：
   - 移植 `web/Magnetic.tsx` → `frontend/src/components/glass/Magnetic.tsx`（仅在 `(pointer: fine)` 桌面端开启磁吸牵引，桌面+移动端均保留果冻按压 `scaleX: 1.07, scaleY: 0.91`），挂到核心悬浮操作胶囊（筛选、新增地点、路线清单、地图主控制按钮）。
   - 移植 `web/TextMorph.tsx` → `frontend/src/components/glass/TextMorph.tsx`，用于状态文案平滑切换（如路线清单状态、图层切换文案等短标签）。
   - 将 `FloatingControls.tsx`、`ToastStack.tsx`、`OrderedRouteStops.tsx`、`LiquidSegmented.tsx`、`PlaceDetailPanel.tsx` 的弹簧系数与橡皮筋阻尼（`0.32`）全部收敛到 `glassOptics.ts`。
   - 顺手修一下 `LiquidSegmented.tsx` 在窗口断点宽窄切换（如 `1440 → 390`）时立刻重新 `measure()`，防止滑块宽度短暂滞后。
5. **验收与提交**：
   - `npm run typecheck --prefix frontend` & `npm run build --prefix frontend`
   - 本地 Mock 浏览器截图实测（浅/深双主题 + 桌面/手机双端 + 交互按压/磁吸/拖拽透镜），确认 0 console error、透明玻璃无雾感、文字可读性清晰。
   - 提交到 `antigravity/frontend` 并 fast-forward 合并到 `main` 和 `codex/backend`。

---

## 三、下一步任务 2｜线上部署

同源部署方式见 [README](../README.md)，构建命令见 [构建说明](../BUILDING.md)。
根据目标实例的配置更新前端产物，核对服务健康状态、登录、地图显示与路线导出。

---

## 四、下一步任务 3｜打包成安卓 App 装手机上

**核心痛点**：浏览器每次打开都要重新弹窗申请定位权限。

**当时的方案**
- **方案 A（推荐）：Capacitor Android 封装现有线上站点 / 前端包**
  - 优点：复用 100% 现有 React 前端（含地图、路线导出、GLASS 动效），Android 原生清单直接声明 `ACCESS_FINE_LOCATION` + `ACCESS_COARSE_LOCATION`，在 Android WebView 的 `WebChromeClient.onGeolocationPermissionsShowPrompt` 里针对自家域名**一次性持久放行**（安装后系统只弹一次安卓定位权限，之后再也不反复弹窗！），同时可接入原生 `Share` / `Filesystem` 保存或转发路线行程图。
  - 注意检查高德 JS API 的 `Referer` / 白名单策略与 Cookie（`SameSite` + `URBEX_COOKIE_SECURE`）：如果 Capacitor WebView 直接加载线上 HTTPS 域名（`server.url` 指向线上域名）而非 `capacitor://localhost`，可以 100% 免掉 Cookie 跨域和高德安全密钥白名单折腾，而且线上更新前端时 App 自动同步最新界面！
- **方案 B：TWA（Trusted Web Activity）**
  - 本质还是调系统 Chrome，国内手机厂商浏览器/非 Chrome 默认内核兼容性差，不如 Capacitor WebView 稳。
- **进阶（可选）**：若后续想要真·原生 `Kyant0/AndroidLiquidGlass` + 陀螺仪高光（`android/`），等核心功能稳定后再评估原生外壳。

**打包交付**：在本机（确认 Android SDK / JDK 环境）编出签名 release APK，在测试手机上安装并实测定位授权与路线导出图片保存/分享。
