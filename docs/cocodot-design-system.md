# CocoDot 设计系统

本文件是 CocoDot 界面、文案和交互的设计基准。组件负责实现，令牌负责表达主题和层级。改界面前，先选下面的容器和现有组件，再在浅色、深色和关玻璃状态验证同一条操作路径。

## 基准与本轮审计

| 参考源码 | 沿用的设计 | 审计发现 |
| --- | --- | --- |
| [tokens.css](../frontend/src/styles/tokens.css) 和 [mobile-cocodot.css](../frontend/src/styles/mobile-cocodot.css) | 全局字体、间距、主题令牌和移动端五级语义字号 | `--text-xs` 已校准至 12px 下限，字重收口为标准整数阶梯（`400 / 400 / 500 / 600 / 700`）以保证 Android WebView 清晰渲染；深色模式补齐 `--am-dark-top-rim` 顶边微高光令牌 |
| [MobileHomeSheet](../frontend/src/components/mobile/MobileHomeSheet.tsx)、[PlaceDetailPanel](../frontend/src/components/PlaceDetailPanel.tsx) 和 [RoutePanel](../frontend/src/components/routes/RoutePanel.tsx) | 抓手、连续拉伸、折叠态 `prism` 液态玻璃胶囊、`.am-card` 分组白卡、实时地图控件位置和三档停靠 | 光影罗盘与地点详情/路线指南对齐同一套三档液态玻璃抽屉与 `.am-card` 白卡；首页底部的「共享我的位置」「报告问题」「检查更新」统一使用 `--am-ios-pill-bg` + `--am-ios-blue` 浅蓝胶囊 |
| [v13-map-tools.css](../frontend/src/styles/v13-map-tools.css) 和 [v13-onboarding.css](../frontend/src/styles/v13-onboarding.css) | 地图工具的分区控件、导览聚光与轻玻璃承载 | 阅读面使用单层轻雾，表单、提示和底图控制各用对应的材质 |
| [v13-cards-polish.css](../frontend/src/styles/v13-cards-polish.css) 和 [ShareCardSheet](../frontend/src/components/ShareCardSheet.tsx) | 统一预览、主题与格式选择、保存和分享操作 | 隐藏经纬度时仍保留地名、地址、记录时间。完赛卡随真实站点数量走齐，站点之间用一条细线关联 |

## 字体、颜色与留白

使用 `--font-ui` 和 `--font-mono`。拉丁字母、数字使用随应用发布的 Geist 或 Geist Mono，中文使用 Noto Sans SC，设备安装的 MiSans 可按当前 UI 字体栈优先命中。字重严格使用标准整数阶梯（`--weight-caption: 400`、`--weight-regular: 400`、`--weight-medium: 500`、`--weight-semibold: 600`、`--weight-bold: 700`），避免 Android WebView 在静态中文字重下发生模糊或意外回退。表格、坐标、时钟、角度、里程、距离和进度数字统一启用 `font-variant-numeric: tabular-nums`（可直接复用 `.tabular-nums` 工具类）。

| 层级 | 字号 / 字重 / 行高 | 用法 |
| --- | --- | --- |
| `--am-type-page` | 24px / 700 / 1.2 | 设置、地点目录、路线清单的页标题 |
| `--am-type-section` | 18px / 700 / 1.28 | 内容分区、功能弹层或居中卡的标题 |
| `--am-type-title` | 15px / 600 / 1.35 | 地点行、卡片标题和主操作按钮 |
| `--am-type-body` | 14px / 400–500 / 1.45 | 正文、输入、筛选项和次级按钮，选中项可升至 600 |
| `--am-type-caption` | 12px / 400–500 / 1.4 | 说明、地址、状态、版本和元信息 |

字号、行高、字重的原始令牌位于 `tokens.css`，上述五级语义字号由 `mobile-cocodot.css` 提供。可读界面文字的下限为 12px。紧凑布局优先调整间距、换行或内容顺序。发布前用浏览器确认中英文、数字和标点实际命中的字体。

| 语义 | 令牌 | 浅色 `akari` | 深色 `yoru` |
| --- | --- | --- | --- |
| 地图强调、选中描边、链接 | `--am-blue` | `#2f6ef7` | `#5c87ff` |
| 抽屉地板 L0 | `--am-sheet-solid` | `#f2f2f7` | `#161618` |
| 分组面 L1 | `--am-card-bg` | `#ffffff` | `#242426` |
| 中性输入与次级操作 | `--am-input-bg` | 深墨低透明度 | 白色低透明度 |
| 层级分割线 | `--am-divider` | 低透明度深灰 | 低透明度白 |
| 深色层级微高光与描边 | `--am-dark-top-rim` / `--am-dark-top-rim-strong` | 透明 / 不生效 | `inset 0 0.5px 0 rgba(255, 255, 255, 0.11)`（L1 卡片）与 `0.18`（模态卡与菜单），配合 `--am-dark-elevation-border` / `--am-dark-modal-border` 以「越靠前层级越亮 + 顶边微光」替代浑浊黑阴影 |
| 主文、次文、说明 | `--ink-1` / `--ink-2` / `--ink-3` | 深墨、深灰、灰 | 面板使用石墨灰背景上的白、银灰、浅灰 |
| 成功、提醒、错误 | `--success-*` / `--warning-*` / `--error-*` | 随主题 | 随主题 |

每屏保留一个最高强调操作，次级动作用中性胶囊。颜色区分状态时同时使用文字或图标。类别颜色由 [CategoryBadge](../frontend/src/components/CategoryBadge.tsx) 统一，用于地图地点、结果行和最近浏览。普通操作用 Lucide 线框，前导图标通常为 18–20px，行尾使用 16px 的 `ChevronRight`。类别徽章使用已有的圆底和白色图标。

布局按 4px 网格，常用 8 / 12 / 16 / 20 / 24 / 32px 间距。严格遵守同心圆角阶梯：L0 抽屉与 92dvh 弹层外圆角（`28px / 32px / 38px`）→ `16px` 内边距 → L1 分组卡（统一 `20px` 圆角）→ 内部缩略图、输入框、提示框（`12px`）与胶囊操作按钮（`--radius-pill` / `999px`）。避免圆角卡片套圆角卡片，尤其避免在同一个信息组外再包一层凹槽。标题靠字号、字重和留白建立，去掉装饰性短横线、无意义编号、角落英文小字和霓虹发光。

## GLASS 材质与 90 Hz

| 档位 | 用途 | 实现 |
| --- | --- | --- |
| `prism` | 核心搜索胶囊、地图浮动控制等少量可看到地图的宿主 | 使用 `LiquidGlassLayer` 和共享地图场景。具备 GPU 能力时使用零模糊的实时折射及边缘光，其他设备用同主题的边框和底色 |
| `dew` | 关闭、切换、动作按钮这些小型控件 | 控制厚度和高光，按现有组件使用轻光学层或零模糊 CSS |
| `veil` | 弹窗、长文面板、抽屉阅读面和导览卡 | 单层轻量 CSS 毛玻璃与主题底色，里面使用平面文字和实色控件 |

整屏拖拽与弹簧归位期间由 glass engine 设置 `data-glass-motion="true"`。开启液态玻璃时，四类伴生抽屉全部采用固定最大高度 + GPU 合成 `transform: translate3d` 位移（避免逐帧改 `height` 触发布局重排），并在运动与停稳全过程持续保持随高度连续插值的半透明 `rgba` 底色与固定轻量半径 `blur(8px) saturate(1.3)` 的 `.am-sheet-frost`（绝不在起手瞬间变实色或关闭毛玻璃，消除跳变），仅在运动期间退让抽屉内部非宿主子控件的嵌套 `backdrop-filter` 以避免多层离屏模糊，同时允许已就绪的共享场景继续采样。使用 MotionValue 直接驱动实时位移、覆盖率和胶囊透明度，React state 只提交停靠与交互状态。动画结束后释放运动状态和刷新共享场景。避开嵌套滤镜、连续 DOM 截图、大面积多层模糊和逐帧 React render。仅在用户关闭 `glassEnabled` 或开启系统 `prefers-reduced-transparency` 时切换为与主题一致的实色哑光面、正常对比度和边界，玻璃 Canvas、折射、毛玻璃和高光都应下线。操作、键盘与触觉设置照常可用。

90 Hz 的单帧预算约 11.1 ms。用相同的操作和底图对照 [动效升级记录](glass-ui-motion-upgrade-playbook.md)，性能结论以 Android 真机跟踪为准。桌面浏览器可验证拖拽、样式切换与掉帧线索。

## 三类容器

### 地图伴生抽屉

首页、地点详情、路线规划和光影罗盘用 `collapsed / half / expanded`。折叠时展示能马上理解的信息，半开时呈现主要操作，全展时让内容在内部滚动。地图保持可用。半开用约 52% 的常用竖屏高度，全展约 92%，结合安全区与短视口留出地图和返回空间。以现有首页、地点详情和路线规划的抓手与浮动胶囊为参照。光影罗盘折叠时显示时间、光照阶段、太阳高度与方位；日期选择统一使用内嵌苹果风日历组件 [SunDatePicker](../frontend/src/components/MapCanvas/SunDatePicker.tsx)（避免系统原生日期弹窗风格割裂）；盘面与底图均清晰标注日出/日落朝向及角度；支持开启「在地图常驻显示」将日出/日落射线与日照扇区独立于抽屉生命周期保留在底图上，并在顶部安全区提供轻巧的一键关闭状态胶囊。

新增地图抽屉复用 [useMobileSnapSheet](../frontend/src/components/mobile/useMobileSnapSheet.ts)。抓手移动时一比一跟随，越界使用 `applyRubberBand`，抬手后带速度进入 `GLASS_SPRING`。从滚动区顶部下拉交给抽屉，区内上滑交给内容。遮罩进度以 `OPAQUE_VIEWPORT_RATIO`（0.80）归一化，在 4 类抽屉间统一使用 `0.16 + 0.84 × coverage²` 连续计算底色透明度；切换卫星底图时 4 类抽屉（含光影罗盘 `.map-sun-sheet[data-snap]`）统一采用平滑二次曲线 `0.26 + 0.74 × coverage²` 保证叠加可读性；`.am-sheet-frost` 在整个拖拽、回弹与停稳过程中保持固定轻量半径 `blur(8px) saturate(1.3)` 仅随覆盖度连续调制 `opacity`，禁止在拖动期间临时关闭 `backdrop-filter`，仅在 `.is-collapsed`、`.is-opaque`、`glassEnabled=false` 和 `prefers-reduced-transparency` 下卸载滤镜。抽屉的实时高度驱动 [MapStage](../frontend/src/components/MapCanvas/MapStage.tsx) 的控件位置，超过半开后渐隐，全展时收起并退出焦点顺序。

### 92dvh 功能弹层

设置、高德 Key 配置、添加地点、筛选、空域参考和资料库采用统一的功能入口。手机使用约 `92dvh`，顶部 `28px 28px 0 0`（并保持 `overflow: hidden` 与 `isolation: isolate`），占住原抽屉的阅读区域；统一支持顶部真下拉跟手关闭（越过阈值带速度收起，未达阈值弹性回位），并通过外层 `<AnimatePresence>`（懒加载弹层采用 `<Suspense fallback={null}><AnimatePresence>` 包裹）驱动平滑的弹簧出入场，避免点击关闭或按 Android 硬件返回键时瞬移消失。顶栏左侧是标题或返回（`.settings-back-btn` 支持多级子页逐级回退，如 `高级 → AI 助手 → 高级 → 设置`），子页切换统一采用 iOS 风格水平推入/退出转场（前进从右侧推入、返回向右滑出，减少动效模式下退化为瞬时切换），右侧复用 `.am-circle-close`。底层为 L0 抽屉地板，L1 分组卡（`.am-card.settings-group-card`）统一采用 20px 圆角、1px `--am-card-border`、`--am-card-shadow`（深色模式附带 `--am-dark-top-rim` 顶边微高光）与 `overflow: hidden`，每一条设置行配统一 `29×29px`、`border-radius: 8px` 的语义色圆角方标图标，行间 `1px` 分割线统一按文字起点（`57px`）缩进对齐；复杂与低频技术项（坐标格式、AI 助手接口、自动检查更新开关、本机存储维护）收拢进「高级」子页；空域参考采用 `国内核验 ｜ 更多图层` 两档分段，控件全部使用 `LiquidGlassSegmented`、`LiquidGlassSwitch` 与带磁吸触觉刻度的 `LiquidGlassSlider`。交互行的 `:hover` 严格限在 `@media (hover: hover) and (pointer: fine)` 中，避免手机端触摸后粘滞灰块冲破圆角。滚动区域与底部行动区各自有明确边界，系统键盘出现时优先让输入内容和确认操作可见。

### 轻量模态卡

[GlassConfirmDialog](../frontend/src/components/glass/GlassConfirmDialog.tsx)、[AppUpdateDialog](../frontend/src/components/AppUpdateDialog.tsx)、导览欢迎卡和 [ShareCardSheet](../frontend/src/components/ShareCardSheet.tsx) 用短标题、最少说明和主次行动。桌面居中，移动分享预览沿用同一组件按内容贴底并约束最大高度；更新弹窗与确认卡遵循 `28px` 外圆角 → `16px` 内边距 → `12px` 内部卡片 → `999px` 行动胶囊的同心圆角关系，并在深色模式叠加 `--am-dark-top-rim-strong`。交互遮罩、焦点和关闭方式保持统一。就地菜单复用 `GlassMenu`，用于紧邻触发点的一组操作。全局反馈统一使用顶部安全区液态玻璃 Toast 药丸（[ToastStack](../frontend/src/components/ToastStack.tsx)），支持语义色图标、简洁单行提示、撤销动作与上滑/定时平滑退场。

## 交互、可访问性与文案

- [glassOptics.ts](../frontend/src/utils/glassOptics.ts) 提供 `GLASS_SPRING`。以 `useReducedMotion()` 响应系统设置，关闭弹簧和越界回弹，保留直接跟手、即时停靠与可用的静态状态。抓手提供点击与键盘上下键。
- 移动端主要胶囊按钮、圆标关闭键、快捷圆钮与路线封面卡统一克制的 `:active` 触控压感（`transform: scale(0.975)` 搭配短促过渡），Grouped 列表行保持平滑按压高亮且将 `:hover` 严格限制在 `@media (hover: hover) and (pointer: fine)`；列表项支持左滑展开快捷操作（如收藏/规划/删除，滑出伴随轻触觉反馈，点外部或滚动自动收起）。
- 列表、目录与检索结果统一使用结构化空状态卡（简洁图标、清晰主副文案与唯一主行动）与匹配行高的骨架屏占位，避免加载闪烁和纯文字空白。
- [glassHaptics.ts](../frontend/src/utils/glassHaptics.ts) 以语义调用。`selection` 用于跨越选择边界与 `LiquidGlassSlider` 磁吸刻度命中，`snap` 用于换档停靠，`drop` 用于落针，`confirm` 与 `reject` 用于确认成功或操作失败。触觉跟随用户开关，避免同一动作触发两次。
- Android 硬件返回在 [App.tsx](../frontend/src/App.tsx) 统一调度，优先处理导览、灯箱与当前模态，再返回设置子页或关闭功能弹层，然后关闭地图工具菜单或罗盘、退出取景与地图选点、处理路线或地点等页面，最后处理首页抽屉和退出。地图工具用 `registerOverlayBackHandler` 登记。关闭罗盘从同一入口清理射线并恢复身后的抽屉。
- 真正阻断背景的浮层使用 `role="dialog"`、`aria-modal="true"` 和可关联的标题，支持 Escape 与关闭后还原焦点。伴生罗盘使用 `aria-modal="false"`，地图保持可操作。开关和按钮要有可读名称、可见焦点和清晰的当前状态。
- 正常界面用动作和结果说话，例如「导入地图地点」「保存位置图片」「本次改动尚未保存」。避免拿 `NetworkLink`、`WGS84`、「持久保护」、「静态下载页」或「FOSS/GMS 校验值」做普通用户入口。确有坐标或校验需求时，把名称收在高级说明、精确坐标区或副标题。
- 位置卡默认隐藏经纬度和定位精度，图上保留地名、行政区、详细地址和记录时间。无地址时给出克制的获取提示。公开导出文件名保持通用。明确开启经纬度后才增加两套坐标、精度和预览中的地图按钮。高德授权、服务调用与分享数据继续遵守 [隐私说明](../PRIVACY.md) 和 CI 门禁。

## 组件调用清单

| 需求 | 入口 |
| --- | --- |
| 地图抽屉的高度、拖拽、滚动交接 | [useMobileSnapSheet](../frontend/src/components/mobile/useMobileSnapSheet.ts) |
| 开关、互斥选项、磁吸刻度滑块 | [LiquidGlassSwitch](../frontend/src/components/glass/LiquidGlassSwitch.tsx)、[LiquidGlassSegmented](../frontend/src/components/glass/LiquidGlassSegmented.tsx)、`LiquidGlassSlider` |
| 删除或覆盖确认、就地操作菜单、顶部提示药丸 | [GlassConfirmDialog](../frontend/src/components/glass/GlassConfirmDialog.tsx)、[GlassMenu](../frontend/src/components/glass/GlassMenu.tsx)、[ToastStack](../frontend/src/components/ToastStack.tsx) |
| 地点图标和类别 | [CategoryBadge](../frontend/src/components/CategoryBadge.tsx) |
| 分享图片预览、主题与格式选择 | [ShareCardSheet](../frontend/src/components/ShareCardSheet.tsx) 和 `ShareCardImageOptions` |
| 普通输入、关闭、主次动作 | `.ya-input`、`.am-circle-close` 和 `.ya-btn` 家族，复用最近的成熟同类表单 |

统一组件里处理同类交互与状态。避免新增第四套输入、无返回栈的抽屉、套叠卡片、重复图标和自定义高度浮层。验收至少覆盖 390×844 的浅深主题、关玻璃、减少动效、进出浮层、键盘焦点、实际字体、重要文字和图像零裁切。
