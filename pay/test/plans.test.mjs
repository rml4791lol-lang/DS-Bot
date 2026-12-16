import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startMockUpstream } from "./mocks.mjs";
import { setupTest, request, signIn } from "./helpers.mjs";

const clients = [];

afterEach(async () => {
  while (clients.length) {
    const c = clients.pop();
    await c.close();
    await c.upstream.close();
  }
});

const RAW_PLANS = [
  {
    id: 1,
    title: "Basic",
    subtitle: "Starter",
    price_amount: 5,
    duration_unit: "month",
    duration_value: 1,
    total_amount: 100000,
    quota_reset_period: "monthly",
    allow_balance_pay: true,
    enabled: true,
  },
  // Missing required fields: must be skipped with a plan-shape event.
  { id: 2, title: "Broken" },
  {
    id: 3,
    title: "Pro",
    price_amount: 20,
    duration_unit: "year",
    duration_value: 1,
    total_amount: 0,
    quota_reset_period: "never",
    allow_balance_pay: false,
  },
];

test("plans map upstream fields to the proxy contract", async () => {
  const upstream = await startMockUpstream({ plans: RAW_PLANS });
  const client = await setupTest(upstream);
  client.upstream = upstream;
  clients.push(client);

  const loginRes = await signIn(client);
  const token = loginRes.json.value.session;

  const res = await request(client, { path: "/v1/plans", token });
  assert.equal(res.status, 200);
  const plans = res.json.value.plans;
  assert.equal(plans.length, 2);

  const basic = plans[0];
  assert.equal(basic.id, 1);
  assert.equal(basic.title, "Basic");
  assert.equal(basic.subtitle, "Starter");
  assert.equal(basic.currency, "CNY");
  assert.equal(basic.price, 36.5); // 5 USD * 7.3
  assert.deepEqual(basic.duration, { unit: "month", value: 1 });
  assert.equal(basic.quotaTotal, 100000);
  assert.equal(basic.quotaReset, "monthly");
  assert.equal(basic.allowBalancePay, true);
  assert.deepEqual(basic.methods, ["wxpay"]);

  const pro = plans[1];
  assert.equal(pro.id, 3);
  assert.equal(pro.allowBalancePay, false);
  assert.equal(pro.quotaReset, "never");

  const shapes = client.log.lines().filter((l) => l.includes("plan-shape"));
  assert.equal(shapes.length, 1);
});

test("me returns profile, active subscription and payment catalog", async () => {
  const upstream = await startMockUpstream({
    subscription: [
      {
        id: 55,
        plan_id: 1,
        title: "Basic",
        amount_total: 100000,
        amount_used: 20000,
        status: "active",
        end_time: new Date(Date.now() + 86400000).toISOString(),
        next_reset_time: null,
        created_at: new Date().toISOString(),
      },
    ],
  });
  const client = await setupTest(upstream);
  client.upstream = upstream;
  clients.push(client);

  const loginRes = await signIn(client);
  const res = await request(client, { path: "/v1/me", token: loginRes.json.value.session });
  assert.equal(res.status, 200);
  const { user, subscription, payment } = res.json.value;
  assert.equal(user.username, "tester");
  assert.equal(user.currency, "CNY");
  assert.equal(typeof user.balance, "number");
  assert.equal(subscription.active.length, 1);
  assert.equal(subscription.active[0].planId, 1);
  assert.equal(payment.epay.methods[0].type, "wxpay");
});
