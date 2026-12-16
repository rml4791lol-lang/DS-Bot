// Order lifecycle: creation across providers, payment confirmation, grant
// lifecycle, idempotency and state machine.
//
// State machine:
//   pending -> paid_pending_grant -> paid
//           -> failed | expired | cancelled | conflicted
//
// Providers: `wechat_native` (direct WeChat Pay v3 Native, default) and
// `epay` (legacy aggregator gateway). Epay async notify is handled by New API
// itself; this proxy reconciles against GET /api/subscription/self. WeChat
// notify arrives at POST /v1/notify/wechat; an active query fallback covers
// missed callbacks.

import { randomBase64Url, sha256Hex, fetchUpstream } from "./util.mjs";
import { ERR } from "./errors.mjs";
import { extractGatewayQr } from "./gateway-qr.mjs";
import { encodeQrDataUrl } from "./qr.mjs";

const ORDER_ID_PREFIX = "ord_";
const TERMINAL_STATUSES = ["paid", "expired", "cancelled", "failed", "conflicted"];

export class OrderService {
  constructor(store, config, log, newapi, wechat, grant) {
    this.store = store;
    this.config = config;
    this.log = log;
    this.newapi = newapi;
    this.wechat = wechat;
    this.grant = grant;
  }

  _isExpired(order) {
    return order.status === "pending" && Date.parse(order.expiresAt) <= Date.now();
  }

  // Form fields live only until the order reaches a terminal state; then they
  // are cleared from the persisted record.
  _clearTerminalSecrets(order) {
    if (TERMINAL_STATUSES.includes(order.status)) order.pageFields = null;
  }

  _publicView(order, { includePageFields = false } = {}) {
    const value = {
      orderId: order.orderId,
      status: order.status,
      provider: order.provider,
      amount: order.amount,
      currency: order.currency,
      expiresAt: order.expiresAt,
      mode: order.mode,
      grantStatus: order.grantStatus ?? null,
    };
    if (order.paidAt) value.paidAt = order.paidAt;
    if (order.subscription) value.subscription = order.subscription;
    if (order.transactionId) value.transactionId = order.transactionId;
    if (order.redemptionCode) value.redemptionCode = order.redemptionCode;
    if (order.qr) value.qr = order.qr;
    if (order.page) {
      value.page = {
        url: order.page.url,
        method: order.page.method,
        fields: includePageFields ? order.pageFields ?? {} : undefined,
      };
      if (!includePageFields) delete value.page.fields;
    }
    return value;
  }

  async _findActive(sessionId, planId) {
    const ids = await this.store.listOrderIds();
    for (const name of ids) {
      const order = await this.store.readOrder(name);
      if (!order || order.sessionId !== sessionId || order.planId !== planId) continue;
      if (["paid", "paid_pending_grant"].includes(order.status)) return order;
      if (order.status === "pending") return order;
    }
    return null;
  }

  async create(session, planId, method) {
    if (!Number.isInteger(planId) || planId <= 0) throw ERR.ORDER_INVALID("planId is required");
    if (method !== "wxpay") throw ERR.ORDER_INVALID("unsupported payment method");

    const existing = await this._findActive(session.id, planId);
    if (existing) {
      if (["paid", "paid_pending_grant"].includes(existing.status)) throw ERR.ORDER_ALREADY_PAID();
      const age = Date.now() - Date.parse(existing.createdAt);
      if (age <= this.config.orderReuseWindowMs) {
        this.log.record("order-reuse", { orderId: existing.orderId, planId });
        const view = this._publicView(existing, { includePageFields: true });
        view.reused = true;
        return view;
      }
    }

    const plans = await this.newapi.plans(session.upstreamToken).catch(() => []);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw ERR.ORDER_INVALID("plan not found");

    const provider = this.config.payProvider;
    const amountYuan = plan.price ?? 0;
    const amountFen = Math.round(amountYuan * 100);
    const now = new Date();
    const orderId = ORDER_ID_PREFIX + randomBase64Url(16);

    const order = {
      orderId,
      sessionId: session.id,
      userId: session.userId,
      planId,
      method,
      provider,
      amount: amountYuan,
      amountFen,
      currency: "CNY",
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.config.orderTtlMs).toISOString(),
      status: "pending",
      mode: null,
      qr: null,
      page: null,
      pageFields: null,
      transactionId: null,
      grantStatus: "pending",
      grantError: null,
      autoGrantAttempts: 0,
      manualGrantAttempts: 0,
      redemptionCode: null,
      conflict: null,
      lastReconciledAt: null,
      upstreamUrl: null,
      gatewayFinalUrl: null,
      fieldsHash: null,
      subscription: null,
      subscriptionId: null,
    };

    if (provider === "wechat_native") {
      await this._createWechatOrder(order, plan);
    } else {
      await this._createEpayOrder(order, session.upstreamToken);
    }

    await this.store.writeOrder(order);
    this.log.record("order-create", { orderId, planId, provider, mode: order.mode });
    return this._publicView(order, { includePageFields: true });
  }

  async _createWechatOrder(order, plan) {
    const setup = await this.wechat.setupStatus();
    if (!setup.ok) throw ERR.WECHAT_CONFIG(setup.message);

    const result = await this.wechat.createNativeOrder({
      outTradeNo: order.orderId,
      amountFen: order.amountFen,
      description: plan.title,
    });
    if (!result.ok) throw ERR.UPSTREAM_ERROR();

    const encoded = encodeQrDataUrl(result.codeUrl);
    order.mode = "qr";
    order.qr = { image: encoded.dataUrl, payload: result.codeUrl };
  }

  async _createEpayOrder(order, upstreamToken) {
    const pay = await this.newapi.epayPay(upstreamToken, order.planId, order.method);
    if (!pay.url) {
      this.log.record("order-pay-rejected", { planId: order.planId });
      throw ERR.UPSTREAM_ERROR();
    }

    let gatewayHtml = "";
    let gatewayFinalUrl = pay.url;
    try {
      const formBody = new URLSearchParams(pay.fields).toString();
      const gatewayRes = await fetchUpstream(pay.url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: formBody,
        timeoutMs: this.config.upstreamTimeoutMs,
        maxBytes: this.config.gatewayFetchMaxBytes,
      });
      gatewayHtml = gatewayRes.text;
      gatewayFinalUrl = gatewayRes.finalUrl || pay.url;
    } catch {
      this.log.record("gateway-fetch", { planId: order.planId, reason: "unreachable" });
    }

    const qr = await extractGatewayQr(gatewayHtml, gatewayFinalUrl);
    if (qr.kind === "literal" && qr.payload) {
      const encoded = encodeQrDataUrl(qr.payload);
      order.mode = "qr";
      order.qr = { image: encoded.dataUrl, payload: qr.payload };
    } else if (qr.image) {
      order.mode = "qr";
      order.qr = { image: qr.image, payload: qr.payload };
    } else {
      order.mode = "page";
    }
    order.upstreamUrl = pay.url;
    order.gatewayFinalUrl = gatewayFinalUrl;
    order.page = { url: pay.url, method: "POST" };
    order.pageFields = pay.fields ?? {};
    order.fieldsHash = sha256Hex(JSON.stringify(pay.fields ?? {}));
  }

  async _loadForSession(orderId, session) {
    const order = await this.store.readOrder(orderId);
    if (!order || order.sessionId !== session.id) throw ERR.ORDER_NOT_FOUND();
    return order;
  }

  // Cross-order idempotency: the same (provider, transaction_id) can only
  // settle one order. A second order holding that transaction is marked
  // `conflicted`; only a hash of the transaction is persisted.
  async _guardTransactionConflict(order, payment) {
    if (!payment.transactionId) return;
    const other = await this.store.findByTransaction(payment.provider, payment.transactionId);
    if (other && other.orderId !== order.orderId) {
      order.status = "conflicted";
      order.conflict = {
        otherOrderId: other.orderId,
        transactionIdHash: sha256Hex(payment.transactionId),
      };
      this._clearTerminalSecrets(order);
      await this.store.writeOrder(order);
      this.log.record("order-conflict", {
        orderId: order.orderId,
        otherOrderId: other.orderId,
      });
      throw ERR.PAYMENT_MISMATCH("payment transaction already settled another order");
    }
  }

  // Confirm a paid order and run the automatic entitlement grant. Shared by
  // the WeChat notify handler, the active query fallback and reconciliation.
  // `payment` carries { provider, transactionId, amountFen, appid, mchid }.
  async confirmPaid(order, payment) {
    if (this._isExpired(order)) throw ERR.ORDER_NOT_PAYABLE("order has expired");
    if (order.status === "paid") {
      if (order.transactionId && order.transactionId !== payment.transactionId) {
        throw ERR.PAYMENT_MISMATCH("payment transaction does not match the order");
      }
      return { order, duplicate: true };
    }
    if (order.status === "paid_pending_grant") {
      if (order.transactionId && order.transactionId !== payment.transactionId) {
        throw ERR.PAYMENT_MISMATCH("payment transaction does not match the order");
      }
    } else if (order.status !== "pending") {
      throw ERR.ORDER_NOT_PAYABLE();
    }

    if (order.provider !== payment.provider) {
      throw ERR.PAYMENT_MISMATCH("payment provider does not match the order");
    }
    if (Number(order.amountFen) !== Number(payment.amountFen)) {
      throw ERR.PAYMENT_MISMATCH("payment amount does not match the order");
    }

    await this._guardTransactionConflict(order, payment);

    order.transactionId = payment.transactionId;
    order.paidAt = order.paidAt || new Date().toISOString();

    const grantResult = await this.grant.grantAutomatic(order);
    if (grantResult.granted) {
      order.status = "paid";
    } else {
      order.status = "paid_pending_grant";
    }
    this._clearTerminalSecrets(order);
    await this.store.writeOrder(order);
    this.log.record("order-state", { orderId: order.orderId, status: order.status });
    return { order, duplicate: false };
  }

  // WeChat notify entry point. Returns { ack: "SUCCESS"|"FAIL", httpStatus, order }.
  async fulfillWechatNotify(event) {
    const order = await this.store.readOrder(event.outTradeNo);
    if (!order) return { ack: "FAIL", httpStatus: 200, reason: "order not found" };

    // appid / mchid must be present and match; an empty value is a mismatch.
    if (event.appid !== this.config.wechat.appId) {
      return { ack: "FAIL", httpStatus: 200, reason: "appid mismatch" };
    }
    if (event.mchid !== this.config.wechat.mchId) {
      return { ack: "FAIL", httpStatus: 200, reason: "mchid mismatch" };
    }

    if (event.tradeState !== "SUCCESS") {
      // Non-success states are acknowledged so WeChat stops retrying.
      return { ack: "SUCCESS", httpStatus: 200, order };
    }

    try {
      const { order: updated } = await this.confirmPaid(order, {
        provider: "wechat_native",
        transactionId: event.transactionId,
        amountFen: event.amountFen,
        appid: event.appid,
        mchid: event.mchid,
      });
      return { ack: "SUCCESS", httpStatus: 200, order: updated };
    } catch (err) {
      if (ProxyErrorMismatch(err)) {
        return { ack: "FAIL", httpStatus: 200, reason: err.message };
      }
      // Transient failure: 500 so WeChat retries.
      this.log.record("notify-grant-error", { orderId: order.orderId, reason: err.code || "internal" });
      return { ack: "FAIL", httpStatus: 500, reason: "temporary failure" };
    }
  }

  // Shared reconciliation. `throttled` limits upstream calls to one per order
  // within `RECONCILE_THROTTLE_MS`; the forced `/check` path passes false.
  async _reconcile(order, session, { throttled = false } = {}) {
    if (order.status !== "pending") return;
    if (this._isExpired(order)) {
      order.status = "expired";
      this._clearTerminalSecrets(order);
      await this.store.writeOrder(order);
      this.log.record("order-state", { orderId: order.orderId, status: "expired" });
      return;
    }
    if (throttled && order.lastReconciledAt) {
      const age = Date.now() - Date.parse(order.lastReconciledAt);
      if (age < this.config.reconcileThrottleMs) return;
    }
    order.lastReconciledAt = new Date().toISOString();

    if (order.provider === "wechat_native") {
      const result = await this.wechat.queryTransaction(order.orderId);
      if (result.ok && result.event?.tradeState === "SUCCESS") {
        try {
          await this.confirmPaid(order, {
            provider: "wechat_native",
            transactionId: result.event.transactionId,
            amountFen: result.event.amountFen,
            appid: result.event.appid,
            mchid: result.event.mchid,
          });
        } catch (err) {
          this.log.record("reconcile-grant-error", { orderId: order.orderId, reason: err.code || "internal" });
        }
      }
      await this.store.writeOrder(order);
      return;
    }

    // Epay: reconcile against subscription records.
    const records = await this.newapi.subscriptionSelf(session.upstreamToken);
    const since = Date.parse(order.createdAt) - 60_000;
    const match = records.find((rec) => {
      if (rec.planId !== order.planId) return false;
      if (rec.endTime && Date.parse(rec.endTime) <= Date.now()) return false;
      if (rec.createdAt && Date.parse(rec.createdAt) < since) return false;
      return true;
    });
    if (match) {
      order.status = "paid";
      order.paidAt = new Date().toISOString();
      order.subscriptionId = match.id;
      order.subscription = match;
      order.grantStatus = "granted";
      this._clearTerminalSecrets(order);
      this.log.record("order-state", { orderId: order.orderId, status: "paid" });
    } else {
      this.log.record("order-check", { orderId: order.orderId, status: order.status });
    }
    await this.store.writeOrder(order);
  }

  // Active query fallback for WeChat orders that missed the notify.
  async pollPendingWechat() {
    if (!this.config.wechat.enabled || this.config.payProvider !== "wechat_native") return;
    const ids = await this.store.listOrderIds();
    for (const id of ids) {
      const order = await this.store.readOrder(id);
      if (!order || order.provider !== "wechat_native" || order.status !== "pending") continue;
      if (this._isExpired(order)) continue;
      const result = await this.wechat.queryTransaction(order.orderId);
      if (!result.ok || result.event?.tradeState !== "SUCCESS") continue;
      try {
        await this.confirmPaid(order, {
          provider: "wechat_native",
          transactionId: result.event.transactionId,
          amountFen: result.event.amountFen,
          appid: result.event.appid,
          mchid: result.event.mchid,
        });
      } catch (err) {
        this.log.record("poll-grant-error", { orderId: order.orderId, reason: err.code || "internal" });
      }
    }
  }

  async get(orderId, session) {
    const order = await this._loadForSession(orderId, session);
    await this._reconcile(order, session, { throttled: true });
    return this._publicView(order);
  }

  async cancel(orderId, session) {
    const order = await this._loadForSession(orderId, session);
    if (order.status === "pending") {
      order.status = "cancelled";
      this._clearTerminalSecrets(order);
      await this.store.writeOrder(order);
      this.log.record("order-state", { orderId, status: "cancelled" });
    }
    return { orderId: order.orderId, status: order.status };
  }

  async check(orderId, session) {
    const order = await this._loadForSession(orderId, session);
    if (order.status === "paid" || order.status === "cancelled") {
      return this._publicView(order);
    }
    await this._reconcile(order, session, { throttled: false });
    return this._publicView(order);
  }

  // Manual retry of a failed/completed grant for a paid_pending_grant order.
  // Uses the separate manual retry counter; the automatic budget cannot
  // exhaust it.
  async retryGrant(orderId, session) {
    const order = await this._loadForSession(orderId, session);
    if (order.status !== "paid_pending_grant" && order.grantStatus !== "failed") {
      throw ERR.ORDER_INVALID("order is not awaiting a grant retry");
    }
    if (!this.grant.canManualRetry(order)) {
      throw ERR.GRANT_RETRY_EXHAUSTED();
    }
    const grantResult = await this.grant.grantManual(order);
    if (grantResult.exhausted) {
      throw ERR.GRANT_RETRY_EXHAUSTED();
    }
    if (grantResult.granted) {
      order.status = "paid";
    }
    this._clearTerminalSecrets(order);
    await this.store.writeOrder(order);
    this.log.record("grant-retry", { orderId, status: order.status });
    return this._publicView(order);
  }
}

// Local guard: business mismatch errors stop WeChat retries (200 FAIL);
// anything else is transient (500). ProxyError with a 400/409 status is a
// non-retryable business failure.
function ProxyErrorMismatch(err) {
  return err && (err.code === "PAYMENT_MISMATCH" || err.code === "ORDER_NOT_PAYABLE");
}
