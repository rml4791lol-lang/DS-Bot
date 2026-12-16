// Stable error codes shared by the proxy and its clients.
// Message text is English, user-facing; upstream diagnostics are never echoed.

export class ProxyError extends Error {
  constructor(code, message, httpStatus = 400, details = null) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export const ERR = {
  BAD_REQUEST: (msg = "Invalid request body") => new ProxyError("BAD_REQUEST", msg, 400),
  SESSION_REQUIRED: () => new ProxyError("SESSION_REQUIRED", "Sign in first", 401),
  SESSION_INVALID: () => new ProxyError("SESSION_INVALID", "Session is invalid", 401),
  SESSION_UPSTREAM_EXPIRED: () =>
    new ProxyError("SESSION_UPSTREAM_EXPIRED", "Session expired, sign in again", 401),
  LOGIN_FAILED: () => new ProxyError("LOGIN_FAILED", "Username or password is incorrect", 401),
  LOGIN_TOKEN_UNRECOGNIZED: () =>
    new ProxyError("LOGIN_TOKEN_UNRECOGNIZED", "Could not read the upstream login response", 502),
  ORDER_NOT_FOUND: () => new ProxyError("ORDER_NOT_FOUND", "Order not found", 404),
  ORDER_INVALID: (msg = "Invalid order request") => new ProxyError("ORDER_INVALID", msg, 400),
  ORDER_ALREADY_PAID: () =>
    new ProxyError("ORDER_ALREADY_PAID", "This subscription has already been paid for", 409),
  // `reason` distinguishes quota/permission denial from an upstream fault:
  // `quota_or_permission` (402/403) vs `unauthorized` (401). Network/5xx
  // failures stay on `UPSTREAM_ERROR`.
  MODEL_UPSTREAM_DENIED: (reason = "quota_or_permission", httpStatus = 403) =>
    new ProxyError(
      "MODEL_UPSTREAM_DENIED",
      reason === "unauthorized" ? "Model key is unauthorized upstream" : "Model access denied upstream",
      httpStatus,
      { reason }
    ),
  UPSTREAM_ERROR: () => new ProxyError("UPSTREAM_ERROR", "Upstream service is unavailable", 502),
  NOT_FOUND: () => new ProxyError("NOT_FOUND", "Not found", 404),
  METHOD_NOT_ALLOWED: () => new ProxyError("METHOD_NOT_ALLOWED", "Method not allowed", 405),
  PAYMENT_MISMATCH: (msg = "Payment details do not match the order") =>
    new ProxyError("PAYMENT_MISMATCH", msg, 400),
  ORDER_NOT_PAYABLE: (msg = "Order is closed and cannot be paid") =>
    new ProxyError("ORDER_NOT_PAYABLE", msg, 409),
  WECHAT_CONFIG: (msg = "WeChat pay is not configured") =>
    new ProxyError("WECHAT_CONFIG", msg, 502),
  GRANT_FAILED: (msg = "Entitlement grant failed") =>
    new ProxyError("GRANT_FAILED", msg, 502),
  GRANT_RETRY_EXHAUSTED: (msg = "Grant retry limit reached; handle in the admin console") =>
    new ProxyError("GRANT_RETRY_EXHAUSTED", msg, 409),
};
