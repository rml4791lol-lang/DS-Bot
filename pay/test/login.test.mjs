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

async function boot(loginShape) {
  const upstream = await startMockUpstream({ loginShape });
  const client = await setupTest(upstream);
  client.upstream = upstream;
  clients.push(client);
  return { upstream, client };
}

for (const shape of ["token", "access_token", "string"]) {
  test(`login succeeds with upstream token shape: ${shape}`, async () => {
    const { client } = await boot(shape);
    const res = await signIn(client);
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.match(res.json.value.session, /^sess_[A-Za-z0-9_\-]+$/);
    assert.equal(res.json.value.user.username, "tester");
    assert.ok(res.json.value.expiresAt);
  });
}

test("wrong password returns LOGIN_FAILED", async () => {
  const { client } = await boot("fail");
  const res = await signIn(client, { password: "wrong" });
  assert.equal(res.status, 401);
  assert.equal(res.json.ok, false);
  assert.equal(res.json.error.code, "LOGIN_FAILED");
});

test("unrecognized token field returns LOGIN_TOKEN_UNRECOGNIZED", async () => {
  const { client } = await boot("none");
  const res = await signIn(client);
  assert.equal(res.status, 502);
  assert.equal(res.json.error.code, "LOGIN_TOKEN_UNRECOGNIZED");
});

test("session required and invalid token are rejected", async () => {
  const { client } = await boot("token");

  const missing = await request(client, { path: "/v1/me" });
  assert.equal(missing.status, 401);
  assert.equal(missing.json.error.code, "SESSION_REQUIRED");

  const invalid = await request(client, { path: "/v1/me", token: "sess_bogus" });
  assert.equal(invalid.status, 401);
  assert.equal(invalid.json.error.code, "SESSION_INVALID");
});

test("sign-out revokes the session", async () => {
  const { client } = await boot("token");
  const loginRes = await signIn(client);
  const token = loginRes.json.value.session;

  const out = await request(client, { method: "DELETE", path: "/v1/session", token });
  assert.equal(out.status, 200);
  assert.equal(out.json.value.signedOut, true);

  const again = await request(client, { path: "/v1/me", token });
  assert.equal(again.status, 401);
  assert.equal(again.json.error.code, "SESSION_INVALID");
});
