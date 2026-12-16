import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startMockUpstream, startMockGateway } from "./mocks.mjs";
import { setupTest, request, signIn } from "./helpers.mjs";

const clients = [];
const PLANS = [
  {
    id: 1,
    title: "Basic",
    price_amount: 5,
    duration_unit: "month",
    duration_value: 1,
    total_amount: 100000,
    quota_reset_period: "monthly",
    allow_balance_pay: true,
  },
];

async function boot(route, configOverrides = {}) {
  const gateway = await startMockGateway();
  const upstream = await startMockUpstream({
    gatewayUrl: `${gateway.baseUrl}${route}`,
    plans: PLANS,
  });
  const client = await setupTest(upstream, configOverrides);
  client.gateway = gateway;
  client.upstream = upstream;
  clients.push(client);
  const loginRes = await signIn(client);
  return { client, token: loginRes.json.value.session, upstream, gateway, dir: client.dir };
}

afterEach(async () => {
  while (clients.length) {
    const c = clients.pop();
    await c.close();
    await c.upstream?.close();
    await c.gateway?.close();
  }
});

test("order with a literal weixin payload returns qr mode", async () => {
  const { client, token } = await boot("/literal");
  const res = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  assert.equal(res.status, 200);
  const value = res.json.value;
  assert.equal(value.mode, "qr");
  assert.equal(value.status, "pending");
  assert.match(value.qr.payload, /^weixin:\/\/wxpay\/bizpayurl\?pr=/);
  assert.match(value.qr.image, /^data:image\/png;base64,/);
  assert.equal(value.page.method, "POST");
  assert.ok(value.page.url.includes("/literal"));
  assert.equal(value.page.fields.pid, "1001");

  const fetched = await request(client, { path: `/v1/orders/${value.orderId}`, token });
  assert.equal(fetched.json.value.status, "pending");
});

test("unrenderable H5 degrades to page mode; qr field is omitted", async () => {
  const { client, token } = await boot("/h5");
  const res = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.value.mode, "page");
  assert.ok(!("qr" in res.json.value));
  assert.ok(res.json.value.page.url);
});

test("check reconciles a paid subscription", async () => {
  const { client, token, upstream } = await boot("/literal");
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  upstream.setSubscription([
    {
      id: 55,
      plan_id: 1,
      title: "Basic",
      amount_total: 100000,
      amount_used: 0,
      status: "active",
      end_time: new Date(Date.now() + 86400000).toISOString(),
      created_at: new Date().toISOString(),
    },
  ]);

  const checked = await request(client, { method: "POST", path: `/v1/orders/${orderId}/check`, token });
  assert.equal(checked.status, 200);
  assert.equal(checked.json.value.status, "paid");
  assert.equal(checked.json.value.subscription.planId, 1);
  assert.ok(checked.json.value.paidAt);
});

test("GET reconciliation against epay is throttled; forced check bypasses it", async () => {
  const { client, token, upstream } = await boot("/literal");
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const g1 = await request(client, { path: `/v1/orders/${orderId}`, token });
  assert.equal(g1.json.value.status, "pending");
  assert.equal(upstream.state.subscriptionCalls, 1);

  // Second GET inside the throttle window must not re-query the subscription.
  const g2 = await request(client, { path: `/v1/orders/${orderId}`, token });
  assert.equal(g2.json.value.status, "pending");
  assert.equal(upstream.state.subscriptionCalls, 1);

  const checked = await request(client, { method: "POST", path: `/v1/orders/${orderId}/check`, token });
  assert.equal(checked.json.value.status, "pending");
  assert.equal(upstream.state.subscriptionCalls, 2);
});

test("page form fields persist across a restart and clear at terminal state", async () => {
  const { client, token, upstream, dir } = await boot("/h5");
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const onDisk = await client.services.store.readOrder(orderId);
  assert.equal(onDisk.pageFields.pid, "1001");

  // Restart: a fresh service stack over the same store directory.
  const rebooted = await setupTest(upstream, { storeDir: dir, payProvider: "epay" });
  clients.push(rebooted);
  const reused = await request(rebooted, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  assert.equal(reused.json.value.orderId, orderId);
  assert.equal(reused.json.value.page.fields.pid, "1001");

  await request(rebooted, { method: "POST", path: `/v1/orders/${orderId}/cancel`, token });
  const cleared = await rebooted.services.store.readOrder(orderId);
  assert.equal(cleared.pageFields, null);
});

test("expired after the order TTL", async () => {
  const { client, token } = await boot("/literal", { orderTtlMs: 60 });
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  await new Promise((r) => setTimeout(r, 120));
  const fetched = await request(client, { path: `/v1/orders/${created.json.value.orderId}`, token });
  assert.equal(fetched.json.value.status, "expired");
});

test("cancel marks the local order cancelled", async () => {
  const { client, token } = await boot("/literal");
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const cancelled = await request(client, {
    method: "POST",
    path: `/v1/orders/${created.json.value.orderId}/cancel`,
    token,
  });
  assert.equal(cancelled.json.value.status, "cancelled");
  const fetched = await request(client, { path: `/v1/orders/${created.json.value.orderId}`, token });
  assert.equal(fetched.json.value.status, "cancelled");
});

test("repeat click within the reuse window returns the same order", async () => {
  const { client, token } = await boot("/literal");
  const first = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const second = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  assert.equal(second.json.value.orderId, first.json.value.orderId);
  assert.equal(second.json.value.reused, true);
  assert.equal(upstreamEpayCalls(client), 1);
});

test("order on an already-paid subscription is rejected", async () => {
  const { client, token, upstream } = await boot("/literal");
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  upstream.setSubscription([
    {
      id: 55,
      plan_id: 1,
      status: "active",
      end_time: new Date(Date.now() + 86400000).toISOString(),
      created_at: new Date().toISOString(),
    },
  ]);
  await request(client, { method: "POST", path: `/v1/orders/${created.json.value.orderId}/check`, token });

  const again = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, "ORDER_ALREADY_PAID");
});

function upstreamEpayCalls(client) {
  return client.upstream.state.epayCalls;
}
