import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startMockUpstream, startMockGateway } from "./mocks.mjs";
import { setupTest, request, signIn } from "./helpers.mjs";

const clients = [];

afterEach(async () => {
  while (clients.length) {
    const c = clients.pop();
    await c.close();
    await c.upstream.close();
    await c.gateway.close();
  }
});

test("logs never carry tokens, passwords, signatures, fields or QR payload", async () => {
  const gateway = await startMockGateway();
  const upstream = await startMockUpstream({ gatewayUrl: `${gateway.baseUrl}/literal` });
  const client = await setupTest(upstream);
  client.gateway = gateway;
  client.upstream = upstream;
  clients.push(client);

  const loginRes = await signIn(client, { password: "secret-password-xyz" });
  const token = loginRes.json.value.session;
  await request(client, {
    method: "POST",
    path: "/v1/orders",
    body: { planId: 1, method: "wxpay" },
    token,
  });

  const secrets = [
    "secret-password-xyz",
    "nap-token",
    "SECRET_SIGN_VALUE",
    "abc123",
    "sk-test-key-123",
    token,
    "out_trade_no",
  ];
  const lines = client.log.lines();
  assert.ok(lines.length > 0, "expected log events");
  for (const line of lines) {
    for (const secret of secrets) {
      assert.ok(!line.includes(secret), `log line leaks ${secret}: ${line}`);
    }
  }
});
