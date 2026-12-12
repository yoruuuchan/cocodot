# CocoDot

这里可以收藏地点和参考图，从地图挑出顺路的地点，提前计算交通时间，再在手机上按站出发。后端使用 FastAPI、SQLite 和本机图片目录。

## 启动 Mock

在仓库根目录运行，需安装 uv 和 Python 3.12–3.14。

```powershell
uv sync --locked --python 3.12
uv run --locked python -m urbex.mock
```

Mock 在 `http://127.0.0.1:8001` 启动，测试密码为 `urbex-mock-only`。可以在 `http://127.0.0.1:8001/docs` 调用接口。每次启动都会创建一份独立的虚构数据，正常退出时清理临时库。

## 启动持久化后端

1. 首次配置时复制 `.env.example` 为 `.env`，设置 `URBEX_SITE_PASSWORD`。用 `uv run --locked python -c "import secrets; print(secrets.token_urlsafe(32))"` 本地生成 `URBEX_SESSION_SECRET`。
2. 本机 HTTP 联调时设置 `URBEX_COOKIE_SECURE=false`。使用 HTTPS 时保持 `true`，并将 `URBEX_WEB_ORIGIN` 设置为网站的完整 origin，例如 `https://map.example.com`。
3. 从仓库根目录运行下面的命令。API 地址为 `http://127.0.0.1:8000/api/v1`，交互文档在 `/docs`，OpenAPI JSON 在 `/openapi.json`。

```powershell
uv run --locked uvicorn urbex.app:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log
```

地点、图片、路线清单和备份可独立使用。高德 JS 底图需要 Web 端 Key 和对应安全密钥。POI 与逆地理编码需要另一把 Web 服务 Key。各变量的含义和上线前的核对项见架构说明与交接文档。 [高德 Key 配置指引](docs/amap-key-guide.md) · [后端架构](docs/backend-architecture.md) · [前端交接](docs/frontend-handoff.md)

在地图的「切换模式」面板可以选「标准 / 路况 / 卫星」，沿用上述 Web 端 Key。

## 规划与出行

1. 从地点详情加入候选地点，打开「路线清单」，再点「规划路线」。
2. 拖动调整顺序，选择起点和终点，然后计算公交／地铁、步行或驾车时间。算不出的路段可以单独重试。
3. 填写名称后保存。在手机上打开同一个站点，从「路线清单」进入「保存的路线」，到站后标记完成，再从当前位置交给高德导航。定位失败时可选地图、搜索地点或使用上一站。

定位使用浏览器设备坐标。精度达到 100 米以内时，地图显示位置和误差圈。精度不足时可手动选点。请通过 HTTPS 或本机地址使用设备定位。 [浏览器定位精度](https://developer.mozilla.org/en-US/docs/Web/API/GeolocationCoordinates/accuracy)

## 地点管理、分享和安装

- 「筛选」支持城市、行政区、距离、最近更新时间和地点合集。距离筛选可用设备位置或地图选点作为中心。
- 「设置」→「地点管理」可建合集和常用出发点。路线选择起点时可直接选常用出发点。「建议顺序」按直线距离逐站推荐，确认后应用。交通时间由所选出行方式的高德算路结果估算。
- 地点详情和已保存路线都有分享入口，可以分享地点名称和高德地图链接。路线分享按行程列出站点。
- 「设置」可导入和导出 WGS84 地点 GeoJSON。单文件上限为 16 MiB 和 2 万个点。完整 ZIP 包含地点、图片、软删除记录、路线和进度、合集、常用出发点。可校验与恢复前两阶段导出的 ZIP。
- 使用浏览器的安装功能将站点添加到主屏幕。离线打开时提供重连入口。 [PWA 安装条件](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)

## 构建并同源运行整站

在仓库根目录构建前端，再按上面的方式启动或重启 FastAPI。

```powershell
npm ci --prefix frontend
npm run build --prefix frontend
```

FastAPI 找到 `frontend/dist/index.html` 时，会在 `http://127.0.0.1:8000/` 提供站点页面。同一地址也提供 `/api/v1` 与 `/_AMapService`。如果部署目录和仓库分开，用 `URBEX_FRONTEND_DIST` 指定构建目录。

生产环境由 HTTPS 反代将整个站点转发给同一个 FastAPI 实例并保留原始 `Host`。将 `URBEX_WEB_ORIGIN` 设为站点的 HTTPS origin，`URBEX_COOKIE_SECURE` 设为 `true`。

日常开发可以从 `frontend/` 运行 `npm run dev` 联调 Mock，或运行 `npm run dev:live` 联调本机真实后端。

详细流程见 [构建说明](BUILDING.md)。v1.2.0 的 HEIC / HEIF 解码为后端可选能力。如需在本机开启，从仓库根目录执行以下任一命令。

```sh
uv sync --extra heif
pip install ".[heif]"
```

## 验证与更新接口契约

```powershell
uv run --locked pytest -q
uv run --locked ruff check backend
uv run --locked ruff format --check backend
uv run --locked python -m urbex.contract
npm ci --prefix contracts
npm run generate --prefix contracts
```

后两条命令只用于生成 TypeScript 类型，需要 Node.js 和 npm。原始契约由 FastAPI 模型与路由生成。 [OpenAPI 3.1](contracts/openapi.json) · [TypeScript 类型](contracts/api.d.ts) · [请求和响应样例](contracts/examples.json)

## 开源许可与对应源码

CocoDot 原创代码采用 GNU Affero General Public License v3.0 only（AGPL-3.0-only）。Android 便利版包含专有 Google Play Services 客户端库，其链接与分发额外权限依 AGPL §7 单列。第三方库、字体、贴图与品牌资产适用各自的条款。 [GNU AGPL v3.0](LICENSE) · [GMS 额外权限](ADDITIONAL_PERMISSION.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [资产许可](ASSET_LICENSE.md) · [商标](TRADEMARKS.md)

官方发行版的对应源码和构建脚本随版本在仓库提供。通过网络部署修改版时，按 AGPL §13 向该实例的用户提供正在运行的修改版对应源码。 [源码仓库](https://github.com/yoruuuchan/urbex-route) · [发行版本](https://github.com/yoruuuchan/urbex-route/releases) · [参与贡献](CONTRIBUTING.md)

开发过程使用了 AI 编码助手，包括 OpenAI Codex 和 Google Antigravity。引用和移植的第三方源码按 [第三方声明](THIRD_PARTY_NOTICES.md) 保留出处和许可。

## 第三方服务与隐私

v1.2.0 公开演示默认使用带署名的开放底图。访客也可在当前设备填入自己的高德 Key 切换地图。高德与可选商业图源遵循各自服务条款及地图署名要求。CocoDot 与高德、Esri、Apple、DJI 无隶属、赞助或背书关系。 [隐私说明](PRIVACY.md)
