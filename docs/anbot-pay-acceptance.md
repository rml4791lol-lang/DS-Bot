# Anbot 应用内微信支付链路 · 独立验收报告（终版）

- 验收日期：2026-11-27（第二轮复核，基线未变）
- 工作树：`/Users/an/Desktop/Atlas/DS-Bot-anbot-pay`（分支 `feat/anbot-pay`，基线 `5b07c717`）
- 发布树（只读）：`/Users/an/Desktop/Atlas/DS-Bot-anbot-upstream`，两轮均未在其中做任何修改
- 验收方式：静态读码 + 本地单测/构建/静态检查 + Docker 构建；**未注册账号、未产生真实支付、未读取任何 `.env`/证书/私钥内容**
- 依据文档：`docs/anbot-pay-api.md`（冻结接口契约与 §3 验收口径）、`docs/anbot-pay-contract.md`、`docs/anbot-pay-wechat-source.md`

> 结论口径：所有判定均附命令输出或文件行号；无法在本地证实的链路标「未验证」并写明缺什么，不以「应该没问题」下结论。第二轮只复核增量：第一轮提出的缺陷逐条对照代码与 mock 测试核实是否真实修掉，并回归既有能力。

---

## 1. 契约 §3 验收表逐项核对

| 项 | 通过标准（api.md §3） | 结论 | 依据与缺口 |
|---|---|---|---|
| 登录 | 真实测试账号登录成功，`anbot/status` 返回用户名与余额；错密码返回 `LOGIN_FAILED` | **未验证**（真实账号） | 代码路径有单测：错密码 → `LOGIN_FAILED`（`pay/test/login.test.mjs`："wrong password returns LOGIN_FAILED"）；成功登录下发 `sess_` 会话（`pay/src/sessions.mjs:33-53`）。host 侧错密码映射见 `ds-bot/test/anbot-account.test.js`。**缺**：真实测试账号、relay 可达性、登录是否要求 turnstile（api.md §4.1）；`/v1/me` 余额展示未经真实上游核对。 |
| 套餐 | `anbot/plans` 与站点套餐一致（id、价格、额度） | **未验证**（真实上游） | 字段映射有单测（`pay/test/plans.test.mjs`）；映射实现 `pay/src/newapi.mjs:174-202`。**缺**：真实 `GET /api/subscription/plans` 响应字段名、套餐 id 类型、价格币种/汇率核对（api.md §4.2）。 |
| 下单 | `POST /v1/orders` 返回 `orderId` 且 `mode` 为 `qr` 或 `page`；同一套餐 30 秒内重复点击复用订单 | **部分通过**（静态 + mock） | 30s 复用窗口、`ORDER_ALREADY_PAID` 拒绝均有单测（`orders.test.mjs`："repeat click within the reuse window returns the same order"、"order on an already-paid subscription is rejected"）；窗口配置 `config.mjs:87`（默认 30000ms）。**缺**：真实商户参数、公网回调域名、真实账号首单（api.md §4.3、§4.9）。 |
| 到账 | 支付后 60 秒内 `order-status` 变 `paid`，订阅记录出现在 `anbot/status` | **未验证**（真实付款）；mock 链路已闭环 | mock 微信回调 → 验签解密 → 入账 → `paid` 有单测（`wechat.test.mjs`："signed notify decrypts, matches amount and grants the subscription -> paid"）；主动查单兜底有单测（"active query fallback reconciles an order that missed the notify"）；epay 对账有单测（`orders.test.mjs:102-107`）。**缺**：真实扣款到账时效、订阅记录回显到 `anbot/status` 的端到端核对。 |
| 失败/取消 | 关闭面板后再查为 `cancelled`；15 分钟后为 `expired` | **部分通过**（mock） | 取消落本地 `cancelled`、TTL 惰性过期均有单测（`orders.test.mjs`："cancel marks the local order cancelled"、"expired after the order TTL"）；TTL 默认 900000ms（`config.mjs:81`）。**缺**：真实 15 分钟过期行为实跑；关闭面板触发取消在桌面端 `anbot-pay-page.js:145`、Android `Pay.tsx` 取消路径已接线，未经实机验证。 |
| 重复支付 | 已 `paid` 再下单返回 `ORDER_ALREADY_PAID` | **部分通过**（mock） | 代理实现 `orders.mjs:86`；host 409 映射单测 `anbot-account.test.js`。真实链路未验。 |
| 额度耗尽 | 模型调用返回上游 402/403 → 客户端提示额度不足并停止重试 | **代码路径已修复（mock 覆盖）；真实 402/403 未验证** | 代理侧 401 → `unauthorized`、402/403 → `quota_or_permission`、5xx 仍 `UPSTREAM_ERROR`，有单测（`proxy.test.mjs:75-106`；实现 `proxy.mjs:124-137`、`errors.mjs:29-35`）。host 侧 402/`MODEL_UPSTREAM_DENIED` → `CREDITS_EXHAUSTED`，不泄漏上游码/状态，有单测（`anbot-account.test.js:180-196`；实现 `anbot-account.js:80`）。真实 402/403 未验。 |
| 平台 | macOS 实机一条完整链路；Android 发布包一条链路（二维码态即可，不得用 debug 包代替） | **未验证** | 本次无实机/发布包：桌面页面 `ds-bot/src/client/anbot-pay-page.js`、Android 页面 `mobile/src/screens/Pay.tsx` 均为静态核查。**缺**：macOS 实机全链路、Android release 包二维码链路。 |

---

## 2. 安全核查结论（第二轮复核仍成立）

| 核查项 | 结论 | 证据 |
|---|---|---|
| 仓库内是否有真实密钥/令牌值 | **未发现** | 全树（排除 `node_modules`）grep `sess_`、`sk-`、`nap_`、`APIv3`、`EpayKey`、`MCH_ID`、`NEWAPI_ADMIN_TOKEN=`、`WECHAT_PAY_*` 实值：命中项均为文档说明、代码注释或测试 mock（如 `wechat.test.mjs` 的 32 字符 mock APIv3 key、`anbot-account.test.js` 的 `secret-pw`）。`ds-bot/test/team-activity.test.js` 的 `sk-blockersecretvalue` 为既有测试夹具，与支付无关。 |
| 是否有被跟踪的 `.env`/证书/私钥 | **无** | `git ls-files` 无 `.env`/`.pem`/`.key`/`.p12`/`.crt`；工作树内无 `sessions.json`、`keys.json`、`orders/` 数据文件。`.gitignore:36-37` 忽略 `/docker/.env` 与 `/.env`，`.gitignore:43` 忽略 `pay/data/`。PEM 字符串仅出现在代码模板（`wechat.mjs:30`）与测试自签夹具。 |
| 客户端回包是否泄漏会话令牌/商户参数 | **未发现泄漏** | 会话上游 token 只落服务端 0600 存储，不下发（`sessions.mjs:33-53`、`resolve:55-70`）；host 只透传 `user/subscription/payment/order` 视图（`anbot-account.js:136-142, 182-203`）；订单视图不含表单字段原文，仅落 `fieldsHash`（`orders.mjs:204`）。 |
| 日志/错误回包是否泄漏密钥、签名串、明文回调 | **未发现泄漏** | 日志字段白名单（`log.mjs:8-22`）+ 令牌/密钥形态正则兜底（`log.mjs:25-26`）；单测验证日志不含 APIv3 key、admin token、商户私钥、流水号（`wechat.test.mjs:443-460`）；错误回包只带稳定码与固定英文文案（`errors.mjs`、`anbot-account.js:32-37`），上游正文不透传。 |
| `sk-` 落盘保护 | 符合设计 | `keys.json` 用 `SESSION_SECRET` 派生密钥做 AES-256-GCM 加密（`proxy.mjs:22-44`），仅内存解密转发；文件 0600（`store.mjs:38-45, 85-92`）。 |
| 敏感文件内容是否被打开 | **遵守约束** | 两轮均未读取任何 `.env`/证书/私钥文件内容；`.env.example` 中微信商户键均为空占位。 |

---

## 3. 一致性偏差清单（复核状态）

状态定义：**已关闭** = 代码修复且有 mock 测试断言支撑；**开放** = 仍与契约不一致或需真实环境核实。严重度沿用第一轮：P1 可影响真实扣款对账/入账；P2 契约行为不一致；P3 文档/边角。

### 3.1 已关闭

#### D1（原 P1）Epay/微信通道下单后轮询可触发对账，GET 走节流、`/check` 绕过节流 —— **已关闭**

- 修复后实现：`orders.get` 调 `_reconcile(order, session, { throttled: true })`（`orders.mjs:398-402`）；`orders.check` 调 `{ throttled: false }`（`orders.mjs:415-422`）。节流依据 `lastReconciledAt` 与 `config.reconcileThrottleMs`（`orders.mjs:326-329`，默认 5000ms，`config.mjs:79`）。epay 对账 `/api/subscription/self` 按套餐 id、有效期、创建时间窗口匹配（`orders.mjs:351-371`）；微信对账走主动查单（`orders.mjs:332-348`）。
- mock 证据：`orders.test.mjs:109-131`（epay：首次 GET 调上游 1 次，节流窗口内第二次 GET 不重复调用，强制 `/check` 绕过节流再调 1 次，断言 `subscriptionCalls` 1→1→2）；`wechat.test.mjs:342-366`（微信同口径，断言 `queryCalls` 1→1→2）；`orders.test.mjs:102-107`（epay 对账命中后置 `paid` 并回写订阅记录）。
- 遗留说明：host 侧未单独暴露 `anbot/order-check` 动作；强制 `/check` 作为代理端运维/重试入口保留（`server.mjs:103-106`），客户端轮询走节流 GET 即可到账。

#### D2（原 P1）自动/手动入账计数分离，自动预算耗尽后手动仍可重试 —— **已关闭**

- 修复后实现：订单新增 `autoGrantAttempts` / `manualGrantAttempts`（`orders.mjs:126-127`）。`grantAutomatic` 自动路径计数受 `GRANT_RETRY_MAX` 上限，耗尽返回 `stopped`，不触碰手动计数（`grant.mjs:24-36`）；`grantManual` 手动路径计数受独立 `GRANT_MANUAL_RETRY_MAX` 上限（默认 10，`config.mjs:74`），`canManualRetry` 只看手动计数（`grant.mjs:40-58`）。
- mock 证据：`wechat.test.mjs:368-408`：两次自动回调耗尽自动预算（`retryMax=2`），第三次自动入口不再调上游；随后两次手动重试仍允许、`manualGrantAttempts=2` 而 `autoGrantAttempts` 仍为 2；上游恢复后第三次手动重试入账 `paid`。

#### D3（原 P1）跨单 `(provider, transaction_id)` 冲突落 `conflicted`，只存哈希、不入账 —— **已关闭**

- 修复后实现：`_guardTransactionConflict` 经 `store.findByTransaction(provider, txn)` 跨单查重（`orders.mjs:216-233`；`store.mjs:59-73`）；命中另一笔已结算订单时，本单置 `conflicted`，`conflict` 只存 `otherOrderId` 与 `transactionIdHash`（sha256），清除终态字段后抛 `PAYMENT_MISMATCH`，不进入授权。
- mock 证据：`wechat.test.mjs:410-441`：同一流水号 `wx-shared-1` 落到 B 单 → B 单 `conflicted`、ack `FAIL`、记录中不含原始流水号、`grantCalls=1`（仅 A 单入账）。

#### D4（原 P2）客户端呈现 `paid_pending_grant`「已支付，正在到账」 —— **已关闭**

- 桌面：`pollOrder` 命中 `paid_pending_grant` → 提示「Paid, waiting for the subscription to land.」、降为 6s 慢轮询、取消按钮禁用（`anbot-pay-page.js:186-192, 299`；慢轮询常量 `POLL_SLOW_MS=6000`，行 11）。
- Android：`PENDING_GRANT` 常量（`Pay.tsx:76`），提示「Paid. Granting…」（`Pay.tsx:436-437`），慢轮询 6s（`Pay.tsx:205, 221`）。
- mock 证据：`anbot-pay-page.test.js:59-81`（提示文案命中、取消按钮 `disabled=true`）；i18n 文案齐备（桌面 `i18n.js:2890`、ja 等语种；Android `i18n.ts:324`）。

#### D6（原 P2）回调 `appid`/`mchid` 空串拒绝，不再跳过比对 —— **已关闭**

- 修复后实现：严格相等比对，空串不等配置值即判 mismatch 返回 200 `FAIL`（`orders.mjs:284-289`）；下单前 `setupStatus` 要求 `mchId/appId/serialNo/apiV3Key` 齐备（`wechat.mjs:55-57`）。
- mock 证据：`wechat.test.mjs:240-256`：空 `appid`、空 `mchid` 均 `FAIL`，`grantCalls=0`。

#### D7（原 P2）额度不足在 host 侧映射为 `CREDITS_EXHAUSTED`，不再收敛为通用不可达 —— **已关闭**

- 修复后实现：代理区分 401 `unauthorized` 与 402/403 `quota_or_permission`（`proxy.mjs:124-133`、`errors.mjs:29-35`）；host `mapError` 对 `MODEL_UPSTREAM_DENIED` 或 402 返回 `CREDITS_EXHAUSTED`（`anbot-account.js:80`），文案为额度/套餐到期提示，不携带上游码或状态（`anbot-account.js:26`）。
- mock 证据：`proxy.test.mjs:75-106`（402 `quota_or_permission`、401 `unauthorized`、5xx 归 `UPSTREAM_ERROR`）；`anbot-account.test.js:180-196`（403/402 均映射 `CREDITS_EXHAUSTED`，文案不匹配上游码/403/连接错误）。

#### D8（原 P3）环境变量文档补齐，示例与 README 差集为空 —— **已关闭**

- `.env.example` 现含 `WECHAT_PAY_ENABLED`、`RECONCILE_THROTTLE_MS`、`GRANT_MANUAL_RETRY_MAX`、`SESSION_TTL_MS`、`WECHAT_PAY_BASE_URL`；README 表行 `README.md:50, 52, 57, 65, 76`。脚本比对：示例键减 README 键 = 空集。compose 同步透传 `SESSION_TTL_MS`、`RECONCILE_THROTTLE_MS`、`GRANT_MANUAL_RETRY_MAX`、`WECHAT_PAY_BASE_URL`（`docker-compose.pay.yml:24, 26, 31, 46`）。

#### D9（原 P3）page 订单表单字段落盘持久化，终态清除 —— **已关闭**

- 修复后实现：`pageFields` 随订单 JSON 落盘（`orders.mjs:203`）；`_clearTerminalSecrets` 在终态（`paid/expired/cancelled/failed/conflicted`）置 `pageFields=null`（`orders.mjs:38-40`）。
- mock 证据：`orders.test.mjs:133-161`：落盘字段可读；用同一 `storeDir` 重启服务栈后复用原订单，表单字段仍在；取消（终态）后 `pageFields=null`。

#### D10（原 P3）订单公共视图 `qr` 改为条件输出 —— **已关闭**

- `_publicView` 仅在 `order.qr` 存在时写 `value.qr`（`orders.mjs:57`）；`page.fields` 仍仅下单响应携带，GET 视图剥离（`orders.mjs:58-65`，符合契约规则 5）。

#### D11（原 P3）支付切片 lint 警告清零 —— **已关闭**

- GET 请求不再携带 body（`anbot-account.js:100-101`）；第二轮 lint 支付切片 0 警告（见 §4）。

#### D12（原 P3）`pay/data/` 已被 gitignore 覆盖 —— **已关闭**

- `.gitignore:43` 新增 `pay/data/`；当前工作树无 `pay/data/` 目录。

### 3.2 仍开放

#### D5（P2）Android `page` 态未使用应用内 WebView

- 现状：契约 §2.3（`api.md:147`）要求 `page` 态用应用内 WebView，拉不起微信时提示改二维码/「在微信中打开」；Android 工程未引 WebView 依赖，`page` 态直接展示「请在桌面端 Anbot 完成支付」+ 订单号复制（`Pay.tsx:467-481`，注释行 467）。桌面端为应用内模态 iframe + 隐藏表单提交，不离开应用（`anbot-pay-page.js:64-86, 301`），符合契约。
- 影响面：仅 epay/网关 H5 收银台通道；默认 `wechat_native` 二维码态不受影响。
- 处置建议：要么补 Android WebView 内嵌提交，要么修订契约把 Android page 态明确降级为桌面端完成。

#### D13（P3 / 待真实上游核实）admin 直发订阅与兑换码端点字段形状未确认

- admin 直发订阅 body `{ plan_id, order_id }`（`newapi.mjs:228-244`）、兑换码生成与用户侧兑换端点（`newapi.mjs:249-264`）未经真实账号/管理员凭证核实；代码为 defensive 映射，对应 api.md §4.8。本次未越权调用。

#### 边角观察（不阻塞，记录备查）

- 平台公钥直验，未做微信平台证书链校验（api.md §4.9 未确认项）。
- `decryptResource` 未校验 APIv3 key 长度须为 32 字节（`wechat.mjs:168-180`）；配置校验在 `setupStatus` 层未单独拦长度。
- 订单号唯一性依赖 16 字节随机 base64url（`orders.mjs:104`），未做重复号显式查重。

---

## 4. 真实命令输出摘要（第二轮）

工作目录：除注明外均在 `/Users/an/Desktop/Atlas/DS-Bot-anbot-pay`。Node `v22.23.2`（满足 `pay/package.json` 的 `>=20`）。

| # | 命令 | 退出码 | 结果摘要 |
|---|---|---|---|
| 1 | `cd pay && node --test test/*.test.mjs` | **0** | `# tests 51` / `# pass 51` / `# fail 0` / `# skipped 0`。覆盖：网关抽码、登录形态/未识别令牌、会话、订单复用/已付拒绝/节流对账/表单字段持久化、套餐映射、`/v1/me`、模型代理/SSE 透传/402-401 分流/5xx 不归因、QR 编码、微信下单/验签/解密/金额防篡改/重复回调幂等/坏签名 401/过期单/appid 不符/空 appid-mchid 拒绝/主动查单兜底/自动手动计数分离/跨单冲突/兑换码降级/日志脱敏。 |
| 2 | `cd ds-bot && node scripts/build-client.mjs --check` | **0** | `client.js` 与 `src/client/` 构建产物一致，无 stale 报告。 |
| 3 | `cd ds-bot && npm run lint` | **0** | `Found 103 warnings and 0 errors`。支付切片（`anbot-account.js`、`anbot-pay-page.js`、`channel.js`）**0 警告**；其余警告位于既有文件（`src/host/im/index.js`、`dev/mock-llm.mjs` 等），与支付无关。 |
| 4 | `cd ds-bot && node --test test/anbot-account.test.js test/anbot-pay-page.test.js test/settings-redesign.test.js` | **0** | `# tests 35` / `# pass 35` / `# fail 0`。覆盖 host 登录/登出/状态/套餐/下单(qr+page)/轮询/取消/错误码映射（含 `CREDITS_EXHAUSTED`）、桌面 pending-grant 页面行为、设置页导航分组。 |
| 5 | `cd mobile && npm run typecheck` | **0** | `tsc --noEmit` 无错误。本轮 `link/node_modules` 依赖在位（6 项）；上一轮 fresh worktree 缺依赖导致的 9 条 TS2307 不复现。支付文件 `Pay.tsx`/`Settings.tsx`/`ShellB.tsx`/`i18n.ts` 零报错。 |

回归核对（第一轮已通过项本轮未被破坏）：二维码生成与矩阵校验（`qr.mjs` 三例）、签名串/平台公钥验签/AES-GCM 解密、重复回调同流水号幂等、过期单惰性失效、取消落本地、授权失败补偿进入 `paid_pending_grant` 且可重试、兑换码降级记录 code、日志不含密钥——均在 51/51 通过集合内。

### 支付正确性抽查（复核）

| 核查点 | 结论 | 证据 |
|---|---|---|
| v3 请求签名串格式 | 符合：`method\nurlPath\ntimestamp\nnonce\nbody\n`，RSA-SHA256，Base64 | `wechat.mjs:84-96`；Native 路径 `wechat.mjs:15` |
| `Authorization` 头 | 符合：`WECHATPAY2-SHA256-RSA2048 mchid="…",nonce_str="…",signature="…",timestamp="…",serial_no="…"` | `wechat.mjs:92-95` |
| 平台公钥验签 | 符合：`RSA-SHA256`，消息串 `timestamp\nnonce\nbody\n`；坏签名返 401 | `wechat.mjs:152-165`；单测 "bad signature is rejected with 401" |
| APIv3 AES-256-GCM 解密 | 符合：key=APIv3 密钥 utf8，nonce/associated_data/ciphertext 解析，末 16 字节为 authTag，设 AAD | `wechat.mjs:168-180` |
| 金额单位（分） | 符合：套餐元 → 分 `Math.round(price*100)`（`orders.mjs:102`）；下单 `amount.total=amountFen`，回调按分比对（`wechat.mjs:130, 209`；`orders.mjs:257-259`） | 金额防篡改单测通过 |
| `out_trade_no` 唯一性 | `ord_` + 16 字节 base64url（`orders.mjs:104`），20 字符内；随机字节生成，未做重复号显式查重（边角观察） | `orders.mjs:104` |
| 授权幂等 | `grantStatus==="granted"` 直接返回 `duplicate:true`，不再调上游 | `grant.mjs:25, 41` |
| 失败补偿 | 失败记 `failed` + `grantError`（截断 200 字符），订单置 `paid_pending_grant`，可手动重试 | `grant.mjs:104-111`；`orders.mjs:269-271` |
| 重试上限 | 自动预算 `autoGrantAttempts ≥ retryMax` 即停止自动调用；手动 `manualGrantAttempts ≥ manualRetryMax` 才拒绝；两套计数互不消耗 | `grant.mjs:30-35, 46-49, 53-58`；单测 "automatic and manual grant retries use separate counters" |
| 跨单流水号冲突 | 第二单 `conflicted`，仅存哈希，不入账 | `orders.mjs:216-233`；单测 "same transaction id on a second order is marked conflicted and never granted" |
| `paid_pending_grant` 处置 | 入账失败进入该态；手动重试允许 `failed` 或该状态订单；成功转 `paid` | `orders.mjs:427-446` |
| 回调应答口径 | 验签/解析失败 401/400 `FAIL`；非 SUCCESS 200 `SUCCESS` ack；业务不一致 200 `FAIL`；瞬时失败 500 `FAIL`；成功 200 `SUCCESS` | `server.mjs:80-89`；`orders.mjs:279-313`；分类守卫 `orders.mjs:452-454` |
| 主动查单兜底 | `GET /v3/pay/transactions/out-trade-no/{no}?mchid=`，签名同下单；命中 SUCCESS 走入账同一路径；定时器 `unref`，间隔可配，0 关闭 | `wechat.mjs:218-239`；`orders.mjs:375-396`；`index.mjs:33-41`；`config.mjs:89` |
| Mock 旁路 | `WECHAT_PAY_MOCK` 在 `NODE_ENV=production` 强制关闭 | `config.mjs:42`；`wechat.mjs:154` |

签名、加密、金额单位未发现会导致真实重复扣款的错误；第一轮 P1 三项（D1/D2/D3）经代码与 mock 证据核实已关闭。

---

## 5. 发布树清洁度结论（第二轮）

| 核查项 | 结果 | 证据 |
|---|---|---|
| 发布树工作区状态 | **仅剩发布线自有文件** | `git -C …/DS-Bot-anbot-upstream status --porcelain` 输出仅：`?? app/start.css`、`?? app/start.html`。两文件在支付工作树中不存在，属发布线工作产物。 |
| 发布树是否有支付文件残留 | **无** | 无 `pay/` 目录；`git ls-files \| grep -E "anbot-account\|anbot-pay-page\|Pay.tsx\|docker-compose.pay\|pay/src\|pay/test"` 结果为空；工作区未跟踪列表中也无支付文件。 |
| 两仓库是否含本次支付 commit | **无** | 支付工作树 `git log -3 --oneline` 顶部仍为基线 `5b07c717`；发布树顶部 `c909605c`、`e5cafc91`、`c6fe013a` 为发布线提交（桌面 lockfile 对齐、Anbot 0.0.2、手机保活），均不含支付切片。两轮均未执行 `git add/commit/push`。 |

---

## 6. 交付物形态核查（第二轮）

| 核查项 | 结果 | 证据 |
|---|---|---|
| `pay/Dockerfile` 可构建 | **通过** | 第二轮复跑 `docker build -f pay/Dockerfile -t anbot-pay:recheck ./pay` 退出码 0（Node 20 Alpine，零第三方依赖，`COPY package.json` + `COPY src/`）；临时镜像已删除。上一轮容器启动 `GET /healthz` 返回 200、启动日志无敏感字段的结论仍有效（Dockerfile 未变）。 |
| `docker-compose.pay.yml` 可解析 | **通过（需提供 SESSION_SECRET）** | 无 secret 时按设计报缺变量（退出 1）；占位 secret 下 `docker compose -f docker-compose.pay.yml config` 退出 0，构建上下文 `./pay`、端口 `127.0.0.1:8090`、数据卷 `./pay/data:/data` 正确解析。 |
| `.env.example` 键齐全且与 README 一致 | **通过，差集为空** | 脚本比对示例键与 README 表键：示例独有 0 项；新增 `RECONCILE_THROTTLE_MS`、`GRANT_MANUAL_RETRY_MAX` 均已入示例、compose 与 README。 |

---

## 7. 上线前仍必须真实联调才能验证的项

以下各项本地 mock/静态核查无法替代真实环境，逐条写明缺什么：

1. **登录**：缺真实测试账号；需核对上游令牌字段名（`data.token` / `data.access_token` / 直出字符串）、是否要求 turnstile、`/v1/me` 余额与币种回显。
2. **套餐**：缺真实 `GET /api/subscription/plans` 响应；需核对套餐 id 类型、价格字段、USD→CNY 汇率口径与本地分单位换算。
3. **下单（微信 Native）**：缺商户全套参数（AppID、mchid、APIv3 密钥、证书序列号、商户私钥、平台公钥）与公网回调域名/授权目录；需首单真实下单并收到回调。
4. **到账时效**：缺真实付款；需核对 60s 内 `order-status` 转 `paid`、订阅记录出现在 `anbot/status`、`/api/subscription/self` 字段与时间戳精度。
5. **Epay/网关通道**：缺真实 epay 下单响应；需核对网关 URL、表单字段、二维码夹带，以及 Android page 态决策（见 D5）。
6. **模型网关**：缺真实 key 与上游 402/403/401 场景；需核对 `CREDITS_EXHAUSTED` 提示在真实模型调用链上不被重试。
7. **授权发放**：缺管理员凭证；需核实 admin 直发订阅 body 字段与幂等行为、兑换码生成与用户侧兑换端点 body（D13）。
8. **平台实机**：缺 macOS 实机全链路、Android release 包（非 debug）二维码链路。
9. **平台证书链**：当前为平台公钥直验；上线前需确认是否要求微信平台证书轮换/链校验（api.md §4.9）。

---

## 8. 终版结论

**剩余 P1：无。** 第一轮三项 P1（对账不可达、重试计数互耗、跨单流水号冲突）均已关闭，有代码路径与 mock 测试断言支撑。

**剩余 P2：1 项** —— D5 Android page 态无应用内 WebView（仅影响网关 H5/epay 通道，默认微信二维码主链路不受影响）；需补 WebView 或修订契约降级口径。其余开放项为 P3 的上游字段形状待核实与边角观察。

**一句话结论：代码层面默认 `wechat_native` 二维码主链路已通过单测、静态检查与本地构建，达到可部署候选状态；但当前仍缺真实商户参数、测试账号与公网回调域名，必须先补齐凭证并完成 §7 的真实联调，才能上线跑真实收款。**
