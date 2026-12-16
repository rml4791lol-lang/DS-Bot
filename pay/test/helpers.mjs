// Shared wiring for pay proxy tests: ephemeral store dir, real server on an
// ephemeral port, and a fetch-based client.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildServices } from "../src/index.mjs";
import { createServer } from "../src/server.mjs";
import { Logger } from "../src/log.mjs";

export async function setupTest(upstream, configOverrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), "pay-test-"));
  const config = {
    newapiBase: upstream.baseUrl,
    publicBase: "http://localhost",
    sessionSecret: "test-secret-test-secret-test-secret-32b",
    storeDir: dir,
    payProvider: "epay",
    upstreamTimeoutMs: 5000,
    orderTtlMs: 15 * 60 * 1000,
    gatewayFetchMaxBytes: 262144,
    sessionTtlMs: 7 * 24 * 3600 * 1000,
    port: 0,
    orderReuseWindowMs: 30000,
    orderQueryIntervalMs: 0,
    wechat: {
      enabled: false,
      mock: false,
      appId: "",
      mchId: "",
      apiV3Key: "",
      serialNo: "",
      privateKeyPem: "",
      privateKeyPath: "",
      platformPublicKeyPem: "",
      platformPublicKeyPath: "",
      notifyUrl: "http://localhost/v1/notify/wechat",
      baseUrl: "http://127.0.0.1:0",
    },
    grant: { adminToken: "", path: "admin", retryMax: 5, manualRetryMax: 10, redemptionQuota: 0 },
    reconcileThrottleMs: 5000,
    ...configOverrides,
  };
  const log = new Logger({ sink: () => {}, buffer: [] });
  const services = buildServices(config, log);
  await services.store.init();
  const server = createServer(services);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    config,
    services,
    log,
    server,
    baseUrl,
    dir,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export async function request(client, { method = "GET", path, body, token } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(client.baseUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

export async function signIn(client, overrides = {}) {
  const res = await request(client, {
    method: "POST",
    path: "/v1/session",
    body: { username: "tester", password: "secret-password", ...overrides },
  });
  return res;
}
