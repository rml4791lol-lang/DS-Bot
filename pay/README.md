# Anbot Pay Proxy

Standalone payment and model gateway proxy for Anbot. It sits in front of the
New API instance (`https://relay.an520.fun`, v1.0.0-rc.49) and exposes a
small authenticated API to desktop / web / Android clients.

**Boundary.** Clients hold only an opaque `sess_…` session token. The upstream
access token, `sk-` model key, Epay merchant parameters and gateway signature
stay on the server. The proxy does **not** receive Epay async callbacks;
New API's own notify endpoint handles bookkeeping. See
[`../docs/anbot-pay-api.md`](../docs/anbot-pay-api.md) for the frozen contract
and [`../docs/anbot-pay-contract.md`](../docs/anbot-pay-contract.md) for the
upstream evidence.

- Node ≥ 20, **zero third-party dependencies** (Node stdlib only).
- Single process; TLS is terminated by the reverse proxy in front.

## Layout

```
pay/
  src/index.mjs        entry: config, store, services, listen
  src/config.mjs       environment parsing
  src/server.mjs       HTTP router and envelope
  src/sessions.mjs     sess_ issuance, verification, revocation
  src/newapi.mjs       upstream client + all field mapping
  src/orders.mjs       order state machine, idempotency, reconciliation
  src/gateway-qr.mjs   QR extraction from the gateway page
  src/qr.mjs           pure-JS QR encoder -> PNG data URL
  src/proxy.mjs        model gateway: sess_ -> sk-, SSE passthrough
  src/wechat.mjs       WeChat Pay v3 Native: signing, notify verify, GCM decrypt, query
  src/grant.mjs        server-side entitlement grant (admin subscription / redemption code)
  src/store.mjs        atomic 0600 JSON persistence
  src/log.mjs          redacted structured logs
  test/                node --test suite with mock upstream, gateway and WeChat
```

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `NEWAPI_BASE` | yes | — | New API base, no trailing slash. |
| `PUBLIC_BASE` | yes | — | Public HTTPS root of this proxy. |
| `SESSION_SECRET` | yes | — | ≥ 32 bytes random; signs sessions and encrypts the cached `sk-` at rest. |
| `STORE_DIR` | yes | — | Directory for `sessions.json`, `keys.json`, `orders/`; files 0600, dir 0700. |
| `HOST` | no | `127.0.0.1` | Bind address. Containers use `0.0.0.0`. |
| `PORT` | no | `8090` | Listen port. |
| `UPSTREAM_TIMEOUT_MS` | no | `15000` | Upstream request timeout. |
| `ORDER_TTL_MS` | no | `900000` | Order lifetime (15 minutes). |
| `SESSION_TTL_MS` | no | `604800000` | Proxy session lifetime (7 days). |
| `GATEWAY_FETCH_MAX_BYTES` | no | `262144` | Gateway page body cap (epay provider). |
| `RECONCILE_THROTTLE_MS` | no | `5000` | Minimum gap between two upstream reconciliation runs for the same order from `GET`; forced `POST /check` bypasses it. |
| `PAY_PROVIDER` | no | `wechat_native` | `wechat_native` (direct WeChat Pay v3 Native) or `epay` (legacy aggregator). |
| `NEWAPI_ADMIN_TOKEN` | conditional | — | relay admin Bearer for server-side grant; never sent to clients. |
| `GRANT_PATH` | no | `admin` | `admin` issues a subscription directly; `redemption` generates a fallback code. |
| `GRANT_RETRY_MAX` | no | `5` | Automatic grant retry cap (notify, poller, reconcile) before automatic retries stop. |
| `GRANT_MANUAL_RETRY_MAX` | no | `10` | Hard cap on manual `grant-retry` calls; independent of `GRANT_RETRY_MAX`, so the operator can still retry after the automatic budget is spent. |
| `GRANT_REDEMPTION_QUOTA` | no | `0` | USD quota per fallback redemption code. |
| `ORDER_QUERY_INTERVAL_MS` | no | `60000` | Active WeChat query fallback interval; `0` disables the poller. |

### WeChat Pay v3 variables (`PAY_PROVIDER=wechat_native`)

| Variable | Description |
|---|---|
| `WECHAT_PAY_ENABLED` | `true` enables the WeChat provider; defaults to `true` when `PAY_PROVIDER=wechat_native`. |
| `WECHAT_PAY_APP_ID` | Bound AppID (official account / open platform app). Alias `WECHAT_APP_ID`. |
| `WECHAT_PAY_MCH_ID` | Merchant ID. |
| `WECHAT_PAY_API_V3_KEY` | 32-byte APIv3 key; decrypts notify resources (AES-256-GCM). |
| `WECHAT_PAY_SERIAL_NO` | Merchant API certificate serial number. Alias `WECHAT_PAY_MERCHANT_SERIAL`. |
| `WECHAT_PAY_PRIVATE_KEY` | Merchant private key PEM text (or bare hex); preferred over the path. |
| `WECHAT_PAY_PRIVATE_KEY_PATH` | Path to the merchant private key file (0600). |
| `WECHAT_PAY_PLATFORM_PUBLIC_KEY` | WeChat platform public key PEM for notify signature verification. |
| `WECHAT_PAY_PLATFORM_PUBLIC_KEY_FILE` | Path to the platform public key file. Alias `WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH`. |
| `WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH` | Path to the platform public key file; alias of `..._FILE`. |
| `WECHAT_PAY_NOTIFY_URL` | Notify callback URL; defaults to `PUBLIC_BASE + /v1/notify/wechat`. |
| `WECHAT_PAY_BASE_URL` | WeChat Pay API root; defaults to `https://api.mch.weixin.qq.com`. |
| `WECHAT_PAY_MOCK` | Test-only bypass of signature verification; forced off under `NODE_ENV=production`. |

Key material stays in memory or in 0600 files. It is never bundled into the
image, written to the order store, logged, or returned to a client.

Generate a secret:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

## Run locally

```sh
cd pay
cp .env.example .env   # fill in real values
npm test               # node --test test/*.test.mjs
node src/index.mjs
```

## Run with Docker (compose)

From the repository root, alongside the existing `docker-compose.yml`:

```sh
SESSION_SECRET=… NEWAPI_BASE=https://relay.an520.fun PUBLIC_BASE=https://pay.example.com \
  docker compose -f docker-compose.pay.yml up -d --build
```

The service binds `127.0.0.1:8090`; put it behind TLS termination. Data lives
in `./pay/data` (mapped to `/data`).

## Reverse proxy (Caddy)

```caddy
pay.example.com {
    reverse_proxy 127.0.0.1:8090
}
```

The proxy issues no redirects and expects the upstream `Host` to be handled by
Caddy; do not strip the path prefix unless you also rewrite upstream routes.

## systemd

`/etc/anbot-pay/pay.env` (mode 0600, owned by the service user):

```ini
NEWAPI_BASE=https://relay.an520.fun
PUBLIC_BASE=https://pay.example.com
SESSION_SECRET=…
STORE_DIR=/var/lib/anbot-pay
HOST=127.0.0.1
PORT=8090
```

Unit `/etc/systemd/system/anbot-pay.service`:

```ini
[Unit]
Description=Anbot pay proxy
After=network.target

[Service]
Type=simple
EnvironmentFile=/etc/anbot-pay/pay.env
WorkingDirectory=/opt/anbot-pay
ExecStart=/usr/bin/node src/index.mjs
Restart=on-failure
User=anbot-pay
Group=anbot-pay
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/anbot-pay
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

## WeChat merchant setup

1. In the WeChat merchant platform, set the Native pay callback / notify URL to
   `PUBLIC_BASE/v1/notify/wechat` (override with `WECHAT_PAY_NOTIFY_URL`). It
   must be a public HTTPS address reachable from `api.mch.weixin.qq.com`.
2. Fill the `WECHAT_PAY_*` variables: AppID, mchid, APIv3 key, certificate
   serial number, merchant private key (PEM text or 0600 file path), and the
   platform public key for verify.
3. First smoke test: place one small real order. A `qr` order with a
   `weixin://` payload means the Native order succeeded; watch the notify land
   on `/v1/notify/wechat` and the order move to `paid`.

### Certificate and key rotation

- The merchant private key and platform public key are read at startup and kept
  in memory; rotate by replacing the env value or the 0600 file and restarting
  the service. Update `WECHAT_PAY_SERIAL_NO` when the merchant certificate
  changes.
- This build verifies notifications with the platform public key directly; it
  does not download or chain platform certificates. If the merchant platform
  switches to certificate mode, add the certificate chain check in `src/wechat.mjs`.

## Entitlement grant and compensation

After a confirmed payment the proxy grants the relay entitlement server-side:

- `GRANT_PATH=admin` (default): `POST /api/subscription/admin/users/{id}/subscriptions`
  with `NEWAPI_ADMIN_TOKEN`.
- `GRANT_PATH=redemption`: admin generates a one-time redemption code, stored on
  the order as `redemptionCode` for the fallback flow.

Order grant states: `pending` → `granted`, or `failed`. A paid order whose
grant failed stays `paid_pending_grant` (the client shows "paid, provisioning")
and can be retried with `POST /v1/orders/{id}/grant-retry`.

Retry counters are split:

- Automatic entries (notify, poller, on-demand reconcile) increment
  `autoGrantAttempts`, capped by `GRANT_RETRY_MAX`. When the cap is reached
  automatic retries stop; the order remains `paid_pending_grant`.
- Manual `grant-retry` increments `manualGrantAttempts` under its own hard cap
  `GRANT_MANUAL_RETRY_MAX`. The automatic budget cannot exhaust the manual
  one; only after the manual cap is reached does the endpoint return
  `GRANT_RETRY_EXHAUSTED`. Finish the entitlement from the relay admin console
  in that case.

A transaction already settled on another order marks the second order
`conflicted`; only a SHA-256 hash of the transaction is stored, never the
plain transaction id. The admin token never leaves the server and is never
logged or returned to a client.

## Provider switch

- `PAY_PROVIDER=wechat_native` (default): direct WeChat v3 Native; QR from the
  `code_url`, notify callback, active query fallback.
- `PAY_PROVIDER=epay`: legacy aggregator gateway; the proxy submits the epay
  form, extracts a QR from the gateway page, and reconciles against
  `GET /api/subscription/self`. Epay async notify is handled by New API itself.

## Logs, secrets and backup

- Logs are JSON lines on stdout. They carry only `orderId`, `planId`, status
  transitions and upstream HTTP status codes. Tokens, passwords, signatures,
  form fields and QR payloads are never logged; the field whitelist in
  `src/log.mjs` drops anything else.
- `STORE_DIR/sessions.json` and `STORE_DIR/keys.json` are written atomically and
  tightened to **0600**; the directory is **0700**. The cached `sk-` in
  `keys.json` is AES-256-GCM encrypted with a key derived from
  `SESSION_SECRET`; it is decrypted into memory only for forwarding.
- Epay `page` form fields are persisted on the order record so a pending order
  stays submittable after a restart; they are cleared as soon as the order
  reaches a terminal state (`paid`, `expired`, `cancelled`, `failed`,
  `conflicted`).
- Backup the whole `STORE_DIR`. `keys.json` is useless without
  `SESSION_SECRET`; store the secret in the password manager / secret
  manager, not in the backup bundle.
- Rotating `SESSION_SECRET` invalidates all sessions and unrecovers the cached
  model keys (they are reprovisioned on the next model call).

## HTTP API

All bodies use `{ "ok": true, "value": … }` or
`{ "ok": false, "error": { "code", "message" } }`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/session` | — | Sign in; returns `sess_…`, expiry, user. |
| DELETE | `/v1/session` | Bearer | Revoke the local session. |
| GET | `/v1/me` | Bearer | Profile, balance, active subscriptions, payment catalog. |
| GET | `/v1/plans` | Bearer | Mapped plan list. |
| POST | `/v1/orders` | Bearer | Create / reuse an order (`{ planId, method: "wxpay" }`). |
| GET | `/v1/orders/{id}` | Bearer | Order status, provider, grant state, QR or page handle. |
| POST | `/v1/orders/{id}/cancel` | Bearer | Cancel locally. |
| POST | `/v1/orders/{id}/check` | Bearer | Reconcile; WeChat provider also runs the active query fallback. |
| POST | `/v1/orders/{id}/grant-retry` | Bearer | Retry a failed entitlement grant on a `paid_pending_grant` order. |
| POST | `/v1/notify/wechat` | Platform signature | WeChat v3 callback; answers `{ code: SUCCESS\|FAIL, message }`. |
| GET | `/v1/models` | Bearer | Model list, forwarded with the server-side `sk-`. |
| POST | `/v1/chat/completions` | Bearer | SSE passthrough, chunks unchanged. |
| POST | `/v1/responses` | Bearer | Responses passthrough. |

## Gateway mode: `qr` vs `page` (联调判定)

The gateway page shape is **not confirmed** before a real test order
(contract section 4, item 4). The proxy supports both and never assumes one:

1. With a test account, place one real test order via `POST /v1/orders`.
2. Read the response `mode`:
   - `mode: "qr"` with `qr.image` + `qr.payload` — the gateway exposes a
     static Native code (literal `weixin://…`, same-origin image, or inline
     data URL). Desktop and Android render the QR.
   - `mode: "page"` — no code could be extracted; the client submits
     `page.url` + `page.fields` inside an in-app WebView/modal, no external
     browser.
3. Record which shape the production gateway returns. If every test order
   comes back `page`, the client should default to the embedded WebView flow;
   if `qr`, default to the QR flow. Re-check after any Epay provider change.

The extraction order is fixed in `src/gateway-qr.mjs`: literal `weixin://`
payload (unescaping `\/` and `\u0026`) → same-origin `<img>` /
`background-image` download (≤ 128 KB) → inline `data:image/…;base64`.

## Unverified upstream items

Items listed in `../docs/anbot-pay-api.md` section 4 (login token field name,
real plan field names, epay response fields, gateway page shape, subscription
record timestamps, self-service token creation, enabled pay methods) are
handled defensively in `src/newapi.mjs`. If a real account shows a different
shape, update the mapping there and the contract doc — do not change clients.

## Tests

```sh
# from the pay/ directory:
npm test
# or from the repository root:
node --test pay/test/*.test.mjs
```

On Node 22 the runner treats a bare directory positional as an entry module
(`MODULE_NOT_FOUND`); pass an explicit glob instead. The suite starts a mock
New API, a mock epay gateway and a mock WeChat v3 endpoint on ephemeral ports,
and covers login shapes, plan mapping, qr/page order creation, paid
reconciliation, expiry, cancel, idempotent reuse, already-paid rejection,
model proxying with SSE passthrough, QR encoding, gateway extraction, WeChat
sign/verify/GCM decrypt, amount and appid/mchid mismatch rejection (including
empty values), idempotent notify, cross-order transaction conflict, query
fallback, throttled GET reconciliation, automatic/manual grant retry
separation, redemption fallback, persisted page fields and log redaction.
