# Antigravity 前端交接

前端工程在仓库的 `frontend/` 目录，后端与接口契约分别在 `backend/` 和 `contracts/`。本页记录前后端拆分阶段的接口与联调方式。

## 本地启动

在前端 worktree 根目录运行以下命令。Mock 使用真实的 API、鉴权、SQLite、图片处理及备份流程，填入固定的虚构地点和 POI。每次重启恢复为同一组样例。

```powershell
uv sync --locked --python 3.12
uv run --locked python -m urbex.mock
```

Mock 监听 `http://127.0.0.1:8001`，测试密码是 `urbex-mock-only`。可换端口，例如 `uv run --locked python -m urbex.mock --port 8011`。`/docs` 可直接试接口。想纯离线做组件时可读取请求与响应样例。 [交互样例 JSON](../contracts/examples.json) · [Mock 种子](../contracts/fixtures.json)

用 Vite 时把 `/api` 和 `/_AMapService` 同源转发到后端。开发时 Mock 指向 `8001`，联调真实服务时指向 `8000`。保留开发站的 `Host`，浏览器请求用相对路径，图片 URL 也按相对路径加载。

```ts
server: {
  proxy: {
    "/api": { target: "http://127.0.0.1:8001", changeOrigin: false },
    "/_AMapService": { target: "http://127.0.0.1:8001", changeOrigin: false },
  },
}
```

真实后端的配置在仓库根目录 `.env`。浏览器从 `GET /api/v1/map/config` 获取允许公开的 JS Key。 [启动说明](../README.md) · [环境变量模板](../.env.example)

部署时先构建 `frontend/dist`，再启动 FastAPI。从网站根路径打开前端，API 和高德安全代理沿用同一个站点地址。 [整站启动说明](../README.md#构建并同源运行整站)

| 环境变量 | 用途 |
| --- | --- |
| `URBEX_SITE_PASSWORD` | 站点单密码，12–256 字符。 |
| `URBEX_SESSION_SECRET` | 至少 32 字符的服务器会话签名密钥。 |
| `URBEX_COOKIE_SECURE` | 默认为 `true`。本机 HTTP 联调可设 `false`。 |
| `URBEX_WEB_ORIGIN` | 反代后的网站 HTTPS origin。留空时校验本次请求的协议和 Host。 |
| `URBEX_DATA_DIR` | 默认 `./data`，包含 SQLite 和图片。 |
| `URBEX_FRONTEND_DIST` | 默认 `./frontend/dist`，包含 Vite 构建结果。 |
| `URBEX_DUPLICATE_RADIUS_METERS` | 重复收藏建议半径，默认 250 米，也支持单次请求覆盖。 |
| `URBEX_BACKUP_MAX_MIB` | 备份原包及展开后的体积上限，默认 256 MiB。 |
| `URBEX_AMAP_JS_KEY` / `URBEX_AMAP_JS_SECURITY_CODE` | 高德 Web 端 Key 与其安全密钥，成对配置。 |
| `URBEX_AMAP_WEB_SERVICE_KEY` | 高德 Web 服务 Key，供后端查 POI 和地址。 |
| `URBEX_AMAP_WEB_SERVICE_PRIVATE_KEY` | 仅在高德 Web 服务 Key 开启数字签名时填写。 |

## API 契约

接口名前缀 `/api/v1`。当前 wire 字段使用 camelCase，ID 是 UUID，时间戳使用 ISO 8601。可从生成的 `components["schemas"]` 取数据类型，从 `paths` 或 `operations` 取参数与响应类型。接口调整先与 Codex 对齐，再由后端重新生成契约。 [OpenAPI 3.1](../contracts/openapi.json) · [TypeScript 声明](../contracts/api.d.ts)

| 用途 | 方法与路径 | 返回或行为 |
| --- | --- | --- |
| 启动检查 | `GET /health` | `{ status: "ok" }`。 |
| 登录状态 | `GET /auth/session` | `{ authenticated: boolean }`，启动时调用。 |
| 登录与退出 | `POST /auth/login`、`POST /auth/logout` | 登录发 `{ password }`，服务器写入 `HttpOnly` Cookie。退出返回 `204`。 |
| 收藏搜索和筛选 | `GET /places`、`GET /places/filters` | 地点摘要与筛选候选。`q` 匹配名称、地址、标签及两类备注。`status`、`category`、`tag`、`accessStatus`、`city`、`district` 可重复传，还支持 `collectionId`、`updatedWithinDays` 和距离筛选。 |
| 保存和编辑 | `POST /places`、`GET/PATCH /places/{place_id}` | 返回 `PlaceDetail`。新建返回 `201`。PATCH 省略未改字段，`null` 清空可空字段，`[]` 清空数组。 |
| 删除和撤销 | `DELETE /places/{place_id}`、`POST /places/{place_id}/restore` | 软删除返回 `204`，撤销返回详情。二次确认及短时撤销入口由前端呈现。 |
| 附近和重复提醒 | `GET /places/{place_id}/nearby`、`GET /places/duplicates` | 返回按直线距离排序的 `items` 和 `radiusMeters`。重复提醒传 `lng`、`lat`、`coordinateSystem`。两接口支持 `radiusMeters`、`limit`。 |
| 图片 | `POST /places/{place_id}/images`、`GET /images/{image_id}`、`DELETE /places/{place_id}/images/{image_id}` | `FormData` 字段 `file`。上传返回 `201` 及图片对象，加载返回 WebP，删除返回 `204`。上传或删除后刷新详情以获得封面。 |
| 分享文案 | `POST /links/extract` | 发 `{ text }`，成功返回 `link`，提取不到时返回 `fallbackNote`。 |
| 路线清单 | `GET /basket`、`PUT/DELETE /basket/{place_id}` | `{ count, items }`，按首次加入顺序。可将清单作为新路线的初始顺序。 |
| 算路 | `POST /routes/plan`、`POST /routes/plan/leg` | 全量规划传有序 `stopIds`，返回 `legs` 和已跳过的 `omittedStopIds`。单段重试传该段的 `origin`、`destination` 和 `waypoints`。 |
| 保存路线与进度 | `GET/POST /routes`、`GET/PUT/DELETE /routes/{route_id}`、`PATCH /routes/{route_id}/stops/{place_id}` | 保存 `{ name, draft }`，详情附带最新坐标及 `completedStopIds`。进度请求为 `{ completed: boolean }`。坐标为空的收藏地点已经删除。 |
| 地点合集 | `GET/POST /collections`、`PUT/DELETE /collections/{collection_id}` | 创建和修改发送 `{ name, placeIds }`。列表返回 `PlaceCollection[]`。 |
| 常用出发点 | `GET/POST /departure-points`、`PUT/DELETE /departure-points/{point_id}` | 创建和修改发送 `{ name, coordinate }`。列表返回 `DeparturePoint[]`，其中坐标统一为 WGS84。 |
| GeoJSON | `GET/POST /geojson` | GET 下载 WGS84 Point FeatureCollection。POST 接受 Point Feature 或 FeatureCollection，返回 `{ created, skipped }`。本站导出的 Feature ID 用于回导时识别地点。单文件上限为 16 MiB 和 2 万个点，超过导出上限返回 `413`。 |
| 地图配置 | `GET /map/config` | `mode`、`baseMap`、`satelliteLayers`、`sdk` 和服务可用性。Mock 的 `mode` 为 `mock` 且 `sdk` 为空。 |
| 高德搜索和地址 | `GET /map/poi`、`GET /map/reverse-geocode` | POI 传 `q`，可带 `region`、`page`、`pageSize`。逆地理传 `lng`、`lat`、`coordinateSystem`。空地址正常返回 `null` 字段。 |
| 完整备份 | `GET /backups/export` | ZIP 下载，包含软删除记录。 |
| 备份验证和恢复 | `POST /backups/validate`、`POST /backups/restore?sha256=…` | 两次提交同一 `file`。先显示校验结果与计数，用户确认覆盖后再调用恢复，成功后刷新应用数据。 |

失败响应固定为 `{ error: { code, message, fields } }`。`401 UNAUTHENTICATED` 时引导登录，`409 IMAGE_LIMIT_REACHED` 时显示已达五张上限。POI 的 `hasMore` 表示当前页装满，下一页仍可能为空。选点后触发一次逆地理编码即可。需要键入即查时，先做防抖和过期请求取消。

| 接口枚举 | 界面文案 |
| --- | --- |
| `want_to_go` / `visited` / `on_hold` | 想去 / 去过 / 暂时不去 |
| `allowed` / `blocked` / `unknown` | 能 / 不能 / 不确定 |

`accessInfoDate` 接受 `YYYY-MM` 或 `YYYY-MM-DD`。可进入状态为 `unknown` 时服务端清空该值。由 `want_to_go` 等状态改为 `visited` 且已有有效进入情报时，前端可轻量询问是否更新。

距离筛选同时传 `centerLng`、`centerLat`、`centerCoordinateSystem` 和 `radiusMeters`。`/places/filters` 的 `areas` 提供城市与行政区组合。`category` 是主类型，`additionalCategories` 是补充分类数组，两者均参与类别筛选。ZIP 备份使用版本 3，校验结果含 `collections` 和 `departurePoints` 两个计数。

## 页面接入约束

1. **先完成地点保存。** `POST /places` 的最小请求只含 `name` 和 `coordinate`。地址、行政区、分享文案及图片可分别提交，失败时在对应控件提供反馈。重复提醒可用 `GET /places/duplicates`，用户选择继续后直接创建。
2. **保持坐标体系明确。** 高德 Marker、聚合点和地图定位展示使用 `amapCoordinate` 的 `[lng, lat]`。高德点击或长按的位置以 `GCJ02` 提交。浏览器原生 GPS 经度纬度以 `WGS84` 提交。取 `poi.coordinate` 可直接填入地点请求。避免再次偏移服务器返回的 GCJ02。
3. **保持同源会话。** 使用相对 API 路径及站点 Cookie，生产前端与 API 通过同一 HTTPS origin 暴露。初始化真实底图前设置 `window._AMapSecurityConfig = { serviceHost: window.location.origin + sdk.securityProxyPath }`，随后用 `sdk.key` 加载高德 2.0。高德安全密钥与 Web 服务 Key 由服务器管理。 [高德 JS 安全代理](https://lbs.amap.com/api/javascript-api-v2/guide/abc/jscode)
4. **按界面场景使用接口。** 首页搜索走收藏接口，“新增地点”走高德 POI。Marker 聚合与移动端 Bottom Sheet 由前端根据筛选后的地点摘要渲染。Mock 使用虚构点位测试交互。真实图层、定位与聚合用浏览器验收。 [高德点聚合](https://lbs.amap.com/api/javascript-api-v2/guide/amap-massmarker/marker-cluster) · [高德定位](https://lbs.amap.com/api/javascript-api-v2/guide/services/geolocation)
5. **在各自目录提交。** Antigravity 改 `frontend/`，Codex 改 `backend/`、`contracts/`、数据库迁移及服务配置。接口、坐标、密码会话、图片访问或数据迁移需要变更时，先定新契约再动共享部分。现有路线清单使用 `/basket`，正式路线与进度使用 `/routes`。
6. **使用服务端返回的计划结构。** 起终点支持收藏引用或带名称和坐标的地图点。计算时以用户排序为准，`estimate` 为空的路段展示错误与单独重试。去高德导航时使用当前定位、手动选择的起点或上一站。
7. **沿用设备定位精度判定。** `frontend/src/utils/location.ts` 接受精度 100 米以内的位置。设备定位失败时保留手动选点入口。地图、路线出行和距离筛选复用该实现。
8. **按用户操作分享和安装。** 分享在客户端生成名称与高德点位链接，适配系统分享、剪贴板和文本下载。PWA 在构建产物的安全上下文注册，Service Worker 的缓存只保存公共离线页。
