# CocoDot 仓库指令

新增或修改 UI、样式、动效、弹窗或可见文案前，先读 [CocoDot 设计系统](docs/cocodot-design-system.md)。以仓库的令牌和公共组件为准，复用抽屉、弹层、开关、组选、菜单与分享预览。用普通用户能读懂的动作和结果写文案。

验证 `akari`、`yoru`、关玻璃和减少动效，保持地图操作、返回栈和焦点正确。遵守 90 Hz 的玻璃渲染预算，运动期间使用已有的哑光降级。

保持根目录 [LICENSE](LICENSE)、[隐私说明](PRIVACY.md) 与 [CI 发布门禁](.github/workflows/ci.yml) 完整。新增自有 TypeScript 文件使用 `// SPDX-License-Identifier: AGPL-3.0-only`。凭据和本机配置留在未跟踪的本地环境文件。提交前运行前端测试、类型检查、构建及适用的合规检查。
