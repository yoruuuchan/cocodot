# CocoDot 私人中转

私人中转让外部整理任务在手机离线时投递地点草稿。手机保存到「待确认」后签收，用户校对后再把地点收进正式库。

## 本地联调

在仓库根目录打开两个 PowerShell 终端。第一个终端创建临时数据目录，启动回环服务。浏览器开发页用下列来源，按实际端口改。原生 Android 的来源为 `https://localhost`，需要时才加入允许列表。

```powershell
$env:COCODOT_RELAY_DATA_DIR = Join-Path $env:TEMP ("cocodot-relay-" + [guid]::NewGuid())
$env:COCODOT_RELAY_ALLOWED_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
New-Item -ItemType Directory -Path $env:COCODOT_RELAY_DATA_DIR | Out-Null
Write-Output $env:COCODOT_RELAY_DATA_DIR
uv run --locked python -m urbex.relay serve --port 8788
```

在第二个终端，把 `COCODOT_RELAY_DATA_DIR` 设为上一步显示的路径，再生成配对码和发送凭证。它们分别写入指定的新文件，保持文件在仅当前账户可读的本机目录。命令会显示发件人 ID。记下该 ID，撤销发件权限时会用到。

```powershell
$env:COCODOT_RELAY_DATA_DIR = "<第一个终端显示的路径>"
$relay = "http://127.0.0.1:8788"
$codeFile = Join-Path $env:COCODOT_RELAY_DATA_DIR "pair-code"
$senderFile = Join-Path $env:COCODOT_RELAY_DATA_DIR "sender-token"
uv run --locked python -m urbex.relay pair-code --code-file $codeFile
uv run --locked python -m urbex.relay create-sender --name muse --token-file $senderFile
```

下面的脚本用合成地点模拟接收端离线。先投递并用同一个 UUID 重试，再配对、领取和签收。查看浏览器或 Android 流程时，把服务地址和本机配对码填入 CocoDot 的「私人中转」，由 App 领取和签收。配对码只能用一次。

```powershell
$sender = [IO.File]::ReadAllText($senderFile).Trim()
$key = [guid]::NewGuid().ToString()
$body = @{
    formatVersion = 1
    items = @(@{ name = "河岸旧仓库" }, @{ name = "测试拍摄机位" })
} | ConvertTo-Json -Depth 5 -Compress
$senderHeaders = @{
    Authorization = "Bearer $sender"
    "Idempotency-Key" = $key
}
$receipt = Invoke-RestMethod -Method Post -Uri "$relay/v1/draft-batches" -Headers $senderHeaders -ContentType "application/json; charset=utf-8" -Body $body
$retry = Invoke-RestMethod -Method Post -Uri "$relay/v1/draft-batches" -Headers $senderHeaders -ContentType "application/json; charset=utf-8" -Body $body
if ($retry.batchId -ne $receipt.batchId) { throw "重试回执指向了不同的批次" }

$pairBody = @{ code = [IO.File]::ReadAllText($codeFile).Trim() } | ConvertTo-Json -Compress
$paired = Invoke-RestMethod -Method Post -Uri "$relay/v1/pair" -ContentType "application/json" -Body $pairBody
$receiverHeaders = @{ Authorization = "Bearer $($paired.receiverToken)" }
$inbox = Invoke-RestMethod -Method Get -Uri "$relay/v1/inbox" -Headers $receiverHeaders
$batch = $inbox.batches | Where-Object { $_.batchId -eq $receipt.batchId }
if ($batch.payload.items.Count -ne 2) { throw "收件批次的草稿数量不正确" }
Invoke-RestMethod -Method Post -Uri "$relay/v1/draft-batches/$($receipt.batchId)/ack" -Headers $receiverHeaders | Out-Null
(Invoke-RestMethod -Method Get -Uri "$relay/v1/inbox" -Headers $receiverHeaders).batches.Count
```

最后显示 `0` 表示收件箱已空。实际 App 在本机完整写入后才签收。测试结束后用 Ctrl+C 停止服务。管理命令也可以通过 `--data-dir <路径>` 选择数据库，把该参数放在子命令前。

## 配对与撤销

- `pair-code --code-file <新文件>` 生成十分钟有效的一次性配对码。再次发码会替换未用的码，新设备配对成功后会替换旧接收凭证。配对接口用 JSON 正文接收 `code`。
- `create-sender --token-file <新文件>` 为每个发送者生成独立凭证。可用 `--name muse` 指定 1 到 32 个字的显示名，由服务写入收件信封的 `senderName`。无显示名时，信封用发件人 UUID 标识来源。发送和接收凭证放在 `Authorization: Bearer <凭证>` 头中。凭证文件用完即清理，避免出现在 URL、终端记录、截图或备份中。
- `revoke-sender <sender-id>` 撤销该发送者的凭证，已投递批次按原期限保留。`revoke-receiver` 撤销当前接收凭证及未用的配对码，之后可以重新发码。两个撤销命令都用 `uv run --locked python -m urbex.relay` 调用。

## 接入与保留

- 无需凭证即可读取 `/cocodot.json`、`/schemas/draft-exchange-v1.schema.json` 和 `/agent-guide.md`。
- 空箱返回 `{"batches":[]}`。每次领取最早的 20 批，读取后正文继续留存。签收已保存的批次，再领取下一页。成功、重复或已过保留期的签收均返回 204。
- 未签收正文从送达起保留七天，签收后即清除。服务启动时和运行期间都会清理到期数据。回执与内容摘要从送达起保留十四天。若送达回执丢失，使用原正文和同一个 UUID 重试。对象键顺序和 JSON 排版不影响比较，数组顺序保留。`Idempotency-Key` 支持带双引号的 UUID 或裸 UUID。
- 429 返回以秒为单位的 `Retry-After`，限流计数跨重启保留。每分钟每地址最多尝试配对 5 次、无效授权 40 次，同时还有全局上限。每个发送凭证每分钟可调用 30 次，每个接收凭证每分钟可调用 120 次。收到 409 时按 `Retry-After` 重试。
- 数据默认写到 `data/draft-relay/relay.sqlite3`。启动会自动升级旧中转库，保留配对状态、凭证和待签收批次。正式地图库、照片和高德配置由原来的后端单独管理。中转保留待签收正文，数据目录须保持私有。

## 传输与测试

本地 HTTP 只接受回环连接。HTTPS 使用客户端信任的证书链，通过 `serve --ssl-certfile <证书链> --ssl-keyfile <私钥文件>` 启用。入口关闭 HTTP 访问日志和代理转发头。浏览器与 App 必须在 `COCODOT_RELAY_ALLOWED_ORIGINS` 中指定完整来源（协议、主机和所需端口），多个来源用逗号分隔。原生 Android 使用能从手机访问的可信 HTTPS 地址，`https://localhost` 是它的来源值。配对和无效授权默认按直连客户端地址限流；若本机回环前挂有可信反代（如本机 `cloudflared` 经 TLS 转发到 `https://127.0.0.1:8788`），可通过 `--trust-client-ip-header CF-Connecting-IP`（或环境变量 `COCODOT_RELAY_CLIENT_IP_HEADER`）仅在回环对端采信单个合法来源 IP，防止不同公网访客折叠到同一回环限流桶。[Uvicorn 传输设置](https://uvicorn.dev/settings/#http)

```powershell
uv run --locked pytest -q backend/tests/test_relay.py
uv run --locked pytest -q
uv run --locked ruff check backend
uv run --locked ruff format --check backend
```