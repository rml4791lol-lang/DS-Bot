// Server-side entitlement grant: after a payment is confirmed, the proxy
// provisions the relay (New API) subscription or, as a fallback, a redemption
// code. The admin token never leaves this service and is never returned to a
// client. Granting is idempotent per order.
//
// Retry counters are split: automatic paths (notify, poller, on-demand
// reconcile) use `autoGrantAttempts` capped at `GRANT_RETRY_MAX`; the manual
// `grant-retry` endpoint uses `manualGrantAttempts` with its own hard cap, so
// automatic retries can never exhaust the operator's manual fallback.

export class GrantService {
  constructor(newapi, config, log) {
    this.newapi = newapi;
    this.config = config;
    this.log = log;
  }

  _adminToken() {
    return this.config.grant.adminToken;
  }

  // Automatic grant (notify / poller / reconcile). Returns
  // { granted, duplicate, stopped, reason, status }.
  async grantAutomatic(order) {
    if (order.grantStatus === "granted") return { granted: true, duplicate: true };
    if (!this._adminToken()) {
      this._markFailed(order, "admin token not configured");
      return { granted: false, reason: "admin token not configured" };
    }
    if ((order.autoGrantAttempts ?? 0) >= this.config.grant.retryMax) {
      // Automatic budget spent; leave the order for a manual retry.
      return { granted: false, stopped: true };
    }
    order.autoGrantAttempts = (order.autoGrantAttempts ?? 0) + 1;
    return this._grant(order);
  }

  // Manual grant retry from the operator endpoint. Returns
  // { granted, duplicate, exhausted, reason, status }.
  async grantManual(order) {
    if (order.grantStatus === "granted") return { granted: true, duplicate: true };
    if (!this._adminToken()) {
      this._markFailed(order, "admin token not configured");
      return { granted: false, reason: "admin token not configured" };
    }
    if ((order.manualGrantAttempts ?? 0) >= this.config.grant.manualRetryMax) {
      return { granted: false, exhausted: true };
    }
    order.manualGrantAttempts = (order.manualGrantAttempts ?? 0) + 1;
    return this._grant(order);
  }

  canManualRetry(order) {
    return (
      (order.grantStatus === "failed" || order.grantStatus === "pending") &&
      (order.manualGrantAttempts ?? 0) < this.config.grant.manualRetryMax
    );
  }

  async _grant(order) {
    if (this.config.grant.path === "redemption") {
      return this._grantViaRedemption(order);
    }
    return this._grantViaAdmin(order);
  }

  async _grantViaAdmin(order) {
    const res = await this.newapi.adminGrantSubscription(
      this._adminToken(),
      order.userId,
      order.planId,
      order.orderId
    );
    if (!res.ok) {
      this._markFailed(order, `admin grant upstream ${res.status}`);
      return { granted: false, retryable: true, status: res.status };
    }
    order.grantStatus = "granted";
    order.grantError = null;
    order.grantedAt = new Date().toISOString();
    this.log.record("grant-granted", { orderId: order.orderId, path: "admin" });
    return { granted: true };
  }

  async _grantViaRedemption(order) {
    const res = await this.newapi.adminCreateRedemption(this._adminToken(), {
      name: `anbot-${order.planId}-${order.orderId}`,
      quota: this.config.grant.redemptionQuota,
      expiredTime: 0,
      count: 1,
    });
    if (!res.ok || !res.code) {
      this._markFailed(order, `redemption upstream ${res.status}`);
      return { granted: false, retryable: true, status: res.status };
    }
    order.redemptionCode = res.code;
    order.grantStatus = "granted";
    order.grantError = null;
    order.grantedAt = new Date().toISOString();
    this.log.record("grant-granted", { orderId: order.orderId, path: "redemption" });
    return { granted: true };
  }

  _markFailed(order, reason) {
    order.grantStatus = "failed";
    order.grantError = reason.slice(0, 200);
    this.log.record("grant-failed", {
      orderId: order.orderId,
      attempts: order.autoGrantAttempts ?? 0,
    });
  }
}
