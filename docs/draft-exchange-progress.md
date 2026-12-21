# CocoDot 地点清单交接书

**2026-12-21 · 本地 MVP 验收完成 · 私人中转已独立部署至公网 HTTPS 并与外部 AI / 模拟器 / Web 跑通闭环 · 手机与公开 Demo 暂未发版**

## 给 Gemini 或下一位接手者

> 请接手当前工作区的 CocoDot 外部地点清单。先按本机指针读本机规则，再读项目 `AGENTS.md`、本页、[施工书](draft-exchange-v1.md) 和 [中转操作手册](../backend/RELAY.md)。先用 `git status --short -uall`、`git diff` 和 `git worktree list` 核对现场。代码已经整合在主工作区，包含未跟踪的新文件。保留全部用户改动，勿清库、重置分支、覆盖用户手机、提交、推送、打发行包或上线。复现下方验收，按未完成项继续，更新这份交接书。只用回环地址、独立测试库和合成内容，不接真实收藏或任何个人凭证。

工作基线为 `main` 的 `c4077ff`，开工前已有 35 个修改和 4 个未跟踪文件，其中包括首页、设置、地图、隐私文案和更新功能。`App.tsx` 与两份隐私文档叠加了本轮改动。**仅克隆远端或只复制 git diff 都会漏掉本轮工作。** 在这份本地工作区继续。三个临时工作树 `draft-contract`、`draft-inbox`、`draft-relay` 的成果已复制回主工作区。以后以主工作区为准，特别注意前端已在原分工的基础上增加了发件人名称，勿用旧副本覆盖。

## 当前可用路径

1. 打开「添加地点 → 整篇攻略批量拆店 · 地点清单」。普通攻略保留规则解析和明确开启的 AI 解析。结构化 JSON 走「导入清单」，可选文件、粘贴或复制给 AI 的格式。无需配置中转。
2. 手机模拟流程用两个本机终端按 [中转操作手册](../backend/RELAY.md) 启动服务和发放测试凭证。第三个终端在 `frontend` 运行 `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`。用隔离浏览器打开 `http://127.0.0.1:5173`，在「导入清单 → 连接中转」输入 `http://127.0.0.1:8788` 和一次性码。用手册中发送部分投递，**不要同时运行手册里模拟手机领取的部分**。同一箱只允许一个接收凭证。
3. 「待确认」逐条校对、编辑、选图上位置、移除。批量只存已选且位置明确的条目。重名或相距不到 80 米给用户二次选择，合并只追加来源、备注、标签。高德返回的候选在当前会话使用，手动选点持久化。正式图库的备份不包括草稿和凭证。
4. 中转不会自动上线。手机和云端 Agent 之间需另有双方都能访问的可信 HTTPS 中转。电脑的回环地址只能在本机用。未做公网、MCP、跨 Agent 抓取进度、端到端加密或正式地点直写授权。

## 文件归属与实现边界

| 模块 | 主工作区文件和决策 |
|---|---|
| 清单协议 | `backend/urbex/relay/public/` 下有 Schema 和短指南，`contracts/draft-exchange-v1.examples.json` 是前后端共用正反例。`frontend/src/local/draftExchange.ts` 做严格校验。只接受七个内容字段，拒绝坐标、身份、`sourceRef` 和入库状态 |
| 本机收件 | `frontend/src/local/localStore.ts`、`draftInbox.ts`。IndexedDB 1 → 2 增加草稿、收据、配对配置。写完草稿和本机收据再签收。批次收据独立保留。本地新增或合并地点与移除草稿同一事务 |
| 发送与拉取 | `backend/urbex/relay/` 是独立运行的 FastAPI 和 SQLite。`frontend/src/local/draftRelay.ts`、`draftDelivery.ts` 处理配对、分页、重试和并发。发件名由本机管理命令 `create-sender --name muse` 指定，保留原有 UUID。只有信封能带 `senderName` |
| 客户端 | `frontend/src/App.tsx` 启动、前台、网络恢复时收件。`components/PlaceFormSheet.tsx` 和 `components/mobile/MobileAddPlaceSheet.tsx` 是入口。`components/GuideBatchImportSheet.tsx`、`DraftImportPanel.tsx`、`DraftReviewList.tsx`、`styles/draft-inbox.css` 是界面 |
| 校对与入库 | `local/citywalkAssistant.ts` 按条匹配城市和地址，`local/draftReview.ts` 保留原始意图。默认正式地点写本机。可选 `server_private` 在写入前标记待核对，响应丢失后由用户核实后解除，避免自动重发。中转不依赖正式地点服务 |
| 说明和测试 | `PRIVACY.md` 和 `frontend/public/legal/PRIVACY.md` 必须一致。`frontend/tests/draft*.test.ts` 和 `backend/tests/test_relay.py` 覆盖协议、存储及投递边界 |

## 验收记录与下一步

- [x] 第一轮主工作区类型检查通过，前端 349 项、后端 138 项通过。此数字早于最后的发件名和补充测试，最终验收从下方续写。
- [x] 本机独立 Relay + 移动尺寸 Chrome + 真 IndexedDB。模拟发件人投 42 条，第 17 条空名整批拒绝，修正后 201，同键重试 200 同一回执。第一次拦截 ACK 请求，刷新重拉只留 42 条，第二次 ACK 204。空箱再次收取无新数据。
- [x] 无高德 Key 时通过界面实际落针 1 条，另 27 条用同一本机选点接口写入模拟坐标。界面确认存入 28 条，刷新后 14 条待办，正式地点的原文链接和「想去」状态正确。再投 1 条，重开自动提示，点击查看共 15 条。
- [x] 桌面和 390×844 移动尺寸打开入口，浅色关玻璃和减少动态效果下无横向溢出，实际中文字体 Noto Sans SC。发现完整发件 UUID 占三行，已改为名称或短编号。
- [x] 复跑最终版本全量门禁通过：后端 `pytest` 140 项通过、`ruff check` 与 `ruff format --check`（49 文件）通过；前端 `vitest` 全绿（复跑前 352 项，后续同仓并行合入 v14 UI 套件后 34 文件 392 项全绿）、`typecheck` 与 `build` 通过；CI 合规检查（含 `PRIVACY.md` 与 `dist/legal/PRIVACY.md` 及 `LICENSE`/`LICENSE.txt` 字节一致、离线二维码与脱敏检查、Android `versionName` 一致、`pyproject.toml` 无 `pillow-heif`、全部已跟踪/未跟踪文件与构建产物敏感词扫描、新增 TS 文件 SPDX 头）全绿。
- [x] Web 端（桌面 1280×800 与移动 390×844 @2x 隔离 Chrome + 真 IndexedDB + 独立回环 Relay）补查全通：
  - 旧攻略拆店（编号多店规则拆出 3 条、零高德/AI/外链请求）与攻略框粘贴 JSON 直走严格校验保留 `sourceUrl`。
  - 导入清单粘贴与文件正反例（未知字段、第 17 项空名、非 UTF-8 文件、超过 1 MiB 文件均整批拒绝零写入；合法导入保留来源「文件」/「粘贴」与去重标签）。
  - 私人中转配对收取（发件人 `--name muse` 显示 `muse`）、撤销接收凭证后 401 提示、二次确认断开且保留已收草稿。
  - 无高德 Key 校对回退提示、地图选点 `Escape` 取消回抽屉、真点击落针持久化；草稿编辑空名校验保留输入、修订保存清除旧选点并跨刷新持久化。
  - 用户确认合并（同名触发提醒、取消不变、确认后仅追加去重标签/备注/链接并保留原坐标分类）与 80 米内不同名「仍然另存」为独立地点。
  - `VITE_STORAGE_MODE=server` 私有服务端异常：422 不锁死；创建与合并响应丢失（断连）均写入 `remotePending` 锁定并跨刷新持久，支持「核实未存，重新处理」解锁与「已存，移除草稿」二次确认移除。
  - 浅色 `akari`、深色 `yoru`、关玻璃与 `prefers-reduced-motion: reduce` 均零横向溢出、零小于 12px 文字、零压扁按钮；CDP `CSS.getPlatformFontsForNode` 实证命中 `Noto Sans SC` 与 `Geist`。
  - 顺手修复实测发现的两处小问题：① 草稿编辑态按 `Escape`/返回此前会直接关掉整个批量添加弹层，现改为无改动直接退编辑、有改动弹二次确认「放弃这条地点的修改？」并锁定编辑期 Tab 切换；② `remotePending` 锁定行补齐 `draft-row-tools` 间距。修复后全套测试、构建、CI 合规与 Web 端 10 项 E2E 已重新全绿复验。
- [x] 隔离 Android 15 模拟器补充验证（不触碰个人手机）：已验证无高德 Key 触摸落针、重复提醒与深色界面渲染、`Noto Sans SC` + `Geist` 实际渲染字体，以及 Android 硬件返回键层级栈（地图选点退回抽屉、输入法收起、未导入二次确认弹窗退回抽屉、关闭抽屉回地图不闪退）。同时实证原生 WebView（`https://localhost`）按预期拒绝明文回环 `http://127.0.0.1:8788`（需可信 HTTPS 中转，与手册一致）。注：Android 模拟器测试早于上述两处小修，因期间同仓有并行 v14 UI 与 Capacitor 同步操作，本轮未再重编或覆盖模拟器 APK；上述编辑态返回保护已在 Web 端通过复验，真机与模拟器 HTTPS 实测留待后续独立验证。
- [x] 已停止本轮启动的本机测试服务（5173/5174/8788 及前一轮残留的 8788 中转进程），清理本轮临时中转数据目录与模拟器端口转发规则；保留全部工作区源码、个人数据与其他已存在工作树。
- [x] 外部 AI 接入与公网 HTTPS 私人中转闭环已全部落地并实测通过：
  - 中转补强受控反代真实 IP 限流参数 `--trust-client-ip-header`（仅在直连对端为回环地址时采信单个合法 IP，并补齐单元测试与 `RELAY.md` 说明），避免经本机隧道反代后不同公网访客折叠到同一回环限流桶。
  - 在独立公网服务器部署最小化 `cocodot-relay` 容器（本地私有 CA 签发 TLS 监听 `https://127.0.0.1:8788`，独立私有数据目录，完全隔离于公开 Demo `urbex-route`）与独立 HTTPS 隧道（严格校验本地 TLS 证书链）。
  - 签发独立发送凭证（仅保存在本机受保护的私有用户配置目录，绝不入库）。
  - 在外部 Agent 技能库新增通用推送技能及零依赖校验推送 CLI（通过共用正反例契约 4 正 28 反全部校验）。
  - 真公网 HTTPS 全链路实测通过（无 `adb reverse`）：外部推送 CLI 与多发送者凭证投递 201 + 幂等重试 200 → 隔离 Android 15 模拟器（`https://localhost`）跨公网 HTTPS 配对收取双来源草稿并签收清空正文 → 隔离本地 Web 浏览器跨公网 HTTPS 配对收取签收 → 模拟器旧接收凭证自动 401 失效验证通过 → 收尾已撤销临时测试接收凭证、清理模拟器合成草稿与临时 5173 服务，中转 0 残留正文。

待后续按计划收尾：同仓另一窗口的 `v14` UI 改动完成后，再统一整理提交、出新 APK 供日常手机原地升级配对，以及按需更新公开 Demo。真实小红书、日常手机真机与真实高德 Key 暂未触碰。
