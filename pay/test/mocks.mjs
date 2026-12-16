// Mock New API and Epay gateway servers for `node --test`.
// No real network or credentials are used.

import http from "node:http";
import { generateKeyPairSync, createSign, randomBytes, createCipheriv } from "node:crypto";

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(payload);
}

// A 1x1 transparent PNG, base64.
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

export async function startMockUpstream(options = {}) {
  const state = {
    loginShape: options.loginShape ?? "token",
    plans: options.plans ?? [],
    subscription: options.subscription ?? [],
    paymentInfo: options.paymentInfo,
    tokenCalls: 0,
    epayCalls: 0,
    gatewayUrl: options.gatewayUrl ?? null,
    chatMode: options.chatMode ?? "sse",
    grantFail: options.grantFail ?? false,
    redemptionCode: options.redemptionCode ?? "ANPPT-TEST-1234-5678",
    grantCalls: 0,
    subscriptionCalls: 0,
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const body = await readBody(req);

    if (req.method === "POST" && url.pathname === "/api/user/login") {
      if (state.loginShape === "fail") return json(res, 401, { success: false, message: "invalid" });
      if (state.loginShape === "none") return json(res, 200, { success: true, data: { id: 7 } });
      const data =
        state.loginShape === "string"
          ? "nap-string-token"
          : { id: 7, username: "tester", display_name: "Tester", token: "nap-token", access_token: "nap-access" };
      return json(res, 200, { success: true, message: "success", data });
    }

    if (req.method === "GET" && url.pathname === "/api/user/self") {
      return json(res, 200, {
        success: true,
        data: { id: 7, username: "tester", display_name: "Tester", quota: 3650000, group: "default" },
      });
    }

    if (req.method === "GET" && url.pathname === "/api/subscription/self") {
      state.subscriptionCalls += 1;
      return json(res, 200, { success: true, data: { subscriptions: state.subscription, all_subscriptions: [] } });
    }

    if (req.method === "GET" && url.pathname === "/api/user/topup/info") {
      if (!state.paymentInfo) {
        return json(res, 200, {
          success: true,
          data: {
            enable_online_topup: true,
            pay_methods: [{ name: "WeChat", type: "wxpay", min_topup: 10 }],
            enable_stripe_topup: false,
          },
        });
      }
      return json(res, 200, { success: true, data: state.paymentInfo });
    }

    if (req.method === "GET" && url.pathname === "/api/subscription/plans") {
      return json(res, 200, { success: true, data: state.plans });
    }

    if (req.method === "POST" && url.pathname === "/api/subscription/epay/pay") {
      state.epayCalls += 1;
      return json(res, 200, {
        success: true,
        message: "success",
        url: state.gatewayUrl,
        data: { pid: "1001", sign: "SECRET_SIGN_VALUE", out_trade_no: "ord_up_1" },
      });
    }

    if (req.method === "POST" && url.pathname === "/api/token/") {
      state.tokenCalls += 1;
      return json(res, 200, { success: true, data: { id: 101 } });
    }

    if (req.method === "POST" && /^\/api\/token\/\d+\/key$/.test(url.pathname)) {
      return json(res, 200, { success: true, data: { key: "sk-test-key-123" } });
    }

    if (req.method === "POST" && /^\/api\/subscription\/admin\/users\/\d+\/subscriptions$/.test(url.pathname)) {
      state.grantCalls += 1;
      if (state.grantFail) return json(res, 500, { success: false, message: "grant unavailable" });
      return json(res, 200, { success: true, data: { id: 9001 } });
    }

    if (req.method === "POST" && url.pathname === "/api/redemption/") {
      state.grantCalls += 1;
      if (state.grantFail) return json(res, 500, { success: false, message: "code unavailable" });
      return json(res, 200, { success: true, data: { code: state.redemptionCode } });
    }

    if (req.method === "GET" && url.pathname === "/api/pricing") {
      return json(res, 200, {
        auto_groups: ["default"],
        data: [
          { model_name: "deepseek-v4.1-flash", model_ratio: 1 },
          { model_name: "deepseek-v4-pro", model_ratio: 2 },
        ],
      });
    }

    if (req.method === "GET" && url.pathname === "/v1/models") {
      return json(res, 200, { object: "list", data: [{ id: "model-x" }] });
    }

    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      if (state.chatMode === "denied") return json(res, 403, { error: { message: "quota exhausted" } });
      if (state.chatMode === "quota") return json(res, 402, { error: { message: "insufficient balance" } });
      if (state.chatMode === "unauthorized") return json(res, 401, { error: { message: "bad key" } });
      if (state.chatMode === "upstream5xx") return json(res, 500, { error: { message: "boom" } });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"b"}}]}\n\n');
      res.write("data: [DONE]\n\n");
      return res.end();
    }

    if (req.method === "POST" && url.pathname === "/v1/responses") {
      return json(res, 200, { id: "resp-1", status: "completed" });
    }

    json(res, 404, { error: { message: "mock not found" } });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    server,
    baseUrl,
    state,
    setSubscription(records) {
      state.subscription = records;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// --- WeChat Pay v3 mock and notify fixtures -------------------------------

export function generateTestKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { publicKey, privateKey };
}

function encryptNotifyResource(resource, apiV3Key) {
  const nonce = randomBytes(12).toString("utf8");
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(apiV3Key, "utf8"), Buffer.from(nonce, "utf8"));
  const enc = Buffer.concat([cipher.update(JSON.stringify(resource), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { nonce, associated_data: "", ciphertext: Buffer.concat([enc, tag]).toString("base64") };
}

// Build a signed, encrypted notify exactly the way the real WeChat platform
// would: platform-private-key RSA-SHA256 over `timestamp\nnonce\nbody\n`.
export function buildSignedNotify({ platformPrivateKey, apiV3Key, resource }) {
  const envelope = {
    id: "notify-1",
    create_time: new Date().toISOString(),
    event_type: "TRANSACTION.SUCCESS",
    resource_type: "encrypt-resource",
    summary: "",
    resource: encryptNotifyResource(resource, apiV3Key),
  };
  const body = JSON.stringify(envelope);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = randomBytes(16).toString("hex");
  const signature = createSign("RSA-SHA256")
    .update(`${timestamp}\n${nonce}\n${body}\n`)
    .sign(platformPrivateKey, "base64");
  return {
    body,
    headers: {
      "wechatpay-timestamp": timestamp,
      "wechatpay-nonce": nonce,
      "wechatpay-signature": signature,
      "content-type": "application/json",
    },
  };
}

export async function startMockWechat() {
  const orders = new Map();
  const state = { queryCalls: 0 };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const body = await readBody(req);

    if (req.method === "POST" && url.pathname === "/v3/pay/transactions/native") {
      const parsed = JSON.parse(body || "{}");
      const codeUrl = "weixin://wxpay/bizpayurl?pr=" + randomBytes(8).toString("hex");
      orders.set(parsed.out_trade_no, {
        tradeState: "SUCCESS",
        transactionId: "wx-" + randomBytes(6).toString("hex"),
        amount: parsed.amount,
        appid: parsed.appid,
        mchid: parsed.mchid,
      });
      return json(res, 200, { code_url: codeUrl, prepay_id: "prepay-1" });
    }

    const q = /^\/v3\/pay\/transactions\/out-trade-no\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && q) {
      state.queryCalls += 1;
      const rec = orders.get(q[1]);
      if (!rec) return json(res, 404, { code: "ORDER_NOT_EXIST" });
      return json(res, 200, {
        out_trade_no: q[1],
        transaction_id: rec.transactionId,
        trade_state: rec.tradeState,
        amount: rec.amount,
        appid: rec.appid,
        mchid: rec.mchid,
      });
    }

    json(res, 404, { code: "NOT_FOUND" });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    server,
    baseUrl,
    orders,
    state,
    setTradeState(outTradeNo, tradeState) {
      const rec = orders.get(outTradeNo);
      if (rec) rec.tradeState = tradeState;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export async function startMockGateway() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    await readBody(req);

    if (url.pathname === "/literal") {
      const html =
        '<html><body><script>var q = "weixin:\\/\\/wxpay\\/bizpayurl?pr=abc123"</script></body></html>';
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(html);
    }

    if (url.pathname === "/img") {
      const html = '<html><body><img src="/qr.png" alt="qr"></body></html>';
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(html);
    }

    if (url.pathname === "/qr.png") {
      const buf = Buffer.from(PNG_1X1, "base64");
      res.writeHead(200, { "content-type": "image/png", "content-length": buf.length });
      return res.end(buf);
    }

    if (url.pathname === "/inline") {
      const html = `<html><body><img src="data:image/png;base64,${PNG_1X1}"></body></html>`;
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(html);
    }

    if (url.pathname === "/h5") {
      const html = "<html><body><script>mounted.then(() => renderQr())</script></body></html>";
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(html);
    }

    json(res, 404, { error: { message: "gateway not found" } });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { server, baseUrl, close: () => new Promise((resolve) => server.close(resolve)) };
}
