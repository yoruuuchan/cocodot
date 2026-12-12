# CocoDot (`urbex-route`) × GLASS Design System & `glass-lab` 全局 UI 与动效升级施工手册

> **用途**：供后续新会话无缝接续执行，免去重新盘点素材与代码库。所有源码路径、组件能力、物理参数与验收标准均已实测核对，禁止另造近似替代实现。

---

## 0. 施工前环境与真源确认

### 仓库与工作树约定

本页记录早期 GLASS 改造。CocoDot 源码路径相对于本仓库根目录。设计系统文件路径相对于 `GLASS Design System/`。 [yoru-design-systems](https://github.com/yoruuuchan/yoru-design-systems)

### 必须严守的 6 条边界（开工不可破坏）

1. **零新增重型依赖**：禁止安装 `@ui-sdk/core`、`@ui-sdk/react`、`tailwindcss`、`vaul`、`gsap`。100% 复用 `web/` 解耦 React 19 模块 + 项目已有依赖（`react 19.1`、`motion 15.0`、`@number-flow/react`、`lucide-react`、`bilalgursen` WebGL2 `liquid-glass`）。
2. **GLASS 材质权威**：`dew` 与 `prism` 严格保持 `0px` 模糊折射；`veil` 仅用于密文弹层（`4px` + 保护底色）；绝不双层重玻璃嵌套。
3. **尊重用户设置与无障碍**：
   - `prefs.glassEnabled === false`（设置里关闭「液态玻璃」）时，必须彻底关闭 WebGL2、SVG 滤镜、控件透镜和光学 `pulse`，回退至哑光实底（沿用既有 G2 验收标准）。
   - `prefers-reduced-motion: reduce` 时，跳过果冻拉伸、三态弹簧生长、光学清扫波纹、3D 滚轮惯性与 FPV 3D 俯冲，用 `≤ 120ms` 淡入淡出或直切替代。
4. **保持 Haptics V1 完整与零双振**：所有升级后的控件必须继续走 `frontend/src/utils/glassHaptics.ts`，保留开关中线迟滞（`0.58 / 0.42`）、分段边界迟滞（`0.08`）、`frequent` 节流、Web 环境严格 no-op。
5. **保留现有视觉骨架与业务功能**：
   - 保留 `MobileHomeSheet` / `PlaceDetailPanel` / `RoutePanel` 三套可拖 Bottom Sheet（不替换为 `vaul` `GlassSheet`），保留刚验收的居中苹果风地点详情页、「路线 / 待规划」命名与「地点合集 → 规划」链路。
   - **禁止**在包含高德地图 WebGL Canvas 的整页上调用 `gatherPage` / `sweepPage` 全屏 DOM 截图波纹（会触发跨域地图瓦片 taint 与 WebView 卡顿）。
6. **严禁手写近似动效**：所有弹簧曲线、果冻形变公式、WAAPI 采样器、能力探测器均必须直接从 `web/` 引入并保留溯源注释。

---

## 1. 分阶段施工路线图（按依赖顺序执行）

建议按 **4 个 Phase** 分批推进，每个 Phase 结束均执行 `npm run typecheck && npm run build` 并做局部视觉验收，再进入下一 Phase：

- **Phase 1（底座）**：`U1` 光学引擎底座 + Android WebView 能力探测 + 上游 `liquid-glass` 三件套同步
- **Phase 2（高频触感与弹层）**：`U2` 悬浮胶囊果冻形变与弹性 + `U3` 全站弹层三态物理生长 + `U6` 开关/分段速度甩动与清理死代码
- **Phase 3（页面流转与表单控件）**：`U4` 抽屉子页光学清扫切页 + `U5` 筛选距离 `GlassSlider` + `U7` 工具栏融合间距与提交 `pulse` + `U8` 滑动 Toast / 校验抖动 / 滚动数字 / 搜索规范
- **Phase 4（可选加分）**：`U9` 地点详情「情报时间」`GlassInertiaWheel` 3D 圆柱惯性滚轮（开工前与用户确认本轮是否包含）

---

## 2. 逐项施工细则（U1 – U9）

### Phase 1 · 底座

#### U1 · 统一光学引擎底座 + WebView 能力探测 + 上游补丁同步（P0）

- **真实素材来源**：
  - `web/glass-capabilities.ts`
  - `web/glass-engine.tsx`
  - `web/glass-physics.ts`
  - `web/glass-surfaces.ts`
- **目标文件**：
  - 新增 `frontend/src/components/glass/glassCapabilities.ts`（直接移植自 `glass-capabilities.ts`）
  - 新增 `frontend/src/components/glass/glassPhysics.ts`（直接移植自 `glass-physics.ts`）
  - 新增 `frontend/src/components/glass/glassSurfaces.ts`（直接移植自 `glass-surfaces.ts`）
  - 新增 `frontend/src/components/glass/glassEngine.tsx`（直接移植自 `glass-engine.tsx` + `BilalEngineBridge` 注册）
  - 同步更新 `frontend/src/components/liquid-glass/{engine.ts,dom-snapshot.ts,glass-layer.tsx}`（带入 `interpolate-size: numeric-only` 防首屏宽度跳闪补丁与 UTF-8 注释清理）
  - 修改 `frontend/src/main.tsx`：在 `<MotionConfig reducedMotion="user">` 内挂载 `<GlassOpticalProvider engine={bilalGlassEngineAdapter} backend="auto">`
  - 修改 `frontend/src/components/glass/LiquidGlassLayer.tsx`：
    - 接入 `useGlassOptical()`：当 `resolvedBackend === 'css'`（软件光栅化 `SwiftShader`/`llvmpipe`、无 WebGL2、`prefers-reduced-transparency`）或 `!glassEnabled` 时，直接 `disabled` WebGL2，让宿主走零模糊 CSS 光学回退。
    - 透传 `material`、`tintColor`、`pulse`、`pulseHold`、`slack` 到 `<GlassLayer>`，为 `U2` / `U7` 铺路。
    - 移动端 `quality === 'balanced'`（Android WebView）下保持安全性能：只有真正在地图画布上方飘浮的组件才开 `live`。
- **注意坑位**：
  - 现网 Playwright headless 验证启动参数用了 `--use-angle=swiftshader`！`glass-capabilities.ts` 检测到 `SwiftShader` 时 `recommendedQuality` 会判成 `'css-fallback'`——因此在 `GlassOpticalProvider` 上需核对：真实浏览器硬件 GPU 走 `'webgl2'`，而自动化验收如果要测 WebGL2 路径可允许测试参数或仅在软件 GPU 降级时确认 CSS 降级样式同样清晰（`data-glass-backend="css"` 不破版、不发灰）。
- **验收标准**：
  - `tsc -b --noEmit` 与 `vite build` 0 报错；
  - 硬件 GPU 下 `data-glass-ready` 正常挂载；设置关闭液态玻璃时全部 `WebGL`/`SVG` 清零；模拟 `Android WebView` UA 下 `detectGlassCapabilities().isAndroidWebView === true` 且 `recommendedDprCap <= 1.5`。

---

### Phase 2 · 高频触感与弹层

#### U2 · 地图悬浮胶囊 & 底部玻璃坞站 `PULL` 果冻形变 + `swell` 弹性（P0）

- **真实素材来源**：
  - `web/glass-physics.ts`（`computeGelDeformation`, `stepClosedSpring`, `GLASS_PHYSICS_PRESETS.liquidSnap`）
  - `web/GlassMagneticPull.tsx`（`useLiquidPull`）
  - `motion/cohesion-and-droplet.md` & `motion\press-feedback.md`
  - Demo：`glass-lab` → 材质 → `bilalgursen` → 形变融合与水滴（1. 拖拽果冻形变） & 创意交互（探索 A）
- **目标文件与精确开关表**：
  - `frontend/src/components/MapCanvas/MapStage.tsx`
    - 移动端右下角 `.am-map-fab-stack`（L523）：`<LiquidGlassLayer tier="prism" live swell pull />`（注意加 `touch-action: none` 防止手指轻拉胶囊时误触发页面滚滑）
    - 桌面端 `.map-controls`（L553–583）：保持 `<Magnetic>` 磁吸并统一 `whileTap` 到 `GLASS_PRESS_SQUASH`（`scaleX: 1.07, scaleY: 0.91`，`GLASS_TAP_SPRING`）
  - `frontend/src/components/mobile/MobileHomeSheet.tsx`
    - 底部双钮坞 `.am-glass-action-pill.dual`（L1818）、多选批处理坞 `.am-multiselect-dock-pill`（L1873）、路线页底部 `[+]` 坞（L1945）：打开 `swell pull`
    - 编辑态顶栏胶囊 `.am-edit-header-pill`（L1110, L1134）：打开 `swell`（不加 `pull`，保持导航钮稳定）
    - **严禁开启 `pull` 的位置**：`MobileHomeSheet` 搜索框、`PlaceDetailPanel` 顶栏、`RoutePanel` 顶栏（这三个顶栏本身承担整张 Sheet 的上下拖拽手势，避免冲突！）
  - `frontend/src/components/routes/RoutePanel.tsx`
    - 底部悬浮工具坞 `.am-glass-action-pill`（L1949, L1973）：打开 `swell pull`
  - `frontend/src/styles/mobile-apple-maps.css`
    - 当宿主处于 `[data-glass-ready]` 且由 `GlassLayer` 接管 `swell`/`pull` 时，去掉外层重复的 `:active { transform: scale(...) }` 避免双重形变叠加；无 WebGL 时保留平滑压扁回弹。
- **验收标准**：
  - 在移动 `390×844` 上按住 `.am-map-fab-stack` 与底部工具坞微拽，肉眼可见体积守恒拉伸并在松手回弹；轻点仍 100% 正常触发点击事件；`prefers-reduced-motion` 下无拉伸。

#### U3 · 全站菜单与锚点弹出层升级三态物理生长 (`grow` / `morph` / `stretch`)（P0）

- **真实素材来源**：
  - `web/GlassMorphPopup.tsx`（L88–149 WAAPI 三态曲线与退场反转）
  - `web/glass-physics.ts`（`createLinearSpringCurve`）
  - `web/GlassMenu.tsx`（L66–101、L144–155 方向键循环、Escape 关闭并还焦点到触发按钮）
  - `components/popup-and-popover.md` & `components\menu.md`
  - Demo：`glass-lab` → 材质 → `bilalgursen` → 浮层三态生长 & 组件 → 第二批预览 → 菜单
- **目标文件与形态分配**：
  - 新增通用 WAAPI 动效辅助 `frontend/src/components/glass/useGlassPopupMotion.ts`（直接封装 `GlassMorphPopup.tsx` 的 `stretch | morph | grow` + `createLinearSpringCurve` + 退出动画反转 + `reducedMotion` 判断）
  - **`grow`（从触发角倾泻长出）**：
    - `frontend/src/components/glass/GlassMenu.tsx`（升级材质基线：行内菜单用 `veil` 防复杂底图遮字，内部行不套玻璃；补齐 `ArrowDown/ArrowUp` 循环焦点与 `Escape` 关闭焦点回还）
    - `frontend/src/components/mobile/RouteCardContextMenu.tsx`（保留 Portal 防裁剪定位，对齐 `grow` 动画与键盘 `Escape` 焦点回还）
    - `frontend/src/components/routes/RoutePanel.tsx`（L1490 交通方式下拉菜单自动继承 `GlassMenu`）
  - **`morph`（围绕锚点舒展）**：
    - `frontend/src/components/MapCanvas/MapStage.tsx`（L587 桌面 `.map-layer-popover`，保持 `origin: left bottom`）
    - `frontend/src/components/FilterPopover.tsx`（L685 桌面筛选面板，保持 `origin: top left`）
    - `frontend/src/components/PlaceDetailPanel.tsx`（L1104 / L1143 通行状态 & 个人状态快捷展开卡）
  - **`stretch`（沿搜索栏颈部拉伸弹停）**：
    - `frontend/src/components/FloatingControls.tsx`（L116 桌面 `.search-dropdown`，保持 `origin: top center`）
- **注意坑位**：
  - 回归套件 `verify_audit_fixes.py` 里有 `M1` 检查（校验桌面 `map-layer-popover`、`FilterPopover`、`search-dropdown` 不使用旧 CSS `ya-pop-in` 且 `transformOrigin` 锚定正确），升级后务必保留正确 `transformOrigin` 且 `animationName === 'none'`。
- **验收标准**：
  - 三种弹层视觉节奏清晰区分、连点开关中段可无缝打断反转、键盘 `ArrowDown/Up/Escape` 操作完整、`verify_audit_fixes.py` M1 全绿。

#### U6 · `LiquidGlassSwitch` & `LiquidGlassSegmented` 速度甩动换档 + 清理死代码（P1）

- **真实素材来源**：
  - `web/GlassSwitch.tsx`（L119–128 速度覆写 `Math.abs(velocity) > 0.35`、L137 `44pt` 隐形热区、L212 `:focus-visible`）
  - `web/GlassSegmented.tsx`（L118–128 速度覆写 `Math.abs(velocity) > 0.5` 多滑一格）
  - `web/GlassCohesionBar.tsx`（L75–76 速度拉伸 `1 + Math.min(0.18, vel / 2400)`）
  - `motion/drag.md` & `motion\snap.md`
  - Demo：`glass-lab` → 组件 → 产品件预览（开关 / 分段控件）
- **目标文件**：
  - 修改 `frontend/src/components/glass/LiquidGlassSwitch.tsx`：
    - 拖动过程中采样瞬时速度（`dx / dt / travel`），松手时若 `Math.abs(velocity) > 0.35` 直接按甩动方向切换并带初速度进入弹簧；
    - 保留既有中线 `SWITCH_ON_THRESHOLD = 0.58 / SWITCH_OFF_THRESHOLD = 0.42` 迟滞与 `pointercancel` 回弹静默（不可破坏回归测试 `H3`！）。
  - 修改 `frontend/src/components/glass/LiquidGlassSegmented.tsx`：
    - 松手时若 `Math.abs(velocity) > 0.5` 顺甩动方向推进一格（clamp 到 `[0, options.length - 1]`），并把释放速度传给 `AnalyticSpring`；
    - 滑行期横向拉伸系数对齐 `1 + Math.min(0.18, Math.abs(velPx) / 2400)`；
    - 保留既有 `SEG_BOUNDARY_HYSTERESIS = 0.08` 与节流触感。
  - 删除未使用死文件：`frontend/src/components/LiquidSegmented.tsx`（先全局 grep 确认 0 引用再删除）。
- **验收标准**：
  - 快速短甩开关或分段滑块可顺滑跨档；中线 `±1px` 抖动取消依然保持 0 触感（`H3` 通过）；死文件清理后 `typecheck` 零报错。

---

### Phase 3 · 页面流转与表单控件

#### U4 · 抽屉子页面切换接入 `GlassTransitionShell` 光学清扫转场（P1）

- **真实素材来源**：
  - `web/GlassTransitionShell.tsx`
  - `motion/page-gather-and-sweep.md`
  - Demo：`glass-lab` → 材质 → `bilalgursen` → 汇聚与波纹转场（2. 波纹转场与降级壳）
- **目标文件**：
  - 新增 `frontend/src/components/glass/GlassTransitionShell.tsx`（直接移植，尊重 `prefs.glassEnabled`：关闭液态玻璃时去掉色散光带只保留克制位移/淡入）
  - `frontend/src/components/mobile/MobileHomeSheet.tsx`：用 `GlassTransitionShell` 包裹 `.am-sheet-scroll` 内子页分支（`transitionKey={subview}`，进子页 `from="right"`，回主页/上一级 `from="left"`；搜索输入态不触发整页清扫，避免打字闪烁）
  - `frontend/src/components/SettingsModal.tsx`：包裹 `.settings-scroll` 内页面内容（`transitionKey={page}`，进 `data`/`map` 用 `from="right"`，回 `root` 用 `from="left"`）
  - `frontend/src/components/routes/RoutePanel.tsx`：包裹主视图区（`transitionKey={pick ? 'pick' : view}`，进选点/行程用 `from="right"`，返回用 `from="left"`）
- **注意坑位**：
  - 不要把 `.am-detail-top` / `.am-sheet-top` 固定头部包进 `GlassTransitionShell`，只包滚动主体区，避免头部返回键跟着裁切。
  - 确保外壳设 `overflow: hidden`，移动端 `document.documentElement.scrollWidth === window.innerWidth` 无横向溢出。
- **验收标准**：
  - 主页 ↔ 地点 ↔ 路线、设置 ↔ 数据/地图、路线编辑 ↔ 行程切换顺滑有方向感；快速连点返回可立即打断不卡死；`prefers-reduced-motion` 下瞬时切换。

#### U5 · 筛选器距离范围接入 `GlassSlider` 连续玻璃滑杆（P1）

- **真实素材来源**：
  - `web/GlassSlider.tsx`
  - `web/GlassNumber.tsx`
  - `components/slider.md` & `motion\snap.md`
  - Demo：`glass-lab` → 组件 → 产品件预览 → 相机参数卡 · 滑杆
- **目标文件**：
  - 新增 `frontend/src/components/glass/GlassSlider.tsx`（直接移植自 `web/GlassSlider.tsx`，适配浅/深主题 `akari`/`yoru`、`prefs.glassEnabled`、`glassHaptics.selection({ frequent: true })`）
  - 修改 `frontend/src/components/FilterPopover.tsx`（L348–384 手机端与桌面端距离模块）：
    - 保留快捷预设 Chip（`不限 / 1 km / 3 km / 5 km / 10 km / 30 km`），在下方提供 `1–30 km` 连续 `<GlassSlider>`（步长 `1 km`，右上角实时 `NumberFlow` 公里读数）；
    - 拖动时 1:1 实时更新滑块，松手 `onValueChangeEnd` 提交并同步筛选结果（严禁错误吸附，严格停在手指释放的公里数）。
- **验收标准**：
  - 触摸轨道任意位置立即可跳点并跟手拖动，44pt 垂直热区不难按；松手停在精确公里数（如 `7 km`、`14 km`）；键盘左右方向键可步进调节；滑杆过程触感节流不过载。

#### U7 · 玻璃工具栏 `< 6px` / `≥ 8px` 间距校准 & 关键动作 `pulse` 反馈（P1）

- **真实素材来源**：
  - `web/GlassCohesionBar.tsx`
  - `guidance/glass-vs-system.md`（L114–116 融合与隔离边界）
  - `components/cohesion-dock-and-pull.md`
  - Demo：`glass-lab` → 材质 → `bilalgursen` → 折射与双材质（双材质热熔） & 创意交互（探索 B）
- **目标文件**：
  - `frontend/src/components/FloatingControls.tsx`：桌面顶部待规划胶囊接入 `LiquidGlassLayer` `pulse={basketPulseCount}`（增删待规划项时玻璃外壳轻脉动一次）；搜索栏、待规划、设置按钮之间确保 `≥ 8px` 隔离避免误融。
  - `frontend/src/components/mobile/MobileHomeSheet.tsx` & `frontend/src/components/routes/RoutePanel.tsx`：同组底部工具坞按钮保持紧凑连续张力；危险按钮（删除）保持明确红字/分隔。
  - `frontend/src/components/MapCanvas/DroneHudOverlay.tsx`：顶部 `3D / 卫星` 切换组（同组紧凑 `4px`）与 `退出` 按钮明确隔开 `≥ 8px`；所有 HUD 按钮按压统一到 `GLASS_PRESS_SQUASH` / `0.96`。
- **验收标准**：
  - 桌面端加入待规划时胶囊可见单次克制 `pulse` 回应；无关玻璃控件之间绝不出现意外液桥粘连；FPV HUD 读数清晰度不受影响。

#### U8 · 状态反馈（滑动 Toast / 校验抖动 / 滚动数字）& 全站搜索规范统一（P1）

- **真实素材来源**：
  - `web/GlassNumber.tsx`
  - `web/GlassSearchField.tsx`
  - Demo：`glass-lab` → 材质 → `bilalgursen` → 形变融合（5. 校验抖动） & 汇聚转场（1. 通知堆栈） & 组件 → 第二批预览 → 搜索
- **目标文件**：
  - `frontend/src/components/ToastStack.tsx`：
    - 给每条 Toast 加上 `drag="y"`（上滑超过 `-28px` 或速度够快即调用 `onDismiss(toast.id)`，松手不足阈值自动 `GLASS_SPRING` 弹回，全程保持触感静默符合 Haptics V1）；
    - 统一使用规范 `veil` 材质变量。
  - `frontend/src/components/mobile/MobileAddPlaceSheet.tsx` & `frontend/src/components/PlaceFormSheet.tsx` & `frontend/src/components/SettingsModal.tsx`：
    - 错误提示横幅出现时加轻柔水平弹簧抖动（`x: [0, -6, 5, -3, 1.5, 0]`，`320ms`，`reducedMotion` 下禁用），复刻 `GlassInputError` 的直觉提示。
  - `frontend/src/components/mobile/MobileHomeSheet.tsx` & `frontend/src/components/routes/RouteResults.tsx`：
    - 主页「待规划 · `N` 个地点」和路线预计总时长/距离接入 `@number-flow/react` 等宽滚动数字（`tabular-nums`）。
  - `frontend/src/components/mobile/MobileHomeSheet.tsx`、`PinPlacesSheet.tsx`、`LibraryPanel.tsx`、`FloatingControls.tsx`：
    - 4 处搜索框统一 `role="searchbox"`、`inputMode="search"`、`Escape` 先清字再失焦/退出、清除按钮 `140ms` 淡入、仅 `:focus-visible` 焦点环。
- **验收标准**：
  - Toast 手机和桌面端均可一划滑走；表单报错有清晰轻抖动；4 处搜索框 `Escape` 行为一致且不出现 Chromium 默认双叉号。

---

### Phase 4 · 可选加分（开工前确认）

#### U9 · 地点详情「情报时间」接入 `GlassInertiaWheel` 3D 圆柱惯性滚轮（P2）

- **真实素材来源**：
  - `web/GlassInertiaWheel.tsx`
  - `web/glass-physics.ts`（`stepExponentialCoast`, `stepClosedSpring`）
  - `components/inertia-reel.md`
  - Demo：`glass-lab` → 材质 → `bilalgursen` → 游走透镜与惯性（4. 3D 圆柱惯性滚轮）
- **目标文件**：
  - 新增 `frontend/src/components/glass/GlassInertiaWheel.tsx`（移植自设计系统，接入项目浅/深主题、哑光开关与跨格 `glassHaptics.selection({ frequent: true })`）
  - 修改 `frontend/src/components/PlaceDetailPanel.tsx`（L1183–1206 通行状态快捷展开卡中的 `情报时间`）：
    - 默认显示紧凑日期行（如 `2026-11` + 清空 `×`），点击后平滑展开双列 3D 圆柱玻璃滚轮（年份 `2020–2030` + 月份 `01–12`），`touch-action: none` 防与详情 Sheet 滚动抢手势；再次点击或点「完成」收起并提交。
    - 桌面端同时保留鼠标滚轮与键盘上下方向键调节。
- **验收标准**：
  - 手机端上下拨动滚轮具备指数甩动惯性、边界 `0.34×` 橡皮筋与精准居中锁格，不误触外层 Sheet 拖拽；清空日期与直接保存流程无回归。

---

## 3. 统一验收清单（每 Phase 及总收尾必跑）

1. **静态与构建**：
   ```powershell
   Set-Location frontend
   npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }
   ```
2. **回归检查**
   - 对涉及的交互逐项复测，浏览器控制台应无未捕获异常。
3. **新增专项浏览器交互与视觉验收**（Chrome 移动端 `390×844 DPR 2` + 桌面 `1440×900` + 深/浅主题 + 液态玻璃关 + `prefers-reduced-motion` + 模拟 Android WebView UA `V2405A wv`）：
   - 逐项操作验证：地图 FAB 果冻拖拽、底部坞站 `pull/swell`、三态弹出层打断反转与键盘焦点、子页光学清扫转场（无横向溢出 `scrollWidth === innerWidth`）、筛选 `GlassSlider` 任意点拖动、开关/分段快速甩动、Toast 上滑消散、4 处搜索框 `Escape`、（如做 U9）3D 年月滚轮惯性拨动。
4. **交付**
   - 记录静态、浏览器与真机验证结果，再按发布流程交付。
