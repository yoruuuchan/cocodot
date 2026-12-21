# 向 CocoDot 投递地点草稿

按 [Draft Exchange v1 格式](/schemas/draft-exchange-v1.schema.json) 生成 UTF-8 JSON，每份 1 到 100 个地点，至多 1 MiB。可以按条填写城市和地址线索，保留原文中的机位、备注与来源网址。

```json
{"formatVersion":1,"items":[{"name":"河岸旧仓库","cityHint":"重庆","sourceUrl":"https://example.org/walk/1"}]}
```

使用中转管理员提供的地址与发送凭证。向 `POST /v1/draft-batches` 提交 JSON，设置 `Content-Type: application/json`、`Authorization: Bearer <sender-token>` 和 `Idempotency-Key: <随机 UUID>`。中转使用 HTTPS，本地调试可用回环 HTTP。发送凭证只放请求头。

- 首次成功返回 201。同一次投递超时或遇到 409、429 时，保留原正文与 UUID，稍后重试。重复成功返回 200 和原回执。
- 遇到 422，检查 `error.fields` 中的 `path` 和 `message`，例如 `items.0.name`。正文修正后使用新的 UUID。
- 回执表示中转已接收。手机打开 CocoDot 后可领取，用户确认后保存地点。未签收的正文保留七天。
