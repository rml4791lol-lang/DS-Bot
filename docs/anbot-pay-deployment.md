# Anbot 应用内微信支付：部署形态、凭证清单与仓库集成点

- 分支：`feat/anbot-pay`（工作树 `/Users/an/Desktop/Atlas/DS-Bot-anbot-pay`）
- 范围：只做部署与凭证盘点、集成点映射；不改源码、不提交、不写入任何真实密钥。
- 平台口径：macOS 桌面端与 Android 走通；iOS 本次不做。支付在 Anbot 内完成，不做外链跳转。
- 上游中转站：自建 New API `https://relay.an520.fun`（v1.0.0-rc.49，站点名「安芯跃动」，OpenAI Base `/v1`）。

## 1. 已实测事实（本次只读核查）

| 项 | 实测结果 | 说明 |
|---|---|---|
| `GET /api/pricing` | `200`，返回 53 个模型 | 公开可读，无需令牌；模型清单可直接由客户端展示 |
| `GET /api/subscription/plans` | `401` `AUTH_UNAUTHORIZED` | 套餐列表需访问令牌，未鉴权不可读 |
| `POST /api/subscription/epay/pay` | `401` `AUTH_UNAUTHORIZED` | 下单路由存在，但未鉴权被拒；具体请求体字段与鉴权方式待对接核对 |
| 仓库内现有支付/epay 集成 | 无 | 全仓检索 `epay` / `subscription` / `nap_` 无业务代码命中；本仓库不含下单、回调、对账逻辑 |

> 以上 401 仅证明「路由存在且需要鉴权」，不等于已确认令牌类型、请求体或回调协议；这些列入第 7 节待确认项，不编造默认值。

## 2. 现有服务端能力边界盘点

### 2.1 三种运行形态

| 形态 | 进程位置与绑定 | 鉴权与会话 | 仓库依据 |
|---|---|---|---|
| Docker 自托管 host（NAS/常开机器） | 单容器 `ds-bot`，`dsh web` + 插件；容器内监听 `3080`，宿主机发布 `13080:3080`；数据在 `docker/data`、`docker/workspace` | 浏览器首开带 `?token=…` 换 30 天签名 Cookie；`DSH_TRUSTED_HOST` 限制可信主机 | `docker-compose.yml:15,17,25,27,29`；`docker/README.md:39-50`；`docker/entrypoint.sh` |
| macOS/Windows/Linux 桌面应用（Electron） | 壳为主进程，引擎为子进程；引擎仅监听 `127.0.0.1` 固定空闲端口；独立 `DSH_HOME`（默认 `~/.ds-bot`），不写用户原有 `~/.dsh` | 窗口内 DSH 会话；主进程持有本机级敏感能力，渲染进程不直接持有上游令牌 | `docs/plans/2026-10-16-desktop-app.md:21,35`；`app/src/main.mjs:318-323,634` |
| 手机 App / 浏览器远程（thin client） | 手机与网页都不跑 Agent；团队、会话、密钥留在电脑 host 上。客户端经端到端加密链路（Noise IK + WebSocket Relay）调 host | 配对设备身份；浏览器端额外受 `BROWSER_ALLOWED` 白名单 default-deny 约束 | `docs/plans/2026-10-24-mobile-app.md:12,27-28,40,88-89`；`docs/plans/2026-11-17-web-remote.md`；`ds-bot/src/host/phone.js:112-116`；`ds-bot/src/shared/browser-endpoints.js:6-30` |

### 2.2 host 已有的服务端/出站能力

| 能力 | 现状 | 仓库依据 |
|---|---|---|
| 内部前端通道 `POST /api/bot` | 浏览器窗口与会话走此通道；请求体 `{endpoint, payload?}`，回包 `{ok, value}` 或 `{ok:false, error}`；手机经 RPC `bot` 复用同一通道 | `ds-bot/src/host/channel.js:1406-1416`；`ds-bot/src/host/remote.js:5,12-13`；`mobile/src/connection.ts:193-205` |
| 对外统一 API 网关 | host 进程内 `node:http`，**默认关闭**，默认仅绑 `127.0.0.1:17830`；独立 Bearer Token、scope、目标范围、元数据审计；绑非回环地址需二次确认；只读 host 不监听 | `ds-bot/src/host/api/index.js:27-37,171-193`；`ds-bot/src/host/api/auth.js:9-10,87-101,175-179,460-473` |
| 出站 HTTP | host 已有向第三方官方源发起 `fetch` 的先例；模型服务商发现经 DSH `llm` 服务代发，问题页临时填入的 key 不落库 | `ds-bot/src/host/deepseek-services.js:168`；`ds-bot/src/host/providers.js:357-381` |
| 服务端凭证保管 | 模型 key 写入 DSH credential store（只写不回读）；`secrets.json` 可选 AES-256-GCM 静止加密，口令走环境变量或口令文件；桌面主进程另用 Electron `safeStorage` 加密文件存于 userData，在 DSH_HOME 之外 | `ds-bot/src/host/providers.js:297-303,327-335`；`ds-bot/src/host/secrets-crypto.js:10-14,74-92,130-146`；`app/src/chatgpt-store.mjs:10-44`；`docs/plans/2026-11-22-chatgpt-sign-in.md:12-15` |
| 桌面主进程 ↔ 子进程隔离样板 | ChatGPT 登录由主进程持有 access/refresh/ID token；环回中继绑 `127.0.0.1` 随机端口，按 Host + 32 字节每次启动随机 bearer 校验；只允许 `GET /v1/models`、`POST /v1/responses`；令牌不下发渲染层 | `app/src/chatgpt-relay.mjs:126-199`；`app/src/main.mjs:318-323,634`；`docs/plans/2026-11-22-chatgpt-sign-in.md:24-30`；`ds-bot/src/host/chatgpt.js:9-25,28-30` |
| Relay Server（链接中转） | 只转发加密帧，不可读明文；承担配对信令、密文中转、可选静态网页与 FCM 转发；不含业务下单能力 | `link/README.md`；`link/server/`（`gateway.ts,server.ts,web.ts,push.ts`）；`docs/plans/2026-11-17-web-remote.md` |

### 2.3 边界结论

- Agent、会话、模型 key、团队数据只存在于用户自己的 host（桌面应用引擎或 Docker host）；手机/网页是受控瘦客户端，**不持有 host 凭证**。
- host 自身默认不暴露公网：Docker 形态靠局域网 Cookie + 可信主机列表；桌面引擎绑回环；远程访问全走端到端加密链路。
- 现有仓库**没有**任何服务端支付代理、商户签名、异步回调接收或订单对账模块；外部 API 网关只做 host 能力的受控暴露，不是业务后端。
- 因此支付服务端不能落在「客户端直连」形态；需要一个有公网可达地址、能接收异步回调、保管商户密钥的服务端组件。

## 3. 支付服务端落点判断

**判断：支付代理应作为独立服务端组件部署在 New API 主机旁（同机 sidecar 或同内网反代之后），由它对接 epay/微信与 New API 订阅接口；Anbot host 只做代理的客户端，macOS 桌面端与 Android 都经 host（或经代理公开 HTTPS 端点）发起下单与状态查询。**

理由（基于第 2 节边界）：

1. **回调必须有公网可达的服务端地址。** epay 异步通知（notify）只能打到常驻服务；桌面 host 与手机都无公网入口，host 关机/睡眠时链路即断（`docs/plans/2026-10-24-mobile-app.md:99`），不能作为回调接收方。
2. **商户密钥与服务端令牌不能进客户端。** 现有凭证边界（`providers.js:278` 只回 `configured/writable`；`providers.js:357-381` 临时 key 不落库；`chatgpt-sign-in.md:28-30` 令牌不下渲染层）要求签名与令牌留在服务端。
3. **host 可以做出站调用**（`deepseek-services.js:168`），但 host 不保证常开、无公网回调入口；把支付账本与回调验签放在 host 进程内，Android 远程链路与 Docker/桌面不一致，对账与掉单兜底不可靠。
4. New API 与代理同机/同内网，可复用现有域名、TLS 证书与反代，回调路径最短；代理再以服务端身份带令牌调 `relay.an520.fun` 的订阅与下单接口。

## 4. 三种候选方案对比

| 维度 | 方案 A：relay.an520.fun 主机旁挂支付代理（推荐） | 方案 B：独立新主机部署支付代理 | 方案 C：客户端直连 New API，不建代理 |
|---|---|---|---|
| 不跳转（应用内完成付款） | 代理聚合下单，应用内展示支付凭证（扫码/应用内视图），不开外部浏览器跳转；具体支付形态见第 7 节待确认 | 同 A | 表面可在应用内调下单接口；但 epay 多为跳转/收银台形态，应用内闭环受限；需逐通道验证 |
| 支付回调可达 | 代理与 New API 同机/同内网，挂在现有反代后，公网 HTTPS notify_url 直达；验签在代理内完成 | 需新主机公网 IP、独立子域、TLS 证书与反代，回调可达但链路更长 | **不可达**：客户端（手机/桌面）无公网地址，无法接收 epay 异步通知；只能前端轮询，掉单无法服务端兜底 |
| 密钥不下发客户端 | 商户号、商户密钥、nap_ 令牌、sk- 全部留在代理环境变量或 0600 密钥文件；客户端只拿订单状态与支付凭证 | 同 A | **不满足**：签名所需商户密钥或服务端令牌必须进入客户端存储；本机钥匙串只是本机保护，仍可被提取，且随包分发 |
| macOS + Android 可用 | 两端经 host 通道或代理公开 HTTPS 端点下单；Android 原生拉起支付的能力取决于通道选型（见待确认项） | 同 A | 网络可达；但平台对应用内直连支付/ WebView 收银台限制多，移动端兼容性风险高 |
| 运维成本 | 新增一个常驻服务；复用 relay 主机现有反代、证书与进程管理，成本中等 | 最高：新主机、新域名/子域、证书、进程管理、备份与监控；代理到 New API 走公网，需额外鉴权 | 表面最低；实际安全审计、对账与掉单补救成本最高，且违反密钥边界 |
| 与仓库现有机制契合度 | 代理为独立部署单元；host 侧按 `chatgpt.js`/`providers.js` 模式加薄客户端模块 | 同 A，网络配置更复杂 | 与现有凭证隔离、白名单、审计模式全部冲突 |

### 推荐方案

**方案 A：在 `relay.an520.fun` 所在主机旁挂一个 Anbot 支付代理服务。**

前提条件（全部满足才成立）：

1. 能拿到该主机的运维入口（SSH/控制台）与现有进程管理方式，可新增常驻服务与反向代理路由。
2. 该主机允许新增一个服务端口（或反代子路径/子域），并已有可复用的 TLS 证书。
3. New API 侧允许服务端以测试账号令牌调用套餐查询与 epay 下单接口，且返回可用于对账的订单/额度数据。
4. epay 渠道的异步通知地址可解析到该代理，并支持服务端验签。

**方案 A 何时不可行（退回方案 B）：** 拿不到 relay 主机 SSH/进程管理；主机不允许再挂服务或开放端口；现有反代/证书无法复用；或 New API 所在主机与代理之间网络不通。出现任一情况，改用独立新主机，并自行承担域名、证书与公网链路成本。

**方案 C 的否决条件：** 只要坚持「商户密钥/服务端令牌不出服务端」「异步回调必须可靠送达」，方案 C 即不可行，不进入实施。

## 5. 凭证与权限清单

> 敏感级别：**高** = 资金或账号控制权，泄露可直接造成损失；**中** = 可用于枚举/测试，需隔离保管。所有项一律不进客户端安装包、不进 git、不写入日志明文；仓库内只保留占位与引用名。

| # | 凭证/权限项 | 用途 | 敏感级别 | 存放位置规则 |
|---|---|---|---|---|
| 1 | New API 管理员后台访问：后台地址、管理员账号密码（或已登录会话） | 开通/核对 epay 渠道、查看套餐与订单、核对配额到账 | 高 | 仅部署人本人密码管理器；不进仓库、不进代理配置文件明文提交、不进日志；后台会话不落客户端 |
| 2 | epay/微信商户参数：商户号（pid）、商户密钥（API key）、支付通道类型（扫码 / H5 / JSAPI / 其他，以实际渠道为准）、支付网关入口 URL、订单有效期与货币设置 | 代理服务端签名下单、验签回调、对账 | 高（商户密钥等同资金权限） | 代理服务环境变量或 0600 密钥文件（参照 `secrets-crypto.js:130-146` 的口令文件模式）；禁止写入客户端包、git、前端代码；服务端日志只记订单号，不记密钥与签名串 |
| 3 | 回调/通知地址：epay 异步 notify_url；如需同步回跳则配 return 地址 | 接收支付结果异步通知，驱动订单状态与额度到账 | 中-高（地址本身不保密，但必须防伪造回调） | 写入代理/反代配置；回调必须做签名校验与时间戳/幂等校验；地址变更走部署流程，不硬编码进客户端 |
| 4 | 回调域名与 TLS 证书：代理对外子域/子路径、DNS 解析、证书链与私钥 | 提供公网 HTTPS 回调与客户端安全访问 | 中-高（私钥） | 证书私钥 0600 存放于反代/代理主机；证书轮换记录在运维文档；客户端只持有公开域名 |
| 5 | 普通测试账号 `nap_` 访问令牌（access token） | 服务端调用 `GET /api/subscription/plans`、`POST /api/subscription/epay/pay` 等需鉴权的用户侧接口（当前实测均 401） | 高 | 仅代理服务端环境变量/密钥文件；不下发 host 客户端与 App；测试账号与生产账号分离，测试令牌可单独吊销 |
| 6 | 测试 `sk-` Key | 支付后在测试环境验证模型调用与额度扣减 | 中-高 | 仅测试环境配置；不与生产 sk- 混用；不写入演示截图、日志与文档 |
| 7 | Android 签名与分发渠道：签名 keystore（仓库当前缺 `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS`）、分发渠道（GitHub Releases 或自定义 HTTPS 镜像） | 出包签名、应用内更新校验与分发 | 高 | CI secret 或部署人本机安全存储；不进仓库、不进客户端包；现状见 `docs/plans/2026-10-24-mobile-app.md:98` |
| 8 | 服务器 SSH 与进程管理：relay 主机地址/账号/密钥、进程管理方式（systemd / Docker Compose / pm2 等）、现有反代（Caddy/Nginx）配置位置、日志目录 | 部署代理、配置路由与证书、排查回调与订单问题 | 高（运维入口） | 部署人本机 SSH agent / 密钥链；不写进仓库文档与代码；文档中只记录「由部署人持有」 |

### 禁止事项（对应现有仓库安全规则）

- 不把任何令牌、密钥、证书私钥提交进 git；`docker-compose.yml` 头部注释明确要求填入真实 key 后不得提交（`docker-compose.yml:1-5`）。
- 不在日志、审计记录、错误回包里输出密钥；现有审计只记元数据、不记正文与令牌（`ds-bot/src/host/api/auth.js:731-754`）。
- 不向客户端回显已存凭证；现有 providers 视图只返回 `configured/writable`（`ds-bot/src/host/providers.js:278`）。
- 不复制、不内置第三方产品 Logo/密钥到自有界面；接入外部商户时按仓库许可规则在 `NOTICE` 登记。

## 6. 仓库集成点映射

### 6.1 落点总表

| 环节 | 现有机制与位置（复用） | 本次新增落点（建议，非实施） | 客户端能拿到 | 客户端不能拿到 |
|---|---|---|---|---|
| 账号登录/绑定 | ChatGPT 登录样板：host 模块经 IPC 调桌面主进程，主进程持有上游会话；`DS_BOT_APP=1` 门控，非桌面端返回 `unsupported`。`ds-bot/src/host/chatgpt.js:9-25,28-30,68-85`；`app/src/main.mjs:318-323,634` | 新增 host 模块（建议 `ds-bot/src/host/pay.js`），结构对齐 `chatgpt.js`：状态查询、下单、取消、登出/解绑；能力门控按桌面/远程分别降级。账号体系若复用 New API，登录态换取在代理侧完成，host 只持代理下发的短期会话凭证 | 订阅状态、账号标识（脱敏展示）、过期时间；参照 chatgpt status 不含令牌与内部账号 ID（`2026-11-22-chatgpt-sign-in.md:113-114`） | 上游令牌、商户会话、代理内部配置 |
| 凭证保管 | DSH credential store 只写不回读：`providers.js:297-303,327-335`；key 引用命名 `providers.js:58`；secrets 静止加密 `secrets-crypto.js:74-92,130-146`；桌面主进程 safeStorage `app/src/chatgpt-store.mjs:10-44` | host 侧若需持代理访问令牌，走 credential store 或加密 secrets；代理侧商户密钥/nap_/sk- 只在代理服务端环境变量或 0600 文件 | 仅「已配置/可写」状态位 | 任何明文 key、商户密钥、令牌、证书私钥 |
| HTTP 代理 | host 出站 fetch 先例 `deepseek-services.js:168`；外部网关骨架 `api/index.js:27-37`（node:http + Bearer + 审计，默认回环关闭）；手机/网页经加密链路调 host `remote.js:5,12-13` | 代理 ↔ New API 由代理服务端发起；host ↔ 代理为出站 HTTPS；不在 host 内接收公网回调。回调验签、订单表、幂等与重试在代理侧实现（仓库现有 `api-tokens.json`/`api-audit.jsonl` 的 0600 与元数据审计模式可参照，`auth.js:16-18,731-754`） | 订单号、套餐标识、支付凭证（二维码/凭证串）、订单状态 | 代理到 New API 的请求头、签名、上游响应原文 |
| 客户端调用（桌面/网页） | `POST /api/bot`，体 `{endpoint, payload?}`，回包 `{ok, value}` / `{ok:false, error}`；`channel.js:1406-1416`；端点 switch 现有 chatgpt 系列 `channel.js:489-498` | 在 `channel.js` 新增支付相关端点（如套餐查询、下单、状态查询，命名待实施时定）；只读端点加入 `READS` 集合（`channel.js:251-252` 同款）；错误回包沿用固定安全文案，不带上游诊断 | 经授权的套餐/订单/状态数据 | 服务端令牌、内部错误细节 |
| 客户端调用（Android） | RPC `bot` 通道：`mobile/src/connection.ts:193-205`；host 侧设备鉴权 default-deny `phone.js:112-116`；浏览器白名单 `shared/browser-endpoints.js:6-30` | 手机端经同一 RPC 调新端点；是否纳入浏览器白名单需逐端点审查，未审查即拒绝；高危/支付确认操作按现有手机解锁流程处理（`2026-10-24-mobile-app.md:64-66`） | 同桌面端授权范围内的数据 | 同桌面端；浏览器端受白名单进一步裁剪 |
| 入口位置（桌面/网页前端） | 设置对话框导航组与页面注册表：`ds-bot/src/client/settings.js:47-88,103`；设置壳 slot 注入：`ds-bot/src/client/settings-shell.js:447-457`；现有服务商页 `providers-page.js`、ChatGPT 设置页 `chatgpt-settings.js` 可作页面样板 | **不改 `ds-bot/src/client/sidebar.js`**（发布线正在改该文件）。替代入口：在 `settings.js` 的 `NAV_GROUPS` 新增一个设置分组/页面（或挂到现有 Models/Usage 组旁），新增页面组件（建议 `ds-bot/src/client/pay-page.js`），图标加入 `PAGE_ICONS`；也可走独立面板路由，参照 settings-shell 的 slot 注册方式 | 设置内可见的支付入口与页面 | 侧栏不新增硬编码入口，避免与发布线冲突 |
| 入口位置（Android） | 设置页行列表 `mobile/src/screens/Settings.tsx:144-153`；导航注册 `mobile/src/nav/ShellB.tsx:264-276`；页面样板 `mobile/src/screens/settings-pages.tsx`（Providers 行 136-203） | 新增 `mobile/src/screens/Pay.tsx`，在 `Settings.tsx` 加一行 `Row`，在 `ShellB.tsx` 注册 `SettingsStack.Screen`；调用方式复用 `callBot` | 同 host 授权返回的数据 | 同 host 边界 |

### 6.2 新增文件清单（建议，本次不落地）

| 侧 | 建议文件 | 职责 |
|---|---|---|
| 支付代理（独立部署单元，不进本仓库客户端包） | 代理服务程序与配置模板（代码仓库待定） | 下单、回调验签、订单状态、对账、调用 New API；保管商户密钥与令牌 |
| ds-bot host | `ds-bot/src/host/pay.js`（新） | 代理客户端：状态/下单/状态查询；能力门控；凭证读写走现有 service |
| ds-bot host | `ds-bot/src/host/channel.js`（改 switch 与 `READS`） | 暴露 `/api/bot` 支付端点；不新增公网路由 |
| 桌面前端 | `ds-bot/src/client/pay-page.js`（新）+ `settings.js` 注册 | 设置页内支付面板；不碰 `sidebar.js` |
| Android | `mobile/src/screens/Pay.tsx`（新）+ `ShellB.tsx` / `Settings.tsx` 注册 | 应用内支付页；经 RPC 调 host |
| 文档/配置 | 代理侧环境变量示例（不含真实值）、部署与回调说明 | 与本仓库源码分离存放 |

### 6.3 复用的既有机制

- 会话通道：`POST /api/bot` 与 RPC `bot`，双端同一套端点语义（`channel.js:1406-1416`、`remote.js:12-13`、`connection.ts:193-205`）。
- 凭证隔离：credential store 只写不回读、视图只回状态位（`providers.js:278,297-303`）。
- 安全存储：桌面 safeStorage（`chatgpt-store.mjs`）、secrets 加密静止（`secrets-crypto.js`）。
- 审计与限流：外部网关的元数据审计、Bearer 校验、查询串禁带令牌、Origin/Host 防护（`auth.js:460-493,731-754`）可作为代理侧安全设计参照。
- 权限降级：远程设备 default-deny、浏览器白名单（`phone.js:112-116`、`browser-endpoints.js:6-30`）。

## 7. 风险与待确认项

| # | 事项 | 现状/风险 | 需要谁提供或确认 |
|---|---|---|---|
| 1 | 服务器信息缺失 | 目前只知道「部署在服务器上」；无 SSH 地址、主机名、操作系统、进程管理（systemd/Docker/pm2）、现有反代与日志路径，方案 A 无法落地 | 用户提供 relay 主机运维入口与进程管理方式（凭证见清单 #8） |
| 2 | 支付通道形态未定 | 「应用内完成、不跳转」对应的具体渠道未明：微信扫码（桌面/Android 展示二维码）、H5 收银台、JSAPI、小程序或原生 SDK；Android 拉起微信支付需原生 SDK 与商户资质，macOS 桌面通常只能扫码 | 用户确认渠道清单与各端支持形态；商户侧确认开通能力 |
| 3 | New API 下单协议未核对 | `plans`、`epay/pay` 当前 401；请求体字段、令牌权限范围、套餐与额度映射、订单号与回调字段均未核对；`/api/pricing` 公开的 53 个模型不等于可售套餐 | 提供测试账号 `nap_` 令牌（清单 #5）后联调；管理员后台核对套餐与 epay 配置（清单 #1） |
| 4 | 回调可达性 | 代理必须有公网 HTTPS 地址；若 relay 主机在内网或被安全组限制，notify 无法送达 | 确认主机公网入口、域名解析、反代路由与证书（清单 #3、#4） |
| 5 | 对账与掉单兜底 | 仓库无支付账本；需代理侧持久化订单、幂等键、回调重试与主动查单；前端轮询只作补充 | 实施时设计订单表与状态机；保留服务端对账为准的规则 |
| 6 | Android 出包条件 | 仓库当前缺 Android 签名三个 secret，本版不含 APK（`2026-10-24-mobile-app.md:98`）；支付页随 App 出包才可达 | 补齐签名凭据与分发渠道（清单 #7） |
| 7 | 浏览器/远程端权限边界 | 新增支付端点若未列入 `BROWSER_ALLOWED`，网页端 default-deny；支付确认类操作是否允许浏览器端发起需单独评审 | 实施时按端点逐个审定白名单与解锁要求 |
| 8 | 合规与商务 | 商户资质、经营类目、退款流程、发票与用户协议；New API 套餐定价与代理订单的映射关系 | 用户与商户侧确认；文档不替业务定价 |
| 9 | iOS 范围 | 本次不做 iOS；代码与支付流程不按 iOS 原生支付约束设计，后续加入时需重新评估 | 后续版本决策 |
| 10 | 网络与上游可用性 | 代理依赖 `relay.an520.fun` 持续可用；上游接口变更或限流会影响下单与查单 | 联调时确认 SLA、超时与降级文案 |

## 8. 本次核查范围

- 只读阅读：`docker/`、`docker-compose.yml`、`docker-compose.dev.yml`、`docs/plans/2026-10-16-desktop-app.md`、`2026-10-24-mobile-api.md`、`2026-10-24-mobile-app.md`、`2026-11-17-web-remote.md`、`2026-11-21-external-api.md`、`2026-11-22-chatgpt-sign-in.md`；`ds-bot/src/host/chatgpt.js`、`providers.js`、`secrets-crypto.js`、`remote.js`、`phone.js`、`channel.js`、`api/index.js`、`api/auth.js`；`app/src/main.mjs`、`chatgpt-relay.mjs`、`chatgpt-store.mjs`；`mobile/src/connection.ts`、`screens/Settings.tsx`、`nav/ShellB.tsx`；`link/README.md`、`link/server/` 目录。
- 联网只读探测：`https://relay.an520.fun/api/pricing`（200，53 模型）、`/api/subscription/plans`（401）、`/api/subscription/epay/pay`（401，POST 空体）。
- 未做：源码修改、配置写入、git 提交/推送、任何真实密钥录入。
