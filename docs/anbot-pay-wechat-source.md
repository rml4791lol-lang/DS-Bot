# AnPPT 微信支付链路 · 本机源码核查（anbot-pay-wechat-source）

## 0. 元信息与结论速览

| 项 | 内容 |
|---|---|
| 源码根（只读） | `/Users/an/Desktop/Atlas/ppt.an520.xin网站`（Next.js 16.3.1，非业务产物；目录下存在 `.git`，本次未做任何 git 操作） |
| 证据归档（只读副本） | `artifacts/source-anppt/`（相对路径与源码 `src/` 一致，清单见附录 A） |
| 取证日期 | 2026-11-27 |
| 取证方式 | 静态读源码；未注册、未登录、未下单、未产生真实交易；未读取 `.env.local` 的任何值（仅核对键名） |
| 参照文档 | `docs/anbot-pay-contract.md`（relay.an520.fun / New API 合同）、`docs/anbot-pay-ppt-recharge.md`（ppt 线上 bundle 取证） |

**结论速览（每条证据见对应章节）：**

1. **微信是直连微信支付 v3 Native 扫码，不是聚合网关。** 服务端直接 `fetch('https://api.mch.weixin.qq.com/v3/pay/transactions/native')`，商户私钥 RSA-SHA256 签名，下单成功取响应 `code_url`；回调走平台公钥 RSA-SHA256 验签 + APIv3 密钥 AES-256-GCM 解密。（§1）
2. 源码内并存三条收款通道：`wechat`（微信官方 Native）、`epay`（旧易支付聚合，MD5 签名）、`aipay`（支付宝官方 page.pay，RSA2）。前端只暴露 `wechat` / `alipay` 两个选项；服务端把 `alipay` 映射为 `aipay`（若启用）否则回落 `epay`。（§1.4、§2）
3. **入账对象是 AnPPT 站内「星星积分」**（`credit_wallets` + `credit_ledger`），不是 New API 额度、也不是订阅记录；兑换码是独立表 `redemption_codes` / `redemption_records`。（§4）
4. 下单/查单均需用户会话 Cookie；回调是服务端到服务端，无会话。第三方代理在没有用户浏览器会话的情况下不能直接代下单（登录方式、OTP 等见 §3.1 与既有 ppt 取证文档）。（§3.1）
5. 移植到 `pay/`（Node stdlib、零第三方依赖）：微信 v3 的签名、验签、AES-GCM 解密全部可用 `node:crypto` 自实现，源码 `wechat.ts` 本身就是纯 `node:crypto` 参考实现；必须替换的是入账动作（加星星 → 授权 New API 套餐/额度）。（§5）
6. 收款成功后写回 New API 有两条路径：admin 直发订阅（首选）、兑换码（降级/异步补偿）；前置条件与未确认项见 §6。

> 标注约定：源码可直接证实的写「已确认」；源码内未见、需管理员/用户提供的写「未确认，需用户提供」，不把推测写成结论。

---

## 1. 直连微信商户还是聚合网关

### 1.1 判定结论

| 维度 | 结论 | 证据（源码文件:行号） |
|---|---|---|
| 收款方 | **直连微信支付商户**（微信官方 v3 接口），非易支付/聚合网关 | `src/lib/server/payments/wechat.ts:148-151`：`urlPath = '/v3/pay/transactions/native'`，`fetch('https://api.mch.weixin.qq.com' + urlPath)` |
| 下单形态 | **Native 扫码**（`weixin://` 链接，前端渲染二维码）；源码未见 JSAPI `openid` 字段，未见 H5 下单分支 | `wechat.ts:140-147` 请求体仅含 `appid/mchid/description/out_trade_no/notify_url/amount`，无 `payer.openid`；§1.2 出参 `codeUrl` |
| 签名方案 | 商户私钥 `RSA-SHA256`，Authorization 头 `WECHATPAY2-SHA256-RSA2048` | `wechat.ts:90-107` |
| 二维码内容来源 | 微信下单响应体 `code_url`（Native 支付链接），不是服务端拼的跳转页 URL | `wechat.ts:173`：`codeUrl: String(payload.code_url || '')` |
| 回调验签 | 微信平台公钥 `RSA-SHA256` 验签；资源体用 APIv3 密钥 `AES-256-GCM` 解密 | `wechat.ts:239-258`、`wechat.ts:179-191` |
| 第三方 SDK 依赖 | **无**。`package.json` dependencies 中无 `wechatpay-*` / `wxpay` / 支付宝 SDK；支付代码纯 `node:crypto` + 全局 `fetch` | `package.json`（dependencies：`jszip/mammoth/next/nodemailer/pdf-lib/pdfjs-dist/pptxgenjs/qrcode/react/react-dom`）；`wechat.ts:1-9` 仅引 `node:crypto`、`node:fs/promises` |

### 1.2 下单函数签名与关键摘录（可照抄）

文件：`src/lib/server/payments/wechat.ts`

```ts
// 入参（wechat.ts:12-16）
export interface WechatNativeOrderInput {
  outTradeNo: string;
  amountFen: number;          // 金额单位：分
  description?: string;
}

// 出参（wechat.ts:18-27）
export interface WechatNativeOrderResult {
  ok: boolean;
  status?: number;
  message?: string;
  mock?: boolean;
  outTradeNo?: string;
  codeUrl?: string;           // Native 二维码内容（weixin://...）
  prepayId?: string;
  raw?: unknown;
}

// 主函数（wechat.ts:109-112）
export async function createWechatNativeOrder(
  input: WechatNativeOrderInput,
  config: WechatPayConfig,
): Promise<WechatNativeOrderResult>
```

签名串与 Authorization 头（`wechat.ts:97-107`）：

```ts
const timestamp = Math.floor(Date.now() / 1000).toString();
const nonce = nonceStr();
const payload = `${input.method}\n${input.urlPath}\n${timestamp}\n${nonce}\n${input.body}\n`;
const signature = sha256RsaSign(payload, privateKeyPem);
return `WECHATPAY2-SHA256-RSA2048 mchid="${input.config.mchId}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${input.config.serialNo}"`;
```

下单请求体（`wechat.ts:140-147`）：

```ts
const body = JSON.stringify({
  appid: config.appId,
  mchid: config.mchId,
  description,
  out_trade_no: outTradeNo,
  notify_url: config.notifyUrl,
  amount: { total: amountFen, currency: 'CNY' },
});
```

成功取 `code_url`（`wechat.ts:170-176`）：

```ts
return {
  ok: true,
  outTradeNo,
  codeUrl: String(payload.code_url || ''),
  prepayId: String(payload.prepay_id || ''),
  raw: payload,
};
```

### 1.3 配置自检（下单前校验项）

`verifyWechatPaySetup(config)`（`wechat.ts:62-84`）依次校验：`enabled` → mock 直通 → `mchId/appId/serialNo/apiV3Key` 非空 → `notifyUrl` 非空 → 平台公钥可 `createPublicKey` 解析 → 商户私钥可 `createPrivateKey` 解析。任一缺失返回 `{ ok:false, message }`，下单路由把该 message 透传给前端。

### 1.4 并存的另外两条通道（对照，非本次目标）

| provider | 文件 | 形态 | 签名/加密 | 出参 |
|---|---|---|---|---|
| `epay` | `src/lib/server/payments/epay.ts` | 旧易支付聚合网关（`/submit.php` 或 `/mapi.php`） | MD5 签名（`epay.ts:10-16` 一带） | `payurl`（收银台跳转）或 `qrcode` |
| `aipay` | `src/lib/server/payments/aipay.ts` | 支付宝官方网页支付 `page.pay` | RSA2 签名；回调验签；另有 `alipay.trade.query` 主动查询兜底 | `redirectUrl`（页面跳转） |

服务端渠道映射（`src/lib/server/recharge.ts:111`）：

```ts
// AIPAY_ENABLED 打开后支付宝走官方通道，否则回落旧的 epay 聚合支付；
// 用户侧渠道选项保持两个不变，切换只发生在服务端。
const provider: OrderProvider = channel === 'wechat' ? 'wechat' : env.aipay.enabled ? 'aipay' : 'epay';
```

> 注意一个源码内的口径差异：套餐公开接口里 `channels.alipay` 的就绪标志取自 **epay** 配置，而非 aipay（`src/app/api/recharge/plans/route.ts:20-23`）；实际下单回落逻辑以上述 `recharge.ts:111` 为准。

---

## 2. 支付配置项清单（只列键名与用途，不含任何值）

### 2.1 微信支付配置（`src/lib/server/env.ts:127-143`）

| 环境变量键名 | 别名（兼容读取） | 用途 | 加载/约定 |
|---|---|---|---|
| `WECHAT_PAY_ENABLED` | — | 是否开启微信通道 | `env.ts:133`，`trim(...) === 'true'` |
| `WECHAT_PAY_MOCK` | — | 免验签 mock；**生产环境强制关闭** | `env.ts:127-134`：`isProduction` 时即使置 true 也降级为真实验签并告警 |
| `WECHAT_PAY_APP_ID` | `WECHAT_APP_ID` | 微信支付绑定的 AppID（公众号/开放平台应用） | `env.ts:135` |
| `WECHAT_PAY_MCH_ID` | — | 微信支付商户号 | `env.ts:136` |
| `WECHAT_PAY_API_V3_KEY` | — | APIv3 密钥（32 字节），用于回调解密 AES-256-GCM | `env.ts:137` |
| `WECHAT_PAY_SERIAL_NO` | `WECHAT_PAY_MERCHANT_SERIAL` | 商户 API 证书序列号，写入 Authorization `serial_no` | `env.ts:138` |
| `WECHAT_PAY_PRIVATE_KEY` | — | 商户 API 私钥（PEM 文本，或裸 hex >200 字符自动转 PEM） | `env.ts:139`；解析见 `wechat.ts:36-54` |
| `WECHAT_PAY_PRIVATE_KEY_PATH` | — | 商户私钥文件路径（`privateKeyPem` 为空时读文件） | `env.ts:140`；`wechat.ts:50-54` |
| `WECHAT_PAY_PLATFORM_PUBLIC_KEY` | — | 微信支付平台公钥（PEM 文本），用于回调验签 | `env.ts:141`；`wechat.ts:56-60` |
| `WECHAT_PAY_PLATFORM_PUBLIC_KEY_FILE` | `WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH` | 平台公钥文件路径 | `env.ts:142` |
| `WECHAT_PAY_NOTIFY_URL` | — | 回调地址；缺省 `PUBLIC_BASE_URL + /api/recharge/notify/wechat` | `env.ts:143` |

私钥/公钥加载约定（`wechat.ts:36-60`）：

- `normalizePem`：裸 hex（去空白后纯十六进制且长度 >200）先按 hex 解码为 utf8；不含 `BEGIN` 时自动补 `-----BEGIN PRIVATE KEY-----` / `-----END PRIVATE KEY-----` 头尾。
- 私钥：`privateKeyPem` 优先，否则 `privateKeyPath` 读文件；平台公钥：`platformPublicKeyPem` 优先，否则 `platformPublicKeyPath` 读文件。
- 验签用的是**平台公钥**（platform public key）；源码未做平台证书序列号链校验（未确认是否在商户平台侧另配证书模式）。

### 2.2 其他相关配置（对照用）

| 键名 | 用途 | 证据 |
|---|---|---|
| `PUBLIC_BASE_URL`（别名 `ANPPT_PUBLIC_BASE_URL`） | 拼接默认回调/回跳地址的公网基址 | `env.ts:143`、`env.ts:163`、`env.ts:184` |
| `RECHARGE_PLANS` | JSON 覆盖静态套餐（id/价格分/星星数等） | `env.ts`；静态默认见 `src/data/recharge.ts` |
| `RECHARGE_ORDER_TTL_MS` | 订单有效期（默认 2h），过期惰性标记 | `recharge.ts:71,75-84` |
| `ANPPT_V2_DB_PATH` | SQLite 文件路径（默认 `data/anppt-v2.db`） | `env.ts` / `db.ts` |
| `EPAY_*`（`EPAY_ENABLED/EPAY_MOCK/EPAY_GATEWAY/EPAY_PID/EPAY_KEY/EPAY_NOTIFY_URL/EPAY_RETURN_URL/EPAY_DEFAULT_TYPE/EPAY_DEVICE/EPAY_USE_MAPI/EPAY_PAY_TYPES`） | 旧易支付聚合通道 | `env.ts:153-163` 一带；`epay.ts` |
| `AIPAY_*`（`AIPAY_ENABLED/AIPAY_GATEWAY/AIPAY_APP_ID/AIPAY_PRIVATE_PKCS_KEY/AIPAY_ALIPAY_PUBLIC_KEY/AIPAY_NOTIFY_URL/AIPAY_RETURN_URL/AIPAY_TIMEOUT_EXPRESS`） | 支付宝官方通道 | `env.ts:181-184` 一带；`aipay.ts` |

### 2.3 本地环境观测（仅键名，未读值）

对本地 `.env.local` 仅做键名枚举（约束：不打印值）：已设置 `AIPAY_ENABLED / AIPAY_GATEWAY / AIPAY_APP_ID / AIPAY_PUBLIC_KEY / AIPAY_PRIVATE_KEY / AIPAY_PRIVATE_PKCS_KEY / AIPAY_ALIPAY_PUBLIC_KEY / PUBLIC_BASE_URL / AIPAY_NOTIFY_URL`；**未见** `WECHAT_PAY_*` 与 `EPAY_*` 键。

> 该观测只反映本机开发环境；**生产实例是否配置微信商户参数，未确认，需用户提供/在管理员后台核对**。

---

## 3. 回调 `/api/recharge/notify/wechat`

### 3.1 路由与鉴权形态

| 项 | 结论 | 证据 |
|---|---|---|
| 方法/路径 | `POST /api/recharge/notify/wechat` | `src/app/api/recharge/notify/wechat/route.ts:9` |
| 会话/CSRF | **无** Cookie 会话、无 `x-anppt-action` 守卫；真实性完全靠微信平台签名 | `route.ts:7-8` 注释；对比 mutation 守卫 `src/lib/server/http.ts:75-97` |
| 原始报文 | 先 `await request.text()` 取原始 body（验签必须用原文），headers 全量转普通对象 | `route.ts:10-14` |
| 异常兜底 | 未捕获异常回 500 `{ code:'FAIL', message:'internal error' }` | `route.ts:18-21` |

### 3.2 验签流程（`parseWechatPayNotify`，`wechat.ts:213-283`）

| 步骤 | 实现 | 行号 |
|---|---|---|
| 取头 | `wechatpay-timestamp` / `wechatpay-nonce` / `wechatpay-signature`（大小写兼容） | `wechat.ts:208-211, 239-241` |
| 验签消息串 | `` `${timestamp}\n${nonce}\n${body}\n` `` | `wechat.ts:252` |
| 验签算法 | `verify('RSA-SHA256', Buffer.from(message), publicKey, Buffer.from(signature,'base64'))`；公钥由平台公钥 PEM `createPublicKey` | `wechat.ts:243-255` |
| 验签失败 | 返回 `{ ok:false, status:401, message:'微信支付回调验签失败' }` | `wechat.ts:256-258` |
| 报文解析 | `JSON.parse(body)`；失败 400 | `wechat.ts:260-265` |
| 资源解密 | `decryptResource(envelope.resource, apiV3Key)` | `wechat.ts:267-272` |
| 提取字段 | `out_trade_no / transaction_id / trade_state / amount.total / amount.currency` | `wechat.ts:274-282` |

### 3.3 AES-256-GCM 解密（`wechat.ts:179-191`，可照抄）

```ts
function decryptResource(resource: Record<string, unknown>, apiV3Key: string): Record<string, unknown> {
  const key = Buffer.from(String(apiV3Key || ''), 'utf8');
  const nonce = Buffer.from(String(resource?.nonce || ''), 'utf8');
  const associatedData = Buffer.from(String(resource?.associated_data || ''), 'utf8');
  const ciphertext = Buffer.from(String(resource?.ciphertext || ''), 'base64');
  const authTag = ciphertext.subarray(ciphertext.length - 16);
  const data = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(authTag);
  if (associatedData.length) decipher.setAAD(associatedData);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(plain.toString('utf8')) as Record<string, unknown>;
}
```

### 3.4 幂等键、应答格式与重试语义

回调收敛到唯一入账函数 `fulfillOrderPaid`（`recharge.ts:230-280`，事务内执行，详见 §4.3）。应答语义在 `handleWechatNotify`（`recharge.ts:286-319`）：

| 情形 | HTTP 状态 | 应答体 | 微信侧行为 | 证据 |
|---|---|---|---|---|
| 解析/验签失败 | `parsed.status`（401/400/503） | `{ code:'FAIL', message }` | 按微信策略重试 | `recharge.ts:292-294` |
| `tradeState !== 'SUCCESS'` | 200 | `{ code:'SUCCESS', message:'成功' }` | 停止重试（非成功状态直接 ack） | `recharge.ts:295` |
| 入账抛 `ApiError` 且 status < 500（业务不一致：渠道/金额/流水/非 pending） | **200** | `{ code:'FAIL', message }` | 停止重试（避免毒回调反复压来） | `recharge.ts:303-316` |
| 入账抛非 ApiError / 瞬时失败 | **500** | `{ code:'FAIL', message }` | 触发微信重试 | `recharge.ts:305, 316` |
| 入账成功 | 200 | `{ code:'SUCCESS', message:'成功' }` | — | `recharge.ts:284, 318` |

> 幂等键：订单维度以 `out_trade_no` 定位；入账账本幂等键 `recharge-order:<order.id>`（§4.3）。微信 `transaction_id` 落库前截断 64 字符（`recharge.ts:262`）。

### 3.5 订单状态机与落库字段

状态枚举（`recharge.ts:14`、`db.ts:76`）：`pending | paid | expired | cancelled`；provider 枚举：`wechat | epay | aipay | mock`。

`recharge_orders` 表（`db.ts:69-88`）：

| 字段 | 类型/约束 | 含义 |
|---|---|---|
| `id` | TEXT PK | 内部订单号 `order_<12 字节 hex>`（`recharge.ts:30-32`） |
| `out_trade_no` | TEXT NOT NULL UNIQUE | 商户单号，传给微信（`recharge.ts:34-36`） |
| `user_id` | TEXT NOT NULL，外键 `users(id)` | 下单用户 |
| `plan_id` | TEXT NOT NULL | 套餐 id（静态/`RECHARGE_PLANS`） |
| `amount_fen` | INTEGER CHECK >0 | 金额，**单位分** |
| `credits` | INTEGER CHECK >0 | 应入账星星数 |
| `status` | TEXT CHECK 四态 | 订单状态 |
| `provider` | TEXT CHECK 四通道 | 实际收款通道 |
| `code_url` | TEXT 默认 `''` | 微信 Native `code_url` / epay 二维码 |
| `checkout_url` | TEXT 默认 `''` | 聚合/支付宝收银台跳转 URL |
| `transaction_id` | TEXT 默认 `''` | 微信/渠道流水号 |
| `paid_at` | INTEGER NULL | 入账时间戳 |
| `created_at` / `updated_at` | INTEGER | 时间戳 |
| 唯一索引 | `(provider, transaction_id) WHERE transaction_id != ''` | 防同一渠道流水重复入账（`db.ts:87-88`） |

### 3.6 源码内未见、需注意的缺口

| 项 | 状态 | 说明 |
|---|---|---|
| 回调资源体 `appid` / `mchid` 与订单一致性比对 | **未确认（源码未见）** | `fulfillOrderPaid` 只比对 provider、金额、流水号；未比对回调里的 `appid/mchid`（`recharge.ts:237-242`） |
| 微信主动查询兜底（trade.query） | **未实现** | 主动查询仅 `aipay` 有 `queryAipayTrade`（`recharge.ts:188-216`、`aipay.ts:220-264`）；微信订单错过回调后，源码内无服务端主动查单分支 |
| 后台定时清扫过期订单 | **未实现** | 过期为读时惰性标记 `expireIfStale`（`recharge.ts:75-84`）；无 `setInterval`/cron（已全量检索 `lib/server` 与 `app/api/recharge`） |

---

## 4. 订单与入账

### 4.1 下单流程（`createRechargeOrder`，`recharge.ts:96-172`）

| 步骤 | 实现 | 行号 |
|---|---|---|
| 套餐校验 | `findPlan(planId)`，不存在 400 `VALIDATION_ERROR` | `recharge.ts:50-55, 101` |
| 渠道校验 | 仅接受 `wechat` / `alipay` | `recharge.ts:102-103` |
| 限流 | `recharge:${userId}:${clientIp}`，60 分钟 20 次；超限 429 `ORDER_RATE_LIMITED` | `recharge.ts:105-106` |
| 落 pending 订单 | 先 INSERT `pending` 订单，再调通道 | `recharge.ts:113-120` |
| 通道下单 | wechat → `createWechatNativeOrder`；aipay → `buildAipayPagePayUrl`；epay → `createEpayOrder` | `recharge.ts:128-161` |
| 下单失败 | 订单标 `cancelled`，抛对应 `*_ORDER_FAILED`（502，retryable） | `recharge.ts:133-156` |
| 回写 | 写回 `code_url` / `checkout_url` | `recharge.ts:163-168` |

### 4.2 单号与金额单位

| 项 | 规则 | 证据 |
|---|---|---|
| 内部 id | `order_` + `randomBytes(12).hex` | `recharge.ts:30-32` |
| 商户单号 `out_trade_no` | `AN` + 时间戳 36 进制大写 + `randomBytes(6).hex` 大写，截 32 字符 | `recharge.ts:34-36` |
| 金额单位 | 全链路**分**；套餐 `amountFen`，下单 `amount.total = amountFen`；对外展示 `priceYuan = amountFen/100` | `wechat.ts:121,146`；`plans/route.ts:15`；`epay.ts` 提供 `majorAmountToMinor` 做元→分 |
| 商品描述 | 剔除非 BMP（emoji），截 127 字符；默认 `AnPPT 星星充值` | `wechat.ts:30-34` |

### 4.3 入账事务与防重复（`fulfillOrderPaid`，`recharge.ts:230-280`）

```ts
export function fulfillOrderPaid(input: FulfillInput): FulfillResult {
  const db = getDb();
  return withTransaction(db, () => {
    const row = db.prepare('SELECT * FROM recharge_orders WHERE out_trade_no = ?').get(input.outTradeNo);
    if (!row) throw new ApiError('ORDER_NOT_FOUND', '订单不存在', 404, false);
    if (String(row.provider) !== input.provider)
      throw new ApiError('PAYMENT_MISMATCH', '支付渠道与订单不一致', 400, false);
    if (Number(row.amount_fen) !== Number(input.amountFen))
      throw new ApiError('PAYMENT_MISMATCH', '支付金额与订单不一致', 400, false);

    if (String(row.status) === 'paid') {
      const existingTx = String(row.transaction_id || '');
      if (existingTx && existingTx !== input.transactionId)
        throw new ApiError('PAYMENT_MISMATCH', '支付流水与订单不一致', 400, false);
      return { order: rowToPublicOrder(row), duplicate: true };
    }
    if (String(row.status) !== 'pending')
      throw new ApiError('ORDER_NOT_PAYABLE', '订单已关闭，无法入账', 409, false);

    const ts = Date.now();
    const updated = db.prepare(
      `UPDATE recharge_orders
       SET status = 'paid', transaction_id = ?, paid_at = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`,
    ).run(String(input.transactionId || '').slice(0, 64), ts, ts, String(row.id));
    if (updated.changes !== 1) {
      const fresh = db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(String(row.id));
      return { order: rowToPublicOrder(fresh), duplicate: true };
    }

    grantCreditsTx(String(row.user_id), Number(row.credits), {
      reason: `充值 ${Number(row.credits)} 🌟（${String(row.plan_id)}）`,
      idempotencyKey: `recharge-order:${String(row.id)}`,
      bucket: 'purchased',
      eventType: 'payment_grant',
      refType: 'recharge_order',
      refId: String(row.id),
    });

    const fresh = db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(String(row.id));
    return { order: rowToPublicOrder(fresh), duplicate: false };
  });
}
```

防重复层次：

| 层 | 机制 | 证据 |
|---|---|---|
| 渠道/金额比对 | provider 不符、金额不符 → 400 `PAYMENT_MISMATCH` | `recharge.ts:237-242` |
| 已付幂等 | 已 `paid` 且流水一致 → 返回 `duplicate:true`；流水不一致 → 400 | `recharge.ts:244-250` |
| 状态守卫 | 非 `pending`（expired/cancelled）→ 409 `ORDER_NOT_PAYABLE` | `recharge.ts:251-253` |
| 条件 UPDATE | `WHERE id=? AND status='pending'`，`changes !== 1` 视为并发重复，返回 duplicate | `recharge.ts:256-266` |
| 流水唯一索引 | `(provider, transaction_id)` 部分唯一索引 | `db.ts:87-88` |
| 账本幂等键 | `credit_ledger.idempotency_key UNIQUE`，键 `recharge-order:<order.id>` | `db.ts:61`；`recharge.ts:270`；`credits.ts:105-111` |

### 4.4 入账对象：星星积分（不是 New API 额度/订阅）

钱包与账本（`db.ts:48-67`、`credits.ts:105-122`）：

| 表 | 关键字段 | 说明 |
|---|---|---|
| `credit_wallets` | `user_id PK, balance INTEGER CHECK>=0, updated_at` | 每用户一行，`ON CONFLICT DO UPDATE balance = balance + excluded.balance` |
| `credit_ledger` | `id, user_id, delta, balance_after, bucket, reason, idempotency_key UNIQUE, event_type, ref_type, ref_id, created_at` | 流水账；本次充值 `bucket='purchased'`、`event_type='payment_grant'`、`ref_type='recharge_order'` |

`grantCreditsTx`（`credits.ts:105-122`）：先按幂等键查重返回 `duplicate:true`；再钱包 upsert 加余额；再写账本。

兑换码（独立于充值订单）：

| 项 | 结论 | 证据 |
|---|---|---|
| 码格式 | `ANPPT-XXXX-XXXX-XXXX`，字母表 `ABCDEFGHJKMNPQRSTUVWXYZ23456789`（剔除易混字符），3 组 × 4 | `redemption.ts:8-10, 26-36` |
| 存储 | 库内只存 `sha256('redemption:' + 归一化码)`，不存明文 | `redemption.ts:16-24` |
| 兑换事务 | 查重 409 `REDEMPTION_ALREADY_USED`；条件 `uses+1`；写 `redemption_records`；幂等键 `redeem:<codeId>:<userId>`；限流 20/h | `redemption.ts` 兑换段；`db.ts:102-111` |
| 兑换入账 | 同样走 `grantCreditsTx` 加星星，**不加 New API 额度、不写订阅记录** | `redemption.ts:5` 引入 `grantCreditsTx` |

> 站内另有 `hasEverPaid`：任意一笔 `paid` 充值即永久解锁附带会员服务；兑换码不计入「充值一次」（`recharge.ts:42-48`）。

### 4.5 对外接口一览（源码路由）

| 方法 | 路径 | 鉴权 | 请求体 | 响应 `data` | 证据 |
|---|---|---|---|---|---|
| GET | `/api/recharge/plans` | 公开（无会话） | — | `{ plans:[{id,label,amountFen,priceYuan,credits,featured,description}], channels:{wechat, alipay} }` | `plans/route.ts:8-24` |
| POST | `/api/recharge/orders` | 会话 Cookie + `x-anppt-action:1` | `{ planId, channel: 'wechat'\|'alipay' }` | `{ order:{orderNo,planId,amountFen,credits,status,provider,codeUrl,checkoutUrl,createdAt,paidAt,expiresAt}, mock }` | `orders/route.ts`；`recharge.ts:96-172` |
| GET | `/api/recharge/orders?orderNo=` | 会话 Cookie | — | 订单公开视图（含惰性过期） | `orders/route.ts`；`recharge.ts:174-182` |
| POST | `/api/recharge/orders/sync` | 会话 Cookie + CSRF 头 | `{ orderNo }` | `{ order, paid }`；**仅 provider=aipay** 主动查询 | `orders/sync/route.ts`；`recharge.ts:188-216` |
| POST | `/api/recharge/notify/wechat` | 无会话（平台验签） | 微信 v3 通知 JSON 原文 | `{ code:'SUCCESS'\|'FAIL', message }` | `notify/wechat/route.ts`；`recharge.ts:286-319` |
| POST | `/api/recharge/notify/epay` | 无会话（MD5 验签） | 易支付表单参数 | 纯文本 `success` / `fail` | `notify/epay/route.ts`；`recharge.ts:321-347` |
| POST | `/api/recharge/notify/aipay` | 无会话（RSA2 验签） | 支付宝表单参数 | 纯文本 `success` / `fail` | `notify/aipay/route.ts`；`recharge.ts:354-381` |
| POST | `/api/points/redemption/redeem` | 会话 Cookie + CSRF 头 | `{ code }` | 兑换结果（加星星） | `points/redemption/redeem/route.ts` |
| POST | `/api/auth/login` | 公开（取得会话） | `{ account\|email, password }` | `{ user }`，`Set-Cookie` 会话 | `auth/login/route.ts` |
| GET | `/api/auth/session` | 会话 Cookie（可选） | — | `{ authenticated, user }` | `auth/session/route.ts` |

### 4.6 会话与身份（代理能否无会话代下单）

| 项 | 结论 | 证据 |
|---|---|---|
| 会话载体 | Cookie，名 `anppt_v2_session`（env 常量 `sessionCookieName`，`env.ts:214`）；token 形态 `sess_<32 字节 base64url>`；库内只存 `sha256(token)` | `env.ts:214`；`auth.ts:189-199, 227-243` |
| Cookie 属性 | `Path=/; HttpOnly; SameSite=Lax`；`Secure` 按模式；`Max-Age = sessionTtlMs`（默认 30 天），滑动续期 | `auth.ts:284-295, 247-250` |
| 会话校验 | `requireUser`：无会话 401 `UNAUTHORIZED`「请先登录」；命中后 `reconcileUser` 恢复身份 | `auth.ts:256-263` |
| mutation 守卫 | 非 GET/HEAD/OPTIONS 必须带 `x-anppt-action: 1`，否则 403 `CSRF_REJECTED`；带 `Origin` 时比对 host，不符 403 `ORIGIN_REJECTED` | `http.ts:75-97` |
| 无浏览器会话代下单 | **不成立（已确认）**：下单/查单/兑换均走 `requireUser`；第三方代理持有的必须是用户会话 Cookie，不能用匿名调用落自己的账。登录本身是否还要 OTP/验证码，本次未展开（见 `auth_otp_challenges` 表与登录路由，未确认） | `auth.ts:256-263`；各 mutation 路由 `{ mutation: true }` |

---

## 5. 移植清单：搬到 `pay/`（Node stdlib、零第三方依赖）

### 5.1 目标现状（本地代理 `pay/src/`）

- 运行时：Node stdlib；现有导入仅 `node:crypto / node:http / node:zlib / node:fs/promises / node:stream / node:path`（已全量检索 `pay/src/*.mjs` 的 import）。
- 现有模块：`config.mjs`（环境变量）、`newapi.mjs`（relay 客户端）、`orders.mjs`（订单/二维码/轮询）、`gateway-qr.mjs`（epay HTML 抽二维码）、`qr.mjs`（纯 stdlib 二维码 PNG 编码器）、`server.mjs / proxy.mjs / sessions.mjs / store.mjs / util.mjs / errors.mjs / log.mjs`。
- 当前 `newapi.mjs` 下单走 relay Epay（`/api/subscription/epay/pay`），`methods` 固定 `["wxpay"]`，**不含** ppt/aipay 对接代码。

### 5.2 源码 → 代理落点映射

| AnPPT 源文件 / 函数 | 职责 | 代理落点建议 | 保留 / 替换 |
|---|---|---|---|
| `payments/wechat.ts` `createWechatNativeOrder` | v3 Native 下单、签名、取 `code_url` | 新增 `pay/src/wechat.mjs`（或并入 `orders.mjs`） | **保留算法**；配置读取改走 `config.mjs` 环境变量；去掉 Next/类型注解，改 `.mjs` |
| `payments/wechat.ts` `buildAuthorization` / `sha256RsaSign` | RSA-SHA256 签名 | 同上 | 保留，`node:crypto` 原生支持 |
| `payments/wechat.ts` `parseWechatPayNotify` | 回调验签 + 解密 + 字段提取 | `pay/src/wechat.mjs` 导出 `parseNotify` | 保留；ACK 口径对齐 §3.4 |
| `payments/wechat.ts` `decryptResource` | AES-256-GCM 解密 resource | 同上 | 保留，纯 `createDecipheriv('aes-256-gcm')` |
| `payments/wechat.ts` `normalizePem/resolvePrivateKey/resolvePlatformPublicKey` | PEM/文件加载 | 同上；路径读取用 `node:fs/promises` | 保留；路径约定需在 `config.mjs` 显式配置 |
| `recharge.ts` `createRechargeOrder` | 套餐校验、限流、落单、调通道、回写 | `orders.mjs` 现有 `create` 流程对齐 | **替换入账目标**：原写本地 SQLite 订单；代理侧订单存 `store.mjs`；套餐来自 relay plans |
| `recharge.ts` `fulfillOrderPaid` | 事务内渠道/金额/状态校验 + 条件 UPDATE + 入账 | 代理订单服务复刻该状态机 | **替换入账动作**：`grantCreditsTx` → 调 New API 授权接口（§6）；幂等键模式照搬 |
| `credits.ts` `grantCreditsTx` | 钱包 + 账本 + 幂等键 | **不移植**（代理无星星钱包） | 替换为上游发放调用 + 代理本地流水记录 |
| `redemption.ts` | AnPPT 站内兑换码生成/兑换 | **不移植**；若走 relay 兑换码路径，改调 relay admin/兑换接口（§6.2） | 替换 |
| `payments/epay.ts` | 易支付聚合 | 代理现有 `gateway-qr.mjs` 已是 epay HTML 抽码方案 | 仅在需要支付宝/聚合时参考；本次微信 Native 不需要 |
| `payments/aipay.ts` | 支付宝官方 + trade.query | 不移植（本次只做微信） | — |
| `http.ts` 信封/CSRF | `{ok,data}` 信封、`x-anppt-action`、Origin 守卫 | 代理 `util.mjs` 已有自有信封/守卫，按代理现状保留 | 不照搬 Next 路由包装 |
| `auth.ts` 会话 | 站内 Cookie 会话 | 代理 `sessions.mjs` 已有自有会话；对接 relay 用 Bearer | 不照搬 |

### 5.3 必须用 `node:crypto` 自实现的微信 v3 能力（零第三方依赖）

| 能力 | 参考实现（源码位置） | stdlib 接口 |
|---|---|---|
| 商户请求签名 RSA-SHA256（Base64） | `wechat.ts:90-95` `sha256RsaSign` | `createSign('RSA-SHA256')` → `sign(pem, 'base64')` |
| 回调验签 RSA-SHA256 | `wechat.ts:252-255` | `verify('RSA-SHA256', message, publicKey, signatureB64)` |
| 平台公钥 / 商户私钥解析 | `wechat.ts:70-82` | `createPublicKey` / `createPrivateKey` |
| 回调资源 AES-256-GCM 解密 | `wechat.ts:179-191` | `createDecipheriv('aes-256-gcm', key, nonce)` + `setAuthTag` + `setAAD` |
| 随机串/订单号 | `wechat.ts:86-88`；`recharge.ts:30-36` | `randomBytes` |
| 二维码图像生成 | 代理已有 `qr.mjs`（纯 stdlib，版本 1–10 纠错级 M） | `node:zlib` + 自实现 QR |

> 微信 v3 未用到 APIv3 密钥派生其他密钥（如回调解密外的证书下载）；源码也**未实现**平台证书下载/轮换。移植时若商户平台改用平台证书模式，需另补证书校验链（当前用平台公钥直验）。

### 5.4 必须替换/新增的点

1. **入账动作替换**：`grantCreditsTx(userId, credits, …)` → 调用 New API 授权（§6）；代理本地记录一笔发放流水，幂等键沿用 `recharge-order:<代理订单号>` 模式。
2. **订单存储**：AnPPT 用 SQLite `recharge_orders/credit_ledger`；代理用 `store.mjs` 文件存储，需补 `provider/transaction_id` 唯一约束或查重逻辑。
3. **套餐来源**：AnPPT 静态套餐（`src/data/recharge.ts` / `RECHARGE_PLANS`）；代理套餐来自 relay `GET /api/subscription/plans`，金额单位注意 relay 美元 ↔ 微信分的换算。
4. **回调可达性**：微信 v3 `notify_url` 必须是公网 HTTPS 可达地址；代理部署形态（本地 127.0.0.1 + 公网入口）需在部署方案里明确（见既有 `anbot-pay-deployment.md`）。
5. **微信主动查询兜底缺失**：AnPPT 源码微信侧无 trade.query；代理若要求「回调错过也能补上账」，需自行新增 v3 查单 `GET /v3/pay/transactions/out-trade-no/{out_trade_no}?mchid=…`（签名方式同 §1.2），**当前源码无可照抄实现，未确认线上策略**。

---

## 6. 授权 New API 套餐的可行路径

目标：用户在 Anbot 内微信付款成功后，钱变成 **relay（New API）侧的套餐订阅 / 额度**。AnPPT 源码本身只加站内星星，与 relay 无共享库；写回动作必须由代理在支付成功后调用 relay 接口完成。

### 6.1 路径 A：admin 直发订阅（推荐）

| 项 | 内容 | 证据/状态 |
|---|---|---|
| 端点 | `POST /api/subscription/admin/users/{id}/subscriptions`（同路径 GET 为查看） | `anbot-pay-contract.md` §3.2-D；relay bundle `async/8249.beauty.js` 77–79 行 |
| 鉴权 | **管理员** Bearer（代理持有一个 relay 管理员/服务端凭证） | 同上，合同标注「管理员」 |
| 前置条件 | ① 代理持有 relay 管理员凭证；② 能把 Anbot 用户映射到 relay `user id`；③ 知道要发放的 relay 套餐 `plan_id` | 映射关系目前未在代理代码中建立，**未确认** |
| 请求体字段 | **未确认，需用户提供/抓包核实**：合同与 bundle 仅列出端点，未展开 body（`plan_id` / 时长 / 额度等字段名待确认） | 401 未越权调用，合同 §3.2-D |
| 幂等 | 上游是否支持幂等键（如传入业务订单号）**未确认**；代理侧应以自己的订单号做本地幂等，重复回调/重试时先查本地是否已发放 | 参照 AnPPT `fulfillOrderPaid` 条件 UPDATE + 唯一索引模式（§4.3） |
| 失败补偿 | 合同内有管理员手动补单 `POST /api/user/topup/complete { trade_no }`；订阅侧是否有等价补单接口**未确认**。代理侧应保留未决订单状态，失败可重试，人工兜底走管理端 | `anbot-pay-contract.md` §3.2-C |
| 产出 | relay 用户名下一条订阅记录；后续取 `sk-` Key 走 `/api/token/`、`/api/token/{id}/key`（代理 `newapi.mjs:226-244` 已实现） | `newapi.mjs` `provisionModelKey` |

### 6.2 路径 B：兑换码（降级 / 异步补偿）

| 项 | 内容 | 证据/状态 |
|---|---|---|
| 生成兑换码（管理员） | `POST /api/redemption/`，body `{ name, quota, expired_time, count }`（`quota` 美元额度，`expired_time` 秒级时间戳，0=永久） | relay bundle `async/60712.js`（`x(e){return c.FH.post("/api/redemption/",e)}`；表单初值 `{name, quota_dollars:10, expired_time:null, count:1}`） |
| 用户侧兑换 | relay 用户兑换码的**具体端点路径与请求体未确认**：既有合同仅记为 `/api/redemption/...`（401）；bundle 60712 展示的是管理端码列表/生成页，未含用户兑换动作 | `anbot-pay-contract.md` §3.2-D；**需用户提供测试账号后核实** |
| 入账对象 | 兑换码给的是**钱包 quota 额度**，不是订阅记录（合同 §4：「兑换码 → 钱包 quota，独立途径」）；与「买套餐订阅」形态不同 | `anbot-pay-contract.md` §4 表 |
| 适用场景 | ① 路径 A 管理员直发接口不可用/字段未跑通时的降级；② 异步发放：先付款生成码，用户在 relay 侧自行兑换；③ 补偿兜底 | 推断，非源码结论 |
| 幂等/补偿 | 兑换码本身一次性/限次；代理侧仍需记录「订单 → 码」映射，避免重复生成 | AnPPT 兑换码幂等模式可参考 `redemption.ts`；relay 侧兑换幂等未确认 |

### 6.3 对比与推荐

| 维度 | 路径 A：admin 直发订阅 | 路径 B：兑换码 |
|---|---|---|
| 与目标匹配度 | 高（直接落订阅记录，对齐「买套餐」） | 中（落钱包额度，非订阅；套餐时长/重置周期不体现） |
| 凭证要求 | relay 管理员凭证 | 生成码需管理员；用户兑换需用户自己会话 |
| 上线前必须跑通 | 管理员 Bearer、目标 `user id` 映射、body 字段、幂等行为 | 先确认 relay 用户兑换端点与字段 |
| 失败补偿 | 待确认订阅侧补单接口；可人工管理端处理 | 码未使用可重发；已生成未兑换不丢钱 |
| 推荐 | **首选**：代理在微信回调入账事务里调用 A，本地记发放流水；B 作为 A 未跑通前的降级与补偿 | 备选 |

> 两条路径都需要先有一个可登录 relay 的身份：代理登录 `POST /api/user/login {username,password}` 取 Bearer（`newapi.mjs:63-99`）；管理员操作需该账号具备管理员角色。**测试账号、管理员凭证、relay 用户映射方式均未确认，需用户提供。**

---

## 7. 缺失项清单（谁提供 / 放哪 / 怎么验）

| # | 缺失项 | 谁提供 | 放哪（代理配置） | 怎么验 | 状态 |
|---|---|---|---|---|---|
| 1 | 微信支付商户号 `mch_id` | 微信商户平台 / 用户 | `WECHAT_PAY_MCH_ID`（代理 env，对应 `config.mjs` 扩展） | `verifyWechatPaySetup` 类自检：下单前非空校验；首笔 mock 关闭后的真实下单返回 | 未确认，需用户提供 |
| 2 | 绑定 AppID（公众号/开放平台应用） | 用户/商户平台 | `WECHAT_PAY_APP_ID` | 同上；Native 下单 `appid` 入参 | 未确认，需用户提供 |
| 3 | APIv3 密钥（32 字节） | 用户在商户平台设置 | `WECHAT_PAY_API_V3_KEY` | 回调 `decryptResource` 能解出明文即验通；长度 32 | 未确认，需用户提供 |
| 4 | 商户 API 证书序列号 | 商户平台证书管理页 | `WECHAT_PAY_SERIAL_NO` | Authorization `serial_no`；下单签名被微信接受 | 未确认，需用户提供 |
| 5 | 商户 API 私钥（PEM / 路径） | 用户下载证书包后提供 | `WECHAT_PAY_PRIVATE_KEY` 或 `WECHAT_PAY_PRIVATE_KEY_PATH` | `createPrivateKey` 解析成功；签名验签配对自检 | 未确认，需用户提供 |
| 6 | 微信平台公钥（或平台证书） | 商户平台下载 | `WECHAT_PAY_PLATFORM_PUBLIC_KEY` 或 `..._FILE` | `createPublicKey` 解析成功；回调验签通过 | 未确认，需用户提供；当前源码用公钥直验，未做证书链 |
| 7 | 回调公网域名 / `notify_url` | 部署方（代理公网入口） | `WECHAT_PAY_NOTIFY_URL`，缺省 `PUBLIC_BASE_URL + /api/recharge/notify/wechat` | 商户平台后台配置可访问域名；回调能打到代理并验签 200 | 未确认，需部署方案落实 |
| 8 | 生产是否关闭 mock | 部署方核对 env | `WECHAT_PAY_MOCK`；`NODE_ENV=production` 时代码强制关闭 | 源码 `env.ts:129-131`；上线前核对环境 | 未确认 |
| 9 | relay 管理员凭证（Bearer / 账号密码） | 用户提供 | 代理 `NEWAPI_BASE` 之外的管理员凭证配置 | 调 `GET /api/subscription/admin/plans` 类管理端接口不 401/403 | 未确认，需用户提供 |
| 10 | Anbot 用户 ↔ relay `user id` 映射 | 产品方案 + 用户数据 | 代理会话/账户绑定表 | 发放前能解析到目标 relay user id | 未确认 |
| 11 | 路径 A 请求体字段（`plan_id`/时长/额度等） | 抓包核实或用户提供 | — | 用管理员凭证对 relay 发一次测试发放（沙箱/测试套餐）确认 200 与落库 | 未确认 |
| 12 | relay 用户兑换码端点与 body | 抓包核实 | — | 测试账号登录后调用，确认加 quota | 未确认 |
| 13 | relay 测试账号（`nap_` 会话 / `sk-` Key） | 用户提供 | 不入仓库，仅本地测试环境 | 登录 `/api/user/self`、调用受保护端点 | 未确认，需用户提供 |
| 14 | 微信商户平台侧已配置的支付回调域名、Native 支付授权目录/域名 | 商户平台后台核对 | — | 与 #7 一致；下单返回不报错 | 未确认 |

---

## 附录 A：证据文件清单（artifacts/source-anppt/）

证据根：`/Users/an/Library/Application Support/Doubao/Default/.doubao/agent_mode/workspace/.sessions/38456683588547330/agents/s_000ismMbtDf/artifacts/source-anppt/`

| 归档路径 | 源码相对路径 | 行数 | 本文章节 |
|---|---|---|---|
| `lib/server/payments/wechat.ts` | `src/lib/server/payments/wechat.ts` | 284 | §1, §2, §3.2–3.3, §5.3 |
| `lib/server/payments/epay.ts` | `src/lib/server/payments/epay.ts` | 194 | §1.4 |
| `lib/server/payments/aipay.ts` | `src/lib/server/payments/aipay.ts` | 264 | §1.4, §3.6 |
| `lib/server/recharge.ts` | `src/lib/server/recharge.ts` | 381 | §3.4–3.5, §4.1–4.3 |
| `lib/server/credits.ts` | `src/lib/server/credits.ts` | 257 | §4.3–4.4 |
| `lib/server/redemption.ts` | `src/lib/server/redemption.ts` | 163 | §4.4 |
| `lib/server/env.ts` | `src/lib/server/env.ts` | 266 | §2 |
| `lib/server/db.ts` | `src/lib/server/db.ts` | 269 | §3.5, §4.3–4.4 |
| `lib/server/http.ts` | `src/lib/server/http.ts` | 127 | §3.1, §4.6 |
| `lib/server/auth.ts` | `src/lib/server/auth.ts` | 379 | §4.6 |
| `app/api/recharge/orders/route.ts` | `src/app/api/recharge/orders/route.ts` | 24 | §4.5 |
| `app/api/recharge/orders/sync/route.ts` | `src/app/api/recharge/orders/sync/route.ts` | 14 | §4.5 |
| `app/api/recharge/plans/route.ts` | `src/app/api/recharge/plans/route.ts` | 25 | §1.4, §4.5 |
| `app/api/recharge/notify/wechat/route.ts` | `src/app/api/recharge/notify/wechat/route.ts` | 22 | §3.1 |
| `app/api/recharge/notify/epay/route.ts` | `src/app/api/recharge/notify/epay/route.ts` | 38 | §4.5 |
| `app/api/recharge/notify/aipay/route.ts` | `src/app/api/recharge/notify/aipay/route.ts` | 39 | §4.5 |
| `app/api/points/redemption/redeem/route.ts` | `src/app/api/points/redemption/redeem/route.ts` | 12 | §4.5 |
| `app/api/auth/login/route.ts` | `src/app/api/auth/login/route.ts` | 18 | §4.5–4.6 |
| `app/api/auth/session/route.ts` | `src/app/api/auth/session/route.ts` | 14 | §4.5 |
| `data/recharge.ts` | `src/data/recharge.ts` | 160 | §4.1, §5.4 |
| `env.example` | `.env.example` | 208 | §2（键名清单） |

## 附录 B：本次未触碰的边界

- 未读取、未复制 `.env.local` 任何值；文档只出现键名。
- 未注册账号、未调用任何下单/回调/兑换接口，未产生真实交易。
- 未修改 AnPPT 源码；未对两个仓库执行 `git add / commit / push`。
- 线上 `ppt.an520.xin` 生产环境的实际启用通道与配置状态，不在源码静态结论范围内（§2.3、§7）。
