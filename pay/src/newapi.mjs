// New API upstream client and field mapping.
//
// Upstream: https://relay.an520.fun (New API v1.0.0-rc.49). All calls
// originate here; the client only ever holds a `sess_…` proxy session.
//
// Field mapping notes (contract section 1.2; upstream real response shape
// is partly unverified — see docs/anbot-pay-api.md section 4):
//
// Plans (`GET /api/subscription/plans`, `data` is an array):
//   upstream `id`              -> `id`
//   upstream `title`           -> `title`
//   upstream `subtitle`        -> `subtitle`
//   upstream `price_amount`    -> `price` (USD, converted to CNY)
//   upstream `duration_unit`    -> `duration.unit`
//   upstream `duration_value`   -> `duration.value`
//   upstream `total_amount`     -> `quotaTotal`
//   upstream `quota_reset_period` -> `quotaReset`
//   upstream `allow_balance_pay`-> `allowBalancePay`
//   `methods` is fixed to ["wxpay"] until epay methods are confirmed.
// Plans missing `id`, `title` or `price_amount` are skipped with a
// `plan-shape` log event.

import { fetchUpstream } from "./util.mjs";
import { ProxyError, ERR } from "./errors.mjs";

const DEFAULT_RATE = 7.3;

export class NewApiClient {
  constructor(config, log) {
    this.config = config;
    this.log = log;
    this._rate = null;
  }

  async _request(path, { method = "GET", token, body, timeoutMs } = {}) {
    const headers = { accept: "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";

    const res = await fetchUpstream(`${this.config.newapiBase}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs: timeoutMs || this.config.upstreamTimeoutMs,
    });

    if (res.status === 401 || res.status === 403) {
      throw new ProxyError("SESSION_UPSTREAM_EXPIRED", "Session expired, sign in again", 401);
    }
    if (res.status < 200 || res.status >= 300) {
      this.log.record("upstream-error", { path, upstreamStatus: res.status });
      throw ERR.UPSTREAM_ERROR();
    }
    return res.json ?? {};
  }

  _isSuccess(json) {
    return json && (json.success === true || json.message === "success");
  }

  // --- Account -----------------------------------------------------------

  async login(username, password) {
    let json;
    try {
      json = await this._request("/api/user/login", {
        method: "POST",
        body: { username, password },
      });
    } catch (err) {
      if (err instanceof ProxyError && err.code === "SESSION_UPSTREAM_EXPIRED") {
        throw ERR.LOGIN_FAILED();
      }
      throw err;
    }

    if (!this._isSuccess(json)) throw ERR.LOGIN_FAILED();

    const data = json.data ?? {};
    const candidates = [
      ["data.token", data?.token],
      ["data.access_token", data?.access_token],
      ["data-string", typeof data === "string" ? data : null],
    ];

    for (const [shape, value] of candidates) {
      this.log.record("login-shape", { shape });
      if (typeof value === "string" && value.length > 0) {
        const profile = data.user ?? data;
        return {
          upstreamToken: value,
          userId: Number(profile.id ?? 0),
          username: profile.username ?? username,
          displayName: profile.display_name ?? profile.displayName ?? username,
        };
      }
    }
    throw ERR.LOGIN_TOKEN_UNRECOGNIZED();
  }

  async register(username, password) {
    const json = await this._request("/api/user/register", {
      method: "POST",
      body: { username, password },
    });
    if (!this._isSuccess(json)) throw ERR.BAD_REQUEST(json.message || "Registration failed");
    return { registered: true };
  }

  async profile(token) {
    const json = await this._request("/api/user/self", { token });
    const data = json.data ?? json ?? {};
    const rate = await this._exchangeRate();
    const quota = Number(data.quota ?? data.balance ?? 0);
    const balance = Number((quota / 500000) * rate);
    return {
      id: Number(data.id ?? 0),
      username: data.username ?? "",
      displayName: data.display_name ?? data.displayName ?? data.username ?? "",
      balance: Math.round(balance * 100) / 100,
      currency: "CNY",
      group: data.group ?? data.upgrade_group ?? "",
      role: Number(data.role ?? 0),
      rawQuota: quota,
    };
  }

  // The public pricing page has to show the same single model as /v1/models.
  // New API still knows about every channel it routes; only this surface is narrowed.
  async pricing() {
    const json = await this._request("/api/pricing", {});
    const data = Array.isArray(json.data)
      ? json.data.filter((entry) => entry.model_name === "deepseek-v4.1-flash")
      : [];
    return { ...json, data };
  }

  async subscriptionSelf(token) {
    const json = await this._request("/api/subscription/self", { token });
    const data = json.data ?? {};
    const records = [...(data.subscriptions ?? []), ...(data.all_subscriptions ?? [])];
    const seen = new Set();
    return records
      .map((wrapper) => wrapper?.subscription ?? wrapper ?? {})
      .filter((rec) => {
        const id = Number(rec.id ?? 0);
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map((rec) => ({
        id: Number(rec.id ?? 0),
        planId: Number(rec.plan_id ?? rec.planId ?? 0),
        planTitle: rec.title ?? rec.plan_title ?? rec.planTitle ?? "",
        amountTotal: Number(rec.amount_total ?? rec.amountTotal ?? 0),
        amountUsed: Number(rec.amount_used ?? rec.amountUsed ?? 0),
        status: rec.status ?? "",
        endTime: rec.end_time ?? rec.endTime ?? null,
        nextResetTime: rec.next_reset_time ?? rec.nextResetTime ?? null,
        createdAt: rec.created_at ?? rec.createdAt ?? null,
      }));
  }

  async paymentInfo(token) {
    let json;
    try {
      json = await this._request("/api/user/topup/info", { token });
    } catch {
      // Payment channel info is optional; degrade to an empty catalog.
      return { epay: { enabled: false, methods: [] }, other: [] };
    }
    const data = json.data ?? json ?? {};
    const methods = (data.pay_methods ?? [])
      .filter((m) => m && m.type && m.type !== "waffo")
      .map((m) => ({
        type: m.type,
        name: m.name ?? m.type,
        minTopup: Number(m.min_topup ?? m.minTopup ?? 0),
      }));
    const epayEnabled = Boolean(data.enable_online_topup ?? methods.length > 0);
    const other = [];
    if (data.enable_stripe_topup) other.push({ type: "stripe", enabled: true });
    return { epay: { enabled: epayEnabled, methods }, other };
  }

  async _exchangeRate() {
    if (this._rate !== null) return this._rate;
    try {
      const res = await fetchUpstream(`${this.config.newapiBase}/api/status`, {
        timeoutMs: this.config.upstreamTimeoutMs,
      });
      const data = res.json?.data ?? res.json ?? {};
      this._rate = Number(data.usd_exchange_rate ?? data.price ?? DEFAULT_RATE);
    } catch {
      this._rate = DEFAULT_RATE;
    }
    if (!Number.isFinite(this._rate) || this._rate <= 0) this._rate = DEFAULT_RATE;
    return this._rate;
  }

  // --- Plans --------------------------------------------------------------

  async plans(token) {
    const json = await this._request("/api/subscription/plans", { token });
    const list = Array.isArray(json.data) ? json.data : Array.isArray(json) ? json : [];
    const rate = await this._exchangeRate();
    const out = [];
    for (const wrapper of list) {
      const raw = wrapper?.plan ?? wrapper ?? {};
      if (raw.id === undefined || raw.title === undefined || raw.price_amount === undefined) {
        this.log.record("plan-shape", { planId: raw.id });
        continue;
      }
      const priceUsd = Number(raw.price_amount);
      out.push({
        id: Number(raw.id),
        title: String(raw.title),
        subtitle: raw.subtitle ? String(raw.subtitle) : "",
        price: Math.round(priceUsd * rate * 100) / 100,
        currency: "CNY",
        duration: {
          unit: raw.duration_unit ?? "month",
          value: Number(raw.duration_value ?? 1),
        },
        quotaTotal: Number(raw.total_amount ?? 0),
        quotaReset: raw.quota_reset_period ?? "never",
        allowBalancePay: Boolean(raw.allow_balance_pay),
        methods: ["wxpay"],
      });
    }
    return out;
  }

  // --- Ordering -----------------------------------------------------------

  async epayPay(token, planId, method) {
    const json = await this._request("/api/subscription/epay/pay", {
      method: "POST",
      token,
      body: { plan_id: planId, payment_method: method },
    });
    if (!this._isSuccess(json)) {
      this.log.record("order-pay-rejected", { planId });
      throw ERR.UPSTREAM_ERROR();
    }
    const data = json.data ?? {};
    return {
      url: json.url ?? data.url ?? null,
      fields: data && typeof data === "object" ? data : {},
    };
  }

  // --- Server-side entitlement grant (admin) -----------------------------

  // Path A: admin issues a subscription directly to the relay user. The body
  // field names are unverified (docs/anbot-pay-wechat-source.md §6.1, item 11);
  // keep the mapping here and adjust after a real sandbox call.
  async adminGrantSubscription(adminToken, userId, planId, orderId) {
    const body = { plan_id: planId, order_id: orderId };
    const res = await fetchUpstream(
      `${this.config.newapiBase}/api/subscription/admin/users/${encodeURIComponent(userId)}/subscriptions`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        timeoutMs: this.config.upstreamTimeoutMs,
      }
    );
    if (res.status < 200 || res.status >= 300) {
      this.log.record("grant-admin", { upstreamStatus: res.status });
      return { ok: false, status: res.status };
    }
    return { ok: true, status: res.status, data: res.json ?? {} };
  }

  // Path B (fallback): admin generates a one-time redemption code granting
  // wallet quota. User-side redeem endpoint is unverified (source doc §6.2);
  // the generated code is stored on the order for the compensation flow.
  async adminCreateRedemption(adminToken, { name, quota, expiredTime = 0, count = 1 }) {
    const body = { name, quota, expired_time: expiredTime, count };
    const res = await fetchUpstream(`${this.config.newapiBase}/api/redemption/`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      timeoutMs: this.config.upstreamTimeoutMs,
    });
    if (res.status < 200 || res.status >= 300) {
      this.log.record("grant-redemption", { upstreamStatus: res.status });
      return { ok: false, status: res.status, code: "" };
    }
    const data = res.json?.data ?? res.json ?? {};
    const code = String(data.code ?? data.redemption_code ?? data.key ?? "");
    return { ok: true, status: res.status, code };
  }

  // --- Model gateway key --------------------------------------------------

  // Creates (or reuses) a named upstream token and returns its `sk-` key.
  async provisionModelKey(token, userId) {
    const name = `anbot-${userId}`;
    const created = await this._request("/api/token/", {
      method: "POST",
      token,
      body: {
        name,
        unlimited_quota: true,
        model_limits_enabled: true,
        model_limits: "deepseek-v4.1-flash",
      },
    });
    const record = created.data ?? created ?? {};
    let tokenId = record.id ?? record.token_id;
    if (tokenId === undefined) {
      // New API's create response does not include the new id. Find it from the
      // user's own token list by the name we just wrote, newest first.
      const listed = await this._request("/api/token/?p=1&page_size=100", { token });
      const items = listed?.data?.items ?? listed?.items ?? [];
      const match = items
        .filter((item) => item && item.name === name)
        .sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0))[0];
      tokenId = match?.id;
    }
    if (tokenId === undefined) throw ERR.UPSTREAM_ERROR();

    const keyRes = await this._request(`/api/token/${tokenId}/key`, {
      method: "POST",
      token,
    });
    const keyData = keyRes.data ?? keyRes ?? {};
    const key = keyData.key ?? keyData.sk ?? keyData.token;
    // New API returns the 48-character key itself (without the `sk-` alias).
    if (typeof key !== "string" || key === "") throw ERR.UPSTREAM_ERROR();
    return { key, tokenId: Number(tokenId) };
  }
}
