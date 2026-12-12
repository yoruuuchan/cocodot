# CocoDot 可信反向代理

Wave 0 的两次公网请求进入容器后，TCP 对端都是 `172.17.0.1`。使用以下启动入口，将真实客户端地址交给 Uvicorn 还原。登录、反馈、链接识别和高德代理都从 ASGI 的 `request.client.host` 取限流 IP。

```sh
uv run --locked urbex-serve --host 0.0.0.0 --port 8000
```

`urbex-serve` 默认只信任 `172.17.0.1`，也可通过 `--forwarded-allow-ips` 传入逗号分隔的实际反代 IP。该入口只接受具体 IPv4、IPv6 地址或空列表。空列表用于直连部署。直接运行 Uvicorn 时，同一网桥上的等效命令如下。[Uvicorn 启动参数](https://github.com/Kludex/uvicorn/blob/master/docs/settings.md#http)

```sh
uv run --locked uvicorn urbex.app:create_app --factory --host 0.0.0.0 --port 8000 \
  --no-access-log --proxy-headers --forwarded-allow-ips 172.17.0.1
```

让可信反代独占后端入口。同机反代可将容器端口发布到宿主机的 `127.0.0.1:8000`，容器间代理可通过隔离网络访问后端。核对 Uvicorn 实际看到的 TCP 对端后再填写信任列表。

在反代处用已校验的客户端 IP 和外部协议覆盖入站转发头，并保留站点 Host。以下是同机 Nginx 在 TLS 站点内的配置。有 CDN 或额外代理时，先通过明确受信的上游恢复客户端地址和外部协议，再将它们写入转发头。[Nginx 请求转发](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) · [Nginx 真实地址模块](https://nginx.org/en/docs/http/ngx_http_realip_module.html)

```nginx
location / {
    proxy_pass http://127.0.0.1:8000;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

将 `URBEX_WEB_ORIGIN` 设置为站点的完整 HTTPS origin（无尾部斜杠），并启用 `URBEX_COOKIE_SECURE=true`。`POST /api/v1/links/parse` 要求一个合法的站点 origin 或 `URBEX_ALLOWED_APP_ORIGINS` 中的 app origin。缺失、重复或不匹配的 `Origin` 在联网识别前返回 403。来源校验约束浏览器调用，防刷由每个客户端 IP 每 60 秒 6 次的独立额度承担。

## 高德 SDK 代理

私有模式下，已登录会话每个 IP 每 60 秒最多使用代理 120 次。超限返回 429 与 `Retry-After`。两个限流额度均为进程本地。启用 `URBEX_PUBLIC_DEMO=true` 后，代理返回 404，地图配置返回 `sdk: null`，访客可自行配置 Key。

| `GET` 路径 | 上游 | 用途 |
| --- | --- | --- |
| `/_AMapService/v4/map/styles` | `webapi.amap.com` | 地图样式。[高德安全代理文档](https://lbs.amap.com/api/javascript-api-v2/guide/abc/jscode) |
| `/_AMapService/v3/log/init` | `restapi.amap.com` | SDK 初始化请求。[浏览器网络记录](https://blog.kapui.net/amap-content-security-policy/) |
| `/_AMapService/v3/direction/transit/integrated` | `restapi.amap.com` | `AMap.Transfer` 按经纬度计算公交路线。[高德 SDK 2.0 模块](https://webapi.amap.com/maps/modules?v=2.0&m=AMap.Transfer) |
