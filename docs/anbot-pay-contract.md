# 安芯跃动（relay.an520.fun）订阅套餐 / 支付接口合同核查

- 实例：`https://relay.an520.fun`，New API `v1.0.0-rc.49`（响应头 `x-new-api-version`，站点名“安芯跃动”）
- 核查时间：2026-11-27（UTC+8）
- 核查方式：仅无鉴权最小请求 + 前端 bundle 静态分析；**未注册账号、未下单、未产生任何真实交易**，未使用任何凭证。
- 证据根目录（本机绝对路径）：`/Users/an/Library/Application Support/Doubao/Default/.doubao/agent_mode/workspace/.sessions/38456683588547330/agents/s_000ismMbtDf/artifacts/`
  - `bundles/`：首页加载的 5 个初始 bundle；`async/`：按路由懒加载下载的 61 个 chunk；`beauty/`：关键 chunk 美化后的副本；`curl/`：原始 curl 响应（含响应头与正文）；`chunk-map.json` / `candidate-chunks.txt`：chunk 哈希映射；`MANIFEST.md`：全部证据文件清单。
- 引用约定：bundle 为压缩单行文件，证据位置以「文件 + 字节偏移 + 代码摘录」给出；curl 证据以 `curl/resp_<方法>_<路径>.txt` 给出。

---

## 1. 结论摘要

1. **客户端合同里的“微信支付”是 Epay（第三方易支付网关）通道内的 `wxpay` 类型，不是直连微信支付。** 前端未出现任何直连微信 Native / JSAPI / H5 后端路由；与微信相关的后端路由只有扫码登录 `/api/oauth/wechat`、`/api/oauth/wechat/bind`。
   - 证据：`bundles/index.e033fa2df1.js` 偏移 960848 枚举模块；`async/8249.js` 偏移 40481 起订阅下单处理；`async/20193.js` 偏移 3307 支付服务封装。
2. **本实例是否已配置并启用 Epay、Epay 下是否只开微信，无鉴权下无法确认。** 支付通道列表与启用开关全部来自需登录的 `/api/user/topup/info`（实测 401）；公开的 `/api/status` 不暴露任何支付开关。此项必须由用户提供测试账号或管理员后台核对（见第 7 节）。
3. **Epay 下单接口返回的是“易支付网关收银台 URL + 表单字段”，前端通过自动提交 HTML 表单跳转网关；响应契约中没有微信 Native `code_url` / 二维码 payload 字段。** bundle 内 `qrcode`/`qr_code` 相关代码为微信扫码登录（`async/20829.js`）、2FA 与一个通用二维码渲染组件（`async/65290.js`），支付下单流程未读取任何二维码字段。
4. **客户端没有“单订单轮询”接口。** 支付结果靠刷新列表接口确认：订阅刷 `GET /api/subscription/self`，充值刷 `GET /api/user/topup/self`；另有管理员手动补单 `POST /api/user/topup/complete`。
5. **入账机制（bundle 可见部分）**：线上支付成功后由网关异步回调服务端，订阅写 subscription 记录（额度记在套餐上，含周期重置）；充值写 topup 记录并增加钱包余额；也可用钱包余额直接抵扣订阅。

---

## 2. 实例公开信息（无鉴权可观测）

| 项 | 值 | 证据 |
|---|---|---|
| 版本 | `v1.0.0-rc.49` | `curl/resp_GET__api_status.txt` 字段 `version`；响应头 `x-new-api-version` |
| 站点名 | `安芯跃动` | 同上，字段 `system_name` |
| 部署 | Caddy 反代（响应头 `via: 1.1 Caddy`） | 各 curl 响应头 |
| 注册 | `register_enabled: true`，`password_register_enabled: true`，`email_verification: false` | `curl/resp_GET__api_status.txt` |
| 计费展示 | `quota_display_type: CNY`，`quota_per_unit: 500000`，`price: 7.3`，`usd_exchange_rate: 7.3` | 同上 |
| 微信扫码登录 | `wechat_login: false`，`wechat_qrcode: ""`（这是登录，不是支付） | 同上 |
| 模型定价 | `GET /api/pricing` 公开可读，53 个模型，CORS `*` | `curl/resp_GET__api_pricing.txt` |
| 公告 | `GET /api/notice` 公开，正文为使用说明链接 | `curl/resp_GET__api_notice.txt` |

### 2.1 CORS（实测预检）

`OPTIONS /api/subscription/epay/pay`（带 `Origin: https://example.com`）返回：

```
HTTP/2 204
access-control-allow-credentials: true
access-control-allow-headers: *
access-control-allow-methods: GET,POST,PUT,DELETE,OPTIONS
access-control-allow-origin: *
access-control-max-age: 43200
```

证据：`curl/resp_cors_epay_pay.txt`。注意：`allow-origin: *` 与 `allow-credentials: true` 同时出现时，浏览器对带 Cookie 的跨站请求实际不会放行；本应用支付接口走 `Authorization: Bearer <token>` 请求头（见 3.1），不依赖 Cookie。

---

## 3. 端点合同

### 3.1 鉴权方式（bundle 证据）

- HTTP 客户端：`bundles/index.e033fa2df1.js` 模块 22990（偏移 969363 起）。
  - `withCredentials: true`；请求拦截器：已登录时 `headers.Authorization = "Bearer " + accessToken`。
  - 401 响应先尝试刷新会话，失败跳 `/sign-in`。
- 响应信封（客户端判定逻辑 + 实测 401 正文）：
  - 成功：`{ success: true, message: "success" | "", data: <object|array> }`；客户端判定 `success === true || message === "success"`（`async/8249.js` 偏移约 11498 `function Q(e){return!0===e.success||"success"===e.message}`）。
  - 未授权：`HTTP 401`，`{ "code":"AUTH_UNAUTHORIZED", "message":"Unauthorized, invalid access token", "message_key":"Unauthorized, invalid access token", "success":false }`。
  - 未匹配路由：`HTTP 404`，`{ "error": { "message":"Invalid URL (...)", "type":"invalid_request_error", "param":"", "code":"" } }`。

### 3.2 端点表

> 「鉴权」列：无 = 公开；Bearer = 需登录 Access Token；管理员 = 需管理员角色。
> 「请求体 / 响应」中标注「bundle」的字段来自前端调用代码，未经真实下单验证；标注「实测」的来自本次 curl 响应。

#### A. 公开端点

| 方法 | 路径 | 鉴权 | 请求体 | 响应 / 观察 | 证据 |
|---|---|---|---|---|---|
| GET | `/api/pricing` | 无 | — | 200，模型定价列表（53 模型）+ `group_ratio`、`usable_group` 等 | `curl/resp_GET__api_pricing.txt` |
| GET | `/api/status` | 无 | — | 200，站点公开配置子集（版本、开关、汇率等，不含支付商户配置） | `curl/resp_GET__api_status.txt` |
| GET | `/api/notice` | 无 | — | 200，`{success, data: 公告字符串}` | `curl/resp_GET__api_notice.txt` |
| GET | `/api/user/epay/notify` | 无（网关异步回调） | 易支付回调参数（query） | 200，纯文本 `fail`（缺参数 / 验签失败时）。成功返回文本**未确认**（标准易支付通常回 `success`/`ok`，需后端源码或真实回调核对） | `curl/resp_GET__api_user_epay_notify.txt` |
| POST | `/api/user/epay/notify` | 无（网关异步回调） | 易支付回调参数（form/JSON） | 200，纯文本 `fail` | `curl/resp_POST__api_user_epay_notify.txt` |

#### B. 订阅套餐（需登录）

| 方法 | 路径 | 鉴权 | 请求体 | 响应 / 观察 | 证据 |
|---|---|---|---|---|---|
| GET | `/api/subscription/plans` | Bearer | — | 401 `AUTH_UNAUTHORIZED`（bundle：`GET`，返回 `data: 套餐数组`）。bundle 服务封装：`async/20193.js` 偏移 3493 `v()` → `r.FH.get("/api/subscription/plans")` | `curl/resp_GET__api_subscription_plans.txt`；`async/20193.js` 偏移 3493 |
| GET | `/api/subscription/self` | Bearer | — | 401。bundle：返回 `data.billing_preference`、`data.subscriptions`、`data.all_subscriptions` | `curl/resp_GET__api_subscription_self.txt`；`async/8249.beauty.js` 1251 行 |
| PUT | `/api/subscription/self/preference` | Bearer | `{ "billing_preference": "subscription_first" \| "subscription_only" \| ... }` | bundle 调用；本次未实测（401 前置） | `async/20193.js` 偏移 3568；`async/8249.beauty.js` 110 行 |
| POST | `/api/subscription/epay/pay` | Bearer | `{ "plan_id": <number>, "payment_method": "<wxpay|alipay|自定义 type>" }` | 401（POST 存在；GET/OPTIONS 为 404）。bundle 响应处理：`{...a.data, url: a.data.url || a.url}` | `curl/resp_POST__api_subscription_epay_pay.txt`、`curl/resp_GET__api_subscription_epay_pay.txt`、`curl/resp_OPTIONS__api_subscription_epay_pay.txt`；`async/20193.js` 偏移 3307；`async/8249.js` 偏移 40777 附近 |
| POST | `/api/subscription/stripe/pay` | Bearer | `{ "plan_id": <number> }` | 401。成功响应取 `data.pay_link` | `curl/resp_POST__api_subscription_stripe_pay.txt`；`async/8249.beauty.js` 1055–1058 行 |
| POST | `/api/subscription/creem/pay` | Bearer | `{ "plan_id": <number> }` | bundle：成功响应取 `data.checkout_url` | `async/20193.js` 偏移 2846；`async/8249.beauty.js` 1067–1070 行 |
| POST | `/api/subscription/waffo-pancake/pay` | Bearer | `{ "plan_id": <number> }` | bundle：成功响应取 `data.checkout_url`，前端 `location.href` 跳转 | `async/20193.js` 偏移 2928；`async/8249.beauty.js` 1079–1082 行 |
| POST | `/api/subscription/balance/pay` | Bearer | `{ "plan_id": <number> }` | 401。钱包余额抵扣，成功后前端直接刷新订阅状态 | `curl/resp_POST__api_subscription_balance_pay.txt`；`async/8249.beauty.js` 1113–1116 行 |

#### C. 钱包充值 / 余额（需登录）

| 方法 | 路径 | 鉴权 | 请求体 | 响应 / 观察 | 证据 |
|---|---|---|---|---|---|
| GET | `/api/user/topup/info` | Bearer | — | 401。bundle：返回支付开关与通道列表（字段见 4.2） | `curl/resp_GET__api_user_topup_info.txt`；`async/8249.beauty.js` 242、1555–1592 行 |
| POST | `/api/user/pay` | Bearer | `{ "amount": <number(美元, 向下取整)>, "payment_method": "<type>" }` | 401。bundle 响应处理同 Epay：`{...a.data, url: a.data.url \|\| a.url}` | `curl/resp_POST__api_user_pay.txt`；`async/8249.beauty.js` 257–263、1637–1646 行 |
| POST | `/api/user/stripe/pay` | Bearer | `{ "amount": <number>, "payment_method": "stripe" }` | bundle：成功取 `data.pay_link` | `async/8249.beauty.js` 264–267、1638、1643 行 |
| POST | `/api/user/creem/pay` | Bearer | `{ "product_id": ..., "payment_method": "creem" }` | bundle：成功取 `data.checkout_url` | `async/8249.beauty.js` 268–271、1730–1732 行 |
| POST | `/api/user/waffo/pay` | Bearer | bundle 未展开字段 | bundle：成功取 `data.payment_url` | `async/8249.beauty.js` 272–275、1754 行 |
| POST | `/api/user/waffo-pancake/pay` | Bearer | bundle 未展开字段 | bundle：成功取 `data.checkout_url` | `async/8249.beauty.js` 280–283、1779 行 |
| POST | `/api/user/amount` | Bearer | `{ "amount", "payment_method" }` | 金额试算（`skipBusinessError`），返回折后金额 | `async/8249.beauty.js` 245–248 行 |
| POST | `/api/user/stripe/amount` | Bearer | 试算 | bundle | `async/8249.beauty.js` 249–252 行 |
| POST | `/api/user/waffo/amount` | Bearer | 试算 | bundle | `async/8249.beauty.js` 253–256 行 |
| POST | `/api/user/waffo-pancake/amount` | Bearer | 试算 | bundle | `async/8249.beauty.js` 276–279 行 |
| GET | `/api/user/topup/self?p=<页>&page_size=<条数>&keyword=<可选>` | Bearer | — | 401。本人充值记录列表；记录字段含 `trade_no`、`money`、`status`、`payment_method` | `curl/resp_GET__api_user_topup_self.txt`；`async/8249.beauty.js` 288–292 行 |
| GET | `/api/user/topup?p=&page_size=&keyword=` | 管理员 | — | bundle：全量充值记录 | `async/8249.beauty.js` 293–297 行 |
| POST | `/api/user/topup/complete` | Bearer（前端校验管理员） | `{ "trade_no": "<string>" }` | 手动补单；成功后刷新记录 | `async/8249.beauty.js` 298–299、14423 行 |
| GET | `/api/user/self` | Bearer | — | 401；用户资料与余额 | `curl/resp_GET__api_user_self.txt` |

#### D. 管理端 / 其他（bundle 列出，本次均未越权调用）

| 方法 | 路径 | 鉴权 | 说明 | 证据 |
|---|---|---|---|---|
| GET/POST/PUT/PATCH | `/api/subscription/admin/plans[/{id}]` | 管理员 | 套餐 CRUD、启用开关 | `async/8249.beauty.js` 67–75 行 |
| GET/POST | `/api/subscription/admin/users/{id}/subscriptions` | 管理员 | 查看 / 人工发放用户订阅 | `async/8249.beauty.js` 77–79 行 |
| POST | `/api/subscription/admin/user_subscriptions/{id}/invalidate` | 管理员 | 使订阅失效 | `async/8249.beauty.js` 80–81 行 |
| DELETE | `/api/subscription/admin/user_subscriptions/{id}` | 管理员 | 删除订阅 | `async/8249.beauty.js` 82–83 行 |
| POST | `/api/subscription/admin/users/{id}/subscriptions/reset` | 管理员 | 按用户重置 | `async/8249.beauty.js` 84–85 行 |
| POST | `/api/subscription/admin/plans/{id}/subscriptions/reset` | 管理员 | 按套餐重置 | `async/8249.beauty.js` 86–87 行 |
| GET | `/api/option/` | 管理员 | 站点全量配置（含支付商户配置），401 | `curl/resp_GET__api_option_.txt` |
| POST | `/api/option/payment_compliance` | Bearer | `{ "confirmed": true }` | 合规条款确认（支付/兑换码/邀请奖励前置开关），401 | `curl/resp_POST__api_option_payment_compliance.txt`；`bundles/index.e033fa2df1.js` 偏移 341269 |
| GET | `/api/option/waffo-pancake/subscription-product-options` | Bearer | Waffo Pancake 商品选项，401 | `curl/resp_GET__api_option_waffo-pancake_subscription-product-options.txt` |
| GET/POST | `/api/redemption/...` | Bearer | 兑换码充值（另一条加额度途径），401 | `curl/resp_GET__api_redemption_.txt`；bundle 端点位于 `async/4878.js`、`async/60712.js` |

---

## 4. 支付方式判定

### 4.1 通道枚举（bundle 证据）

`bundles/index.e033fa2df1.js` 偏移 960848，支付方式枚举模块 56625：

```js
let a = {
  ALIPAY: "alipay",
  WECHAT: "wxpay",
  STRIPE: "stripe",
  CREEM: "creem",
  WAFFO: "waffo",
  WAFFO_PANCAKE: "waffo_pancake"
}
// 颜色：alipay #1677FF, wxpay #07C160, stripe #635BFF, creem #6366F1, waffo #2563EB, waffo_pancake #F97316
```

后台内置可选通道（`bundles/index.e033fa2df1.js` 偏移 440377、444078）：

```js
// 440377
{ iconName:"SiAlipay", label:"Alipay (Epay: alipay)",  value:"alipay"  }
{ iconName:"SiWechat", label:"WeChat Pay (Epay: wxpay)", value:"wxpay"  }
{ iconName:"SiStripe", label:"Stripe (stripe)",        value:"stripe" }
{ iconName:"LuCreditCard", label:"Waffo Pancake (waffo_pancake)" }
// 444078 后台 PayMethods 模板：支付宝(alipay)、微信(wxpay)、Stripe(stripe)、Waffo Pancake、自定义 Epay 方法(custom1…)
```

通道分流规则（bundle 文案，偏移 442889 / 487227 / 1100316）：**`stripe` 走 Stripe，`waffo_pancake` 走 Waffo Pancake，其余 type 值都作为 Epay 的 `type` 参数提交给易支付网关。**

### 4.2 通道列表与开关来源（bundle 证据）

订阅弹窗的通道开关由父组件从 `GET /api/user/topup/info` 的返回值派生（`async/8249.beauty.js` 1238–1241、1555–1592、1877–1879 行）：

| 前端变量 | 来源字段（topup/info） | 含义 |
|---|---|---|
| `F` enableStripe | `enable_stripe_topup` | 是否启用 Stripe |
| `q` enableCreem | `enable_creem_topup` | 是否启用 Creem |
| `R` enableWaffoPancake | `enable_waffo_pancake_topup` | 是否启用 Waffo Pancake |
| （Waffo 通道） | `enable_waffo_topup` | 是否启用 Waffo |
| `H` enableOnlineTopUp | `enable_online_topup` | 是否启用 Epay 线上支付 |
| `Q` epayMethods | `pay_methods[]`，代码过滤掉 `waffo` 类型；`stripe`/`creem` 由各自开关与商品绑定单独分流 | Epay 可选通道列表 |

`pay_methods[]` 元素结构（1561–1565 行）：

```js
{ name: string, type: string, color?: string, icon?: string, min_topup: number }
```

同接口还返回：`amount_options`（预设金额）、`discount`（按档位折扣 JSON）、`creem_products[]`、`waffo_pay_methods[]`、`waffo_min_topup`、`stripe_min_topup`、`topup_link` 等。

套餐级绑定字段（套餐表单 schema，`async/8249.beauty.js` 145、148、152、157 行）：`stripe_price_id`、`creem_product_id`、`waffo_pancake_product_id`；弹窗中某通道还要**套餐侧绑定了对应 ID** 才显示（1052 行：`enableStripe && !!u.stripe_price_id` 等）。

### 4.3 判定结论

| 问题 | 结论 | 证据 / 限制 |
|---|---|---|
| 是 Epay 易支付网关，还是直连微信支付？ | **代码合同为 Epay 网关模式。** 微信支付在 Epay 内 type=`wxpay`；未发现直连微信 Native/JSAPI/H5 后端接口。 | 枚举 4.1；支付服务封装 3.2-B；全 bundle 检索无 `code_url`、无 `/api/**/wechat/pay` 类路由；`/api/oauth/wechat*` 为登录绑定 |
| 实例是否已配置 Epay？ | **未确认，需用户提供登录态或后台截图。** 该开关在需鉴权的 `topup/info` / `/api/option/`，实测均 401；`/api/status` 不暴露。 | `curl/resp_GET__api_user_topup_info.txt`、`curl/resp_GET__api_option_.txt`、`curl/resp_GET__api_status.txt` |
| Epay 内是否只开微信（`wxpay`）、还是微信+支付宝都开？ | **未确认。** 由后台 `PayMethods` JSON 决定，无鉴权不可见；内置模板同时含 `alipay` 与 `wxpay`。 | 4.1 偏移 444078；配置项见 7.1 |
| 是否存在 Stripe / Creem / Waffo 等其他通道？ | 构建内存在这些通道代码；实例是否启用**未确认**。 | 3.2-B/C；`curl/resp_GET__api_status.txt` 无相关开关 |

---

## 5. 下单流程、回调与入账机制

### 5.1 订阅套餐 Epay 下单（bundle 证据）

`async/8249.beauty.js` 1088–1103 行（原始 `async/8249.js` 偏移约 40777）：

```js
F = async () => {
  if (!o) return E.oR.error(a("Please select a payment method"));
  l(!0);
  try {
    let s = await (0, eE.dh)({ plan_id: u.id, payment_method: o });
    if ("success" === s.message && s.url) {
      let t = document.createElement("form");
      t.action = s.url; t.method = "POST";
      (M || (t.target = "_blank"));
      Object.entries(s.data || {}).forEach(([a, s]) => {
        let n = document.createElement("input");
        n.type = "hidden"; n.name = a; n.value = String(s);
        t.appendChild(n);
      });
      document.body.appendChild(t); t.submit();
      document.body.removeChild(t);
      E.oR.success(a("Payment initiated")); e.onOpenChange(!1);
    } else (0, T.Q)(s, a("Payment request failed"));
  } ...
}
```

要点：

- 请求体：`{ plan_id, payment_method }`；`payment_method` 取自 `epayMethods[].type`，默认选中第一个（1048 行）。
- 响应：服务端返回 `{ message:"success", url: <网关收银台地址>, data: <附加表单字段对象> }`；前端把 `data` 全部作为隐藏 input，`POST` 到 `url`，自动提交跳转网关（非 Safari 时新窗口打开）。
- **响应里没有二维码内容字段**；`url` 是网关收银台页面地址，`data` 是该页面需要的 POST 参数（具体参数名未确认，需真实下单抓包）。

其余订阅通道响应处理（1055–1082、1113–1116 行）：

| 通道 | 服务端方法 | 成功判据 | 前端动作 |
|---|---|---|---|
| Stripe | `dW` → `/api/subscription/stripe/pay` | `data.pay_link` | `window.open(pay_link, "_blank")` |
| Creem | `mB` → `/api/subscription/creem/pay` | `data.checkout_url` | `window.open(checkout_url, "_blank")` |
| Waffo Pancake | `y8` → `/api/subscription/waffo-pancake/pay` | `data.checkout_url` | `location.href = checkout_url` |
| 余额抵扣 | `Ax` → `/api/subscription/balance/pay` | `success` | 直接提示成功并刷新订阅 |

### 5.2 充值 Epay 下单（bundle 证据）

`async/8249.beauty.js` 1634–1647 行：

```js
processPayment = async (e, a) => {
  let s = (0, ec.m3)(a), t = Math.floor(e);
  let n = s ? await J({ amount: t, payment_method: "stripe" })
            : await L({ amount: t, payment_method: a });
  if (!Q(n)) return (0, T.Q)(n, ...), !1;
  if (s && n.data?.pay_link) return window.open(n.data.pay_link, "_blank"), !0;
  if (!s && n.data) {
    let e = n.url;
    if (e) return (0, ec.jC)(e, n.data), !0;   // 同样是表单自动提交跳转
  }
}
```

- 请求体：`{ amount, payment_method }`；`amount` 美元向下取整。
- `ec.jC`（模块 80750，`bundles/index.e033fa2df1.js` 偏移 961908）与订阅流程同一个表单提交助手：`form.action=url; method=POST; 隐藏输入=data; submit()`。

### 5.3 支付回调（notify）

| 项 | 结论 | 证据 |
|---|---|---|
| 异步通知路径 | `/api/user/epay/notify`（GET/POST 均可到达） | 实测 `curl/resp_GET__api_user_epay_notify.txt`、`curl/resp_POST__api_user_epay_notify.txt` 均 200 纯文本 `fail`；bundle 后台文案提及该路径：`bundles/index.e033fa2df1.js` 偏移 490861 / 1297602：“Do not include any path such as `/api/user/epay/notify`” |
| 订阅与充值是否共用同一 notify | **未确认。** bundle 中仅出现这一个 epay notify 路径；是否按订单类型（订阅 / 充值）区分处理，需后端源码或真实回调核对 | — |
| 回调验签方式 / 成功应答文本 | **未确认。** 空参数返回 `fail`；标准易支付验签成功后应答 `success`/`ok`，本实例实现未在无鉴权下暴露 | 同上 curl |
| 同步回跳（return）地址 | 前端代码未读取 `return_url` 字段；网关支付完成后按易支付协议回跳，具体回跳地址由服务端下单参数 / 网关后台配置，**未确认** | 5.1 代码无 return_url 处理 |
| 订单状态查询 | 客户端**无单订单轮询接口**。订阅刷新 `GET /api/subscription/self`；充值刷新 `GET /api/user/topup/self`；pending 订单可由管理员 `POST /api/user/topup/complete {trade_no}` 补单 | 3.2-B/C；`async/8249.beauty.js` 1248–1255、288–299、14423 行 |

### 5.4 入账机制

| 场景 | 入账对象 | 记录字段（bundle 可见） | 证据 |
|---|---|---|---|
| 线上购买订阅（Epay/Stripe/Creem/Waffo） | 写 **subscription 记录**（不是直接加钱包 quota） | `id`、`plan_id`、`amount_total`（套餐总额度）、`amount_used`（已用）、`status`（`active` / `cancelled` / 过期）、`end_time`、`next_reset_time`、`upgrade_group` | `async/8249.beauty.js` 1381–1419 行；`/api/subscription/self` 返回 `subscriptions`、`all_subscriptions`（1251 行） |
| 钱包余额抵扣订阅 | 扣钱包余额，同样生成 subscription 记录 | 同上；套餐字段 `allow_balance_pay` 控制是否允许 | 1109–1116 行；套餐 schema 145 行 |
| 线上充值（topup） | 写 **topup 记录**并增加钱包余额 / quota | 记录可见 `trade_no`、`money`、`status`（`success` / `pending` / `expired`）、`payment_method`；管理员订单详情另有 `callback_payment_method` | `trade_no`/`money`/`status`/`payment_method`：`async/8249.beauty.js` 17737、18124、18943、19489 行；`callback_payment_method`：`async/43503.js` 偏移 35234（管理员订单详情 `admin_info`） |
| 兑换码 | 加钱包 quota（独立途径，不在本次支付链路内） | — | `/api/redemption/...`（3.2-D） |

补充：日志中以 `billing_source === "subscription"` 标识订阅来源的消费记录（`async/43503.beauty.js` 995 行）。订阅额度是否同时累计进钱包余额、`allow_wallet_overflow` 的具体扣减顺序，**未确认**，需登录后查看 `/api/user/self` 与订阅记录核对。

### 5.5 套餐数据模型（bundle 表单 schema，`async/8249.beauty.js` 145–157 行）

| 字段 | 类型 / 取值 | 说明 |
|---|---|---|
| `title` | string，必填 | 套餐名 |
| `subtitle` | string，可选 | 副标题 |
| `price_amount` | number ≥ 0 | 售价（USD，前端展示按汇率折算） |
| `duration_unit` | `year` / `month` / `day` / `hour` / `custom` | 有效期单位 |
| `duration_value` | number ≥ 1 | 有效期数值 |
| `custom_seconds` | number ≥ 0，可选 | `duration_unit=custom` 时的秒数 |
| `quota_reset_period` | `never` / `daily` / `weekly` / `monthly` / `custom` | 额度重置周期 |
| `quota_reset_custom_seconds` | number | 自定义重置秒数 |
| `enabled` | bool | 是否上架 |
| `sort_order` | number | 排序 |
| `allow_balance_pay` | bool | 是否允许余额抵扣 |
| `allow_wallet_overflow` | bool | 是否允许钱包溢出抵扣 |
| `max_purchase_per_user` | number ≥ 0 | 单人限购（0 不限） |
| `total_amount` | number ≥ 0 | 套餐总额度（quota）；0 为不限量 |
| `upgrade_group` / `downgrade_group` | string，可选 | 升级 / 降级分组 |
| `stripe_price_id` / `creem_product_id` / `waffo_pancake_product_id` | string，可选 | 各第三方通道商品绑定 |

> 以上字段来自前端校验表单；`GET /api/subscription/plans` 实际响应 JSON 结构**未在无鉴权下验证**（401），字段名以后端真实返回为准。

---

## 6. “应用内不跳转”可行性评估

### 6.1 两种候选方案

| 维度 | 方案 A：服务端取网关 URL → 自行提取微信二维码 → 客户端只渲染二维码并轮询 | 方案 B：应用内嵌 WebView 加载网关收银台 |
|---|---|---|
| 流程 | 1) 应用服务端持登录态 `POST /api/subscription/epay/pay`（或 `/api/user/pay`）拿 `url` + `data`；2) 服务端按 `data` 表单参数请求 `url`；3) 从网关响应页面提取微信 Native 二维码内容（`weixin://` / `code_url`）或二维码图片；4) 客户端原生渲染二维码，轮询 `/api/subscription/self` 或 `/api/user/topup/self` | WebView 内用 POST 表单提交到 `url`（或直接加载），展示易支付网关收银台页面；页面内由网关自己渲染二维码 / 跳转微信 |
| 与“不做跳转”契合度 | 界面全原生，无第三方页面，契合度最高 | 进程内不切外部 App，但 WebView 内仍是第三方域名页面；属于“内嵌跳转”，不是原生收银台 |
| 前提依赖 | **依赖易支付网关在收银台直接给出可解析的 Native 二维码 payload 或二维码图片。** 当前 New API 前端契约只返回 `url` + 表单字段，不含二维码字段；能否抽到码取决于该易支付提供商的下单接口形态 | 只需网关页面能在 WebView 中正常打开并完成收银 |
| 风险 / 限制 | 1) 若网关返回的是 H5 / JSAPI 收银页（服务端渲染、前端 JS 动态生成二维码），服务端静态抓取拿不到码，需无头浏览器渲染，脆弱且重；2) 易支付网关可能对来源 / UA / 会话做校验；3) 二维码有效期、订单过期需与服务端同步；4) 签名与表单字段必须原样转发，不能丢参数 | 1) 第三方页面 UI / 流程不可控；2) 桌面 WebView 展示扫码码可被手机微信扫；3) **Android WebView 内微信 H5 支付常无法拉起微信 App**（缺微信外部浏览器环境 / `weixin://` 跳转受限）；4) iOS WebView 对第三方支付同样有限制；5) Cookie / 第三方存储策略可能影响网关回调回跳 |
| 桌面端 | 二维码被手机微信扫码完成支付，路径成立（前提是能拿到码） | 网关收银台若展示扫码页，桌面可用；若走 H5 跳转则桌面 WebView 无法拉起微信 |
| Android | Native 扫码码可长按 / 识别；但应用内拉起微信付款仍需系统浏览器或微信 SDK，纯 WebView 不可靠 | H5 支付在系统 WebView 内拉起微信成功率低 |
| 状态确认 | 轮询列表接口（5.3）；无单订单状态接口，需按 `plan_id` / `trade_no` 比对记录 | 同左；网关页支付完成后通常会回跳本站，WebView 需监听回跳 URL 再刷新 |

### 6.2 可行性结论

1. **按现有前端合同，Epay 下单接口不直接返回微信二维码 payload**（无 `code_url` / `qrcode` 字段证据，见 5.1、4.3）。方案 A 的“服务端跟随 URL 提取二维码”能否成立，**未确认，必须用登录态真实下一笔测试单，观察两点**：
   - `/api/subscription/epay/pay`（或 `/api/user/pay`）响应体里除 `url`、`data` 外是否夹带二维码 / 链接字段；
   - 服务端请求该 `url`（带 `data` 表单字段）后，网关返回的是静态 Native 二维码页，还是需要 JS 渲染的 H5 收银页。
2. **方案 B（内嵌 WebView）是当前合同下落地风险最低的形态**：它复刻了官方前端“表单提交到网关收银台”的行为，不需要逆向网关页面；代价是收银 UI 在第三方页面内，且移动端微信拉起能力受限。
3. **无论哪种方案，“不跳转外部浏览器”在桌面端可由 WebView / 原生二维码满足；在 Android 上若网关走微信 H5/JSAPI，应用内体验受限**，需要实测网关通道类型（Native 扫码 vs H5）。
4. 直连微信支付（Native / JSAPI / H5）在本实例客户端合同中**不存在**；要走直连需要实例部署方在后端接入微信支付商户号，不属于本应用能单方面完成的事项。

---

## 7. 缺失项清单（未确认，需用户 / 管理员提供）

### 7.1 仅管理员后台可见的支付配置

以下配置项来自 bundle 后台表单与默认值（`bundles/index.e033fa2df1.js` 偏移 468999、474358、490184–491467；默认值 `async/42097.js` 偏移 3839），**本次无鉴权不可见实际值**：

| 配置键 | 含义 | 现状 |
|---|---|---|
| `PayAddress` | Epay 网关基础地址（如 `https://pay.example.com`） | 未确认，需后台 / 提供 |
| `EpayId` | Epay 商户 ID | 未确认 |
| `EpayKey` | Epay 商户密钥（验签用，敏感） | 未确认；本次未索要、未接触任何密钥 |
| `PayMethods` | 通道 JSON 数组：`{name, type, color, icon, min_topup}`；决定开哪些通道、`type` 取值（`wxpay`/`alipay`/自定义） | 未确认，无法判断是否只开微信 |
| `MinTopUp` | 最小充值 USD | 未确认 |
| `Price` | 每美元余额兑换比例（Epay） | 未确认（`/api/status` 仅见全局 `price: 7.3`） |
| `CustomCallbackAddress` | 回调地址覆盖（仅填 origin，不含路径） | 未确认 |
| `StripeApiSecret` / `StripeWebhookSecret` / `StripePriceId` / `StripeUnitPrice` / `StripeMinTopUp` | Stripe 配置 | 未确认 |
| `CreemApiKey` / `CreemWebhookSecret` / `CreemProducts` | Creem 配置 | 未确认 |
| `Waffo*` / `WaffoPancake*` | Waffo / Waffo Pancake 配置 | 未确认 |
| 订阅套餐绑定 | 各套餐 `stripe_price_id` / `creem_product_id` / `waffo_pancake_product_id` | 未确认（需登录看 `GET /api/subscription/plans`） |

### 7.2 联调所需凭证（本次均未提供，也未使用）

| 项 | 用途 | 现状 |
|---|---|---|
| 测试账号 Access Token（会话 token，前端 `Authorization: Bearer`） | 调用 `/api/subscription/plans`、`/api/subscription/epay/pay`、`/api/user/topup/info` 等全部需登录端点 | **未确认，需用户提供测试账号登录态** |
| 测试 `sk-`  Key | 验证购订阅 / 充值后的模型调用与额度到账 | **未确认，需用户提供** |
| 真实下单响应体 | 确认 `url` / `data` 字段结构、是否含二维码、订单号字段 | 未确认；需一笔可退款 / 可作废的测试单 |
| 网关收银台页面形态 | 判断方案 A 能否提取 Native 二维码 | 未确认；需服务端跟随 `url` 抓一次网关页面 |
| 回调验签算法与成功应答 | 核对服务端入账可靠性 | 未确认；需后端源码或后台文档 |

### 7.3 本次明确未做的事

- 未注册账号、未登录、未调用任何写接口产生订单；
- 未提交 / 伪造 Epay 回调参数去尝试入账（`/api/user/epay/notify` 仅以空请求观察默认应答 `fail`）；
- 未读取、未导出任何商户密钥、令牌或用户数据；
- 未修改仓库源码，未执行 git commit / push。

---

## 8. 证据索引

- 初始 bundle：`artifacts/bundles/`（`index.e033fa2df1.js` 5.20 MB 主入口、`35006.*.js`、`vendor-ui-primitives.*.js`、`vendor-tanstack.*.js`、`lib-react.*.js`）
- 懒加载 chunk：`artifacts/async/`（61 个，清单见 `artifacts/candidate-chunks.txt`，哈希映射 `artifacts/chunk-map.json`）
- 美化副本：`artifacts/beauty/`（`20193.beauty.js` 订阅服务层、`8249.beauty.js` 套餐 + 充值页、`43503.beauty.js` 管理端 / 日志、`44573.beauty.js`、`mod80750.js` 表单提交助手）
- curl 原始响应：`artifacts/curl/resp_*.txt`（含响应头与正文）
- 全量文件清单：`artifacts/MANIFEST.md`
