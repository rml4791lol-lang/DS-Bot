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

async function boot(chatMode = "sse") {
  const upstream = await startMockUpstream({ chatMode });
  const client = await setupTest(upstream);
  client.upstream = upstream;
  clients.push(client);
  const loginRes = await signIn(client);
  return { client, token: loginRes.json.value.session, upstream };
}

test("models list is proxied with the server-side sk- key", async () => {
  const { client, token, upstream } = await boot();
  const res = await request(client, { path: "/v1/models", token });
  assert.equal(res.status, 200);
  assert.equal(res.json.data[0].id, "model-x");
  assert.equal(upstream.state.tokenCalls, 1);
});

test("the public pricing feed lists only the one public model", async () => {
  const { client } = await boot();
  const res = await request(client, { path: "/api/pricing" });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.data.map((entry) => entry.model_name), ["deepseek-v4.1-flash"]);
});

test("chat completions SSE is streamed through unchanged", async () => {
  const { client, token, upstream } = await boot();
  const res = await request(client, {
    method: "POST",
    path: "/v1/chat/completions",
    body: { messages: [{ role: "user", content: "hi" }] },
    token,
  });
  assert.equal(res.status, 200);
  assert.match(res.text, /data: {"choices":\[{"delta":{"content":"a"}}\]}/);
  assert.match(res.text, /data: {"choices":\[{"delta":{"content":"b"}}\]}/);
  assert.match(res.text, /data: \[DONE\]/);
  // Second call reuses the cached key; no second provisioning.
  await request(client, { path: "/v1/models", token });
  assert.equal(upstream.state.tokenCalls, 1);
});

test("responses endpoint is proxied", async () => {
  const { client, token } = await boot();
  const res = await request(client, {
    method: "POST",
    path: "/v1/responses",
    body: { input: "hi" },
    token,
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.id, "resp-1");
});

test("upstream 403 converges to MODEL_UPSTREAM_DENIED", async () => {
  const { client, token } = await boot("denied");
  const res = await request(client, {
    method: "POST",
    path: "/v1/chat/completions",
    body: { messages: [] },
    token,
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.error.code, "MODEL_UPSTREAM_DENIED");
  assert.equal(res.json.error.details.reason, "quota_or_permission");
});

test("402 balance denial and 401 unauthorized keep separate denial reasons", async () => {
  const { client: quotaClient, token: quotaToken } = await boot("quota");
  const quotaRes = await request(quotaClient, {
    method: "POST",
    path: "/v1/chat/completions",
    body: { messages: [] },
    token: quotaToken,
  });
  assert.equal(quotaRes.status, 402);
  assert.equal(quotaRes.json.error.code, "MODEL_UPSTREAM_DENIED");
  assert.equal(quotaRes.json.error.details.reason, "quota_or_permission");

  const { client: authClient, token: authToken } = await boot("unauthorized");
  const authRes = await request(authClient, {
    method: "POST",
    path: "/v1/chat/completions",
    body: { messages: [] },
    token: authToken,
  });
  assert.equal(authRes.status, 401);
  assert.equal(authRes.json.error.code, "MODEL_UPSTREAM_DENIED");
  assert.equal(authRes.json.error.details.reason, "unauthorized");
});

test("upstream 5xx converges to UPSTREAM_ERROR, not a denial", async () => {
  const { client, token } = await boot("upstream5xx");
  const res = await request(client, {
    method: "POST",
    path: "/v1/chat/completions",
    body: { messages: [] },
    token,
  });
  assert.equal(res.status, 502);
  assert.equal(res.json.error.code, "UPSTREAM_ERROR");
});

test("model routes reject a missing proxy session", async () => {
  const { client } = await boot();
  const res = await request(client, { path: "/v1/models" });
  assert.equal(res.status, 401);
  assert.equal(res.json.error.code, "SESSION_REQUIRED");
});
