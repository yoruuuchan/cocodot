# CocoDot · 路线图

> 分版本详细规划：
> - [v1.3.0 版本规划（已发布）](roadmap-v1.3.md)
> - [v1.4+ 版本规划与需求备忘录](roadmap-v1.4.md)
> - [CocoDot 设计系统（UI/UX 基准）](cocodot-design-system.md)

## 已完成里程碑（v1.0 – v1.3.0）
- [x] GLASS Design System 光学与 90 Hz 动效升级
- [x] 移动端液态玻璃三档抽屉与浅/深双主题重做（`akari` / `yoru`）
- [x] 防爆破邮件反馈（`/api/v1/feedback`）与社媒链接解析（`/api/v1/links/parse`）
- [x] 高德 Key 配置指引文档、App 内双密钥掩码弹窗与热切换
- [x] 前端纯本地存储引擎（IndexedDB + Blob 参考图 + 原子两阶段 ZIP v4 备份恢复 / GeoJSON / KML / GPX）
- [x] 免 Key 开源真实地图底图（OpenFreeMap / MapLibre）+ App 内自填高德 JS Key（全模式实时贴路算路与查址）
- [x] 免登录公开 Demo 站与安卓安装包静态下载页部署（`https://urbex.yoru-and-akari.dev/download/`）
- [x] Capacitor Android 双风味正式包（零 GMS `foss` 纯净开源版 + `gms` 标准版）与真机验收
- [x] 五步交互式新手导览、Coco 光影罗盘、中立空域参考叠层、单手户外闪电速记、照片 EXIF 落点、打卡完赛卡与单地点名片卡

## 后续阶段（详见 [roadmap-v1.4.md](roadmap-v1.4.md)）
- [ ] **个人资产与多端同步**：地点副点位与多次探访时间轴（`NEED-04`）、WebDAV 私人云双向同步（`LOOP-05`）
- [ ] **桌面端整套重做**：按 [cocodot-design-system.md](cocodot-design-system.md) 统一视觉语言重做宽屏布局与交互
- [ ] **探索差异化玩法**：多人同行暗号包（`NEED-07`）、双源卫星历史卷帘（`INNO-01`）、探索星图/时间胶囊/椰子盲盒（`INNO-04/05/06`）、AI 图文路书拆解 BYOK（`INNO-07`）
- [ ] **生态与分发拓展**：F-Droid 上架评估、API 26–30 旧系统实机回归、微信小程序版（远期评估）
