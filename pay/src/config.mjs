// Runtime configuration for the Anbot pay proxy.
// Every value comes from the environment; no defaults for secrets.

const intEnv = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`invalid ${name}: ${raw}`);
  return Math.floor(n);
};

const boolEnv = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return String(raw).trim().toLowerCase() === "true";
};

export function loadConfig(env = process.env) {
  const missing = [];
  if (!env.NEWAPI_BASE) missing.push("NEWAPI_BASE");
  if (!env.PUBLIC_BASE) missing.push("PUBLIC_BASE");
  if (!env.SESSION_SECRET) missing.push("SESSION_SECRET");
  if (!env.STORE_DIR) missing.push("STORE_DIR");
  if (missing.length) {
    throw new Error(`missing required environment variables: ${missing.join(", ")}`);
  }

  if (String(env.SESSION_SECRET).length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 bytes");
  }

  const payProvider = env.PAY_PROVIDER || "wechat_native";
  if (!["wechat_native", "epay"].includes(payProvider)) {
    throw new Error(`invalid PAY_PROVIDER: ${payProvider}`);
  }

  const publicBase = env.PUBLIC_BASE.replace(/\/+$/, "");

  const wechat = {
    enabled: boolEnv("WECHAT_PAY_ENABLED", payProvider === "wechat_native"),
    // Mock bypasses signature verification and crypto; production forces it off.
    mock: boolEnv("WECHAT_PAY_MOCK", false) && env.NODE_ENV !== "production",
    appId: env.WECHAT_PAY_APP_ID || env.WECHAT_APP_ID || "",
    mchId: env.WECHAT_PAY_MCH_ID || "",
    apiV3Key: env.WECHAT_PAY_API_V3_KEY || "",
    serialNo: env.WECHAT_PAY_SERIAL_NO || env.WECHAT_PAY_MERCHANT_SERIAL || "",
    privateKeyPem: env.WECHAT_PAY_PRIVATE_KEY || "",
    privateKeyPath: env.WECHAT_PAY_PRIVATE_KEY_PATH || "",
    platformPublicKeyPem: env.WECHAT_PAY_PLATFORM_PUBLIC_KEY || "",
    platformPublicKeyPath:
      env.WECHAT_PAY_PLATFORM_PUBLIC_KEY_FILE ||
      env.WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH ||
      "",
    notifyUrl: env.WECHAT_PAY_NOTIFY_URL || `${publicBase}/v1/notify/wechat`,
    baseUrl: env.WECHAT_PAY_BASE_URL || "https://api.mch.weixin.qq.com",
  };

  const grantPath = env.GRANT_PATH || "admin";
  if (!["admin", "redemption"].includes(grantPath)) {
    throw new Error(`invalid GRANT_PATH: ${grantPath}`);
  }

  return {
    newapiBase: env.NEWAPI_BASE.replace(/\/+$/, ""),
    publicBase,
    sessionSecret: env.SESSION_SECRET,
    storeDir: env.STORE_DIR,
    payProvider,
    wechat,
    grant: {
      adminToken: env.NEWAPI_ADMIN_TOKEN || "",
      path: grantPath,
      retryMax: intEnv("GRANT_RETRY_MAX", 5),
      manualRetryMax: intEnv("GRANT_MANUAL_RETRY_MAX", 10),
      // Optional quota (USD) handed to the redemption-code fallback path.
      redemptionQuota: Number(env.GRANT_REDEMPTION_QUOTA || 0),
    },
    // Minimum gap between two upstream reconciliation runs for the same order.
    reconcileThrottleMs: intEnv("RECONCILE_THROTTLE_MS", 5000),
    upstreamTimeoutMs: intEnv("UPSTREAM_TIMEOUT_MS", 15000),
    orderTtlMs: intEnv("ORDER_TTL_MS", 15 * 60 * 1000),
    gatewayFetchMaxBytes: intEnv("GATEWAY_FETCH_MAX_BYTES", 262144),
    sessionTtlMs: intEnv("SESSION_TTL_MS", 7 * 24 * 60 * 60 * 1000),
    port: intEnv("PORT", 8090),
    host: env.HOST || "127.0.0.1",
    // Idempotent order window: same session + plan reuses the pending order.
    orderReuseWindowMs: intEnv("ORDER_REUSE_WINDOW_MS", 30000),
    // Active query fallback for WeChat orders that missed the notify. 0 disables.
    orderQueryIntervalMs: intEnv("ORDER_QUERY_INTERVAL_MS", 60000),
  };
}
