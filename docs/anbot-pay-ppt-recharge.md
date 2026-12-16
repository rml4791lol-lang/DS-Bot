# AnPPT（ppt.an520.xin）/recharge「购买与兑换」收款链路核查

- 实例：`https://ppt.an520.xin`，页面 `/recharge`（标题「购买与兑换 | AnPPT」）、`/login`。
- 核查时间：2026-11-27（UTC+8）。
- 核查方式：仅无鉴权最小请求 + 前端 chunk 静态分析；**未注册账号、未下单、未发送真实 OTP、未产生任何真实交易**，未使用任何凭证。
- 证据根目录（本机绝对路径）：`/Users/an/Library/Application Support/Doubao/Default/.doubao/agent_mode/workspace/.sessions/38456683588547330/agents/s_000ismMbtDf/artifacts/ppt/`
  - `index.html` / `recharge.html` / `login.html`：页面原始 HTML（Next.js RSC flight）。
  - `chunks/`：前端 JS chunk（原始压缩单行）；`beauty/`：服务层与充值页关键 chunk 美化副本。
  - `curl/`：原始 curl 响应（含响应头与正文）。
  - `recharge-chunks.txt` / `login-chunks.txt`：页面 chunk 清单。
- 引用约定：压缩 chunk 以「文件名 + 字节偏移」给出；美化副本以「文件名 + 行号」给出；curl 证据以 `curl/resp_*.txt` 给出。
- 对照文档：relay 线合同见同目录 `anbot-pay-contract.md`（New API `v1.0.0-rc.49`，relay.an520.fun）。

---

## 1. 结论摘要

1. **ppt 站是独立的 Next.js（turbopack）应用「AnPPT」，与 relay.an520.fun（New API）不是同一后端。** 响应信封、登录端点、会话载体、CORS 策略、入账对象均不同（详见第 7 节）。
2. **`/recharge` 有两种模式：`buy`（购买积分）与 `redeem`（兑换积分）。** 购买通道在客户端默认 `wechat`，可切 `alipay`；下单 `POST /api/recharge/orders`，查单 `GET /api/recharge/orders?orderNo=`，兑换 `POST /api/points/redemption/redeem`。
3. **下单后微信侧返回的是一个二维码原始 payload 字段 `codeUrl`，由前端 QR 库在本地编码成二维码图片；支付宝侧返回可选的 `checkoutUrl` 外链收银台。** 客户端契约中没有 `prepay_id`、`jsapi`、`weixin://` 等字样；`codeUrl` 究竟是直连微信 Native `code_url` 还是聚合网关返回的二维码链接，**未确认**（需登录后真实下单查看）。
4. **入账对象是 AnPPT 自有 🌟 星星积分（credits/points），不是 New API 额度、不是订阅记录、也不发放 `sk-` Key。** 客户端代码中未出现任何写回 relay New API quota / subscription / token 的调用。
5. **鉴权为同源 Cookie 会话 + 自定义 CSRF 头 `x-anppt-action: 1`；客户端无 `Authorization`/Bearer、无 localStorage 令牌、无公开 API Key 机制。** 第三方服务端只有在持有用户登录后的会话 Cookie 时才能代下单；匿名、无浏览器会话无法下单。
6. **客户端没有「取消订单」接口**；订单状态仅有 `pending / paid / expired / cancelled` 四种，后两者由服务端判定，前端只轮询。支付异步回调（notify/webhook）路径不在客户端可见范围内，**未确认**。
7. **对 Anbot「应用内微信支付 + 买到 New API 套餐额度」的目标：走 ppt 链路不达标**——ppt 收到钱后买的是 AnPPT 星星，与 relay New API 额度之间未发现任何客户端可见的桥接；现有本地代理 `pay/` 也是按 relay Epay 合同对接的（见第 8 节）。

---

## 2. 实例公开观测（无鉴权可观测）

| 项 | 值 | 证据 |
|---|---|---|
| 产品 / 标题 | `AnPPT · AI 生成 PPT，支持转可编辑`；充值页 `购买与兑换 \| AnPPT` | `index.html` `<title>`；`recharge.html` `<title>` |
| 技术栈 | Next.js（turbopack），静态 chunk `/\_next/static/chunks/*.js`；Caddy 反代 | `recharge-chunks.txt`；`curl/hdr_recharge.txt` 响应头 `vary: rsc, next-router-state-tree, ...`、`via: 1.1 Caddy` |
| 公开状态端点 | `GET /api/status` 返回 **404 HTML 页面**，不是 New API 的 `{success:true}` 信封 | `chunks/resp_GET__api_status.txt`（首行 `HTTP/2 404`） |
| 请求 ID | 错误响应 `requestId: "req_..."`；响应头 `x-request-id: req_...` | `curl/resp_GET__api_credits_balance.txt`；`curl/resp_GET__api_auth_session.txt` 响应头 |
| CORS 预检 | `OPTIONS /api/recharge/orders` 返回 `204`，`allow: GET, HEAD, OPTIONS, POST`，**无 `access-control-allow-origin` 头** | `curl/resp_cors_orders.txt` |
| 安全策略 | CSP `connect-src 'self'`；`frame-ancestors 'none'`；`x-frame-options: DENY`；`permissions-policy: payment=()`；`form-action 'self'` | 同上；`curl/hdr_recharge.txt` |
| 公开特性开关 | `GET /api/features` 200，`flags`：`editable_text_overlay / magic_erase / image_text_edit / template_fusion / set_as_reference / gold_layouts_beta / ppt_to_base` 均 `false`，`ppt_replicate: true` | `curl/resp_GET__api_features.txt` |

> 浏览器端跨站限制：CSP `connect-src 'self'` 且预检无 ACAO 头，Anbot 内嵌网页不能跨域直连 ppt 的 `/api/**`；服务端代调不受浏览器 CORS 限制，但仍需会话 Cookie（见第 4 节）。

### 2.1 响应信封（实测 + 客户端判定）

- 成功：`{ "ok": true, "data": <object> }`，客户端取 `data`。
- 失败：`{ "ok": false, "error": { "code": "<稳定码>", "message": "<中文>", "retryable": <bool>, "requestId": "req_..." } }`。
- 证据：服务层 `chunks/1r9y0byjngpjb.js` 偏移 31617 起的 `apiFetch` 封装；错误抛出 `ApiClientError(code, message, status, retryable)`（`beauty/1r9y.beauty.js` 1063–1093 行）。实测正文见 `curl/resp_GET__api_credits_balance.txt` 等。

错误码（实测 / 客户端枚举）：

| code | HTTP | 实测/来源 | 说明 |
|---|---|---|---|
| `UNAUTHORIZED` | 401 | 实测 | 未登录，`message: "请先登录"` |
| `CSRF_REJECTED` | 403 | 实测 | 缺少操作确认头，`message: "缺少操作确认头，请从页面内发起操作"` |
| `VALIDATION_ERROR` | 400 | 实测 | 请求体校验失败（账号/邮箱/标识符格式） |
| `INSUFFICIENT_CREDITS` | 402 | 客户端枚举 | 积分不足（本次未实测触发） |
| `NETWORK_ERROR` | 0 | 客户端包装 | 浏览器侧 fetch 失败，非后端返回 |

---

## 3. 端点合同

> 「鉴权」列：无 = 公开；Cookie = 需登录会话；CSRF = 非 GET 必须带 `x-anppt-action: 1`。
> 标注「bundle」的字段来自前端调用代码，未经真实下单验证；标注「实测」的来自本次 curl 响应。

### 3.1 鉴权与请求约定（bundle 证据）

- 非 GET 请求自动加头 `x-anppt-action: 1`；JSON 体加 `content-type: application/json`；`credentials: "same-origin"`；`cache: "no-store"`。
  - 证据：`chunks/1r9y0byjngpjb.js` 偏移 31617（`"GET"!==a&&(s["x-anppt-action"]="1")`）、偏移 31817（`credentials:"same-origin"`）；`beauty/1r9y.beauty.js` 1080–1083 行。
- 客户端代码中**未出现** `Authorization`、`Bearer`、`x-api-key`、`/api/token`、`sk-` 令牌读取；`localStorage` 仅用于关闭横幅提示（`chunks/23ll3t_4w70qf.js` 内 `localStorage.getItem/setItem` 一个布尔标记）。
  - 证据：`chunks/` 全量 grep，仅命中 CSS 类名 `sk-type` 与横幅标记，无令牌存储。
- 未带 `x-anppt-action` 的 POST 先被 CSRF 中间件拦成 403；带头后才进入业务校验：受保护业务（下单、兑换）返回 401 `UNAUTHORIZED`；认证端点（登录 / 注册 / OTP）先过请求体校验返回 400 `VALIDATION_ERROR`。
  - 证据：`curl/resp_POST__api_recharge_orders.txt`（403 `CSRF_REJECTED`）vs `curl/resp_POST__api_recharge_orders_hdr.txt`（401 `UNAUTHORIZED`）；兑换 `resp_POST__api_points_redemption_redeem.txt`（403）/ `_hdr`（401）；登录 `resp_POST__api_auth_login.txt`（403）/ `resp_POST__api_auth_login_hdr.txt`（400）。

### 3.2 公开端点

| 方法 | 路径 | 鉴权 | 请求体 | 响应 / 观察 | 证据 |
|---|---|---|---|---|---|
| GET | `/api/auth/session` | 无 | — | 200 `{ok:true,data:{authenticated:false,user:null}}`（匿名实测） | `curl/resp_GET__api_auth_session.txt`；`1r9y0byjngpjb.js` 偏移 32224 |
| GET | `/api/features` | 无 | — | 200 `{ok:true,data:{flags:{...}}}` | `curl/resp_GET__api_features.txt`；`1r9y0byjngpjb.js` 偏移 35858 |
| GET | `/`、`/recharge`、`/login` | 无 | — | 200 HTML（RSC + 静态 chunk）；套餐清单随 `/recharge` flight 内联下发，前端不再另行拉取套餐接口 | `recharge.html`、`login.html` |

### 3.3 认证端点（匿名可达，会话签发在登录成功响应）

| 方法 | 路径 | 鉴权 | 请求体（bundle） | 响应 / 观察 | 证据 |
|---|---|---|---|---|---|
| POST | `/api/auth/otp/request` | 匿名 + CSRF 头 | `{ "identifier": "<邮箱或手机号>" }` | 未带身份先过格式校验：非法标识返回 400 `VALIDATION_ERROR`「请输入正确的邮箱地址」；是否需要登录未确认（校验先于鉴权）。本次未向真实标识发送验证码 | `curl/resp_POST__api_auth_otp_request.txt`；`2jqqnu7ka9xqr.js` 偏移 25182、35913；`1r9y0byjngpjb.js` 偏移 33932 |
| POST | `/api/auth/otp/verify` | 匿名 + CSRF 头 | `{ "identifier": "<邮箱或手机号>", "code": "<OTP>" }` | 成功后由服务端下发会话 Cookie（Set-Cookie 未在本次观测）；响应体结构未确认 | `2jqqnu7ka9xqr.js` 偏移 25711、35969；`1r9y0byjngpjb.js` 偏移 33990 |
| POST | `/api/auth/login` | 匿名 + CSRF 头 | `{ "account": "<用户名>", "password": "<string>" }` | 空体 400 `VALIDATION_ERROR`「请输入账号和密码」；成功响应体与 Cookie 名未确认 | `curl/resp_POST__api_auth_login_hdr.txt`；`2jqqnu7ka9xqr.js` 偏移 25847、36013；`1r9y0byjngpjb.js` 偏移 34039 |
| POST | `/api/auth/register` | 匿名 + CSRF 头 | `{ "account", "email", "password", "confirmPassword" }` | 空体 400 `VALIDATION_ERROR`「请输入用户名」；本次未注册 | `curl/resp_POST__api_auth_register_hdr.txt`；`2jqqnu7ka9xqr.js` 偏移 25503、36057；`1r9y0byjngpjb.js` 偏移 34074 |
| POST | `/api/auth/logout` | Cookie + CSRF 头 | — | 登出后 `window.location.replace("/")`；无请求体 | `2jqqnu7ka9xqr.js` 偏移 36109；`1r9y0byjngpjb.js` 偏移 34111 |
| GET | `/api/me` | Cookie | — | 401 实测；bundle：返回 `{ benefits: { onlyOfficeToolkit: <bool> }, ...user }` | `chunks/resp_GET__api_me.txt`；`1r9y0byjngpjb.js` 偏移 33692 |

前端校验规则（`2jqqnu7ka9xqr.js`）：
- `account`（用户名）：3–32 位小写字母 / 数字 / 下划线（偏移 25503 附近提示「用户名需 3–32 位，小写字母、数字或下划线」）。
- 密码：至少 8 位，两次输入需一致（偏移 25503）。
- `identifier`：表单占位「邮箱 / 手机号」，客户端校验函数 `u()`；本次服务端 400 文案为「请输入正确的邮箱地址」，**手机号是否被服务端接受未确认**。

### 3.4 充值下单 / 订单（Cookie + CSRF 头）

| 方法 | 路径 | 鉴权 | 请求体（bundle） | 响应字段（bundle，未真实下单） | 证据 |
|---|---|---|---|---|---|
| POST | `/api/recharge/orders` | Cookie + CSRF 头 | `{ "planId": "<pack-100|pack-500|pack-1000|pack-2000>", "channel": "wechat" \| "alipay" }` | `data: { order: <订单对象>, mock: <bool> }`；未登录 401，无头 403 | `1g_kuv22yqsia.js` 偏移 7460–7473（`createOrder({planId:e.id,channel:x})`）；`1r9y0byjngpjb.js` 偏移 33357；`curl/resp_POST__api_recharge_orders_hdr.txt` |
| GET | `/api/recharge/orders?orderNo=<订单号>` | Cookie | query `orderNo` | `data: { order: <订单对象> }`；未登录 401 | `1r9y0byjngpjb.js` 偏移 33357（`getOrder` 取 `e.order`）；`curl/resp_GET__api_recharge_orders?orderNo=probe-001.txt` |
| — | 取消订单 | 未发现客户端调用 | — | 无取消端点；`cancelled` 仅作为订单状态出现 | `1g_kuv22yqsia.js` 偏移 2727 附近状态判断；全 chunk 无 `cancelOrder` 路径 |

订单对象字段（客户端读取到的全部）：

| 字段 | 类型 / 取值 | 用途 | 证据 |
|---|---|---|---|
| `orderNo` | string | 订单号，查单与页面展示 | `1g_kuv22yqsia.js` 偏移 3215、140 行（`订单号 ${l.orderNo}`） |
| `status` | `pending` / `paid` / `expired` / `cancelled` | 订单状态机；轮询据此切换 UI | `1g_kuv22yqsia.js` 偏移 2727（`"expired"===h||"cancelled"===h`）、3150–3204 |
| `codeUrl` | string（二维码原始文本，形态未确认） | 喂给 QR 库生成二维码图片；微信 / mock 通道使用 | `1g_kuv22yqsia.js` 偏移 2930（`toDataURL(l.codeUrl,...)`） |
| `source` | string | 缓存当前二维码来源，与 `codeUrl` 比对避免重复渲染 | `1g.beauty.js` 56 行（`m?.source===l.codeUrl?m.dataUrl:null`） |
| `dataUrl` | string（data:image） | 客户端生成的二维码图片，不来自服务端 | 同上 59–64 行 |
| `provider` | `wechat` / `alipay` / `mock` | 通道判定：`"wechat"===provider \|\| "mock"===provider` 走微信扫码 UI，否则支付宝 | `1g_kuv22yqsia.js` 偏移 2727；`1g.beauty.js` 56、112 行 |
| `credits` | number | 到账星星数（🌟），成功页展示 `credits 🌟 已到账` | `1g_kuv22yqsia.js` 偏移 3980；`1g.beauty.js` 92 行 |
| `amountFen` | number（分） | 页面展示 `¥(amountFen/100)` | `1g_kuv22yqsia.js` 偏移 5257；`1g.beauty.js` 115 行 |
| `checkoutUrl` | string（可选） | 支付宝收银台外链，`<a target="_blank" rel="noreferrer">` 跳转 | `1g_kuv22yqsia.js` 偏移 5810；`1g.beauty.js` 127–128 行 |
| `plan` | object | 弹窗套餐信息；**由前端把已选 plan 传入弹窗**，不取自下单响应 | `1g.beauty.js` 167–169、189–190 行 |
| `mock` | bool（订单外层字段） | `mock` 为真显示「Mock 模式：扫码不会真实扣款，仅用于联调」 | `1g.beauty.js` 135–136 行；`1g_kuv22yqsia.js` 偏移 6442 |

套餐清单（RSC flight 内联，`recharge.html`，无独立公开套餐接口）：

| planId | 名称 | 价格 / 原价 | 星星 | 预估页数 | 适用场景 |
|---|---|---|---|---|---|
| `pack-100` | 新人尝鲜包 | ¥9.9 / ¥12.9 | 100 | 10 | 首次体验用户 |
| `pack-500` | 轻量创作包（推荐） | ¥39.9 / ¥49.9 | 500 | 50 | 每月 1–2 次，日报、复盘、述职、中型方案 |
| `pack-1000` | 职场常用包 | ¥79.9 / ¥89.9 | 1000 | 100 | 每月 3–5 次，月报、项目汇报、方案及管理层使用 |
| `pack-2000` | 高频项目包 | ¥149.9 / ¥179.9 | 2000 | 200 | 每月制作大于 5 次，咨询、培训、投标、设计等行业人群 |

证据：`recharge.html` 内联 flight JSON（`id/name/subtitle/price/originalPrice/points/bonusText/estimatedPages/recommended/suitableFor`）；卡片渲染 `1g.beauty.js` 11–52 行。

### 3.5 兑换码 / 积分（Cookie + CSRF 头）

| 方法 | 路径 | 鉴权 | 请求体 | 响应 / 观察 | 证据 |
|---|---|---|---|---|---|
| POST | `/api/points/redemption/redeem` | Cookie + CSRF 头 | `{ "code": "<兑换码>" }` | bundle：成功提示「兑换成功，星星已到账」，刷新余额并派发 `anppt:credits-refresh` 事件；未登录 401，无头 403 | `1r9y0byjngpjb.js` 偏移 33490；`1g.beauty.js` 176–186 行；`curl/resp_POST__api_points_redemption_redeem_hdr.txt` |
| GET | `/api/credits/balance` | Cookie | — | 401 实测；bundle：返回 `{balance}` 或 `{available}`，取数值 | `1r9y0byjngpjb.js` 偏移 33265；`curl/resp_GET__api_credits_balance.txt` |
| GET | `/api/credits/summary` | Cookie | — | 401 实测；bundle：汇总对象 | `1r9y0byjngpjb.js` 偏移 33032；`curl/resp_GET__api_credits_summary.txt` |
| GET | `/api/credits/ledger?page=&pageSize=` | Cookie | query `page`、`pageSize` | 401 实测；bundle：积分明细列表 | `1r9y0byjngpjb.js` 偏移 33212 |
| POST | `/api/credits/estimate` | Cookie + CSRF 头 | `{ "action": "<string>", "pages": <number> }` | 积分消耗试算；本次未实测 | `1r9y0byjngpjb.js` 偏移 35281；`beauty/1r9y.beauty.js` 1221–1225 行 |

兑换码前端规则（`1g.beauty.js` 226–239 行）：输入框强制大写显示；提示「区分大小写」「每个兑换码仅可使用一次，兑换后立即生效」「星星有效期与购买星星一致，生成失败自动退回」。**兑换码字符串格式（长度、分组、字符集）前端未做正则校验，服务端格式未确认。**

---

## 4. 账号与身份

### 4.1 会话载体

| 项 | 结论 | 证据 |
|---|---|---|
| 会话方式 | 同源 Cookie 会话；fetch `credentials:"same-origin"` | `1r9y0byjngpjb.js` 偏移 31817 |
| Cookie 名 / 有效期 / 刷新机制 | **未确认，需登录后从 `Set-Cookie` 响应头观测**；前端代码不出现 Cookie 名 | 全 chunk grep 无 cookie 名；本次未登录，未观测到 `Set-Cookie` |
| 令牌位置 | 无 `Authorization` 头、无 Bearer、无 localStorage 令牌、无公开 API Key 输入口 | 见 3.1 证据 |
| 当前身份查询 | `GET /api/auth/session` → `{authenticated, user}`；`GET /api/me` → `{benefits:{onlyOfficeToolkit}, ...user}`；用户展示字段 `displayName / username / email / role`，`role:"admin"` 出现 `/admin` 入口 | `1r9y0byjngpjb.js` 偏移 32224、33692；侧边栏 `23ll3t_4w70qf.js`（`e?.role==="admin"` → `/admin`） |

### 4.2 第三方服务端能否无浏览器会话代下单

- **匿名 / 无会话：不能。** 下单、查单、兑换、余额、明细在无 Cookie 下均 401 `UNAUTHORIZED`（实测 3.4、3.5 节）。
- **持有登录后会话 Cookie：技术上可由服务端代调。** 服务端请求不受浏览器 CORS 约束；但必须同时携带登录响应下发的 Cookie，并在每个非 GET 请求带 `x-anppt-action: 1` 头。Cookie 的签发、有效期与续签规则未确认。
- **浏览器端不可跨域直连：** CSP `connect-src 'self'` + 预检无 ACAO 头，Anbot 内嵌网页不能从第三方域直接调 ppt API；只能走自家服务端代理转发。
- **账号来源：** ppt 有自己的注册（`/api/auth/register`）与 OTP / 密码登录；本次未注册。是否允许用 relay 账号直接登录 ppt，**未确认**（见第 7 节）。

---

## 5. 支付通道形态判定

### 5.1 客户端可见的通道与渲染

| 维度 | 微信 | 支付宝 | 证据 |
|---|---|---|---|
| 通道 key | `wechat`（默认） | `alipay` | `1g.beauty.js` 161 行（默认 `wechat`）、198–200 行（选项 `wechat`/`alipay`） |
| 下单 `channel` | `wechat` | `alipay` | `1g_kuv22yqsia.js` 偏移 7473 |
| 出参 | `codeUrl`（二维码原始文本），前端 QR 库本地编码为 480px 图片，页面渲染 208px 方框 | `codeUrl` 可选；主要走 `checkoutUrl` 外链「跳转支付宝收银台」，`target="_blank" rel="noreferrer"` | `1g.beauty.js` 59–64、121–128、130 行 |
| UI 文案 | 「微信扫码支付」「请使用微信扫一扫完成支付」 | 「支付宝支付」「请使用支付宝扫码或跳转收银台完成支付」 | `1g.beauty.js` 112、130 行 |
| 支付服务商 | **未确认**：直连微信 Native，还是聚合网关 / 易支付转发，客户端无商户号、无服务商名称 | **未确认**：直连支付宝还是网关跳转，仅见 `checkoutUrl` 外链 | 全 chunk 无 `mch_`、`prepay_id`、`appid`、`partner`、`weixin://`、`jsapi`、`wappay` 关键字 |

### 5.2 二维码与收银台形态

- **二维码由前端生成，不是抓服务端图片：** 懒加载 QR 库 chunk `2253jh6eu-tzr.js`（模块 73134/73378），`codeUrl` → `toDataURL(codeUrl, {width:480, margin:1})` 得到 dataURL 再 `<img>` 渲染。证据：`1g.beauty.js` 2、59–64 行；`chunks/2253jh6eu-tzr.js`（仅 `toDataURL` 编码，无协议解析）。
- **`codeUrl` 内容格式未确认**：是微信 Native `weixin://wxpay/bizpayurl?pr=...`、一个 HTTPS 二维码链接，还是网关自定义 payload，需要真实订单响应体核对。
- **收银页是 JS 渲染，不是静态可抓页：** 套餐在 RSC flight 内联；订单弹窗（二维码 / 金额 / 订单号 / 倒计时提示）由客户端组件 `d`（`RechargeClient` 子组件）渲染，未登录或未下单前页面无收银台内容。
- **未发现 JSAPI / H5 调起：** 客户端无 `wx.chooseWXPay`、无 JSAPI 签名、无 H5 支付跳转逻辑；微信侧形态是扫码（Native 二维码模型），是否在微信内置浏览器里走 JSAPI **未确认**。
- **`mock` 通道：** 订单 `provider:"mock"` 时按微信扫码 UI 渲染，并展示 Mock 横幅；生产环境是否关闭 Mock **未确认**。

### 5.3 通道配置来源

- 套餐与价格随 `/recharge` 页面 flight 下发；通道选项 `wechat/alipay` 写死在前端组件（`1g.beauty.js` 197–200 行）。
- 客户端**没有**从某个公开配置接口拉取「已启用支付方式列表」；服务端实际开放哪些通道、是否只开微信，需登录后看下单响应 `provider` 或管理员后台，**未确认**。

---

## 6. 回调与入账机制

### 6.1 入账对象

- **钱换成 AnPPT 星星积分（🌟 credits/points）**，进入当前用户余额；成功页文案「`<套餐名> · <credits> 🌟 已到账`」，按钮跳 `/account/credits` 看明细。
- 入账发生在服务端：订单 `status` 变为 `paid` 后，客户端轮询到 `paid` 即刷新余额并派发 `anppt:credits-refresh` 事件；星星余额接口 `GET /api/credits/balance`，明细 `GET /api/credits/ledger`。
- 证据：`1g.beauty.js` 76 行（`paid` 后 `x.refresh()` + `anppt:credits-refresh`）、92 行、95 行；`1r9y0byjngpjb.js` 偏移 33265 / 33212。
- **未发现**任何写 New API 额度、订阅记录或发放 `sk-` Key 的客户端调用：全 chunk 无 `quota`、`subscription`、`sk-`、`/api/token` 引用（`sk-type` 为 CSS 类名，已排除）。

### 6.2 支付回调 / 验签 / 幂等

| 项 | 结论 | 证据 / 说明 |
|---|---|---|
| 回调地址（notify/webhook） | **未确认。** 客户端 chunk 全量 grep 无 `notify / callback / webhook` 路径；异步通知是服务端到支付服务商方向，前端不可见 | `chunks/` 全量路径枚举（见第 3 节 `/api` 清单） |
| 验签方式 | **未确认，需后端源码或管理员后台核对** | 无客户端证据 |
| 幂等键 | **未确认。** 下单请求体仅 `planId, channel`，客户端未传幂等键；订单复用 / 去重策略在服务端 | `1g_kuv22yqsia.js` 偏移 7473 |
| 订单有效期 | 前端有 `expired` 状态（「订单超时未支付已关闭」），具体 TTL 字段未在订单对象中读到 | `1g.beauty.js` 100–107 行 |
| 兑换码入账 | `POST /api/points/redemption/redeem` 成功后星星进余额；兑换码一次性使用；与 New API 兑换码是否互通**未确认** | 3.5 节 |

### 6.3 与 relay 入账的区别（对照）

| | ppt.an520.xin | relay.an520.fun（旧合同） |
|---|---|---|
| 入账载体 | AnPPT 星星积分（`credits`） | New API 钱包 quota / subscription 订阅记录 |
| 加额度旁路 | 兑换码 → 星星（`/api/points/redemption/redeem`） | 兑换码 → 钱包 quota（`/api/redemption/...`） |
| 客户端可见回调 | 无 | `GET/POST /api/user/epay/notify`（易支付异步通知，实测空参返回纯文本 `fail`） |

---

## 7. 与 relay.an520.fun 的关系

| 维度 | ppt.an520.xin（AnPPT） | relay.an520.fun（安芯跃动） | 证据 |
|---|---|---|---|
| 产品 / 栈 | Next.js（turbopack）Web 应用 | New API `v1.0.0-rc.49`（Go 后端） | ppt：`recharge.html` + chunk 清单；relay：`anbot-pay-contract.md` 第 2 节 |
| 站点标识 | 标题 / `og:site_name` = `AnPPT` | 站点名「安芯跃动」，响应头 `x-new-api-version` | `index.html` meta；relay 合同第 2 节（relay 证据在 artifacts 根目录 `curl/resp_GET__api_status.txt`） |
| 公开状态接口 | `/api/status` → 404 HTML | `/api/status` → 200 JSON（版本、开关、汇率） | `chunks/resp_GET__api_status.txt`；relay 合同 2.1 |
| 登录端点 | `/api/auth/login`、`/api/auth/otp/verify`、`/api/auth/register` | `/api/user/login`（Bearer token） | 3.3 节；relay 合同 3.1 |
| 会话载体 | httpOnly 同源 Cookie（名未确认）+ `x-anppt-action` 头 | `Authorization: Bearer <accessToken>`，`withCredentials: true` | 3.1 节；relay 合同 3.1 |
| 成功信封 | `{ok:true,data}` | `{success:true,message,data,...}` | 2.1 节；relay 合同 3.1 |
| 失败信封 | `{ok:false,error:{code,message,retryable,requestId:"req_..."}}` | `{success:false,code,message,message_key}`，如 `AUTH_UNAUTHORIZED` | 同上 |
| CORS | 预检 204 但无 ACAO；CSP `connect-src 'self'` | 预检 `access-control-allow-origin: *` | `curl/resp_cors_orders.txt`；relay 合同 2.1 |
| 入账 | AnPPT 星星 | New API quota / subscription | 6.1 节；relay 合同第 4 节 |
| 兑换码体系 | `/api/points/redemption/redeem`（星星） | `/api/redemption/...`（钱包 quota） | 3.5 节；relay 合同 3.2-D |
| 用户库是否共享 | **未确认。** 上述端点、信封、字段、栈均不同，倾向独立；需用同一账号在两端分别登录实测 Cookie / 会话是否互通 | — | 无账号凭证，未做账号级验证 |

---

## 8. 对 Anbot 复用的结论

### 8.1 目标回顾

Anbot 目标：**应用内完成微信支付，用户买到的是 New API 套餐额度**（relay 侧 subscription / quota，最终取 `sk-` Key 给模型流量用）。本地代理 `pay/` 现状：`pay/src/newapi.mjs` 直连 relay（`/api/user/login`、`/api/subscription/plans`、`/api/subscription/epay/pay`、`/api/token/`、`/api/token/{id}/key`），方法暂固定 `["wxpay"]`；**不含任何 ppt 站对接代码**。

### 8.2 两条链路可行性对照

| 维度 | 走 ppt（AnPPT 星星） | 走 relay Epay（New API 套餐） |
|---|---|---|
| 买到的东西 | AnPPT 🌟 星星（PPT 生成 / 导出抵扣） | New API 订阅记录 / 钱包 quota，可再取 `sk-` Key |
| 是否满足「买 New API 套餐额度」 | **不满足**：客户端无任何写回 relay 额度 / 订阅 / Key 的调用 | 直接对应目标；代理 `pay/` 已按此合同设计 |
| 下单鉴权 | 用户 ppt 会话 Cookie（httpOnly）+ CSRF 头；第三方服务端须先持 Cookie | relay Bearer access token（代理服务端登录持有，客户端只见不透明 `sess_…`） |
| 微信出参 | `codeUrl` 抽象字段，形态未确认；前端本地生成二维码 | Epay 网关收银台 URL + 表单字段；客户端契约无二维码字段，需服务端跟随网关 HTML 抽 `weixin://` payload 或二维码图（`pay/src/gateway-qr.mjs`） |
| 状态查询 | `GET /api/recharge/orders?orderNo=` 轮询，2.5s | 无单订单轮询；刷 `GET /api/subscription/self` / `/api/user/topup/self` |
| 主要未决风险 | 支付服务商类型、`codeUrl` 格式、会话 Cookie 细节、与 relay 是否互通，全部未确认 | relay 实例是否配置启用 Epay、是否只开微信、网关收银台能否抽码，未确认（见 `anbot-pay-contract.md` 第 4、7 节） |

### 8.3 若坚持走 ppt，钱如何写回 New API 额度

客户端可见范围内**不存在**这条桥接。可能的服务端路径（均未确认，需用户 / 管理员提供）：

1. **兑换码中转：** ppt 后台对外发放一批兑换码，且该兑换码能在 relay 侧 `/api/redemption/...` 兑换成 New API quota。两端兑换码端点与体系独立（3.5 节 / relay 合同 3.2-D），格式是否同一套、是否互通**未确认**。
2. **后端桥接 / 管理员接口：** ppt 服务端在收款成功后调用 relay 管理员接口为指定账号加订阅 / 额度；客户端无证据，需 ppt 后端源码或管理员配置核对。relay 侧人工发放订阅的管理端接口见 relay 合同 3.2-D（`/api/subscription/admin/users/{id}/subscriptions` 等，需管理员角色）。
3. **若两个站用户库共享：** 才可能用同一账号在 relay 侧识别并加额度；用户库是否共享**未确认**（第 7 节）。

### 8.4 内嵌收银台方案对比（与 relay 线同一问题在 ppt 上的对照）

| 方案 | ppt 链路可行性 | 限制 |
|---|---|---|
| 服务端代理下单 → 服务端取 `codeUrl` → 客户端只渲染二维码 → 轮询订单 | 结构上可行：`codeUrl` 本就是给前端编码二维码的文本；但前提是服务端持有 ppt 会话 Cookie，且 `codeUrl` 是可编码的二维码 payload | 桌面端：手机微信扫码；Android：浏览器内同样需扫码，微信内 JSAPI 调起未实现；`codeUrl` 若为 HTTPS 跳转链而非 Native payload，二维码内容需再解析，**未确认** |
| 内嵌 WebView 收银台 | 支付宝已有 `checkoutUrl` 外链；微信侧客户端不跳转外链，WebView 方案在 ppt 上无现成收银台 URL 可加载 | `x-frame-options: DENY`、`frame-ancestors 'none'`：ppt 页面不允许被第三方 iframe 嵌入；WebView 只能加载外部收银台，不能内嵌 ppt 自身页面 |
| 不跳转目标 | ppt 微信二维码模式最接近「应用内不跳转」；但入账对象不是 New API 额度 | 见 8.2 |

---

## 9. 未确认项 / 需用户提供清单

### 9.1 ppt 侧（本次无鉴权无法观测）

| # | 缺失项 | 用途 |
|---|---|---|
| 1 | ppt 测试账号（OTP 手机号 / 邮箱 或用户名 + 密码）；登录后 `Set-Cookie` 的 Cookie 名、值、有效期、续签机制 | 代下单、观测真实订单与会话合同 |
| 2 | 一笔真实订单的完整响应体：`codeUrl` 字符串形态（`weixin://...` / HTTPS 链接 / 其他）、`provider` 实际取值、`amountFen`、`credits`、`checkoutUrl` 样例、`mock` 在生产是否为 `false` | 判定直连 Native / 聚合网关，确认二维码提取方式 |
| 3 | 支付服务商类型：直连微信商户 / 支付宝直连，还是聚合网关；商户号、应用 ID、回调 notify 路径、验签方式、幂等键 | 服务端对账与补单设计（管理员后台 / 后端源码） |
| 4 | 兑换码格式（长度、分组、字符集）；ppt 兑换码与 relay `/api/redemption/...` 是否互通 | 评估兑换码中转桥接 |
| 5 | ppt 与 relay 是否共享用户库（同账号能否两端登录、UID 是否对应） | 评估后端按账号加额度的可行性 |
| 6 | `/admin` 后台 chunk 与管理接口清单（本次未下载管理员页面） | 后台配置核对 |

### 9.2 relay 侧（沿用旧合同，不在本次新增）

- relay 测试账号 `nap_` access token、测试 `sk-` Key；Epay 通道配置（是否启用、是否只开微信）、商户号与密钥、回调 / 通知地址——见 `anbot-pay-contract.md` 第 7 节。

### 9.3 约束遵守记录

- 未注册账号：`/api/auth/register` 仅以空体触发 400 校验，未提交任何有效资料。
- 未发送真实 OTP：`/api/auth/otp/request` 仅以非法标识 `@@@` 触发 400 校验。
- 未下单：`/api/recharge/orders` 两次探测分别为 403 / 401，无有效 `planId`。
- 未兑换：`/api/points/redemption/redeem` 仅探测 403 / 401，未提交有效兑换码。
- 未使用任何真实令牌、密钥、商户号；本文件不含真实凭证。
