import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  startMockUpstream,
  startMockWechat,
  generateTestKeyPair,
  buildSignedNotify,
} from "./mocks.mjs";
import { setupTest, request, signIn } from "./helpers.mjs";

const CLIENTS = [];
const API_V3_KEY = "0123456789ABCDEF0123456789abcdef";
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
  {
    id: 2,
    title: "Pro",
    price_amount: 10,
    duration_unit: "month",
    duration_value: 1,
    total_amount: 200000,
    quota_reset_period: "monthly",
    allow_balance_pay: true,
  },
];

async function boot(overrides = {}) {
  const platform = generateTestKeyPair();
  const merchant = generateTestKeyPair();
  const wechat = await startMockWechat();
  const upstream = await startMockUpstream({
    plans: PLANS,
    grantFail: overrides.grantFail ?? false,
  });
  const client = await setupTest(upstream, {
    payProvider: "wechat_native",
    grant: { adminToken: "admin-token-secret", path: "admin", retryMax: 2, manualRetryMax: 10, redemptionQuota: 10 },
    wechat: {
      enabled: true,
      mock: false,
      appId: "wx-app-test",
      mchId: "1900000000",
      apiV3Key: API_V3_KEY,
      serialNo: "SERIAL-1",
      privateKeyPem: merchant.privateKey,
      platformPublicKeyPem: platform.publicKey,
      notifyUrl: "http://localhost/v1/notify/wechat",
      baseUrl: wechat.baseUrl,
      privateKeyPath: "",
      platformPublicKeyPath: "",
    },
    ...overrides.config,
  });
  client.wechat = wechat;
  client.upstream = upstream;
  client.platform = platform;
  client.merchant = merchant;
  CLIENTS.push(client);
  const loginRes = await signIn(client);
  return { client, token: loginRes.json.value.session, wechat, upstream, platform, merchant };
}

async function postNotify(client, notify) {
  const res = await fetch(client.baseUrl + "/v1/notify/wechat", {
    method: "POST",
    headers: notify.headers,
    body: notify.body,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function notifyFor({ platform, orderId, totalFen, transactionId = "wx-tx-1", tradeState = "SUCCESS", appid = "wx-app-test", mchid = "1900000000" }) {
  return buildSignedNotify({
    platformPrivateKey: platform.privateKey,
    apiV3Key: API_V3_KEY,
    resource: {
      out_trade_no: orderId,
      transaction_id: transactionId,
      trade_state: tradeState,
      amount: { total: totalFen, currency: "CNY" },
      appid,
      mchid,
    },
  });
}

afterEach(async () => {
  while (CLIENTS.length) {
    const c = CLIENTS.pop();
    await c.close();
    await c.upstream.close();
    await c.wechat.close();
  }
});

test("native order returns a weixin:// code URL rendered to a QR image", async () => {
  const { client, token } = await boot();
  const res = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  assert.equal(res.status, 200);
  const value = res.json.value;
  assert.equal(value.provider, "wechat_native");
  assert.equal(value.mode, "qr");
  assert.match(value.qr.payload, /^weixin:\/\/wxpay\/bizpayurl\?pr=/);
  assert.match(value.qr.image, /^data:image\/png;base64,/);
  assert.equal(value.amount, 36.5);
});

test("signed notify decrypts, matches amount and grants the subscription -> paid", async () => {
  const { client, token, platform } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const notify = notifyFor({ platform, orderId, totalFen: 3650 });
  const ack = await postNotify(client, notify);
  assert.equal(ack.status, 200);
  assert.equal(ack.json.code, "SUCCESS");

  const fetched = await request(client, { path: `/v1/orders/${orderId}`, token });
  assert.equal(fetched.json.value.status, "paid");
  assert.equal(fetched.json.value.transactionId, "wx-tx-1");
  assert.equal(fetched.json.value.grantStatus, "granted");
});

test("amount tampering is rejected with a non-retryable FAIL", async () => {
  const { client, token, platform, upstream } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const notify = notifyFor({ platform, orderId, totalFen: 99999 });
  const ack = await postNotify(client, notify);
  assert.equal(ack.status, 200);
  assert.equal(ack.json.code, "FAIL");
  // The forged notify must not reach the grant path.
  assert.equal(upstream.state.grantCalls, 0);
});

test("repeated notify with the same transaction id is idempotent", async () => {
  const { client, token, platform } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const first = notifyFor({ platform, orderId, totalFen: 3650 });
  assert.equal((await postNotify(client, first)).json.code, "SUCCESS");
  const second = notifyFor({ platform, orderId, totalFen: 3650, transactionId: "wx-tx-1" });
  const ack = await postNotify(client, second);
  assert.equal(ack.status, 200);
  assert.equal(ack.json.code, "SUCCESS");

  const fetched = await request(client, { path: `/v1/orders/${orderId}`, token });
  assert.equal(fetched.json.value.status, "paid");
});

test("bad signature is rejected with 401", async () => {
  const { client, token, platform } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;
  const notify = notifyFor({ platform, orderId, totalFen: 3650 });
  notify.headers["wechatpay-signature"] = Buffer.from("tampered").toString("base64");

  const ack = await postNotify(client, notify);
  assert.equal(ack.status, 401);
  assert.equal(ack.json.code, "FAIL");
});

test("notify on an expired order is a non-retryable FAIL", async () => {
  const { client, token, platform } = await boot({ config: { orderTtlMs: 60 } });
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;
  await new Promise((r) => setTimeout(r, 120));

  const notify = notifyFor({ platform, orderId, totalFen: 3650 });
  const ack = await postNotify(client, notify);
  assert.equal(ack.status, 200);
  assert.equal(ack.json.code, "FAIL");
});

test("appid mismatch is rejected with a non-retryable FAIL", async () => {
  const { client, token, platform, upstream } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const notify = notifyFor({ platform, orderId, totalFen: 3650, appid: "wx-evil-app" });
  const ack = await postNotify(client, notify);
  assert.equal(ack.status, 200);
  assert.equal(ack.json.code, "FAIL");
  assert.equal(upstream.state.grantCalls, 0);
});

test("empty appid or mchid is rejected, not skipped", async () => {
  const { client, token, platform, upstream } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const emptyAppid = notifyFor({ platform, orderId, totalFen: 3650, appid: "" });
  assert.equal((await postNotify(client, emptyAppid)).json.code, "FAIL");

  const emptyMchid = notifyFor({ platform, orderId, totalFen: 3650, mchid: "" });
  assert.equal((await postNotify(client, emptyMchid)).json.code, "FAIL");
  assert.equal(upstream.state.grantCalls, 0);
});

test("active query fallback reconciles an order that missed the notify", async () => {
  const { client, token } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const checked = await request(client, { method: "POST", path: `/v1/orders/${orderId}/check`, token });
  assert.equal(checked.status, 200);
  assert.equal(checked.json.value.status, "paid");
  assert.equal(checked.json.value.grantStatus, "granted");
});

test("grant failure leaves the order paid_pending_grant; grant-retry completes it", async () => {
  const { client, token, platform, upstream } = await boot({ grantFail: true });
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  const notify = notifyFor({ platform, orderId, totalFen: 3650 });
  assert.equal((await postNotify(client, notify)).json.code, "SUCCESS");

  let fetched = await request(client, { path: `/v1/orders/${orderId}`, token });
  assert.equal(fetched.json.value.status, "paid_pending_grant");
  assert.equal(fetched.json.value.grantStatus, "failed");

  upstream.state.grantFail = false;
  const retry = await request(client, { method: "POST", path: `/v1/orders/${orderId}/grant-retry`, token });
  assert.equal(retry.status, 200);
  assert.equal(retry.json.value.status, "paid");
  assert.equal(retry.json.value.grantStatus, "granted");
});

test("manual grant retry beyond its own hard limit is refused", async () => {
  const { client, token, platform } = await boot({
    grantFail: true,
    config: {
      grant: { adminToken: "admin-token-secret", path: "admin", retryMax: 2, manualRetryMax: 1, redemptionQuota: 10 },
    },
  });
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;
  const notify = notifyFor({ platform, orderId, totalFen: 3650 });
  await postNotify(client, notify);

  // Manual cap is 1: the first manual retry counts attempt 1; the next is refused.
  const first = await request(client, { method: "POST", path: `/v1/orders/${orderId}/grant-retry`, token });
  assert.equal(first.status, 200);
  const second = await request(client, { method: "POST", path: `/v1/orders/${orderId}/grant-retry`, token });
  assert.equal(second.status, 409);
  assert.equal(second.json.error.code, "GRANT_RETRY_EXHAUSTED");
});

test("redemption fallback path records a code on the order", async () => {
  const { client, token, platform } = await boot({
    config: { grant: { adminToken: "admin-token-secret", path: "redemption", retryMax: 2, redemptionQuota: 10 } },
  });
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;
  const notify = notifyFor({ platform, orderId, totalFen: 3650 });
  await postNotify(client, notify);

  const fetched = await request(client, { path: `/v1/orders/${orderId}`, token });
  assert.equal(fetched.json.value.status, "paid");
  assert.ok(fetched.json.value.redemptionCode);
});

test("GET reconciliation is throttled; forced check bypasses the throttle", async () => {
  const { client, token, wechat } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;
  wechat.setTradeState(orderId, "NOTPAY");

  const g1 = await request(client, { path: `/v1/orders/${orderId}`, token });
  assert.equal(g1.json.value.status, "pending");
  assert.equal(wechat.state.queryCalls, 1);

  // Second GET inside the throttle window must not hit the upstream again.
  const g2 = await request(client, { path: `/v1/orders/${orderId}`, token });
  assert.equal(g2.json.value.status, "pending");
  assert.equal(wechat.state.queryCalls, 1);

  // Forced check bypasses the throttle.
  const checked = await request(client, { method: "POST", path: `/v1/orders/${orderId}/check`, token });
  assert.equal(checked.json.value.status, "pending");
  assert.equal(wechat.state.queryCalls, 2);
});

test("automatic and manual grant retries use separate counters", async () => {
  const { client, token, platform, upstream } = await boot({ grantFail: true });
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;

  // Two automatic entries: notify twice with the same transaction.
  await postNotify(client, notifyFor({ platform, orderId, totalFen: 3650, transactionId: "wx-cnt-1" }));
  await postNotify(client, notifyFor({ platform, orderId, totalFen: 3650, transactionId: "wx-cnt-1" }));
  assert.equal(upstream.state.grantCalls, 2);

  // Third automatic entry: auto budget (retryMax 2) is spent; no upstream call.
  await postNotify(client, notifyFor({ platform, orderId, totalFen: 3650, transactionId: "wx-cnt-1" }));
  assert.equal(upstream.state.grantCalls, 2);

  const persisted = await client.services.store.readOrder(orderId);
  assert.equal(persisted.autoGrantAttempts, 2);
  assert.equal(persisted.manualGrantAttempts, 0);
  assert.equal(persisted.grantStatus, "failed");

  // Manual retries do not consume the automatic budget and stay allowed.
  const m1 = await request(client, { method: "POST", path: `/v1/orders/${orderId}/grant-retry`, token });
  assert.equal(m1.status, 200);
  const m2 = await request(client, { method: "POST", path: `/v1/orders/${orderId}/grant-retry`, token });
  assert.equal(m2.status, 200);
  assert.equal(upstream.state.grantCalls, 4);

  const persisted2 = await client.services.store.readOrder(orderId);
  assert.equal(persisted2.manualGrantAttempts, 2);
  assert.equal(persisted2.autoGrantAttempts, 2);

  upstream.state.grantFail = false;
  const m3 = await request(client, { method: "POST", path: `/v1/orders/${orderId}/grant-retry`, token });
  assert.equal(m3.status, 200);
  assert.equal(m3.json.value.status, "paid");
  assert.equal(m3.json.value.grantStatus, "granted");
});

test("same transaction id on a second order is marked conflicted and never granted", async () => {
  const { client, token, platform, upstream } = await boot();
  const a = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const b = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 2, method: "wxpay" },
    token,
  });
  const orderA = a.json.value.orderId;
  const orderB = b.json.value.orderId;

  await postNotify(client, notifyFor({ platform, orderId: orderA, totalFen: 3650, transactionId: "wx-shared-1" }));
  const ackB = await postNotify(
    client,
    notifyFor({ platform, orderId: orderB, totalFen: 7300, transactionId: "wx-shared-1" })
  );
  assert.equal(ackB.json.code, "FAIL");

  const recordB = await client.services.store.readOrder(orderB);
  assert.equal(recordB.status, "conflicted");
  assert.equal(recordB.conflict.otherOrderId, orderA);
  assert.match(recordB.conflict.transactionIdHash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(recordB).includes("wx-shared-1"));
  // Only the first order was granted.
  assert.equal(upstream.state.grantCalls, 1);
});

test("logs never carry the APIv3 key, admin token or merchant private key", async () => {
  const { client, token, platform, merchant } = await boot();
  const created = await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });
  const orderId = created.json.value.orderId;
  await postNotify(client, notifyFor({ platform, orderId, totalFen: 3650 }));

  const secrets = [API_V3_KEY, "admin-token-secret", merchant.privateKey, "wx-tx-1"];
  for (const line of client.log.lines()) {
    for (const secret of secrets) {
      assert.ok(!line.includes(secret), `log leaks ${secret.slice(0, 12)}: ${line}`);
    }
  }
});
