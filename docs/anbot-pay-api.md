# Anbot 支付代理 ↔ 客户端 接口契约（冻结版）

状态：实现依据。上下游依据 `docs/anbot-pay-contract.md`（New API 实测/静态分析）与 `docs/anbot-pay-deployment.md`（部署与凭证）。
本文件只定义 Anbot 自己的接口，不改 New API 合同。

## 0. 边界与不变量

- 客户端（macOS 桌面端、Android、网页）**只持有一个不透明会话令牌** `sess_…`；`nap_` access token、`sk-` Key、Epay 商户号/密钥、网关签名参数一律留在代理服务端。
- 客户端**不得**直连 `relay.an520.fun` 的任何 `/api/**`；模型流量也走代理的 `/v1/**`。
- 代理不接收公网支付回调：Epay 异步通知由 New API 自己的 `/api/user/epay/notify` 处理并入账，代理只做下单、二维码提取与状态核对。若将来改为直连微信商户，再单独设计回调。
- 代理无管理入口、无用户注册；账号来源只有 New API 已有账号。
- 日志只记 `orderId`、`planId`、状态迁移、上游 HTTP 状态码；不记令牌、签名、表单字段、二维码 payload。
- 所有响应 JSON：`{ "ok": true, "value": … }` 或 `{ "ok": false, "error": { "code": "<稳定码>", "message": "<给用户看的英文>" } }`。

## 1. 代理服务端（目录 `pay/`）

运行：Node ≥ 20，单进程，前置 Caddy/Nginx 终止 TLS。配置全部来自环境变量（示例写在 `pay/README.md`，不含真实值）：

| 变量 | 必填 | 说明 |
|---|---|---|
| `NEWAPI_BASE` | 是 | `https://relay.an520.fun` |
| `PUBLIC_BASE` | 是 | 代理对外 HTTPS 根，如 `https://pay.an520.fun` |
| `SESSION_SECRET` | 是 | 32 字节以上随机串，用于会话令牌 HMAC |
| `STORE_DIR` | 是 | 会话/订单/sk- 缓存的落盘目录，文件 0600 |
| `UPSTREAM_TIMEOUT_MS` | 否 | 默认 15000 |
| `ORDER_TTL_MS` | 否 | 默认 900000（15 分钟） |
| `SESSION_TTL_MS` | 否 | 会话有效期，默认 7 天（原因：补文档遗漏的会话 TTL 变量） |
| `GATEWAY_FETCH_MAX_BYTES` | 否 | 默认 262144 |
| `RECONCILE_THROTTLE_MS` | 否 | GET 视图触发对账的节流窗口，默认 5000；`POST /check` 不受限（原因：D1 轮询对账需节流，避免每个 GET 都打上游） |
| `PAY_PROVIDER` | 否 | 默认 `wechat_native`；可选 `epay`（原因：§1.3 新增直连微信 Native 通道，epay 保留为可选聚合通道） |
| `WECHAT_PAY_ENABLED` | 否 | 是否启用微信通道；默认随 `PAY_PROVIDER`（原因：补文档遗漏的开关变量） |
| `WECHAT_PAY_BASE_URL` | 否 | 微信支付 API 根，默认 `https://api.mch.weixin.qq.com`（原因：补文档遗漏的可覆盖上游根变量） |
| `WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH` | 条件 | 平台公钥文件路径，别名 `WECHAT_PAY_PLATFORM_PUBLIC_KEY_FILE`（原因：补文档遗漏的路径别名变量） |
| `WECHAT_PAY_*` | 条件 | 微信 v3 商户配置（AppID、mch_id、APIv3 密钥、证书序列号、商户私钥、平台公钥、回调地址），见 `pay/.env.example`；仅 `wechat_native` 需要 |
| `NEWAPI_ADMIN_TOKEN` | 条件 | relay 管理员 Bearer，服务端直发订阅/生成兑换码用；不下发客户端 |
| `GRANT_PATH` | 否 | 默认 `admin`（直发订阅）；`redemption`（兑换码降级） |
| `GRANT_RETRY_MAX` | 否 | 自动入账重试上限（回调/查单/对账入口），默认 5（原因：D2 自动与手动计数拆分，此变量只约束自动路径） |
| `GRANT_MANUAL_RETRY_MAX` | 否 | 手动 `grant-retry` 独立硬上限，默认 10（原因：D2 自动额度耗尽后运维仍可手工补入账） |
| `ORDER_QUERY_INTERVAL_MS` | 否 | 微信主动查单兜底间隔，默认 60000；0 关闭 |

### 1.1 账号与会话

| 方法 | 路径 | 请求 | 响应 `value` |
|---|---|---|---|
| POST | `/v1/session` | `{ "username": string, "password": string }` | `{ "session": "sess_…", "expiresAt": ISO8601, "user": { "id": number, "username": string, "displayName": string } }` |
| DELETE | `/v1/session` | Bearer | `{ "signedOut": true }` |
| GET | `/v1/me` | Bearer | `{ "user": {…同上, "balance": number, "currency": "CNY", "group": string}, "subscription": { "active": [{ "id", "planId", "planTitle", "amountTotal", "amountUsed", "status", "endTime", "nextResetTime" }] }, "payment": { "epay": { "enabled": bool, "methods": [{ "type": "wxpay", "name": string, "minTopup": number }] }, "other": [{ "type": "stripe", "enabled": bool }] } }` |

- `POST /v1/session` 服务端转调 New API `POST /api/user/login`；日志只记 `username` 与 HTTP 状态。
- New API 登录响应的令牌字段名未在真实账号下确认：代理必须依次尝试 `data.token`、`data.access_token`、`data`（字符串），每次尝试都记一条可诊断的 `login-shape` 事件（不含值）。全部失败返回 `LOGIN_TOKEN_UNRECOGNIZED`。
- 会话落盘 `sessions.json`（0600）：`{ "<sessId>": { "upstreamToken": "…", "userId": number, "username": string, "createdAt", "expiresAt", "revoked": false } }`；`sess_` 后的部分是随机 32 字节 base64url，服务端比对常量时间。
- 会话有效期默认 7 天，上游 401 时返回 `SESSION_UPSTREAM_EXPIRED`，不自动续期。

### 1.2 套餐

| 方法 | 路径 | 响应 `value` |
|---|---|---|
| GET | `/v1/plans` | `{ "plans": [{ "id", "title", "subtitle", "price": number, "currency": "CNY", "duration": { "unit", "value" }, "quotaTotal": number, "quotaReset": "never\|daily\|weekly\|monthly", "allowBalancePay": bool, "methods": ["wxpay"] }] }` |

- 来源 `GET /api/subscription/plans`；字段映射以真实响应为准，映射表写在 `pay/src/newapi.mjs` 的注释里，缺字段的套餐跳过并记 `plan-shape` 事件。
- `methods` 由 `payment_methods` 与套餐通道绑定共同决定；本契约只保证 `wxpay`。

### 1.3 下单与状态

| 方法 | 路径 | 请求 | 响应 `value` |
|---|---|---|---|
| POST | `/v1/orders` | `{ "planId": number, "method": "wxpay" }` | 见下 |
| GET | `/v1/orders/{orderId}` | Bearer | `{ "orderId", "provider", "status": "pending\|paid_pending_grant\|paid\|failed\|expired\|cancelled\|conflicted", "grantStatus": "pending\|granted\|failed"\|null, "paidAt"?, "transactionId"?, "subscription"?: {…}, "redemptionCode"?, "qr"?: { "image": "data:image/png;base64,…", "payload": "weixin://wxpay/bizpayurl?pr=…" } }`。GET 也会触发上游对账，但同一订单在 `RECONCILE_THROTTLE_MS` 内最多一次（原因：D1 host 轮询两种 provider 都要能到 `paid`，同时避免重复打上游）；无二维码时 `qr` 字段省略，不写 `null`（原因：D10 与契约 `qr?` 一致）。 |
| POST | `/v1/orders/{orderId}/cancel` | Bearer | `{ "orderId", "status": "cancelled" }` |
| POST | `/v1/orders/{orderId}/check` | Bearer | 同 `GET /v1/orders/{orderId}`，强制立即核对上游（绕过节流）；微信通道同时触发主动查单兜底 |
| POST | `/v1/orders/{orderId}/grant-retry` | Bearer | 重试失败的入账；成功回 `GET` 订单视图。计数口径：手动调用走独立的 `manualGrantAttempts` 与 `GRANT_MANUAL_RETRY_MAX`，不占用自动重试额度；超过手动上限 `409 GRANT_RETRY_EXHAUSTED`（原因：D2 保证运维在自动额度耗尽后仍可手工补） |
| POST | `/v1/notify/wechat` | 无会话（平台验签） | 微信 v3 回调；应答 `{ "code": "SUCCESS"\|"FAIL", "message" }` |

`POST /v1/orders` 响应：

```json
{ "orderId": "ord_…", "status": "pending", "amount": 39.9, "currency": "CNY",
  "expiresAt": "ISO8601", "mode": "qr",
  "qr": { "image": "data:image/png;base64,…", "payload": "weixin://wxpay/bizpayurl?pr=abc" },
  "page": { "url": "https://gateway…", "method": "POST", "fields": { "pid": "…", "sign": "…" } } }
```

规则：

1. 调 New API `POST /api/subscription/epay/pay`，体 `{ plan_id, payment_method }`（`payment_method` 取 `wxpay`）。响应形如 `{ success, message, url, data }`。
2. 服务端以 `application/x-www-form-urlencoded` 把 `data` 提交到 `url`，跟随重定向、限 15s、限 `GATEWAY_FETCH_MAX_BYTES`；这是为了拿网关收银台页面。
3. 二维码提取顺序（全部在 `pay/src/gateway-qr.mjs`，附带单元测试夹具）：
   - HTML/JS 里出现 `weixin://wxpay/bizpayurl?pr=…` 字面串（含转义 `\/`、`\u0026`）；
   - `<img src>` / `background-image` 指向二维码图片，且域名与 `url` 同源或相对路径 → 服务端下载（限 128KB）转 data URL；
   - 内联 `data:image/png;base64,…`。
   - `payload` 存在时由服务端用自带 QR 编码器生成 `image`（PNG，纯 JS 实现，无第三方依赖，`pay/src/qr.mjs`）。
4. 提取成功 → `mode: "qr"`；提取失败 → `mode: "page"`，`page` 原样带回 `url/method/fields`，客户端在自己的 WebView/内嵌窗口里提交表单，**不打开外部浏览器**。两种情况都带 `page`，便于降级。
5. 订单落盘 `orders/<orderId>.json`（0600，目录 0700）：`orderId, sessionId, userId, planId, method, amount, createdAt, expiresAt, status, upstreamUrl, gatewayFinalUrl, mode, paidAt, subscriptionId`。`page` 表单字段落盘到订单记录（原因：D9 重启后旧 page 订单仍可提交）；订单进入终态（`paid`/`expired`/`cancelled`/`failed`/`conflicted`）后清除这些字段。签名与上游敏感参数不落盘、不进日志。
6. 状态核对：`GET /api/subscription/self`，取 `data.subscriptions`/`data.all_subscriptions` 中 `plan_id === planId` 且 `end_time > now`、`createdAt >= order.createdAt - 60s` 的记录 → `paid`；同时把它挂到订单上。到 `expiresAt` 仍无记录 → `expired`。`cancel` 只置本地 `cancelled`，不再核对。
7. 幂等：同一 `sessionId + planId` 在 30 秒内重复 `POST /v1/orders` 返回同一 `orderId`（带 `reused: true`）；已 `paid` / `paid_pending_grant` 的订单重复下单直接返回 `ORDER_ALREADY_PAID`。
8. **Provider（原因：源码核查确认线上为直连微信 v3 Native，非聚合网关，见 `anbot-pay-wechat-source.md` §1）**：`wechat_native`（默认）直连 `https://api.mch.weixin.qq.com/v3/pay/transactions/native`，商户私钥 RSA-SHA256 签名（`WECHATPAY2-SHA256-RSA2048`），取响应 `code_url`，用代理自带 `qr.mjs` 生成二维码图；`epay` 保留为可选聚合通道。对外订单结构与本契约不变。金额链路单位为分（`amountFen`），对外 `amount` 仍为 CNY 元。
9. **微信回调 `POST /v1/notify/wechat`**：无 Cookie 会话、无 CSRF，真实性完全靠平台公钥 RSA-SHA256 验签；资源体用 APIv3 密钥 AES-256-GCM 解密。校验 `appid`、`mchid`、金额、订单号；`appid`/`mchid` 必须存在且与商户配置相等，缺失或空串按业务不一致拒绝（原因：D6 旧实现空串跳过比对，存在错配放行风险）。幂等键 `(provider, transaction_id)`。应答口径：验签/解析失败 401/400 `{code:FAIL}`；非 `SUCCESS` 状态 200 `{code:SUCCESS}` 直接 ack；渠道/金额/流水/非 pending 等业务不一致 200 `{code:FAIL}` 停止重试；瞬时失败 500 `{code:FAIL}` 触发微信重试；入账成功 200 `{code:SUCCESS}`。
10. **服务端入账**：支付确认后由代理调 relay 授权，客户端不参与。路径 A（`GRANT_PATH=admin`，推荐）`POST /api/subscription/admin/users/{id}/subscriptions`，用 `NEWAPI_ADMIN_TOKEN`；路径 B（`GRANT_PATH=redemption`）管理员生成兑换码降级。授权成功订单置 `paid`；授权失败置 `paid_pending_grant`（客户端展示「已支付，正在到账」），`grantStatus` 记 `pending|granted|failed`。自动入口（回调、查单兜底、对账）计数 `autoGrantAttempts`，达 `GRANT_RETRY_MAX` 后停止自动重试；手动 `POST /v1/orders/{id}/grant-retry` 用独立计数 `manualGrantAttempts` 与 `GRANT_MANUAL_RETRY_MAX`，自动耗尽不占用手动额度；手动上限耗尽才返回 `GRANT_RETRY_EXHAUSTED`，转管理端人工兜底（原因：D2 旧实现单一计数，重复回调会耗尽运维手工重试额度）。admin token、商户号/密钥、APIv3 密钥一律不下发客户端、不进日志。
11. **主动查单兜底**：对 pending 的 `wechat_native` 订单，按 `ORDER_QUERY_INTERVAL_MS` 定时（或 `check`/节流后的 GET 时）调 `GET /v3/pay/transactions/out-trade-no/{out_trade_no}?mchid=`，命中 `SUCCESS` 走与回调同一入账路径（补 AnPPT 源码缺失的微信查单分支）。
12. **跨订单幂等（原因：D3）**：存储层按 `(provider, transaction_id)` 跨单查重；同一流水已落在另一笔订单上时，本单不再入账，置 `conflicted`，记录 `conflict.otherOrderId` 与流水的 SHA-256 `transactionIdHash`；不落流水明文，日志也只记订单号与哈希。
13. 订单落盘字段：`provider`、`transactionId`、`grantStatus`、`grantError`、`autoGrantAttempts`、`manualGrantAttempts`、`redemptionCode`、`conflict`；商户私钥/公钥/APIv3 密钥只在内存，不写订单文件、不进日志、不回显。

### 1.4 模型网关

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v1/models` | 代理到 `NEWAPI_BASE/v1/models`，Bearer 用服务端换来的 `sk-` |
| POST | `/v1/chat/completions` | 同上，SSE 原样透传（不缓冲、不改 chunk） |
| POST | `/v1/responses` | 同上 |

- `sk-` 获取：服务端按 `userId` 缓存；首次 `POST /api/token/`（名 `anbot-<userId>`）→ `POST /api/token/{id}/key` 取 key，落盘 `keys.json`（0600），只在内存中解密使用。
- 客户端调用这两条路由时用 `Authorization: Bearer sess_…`。
- 上游拒绝与上游故障分开收敛：402/403 → `MODEL_UPSTREAM_DENIED`，`error.details.reason = "quota_or_permission"`（额度耗尽/权限不足，客户端提示额度不足并停止重试）；401 → `MODEL_UPSTREAM_DENIED`，`reason = "unauthorized"`；网络错误与 5xx → `UPSTREAM_ERROR`（上游故障，可重试）。不把上游错误正文透给客户端（原因：验收要求 host 据此区分「额度/权限不足」与「上游故障」）。

## 2. 客户端（Anbot）

### 2.1 host 侧（`ds-bot/src/host/anbot-account.js` + `channel.js` 端点）

| `/api/bot` endpoint | payload | 返回 |
|---|---|---|
| `anbot/status` | — | `{ connected, proxyBase, user?, subscription?, payment? }` |
| `anbot/sign-in` | `{ username, password }` | `{ connected, user }` |
| `anbot/sign-out` | — | `{ connected: false }` |
| `anbot/plans` | — | `{ plans }` |
| `anbot/order` | `{ planId, method: "wxpay" }` | `{ orderId, status, amount, currency, expiresAt, mode, qr?, page? }` |
| `anbot/order-status` | `{ orderId }` | `{ orderId, status, subscription? }` |
| `anbot/order-cancel` | `{ orderId }` | `{ orderId, status }` |
| `anbot/connect-provider`（扩展） | — | `{ connected, provider: 'anbot' }` |

- 代理地址来自设置项 `anbot.proxyBase`（默认 `https://pay.an520.fun`，可改）；会话令牌写入 DSH credential store（引用名 `ANBOT_SESSION`），只写不回读；视图只回 `connected`。
- `anbot/*` 只读端点加入 `READS`；`anbot/order*` 属于写操作，不改 `READS`。
- `anbot/connect-provider` 是冻结端点表外的扩展：把官方 Provider 指向代理 `/v1`，key 引用 `ANBOT_API_KEY`，值为 `sess_…` 会话令牌；不属于支付主链路。
- 网络失败统一 `bot/refused` + 固定英文文案，不带上游诊断。

### 2.2 桌面端界面（`ds-bot/src/client/anbot-pay-page.js`）

- 入口：设置页 `ds-bot/src/client/settings.js` 的 `NAV_GROUPS` 新增分组「Anbot 额度」；**不得改 `ds-bot/src/client/sidebar.js`**。
- 页面结构：未登录 → 用户名/密码表单；已登录 → 账号卡（用户名、余额、当前套餐与剩余额度）、套餐列表（价格、额度、有效期、`wxpay` 标识）、金额确认 → 「微信支付」按钮。
- 支付态：`mode: "qr"` 时展示二维码图片 + 「已支付，刷新」按钮，每 3 秒 `anbot/order-status` 轮询，`paid` 后刷新 `anbot/status` 并停止轮询，5 分钟无结果提示「订单已过期，请重新下单」；`mode: "page"` 时在应用内 modal 里用 `<webview>`/内嵌窗口提交 `page` 表单，关闭 modal 即取消。
- 支付请求进行中禁止重复点击；关闭支付面板调用 `anbot/order-cancel`。

### 2.3 Android（`mobile/src/screens/Pay.tsx`）

- 入口：`mobile/src/screens/Settings.tsx` 加一行、`mobile/src/nav/ShellB.tsx` 注册 Screen。
- 复用 `mobile/src/connection.ts` 的 `callBot`；页面结构与桌面一致。
- 二维码态额外提供「在微信中打开」按钮：仅当 `qr.payload` 以 `weixin://` 开头时显示，用 `Linking.openURL` 交给微信 App（不是浏览器跳转）。
- `page` 态用应用内 `WebView`；Android WebView 内微信 H5 无法拉起微信时，提示改用二维码或「在微信中打开」。

## 3. 验收口径

| 项 | 通过标准 |
|---|---|
| 登录 | 真实测试账号登录成功，`anbot/status` 返回用户名与余额；错密码返回 `LOGIN_FAILED` |
| 套餐 | `anbot/plans` 与站点套餐一致（id、价格、额度） |
| 下单 | `POST /v1/orders` 返回 `orderId` 且 `mode` 为 `qr` 或 `page`；同一套餐 30 秒内重复点击复用订单 |
| 到账 | 支付后 60 秒内 `order-status` 变 `paid`，订阅记录出现在 `anbot/status` |
| 失败/取消 | 关闭面板后再查为 `cancelled`；15 分钟后为 `expired` |
| 重复支付 | 已 `paid` 再下单返回 `ORDER_ALREADY_PAID` |
| 额度耗尽 | 模型调用返回上游 402/403 → `MODEL_UPSTREAM_DENIED`（`reason: quota_or_permission`），客户端提示额度不足并停止重试 |
| 上游故障 | 模型调用遇网络错误/5xx → `UPSTREAM_ERROR`，客户端按瞬时故障处理、可重试；不与额度拒绝混淆 |
| 平台 | macOS 实机一条完整链路；Android 发布包一条链路（二维码态即可，不得用 debug 包代替） |

## 4. 未确认项（实现时不得假设）

1. New API 登录响应里令牌字段名，以及登录是否要求 `turnstile`（`/api/status` 显示 `turnstile_check: false`，需真实账号验证）。
2. `GET /api/subscription/plans` 的真实字段名与套餐 `id` 类型。
3. `POST /api/subscription/epay/pay` 真实响应里 `url` 指向哪个网关、表单字段名、是否夹带二维码字段。
4. 网关收银台页面形态（静态 Native 二维码 / JS 渲染 / H5），决定 `mode` 默认值。
5. 订阅到账后 `GET /api/subscription/self` 的记录字段与时间戳精度（用于 `paid` 判定）。
6. `POST /api/token/` 与 `POST /api/token/{id}/key` 的请求体与权限（用户侧是否允许自助建 token）。
7. Epay 支付方式是否只开 `wxpay`（`/api/user/topup/info` 的 `pay_methods`）。
8. 路径 A 管理员直发订阅的请求体字段（`plan_id`/时长/额度等）与幂等行为；路径 B relay 用户侧兑换码端点与请求体（`anbot-pay-wechat-source.md` §6）。代码按 defensive 映射实现，联调核对后只改 `pay/src/newapi.mjs`。
9. 微信商户参数（AppID/mchid/APIv3 密钥/证书序列号/商户私钥/平台公钥）、回调域名授权目录，以及商户平台是否改用平台证书模式（当前实现用平台公钥直验，未做证书链校验）。

以上任一项核对不符，改 `pay/src/newapi.mjs`、`pay/src/wechat.mjs` 与本文档，不要改客户端。
