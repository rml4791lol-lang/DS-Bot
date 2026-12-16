// Entry point: wires config, store and services, then listens.
// Node >= 20, zero third-party dependencies.

import { loadConfig } from "./config.mjs";
import { Store } from "./store.mjs";
import { Logger } from "./log.mjs";
import { NewApiClient } from "./newapi.mjs";
import { SessionService } from "./sessions.mjs";
import { OrderService } from "./orders.mjs";
import { ModelProxy } from "./proxy.mjs";
import { WechatPayClient } from "./wechat.mjs";
import { GrantService } from "./grant.mjs";
import { createServer } from "./server.mjs";

export function buildServices(config, log = new Logger()) {
  const store = new Store(config.storeDir);
  const newapi = new NewApiClient(config, log);
  const wechat = new WechatPayClient(config, log);
  const sessions = new SessionService(store, config, log);
  const grant = new GrantService(newapi, config, log);
  const orders = new OrderService(store, config, log, newapi, wechat, grant);
  const proxy = new ModelProxy(store, config, log, newapi);
  return { store, log, newapi, wechat, sessions, grant, orders, proxy };
}

export async function start(config) {
  const services = buildServices(config);
  await services.store.init();
  const server = createServer(services);
  await new Promise((resolve) => server.listen(config.port, config.host, resolve));

  // Active query fallback for WeChat orders that missed the notify callback.
  let poller = null;
  if (config.orderQueryIntervalMs > 0) {
    poller = setInterval(() => {
      services.orders.pollPendingWechat().catch((err) => {
        services.log.record("poller-error", { reason: err.code || "internal" });
      });
    }, config.orderQueryIntervalMs);
    poller.unref?.();
  }

  services.log.record("pay-proxy-start", { path: "/v1", provider: config.payProvider });
  return { server, poller, services };
}

// Run directly: `node src/index.mjs`.
if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  start(config).catch((err) => {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  });
}
