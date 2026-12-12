# CocoDot · 路线图

## 当前阶段：纯本地离线优先 + Android App + 免登录线上 Demo
- [x] GLASS Design System 光学与动效升级
- [x] 移动端 iOS 26 Apple Maps 风格重做（浅色 `akari` / 深色 `yoru`）
- [x] 防爆破邮件反馈（`/api/v1/feedback`）与社媒链接解析（`/api/v1/links/parse`）
- [x] 高德 Key 配置指引文档与 App 内弹窗
- [ ] 前端纯本地存储引擎（IndexedDB + Blob 参考图 + 离线 ZIP 备份恢复 / GeoJSON）
- [ ] 免 Key 开源真实地图底图（CARTO Voyager / Dark Matter + Esri 卫星影像，WGS84 零偏移）+ App 内自定义高德 Key
- [ ] 免登录公开 Demo 站部署（`urbex.yoru-and-akari.dev`）
- [ ] Capacitor Android APK 编译（4060 环境）与真机验收

## 后续阶段
- [ ] **桌面端重做**：按统一视觉语言重做桌面端布局与交互
- [ ] **AI 智能链接拆解**：进阶接入大模型提取小红书/抖音/图文中的具体地址、到达方式与风险提示
- [ ] **微信小程序版**（已记一笔，待安卓 App 与网页版定型后评估：复用点位/路线模型，利用微信原生地图组件、定位与微信内分享卡片）
