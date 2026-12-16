// WeChat Pay v3 Native client: RSA-SHA256 request signing, notify signature
// verification and APIv3 AES-256-GCM resource decryption. Pure node:crypto,
// no third-party dependency.
//
// Reference shape verified against the AnPPT source audit in
// docs/anbot-pay-wechat-source.md §1–§3. Secrets (private key, APIv3 key,
// platform public key) are loaded into memory here and never logged or sent
// to the client.

import { createSign, createVerify, createPrivateKey, createPublicKey, createDecipheriv } from "node:crypto";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { fetchUpstream } from "./util.mjs";

const NATIVE_PATH = "/v3/pay/transactions/native";

function nonceStr() {
  return randomBytes(16).toString("hex");
}

// A bare hex blob (>200 chars, all hex) is treated as a PEM body; otherwise a
// missing BEGIN/END header is wrapped with the given label.
function normalizePem(input, label) {
  const trimmed = String(input || "").trim();
  if (!trimmed) return "";
  if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length > 200) {
    return Buffer.from(trimmed, "hex").toString("utf8");
  }
  if (trimmed.includes("BEGIN ")) return trimmed;
  return [`-----BEGIN ${label}-----`, trimmed, `-----END ${label}-----`].join("\n");
}

async function readKeyFile(path) {
  if (!path) return "";
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

export class WechatPayClient {
  constructor(config, log) {
    this.config = config;
    this.log = log;
    this._privateKey = null;
    this._publicKey = null;
  }

  // Validate merchant configuration. Returns { ok, message }; keys are parsed
  // lazily and cached.
  async setupStatus() {
    const w = this.config.wechat;
    if (!w.enabled) return { ok: false, message: "WeChat pay is disabled" };
    if (!w.mchId || !w.appId || !w.serialNo || !w.apiV3Key) {
      return { ok: false, message: "WeChat pay is missing merchant configuration" };
    }
    try {
      await this._loadKeys();
    } catch (err) {
      return { ok: false, message: "WeChat pay key material cannot be parsed" };
    }
    return { ok: true, message: "" };
  }

  async _loadKeys() {
    const w = this.config.wechat;
    if (!this._privateKey) {
      const pemText = normalizePem(w.privateKeyPem || (await readKeyFile(w.privateKeyPath)), "PRIVATE KEY");
      if (!pemText) throw new Error("missing merchant private key");
      this._privateKey = createPrivateKey(pemText);
    }
    if (!this._publicKey) {
      const pemText = normalizePem(
        w.platformPublicKeyPem || (await readKeyFile(w.platformPublicKeyPath)),
        "PUBLIC KEY"
      );
      if (!pemText) throw new Error("missing platform public key");
      this._publicKey = createPublicKey(pemText);
    }
    return { privateKey: this._privateKey, publicKey: this._publicKey };
  }

  _sign(message, privateKey) {
    return createSign("RSA-SHA256").update(message, "utf8").sign(privateKey, "base64");
  }

  _authorization(method, urlPath, body, timestamp, nonce) {
    const payload = `${method}\n${urlPath}\n${timestamp}\n${nonce}\n${body}\n`;
    const signature = this._sign(payload, this._privateKey);
    const w = this.config.wechat;
    return (
      `WECHATPAY2-SHA256-RSA2048 mchid="${w.mchId}",` +
      `nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${w.serialNo}"`
    );
  }

  async _signedRequest(method, urlPath, body) {
    const { privateKey } = await this._loadKeys();
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = nonceStr();
    const bodyText = body === undefined ? "" : JSON.stringify(body);
    const headers = {
      accept: "application/json",
      authorization: this._authorization(method, urlPath, bodyText, timestamp, nonce),
      "user-agent": "anbot-pay/0.1",
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    return fetchUpstream(`${this.config.wechat.baseUrl}${urlPath}`, {
      method,
      headers,
      body: bodyText || undefined,
      timeoutMs: this.config.upstreamTimeoutMs,
    });
  }

  // Create a Native payment. Input: { outTradeNo, amountFen, description }.
  // Returns { codeUrl, prepayId, status }.
  async createNativeOrder({ outTradeNo, amountFen, description }) {
    const w = this.config.wechat;
    const cleanDescription = String(description || "Anbot subscription")
      .replace(/[^\u0020-\u007E\u00A0-\uFFFF]/g, "")
      .slice(0, 127);
    const body = {
      appid: w.appId,
      mchid: w.mchId,
      description: cleanDescription,
      out_trade_no: outTradeNo,
      notify_url: w.notifyUrl,
      amount: { total: Math.round(amountFen), currency: "CNY" },
    };
    const res = await this._signedRequest("POST", NATIVE_PATH, body);
    if (res.status < 200 || res.status >= 300) {
      this.log.record("wechat-order", { upstreamStatus: res.status, reason: "non-2xx" });
      return { ok: false, status: res.status, codeUrl: "", prepayId: "" };
    }
    const payload = res.json ?? {};
    const codeUrl = String(payload.code_url || "");
    if (!codeUrl) {
      this.log.record("wechat-order", { upstreamStatus: res.status, reason: "no-code-url" });
      return { ok: false, status: res.status, codeUrl: "", prepayId: "" };
    }
    return {
      ok: true,
      status: res.status,
      codeUrl,
      prepayId: String(payload.prepay_id || ""),
    };
  }

  // Verify the notify signature against the WeChat platform public key.
  async verifyNotify({ timestamp, nonce, signature, body }) {
    const w = this.config.wechat;
    if (w.mock) return true;
    if (!timestamp || !nonce || !signature) return false;
    const { publicKey } = await this._loadKeys();
    const message = `${timestamp}\n${nonce}\n${body}\n`;
    try {
      return createVerify("RSA-SHA256")
        .update(message, "utf8")
        .verify(publicKey, Buffer.from(signature, "base64"));
    } catch {
      return false;
    }
  }

  // Decrypt the notify resource with the APIv3 key (AES-256-GCM).
  decryptResource(resource) {
    const key = Buffer.from(this.config.wechat.apiV3Key, "utf8");
    const nonce = Buffer.from(String(resource?.nonce || ""), "utf8");
    const associatedData = Buffer.from(String(resource?.associated_data || ""), "utf8");
    const ciphertext = Buffer.from(String(resource?.ciphertext || ""), "base64");
    const authTag = ciphertext.subarray(ciphertext.length - 16);
    const data = ciphertext.subarray(0, ciphertext.length - 16);
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(authTag);
    if (associatedData.length) decipher.setAAD(associatedData);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]);
    return JSON.parse(plain.toString("utf8"));
  }

  // Parse a raw notify body. Returns { ok, status, reason, event }.
  async parseNotify(rawBody, headers) {
    const timestamp = headers["wechatpay-timestamp"];
    const nonce = headers["wechatpay-nonce"];
    const signature = headers["wechatpay-signature"];

    const valid = await this.verifyNotify({ timestamp, nonce, signature, body: rawBody });
    if (!valid) return { ok: false, status: 401, reason: "signature verification failed" };

    let envelope;
    try {
      envelope = JSON.parse(rawBody);
    } catch {
      return { ok: false, status: 400, reason: "invalid notify body" };
    }

    let resource;
    try {
      resource = this.decryptResource(envelope.resource);
    } catch (err) {
      return { ok: false, status: 400, reason: "resource decryption failed" };
    }

    const event = {
      outTradeNo: String(resource.out_trade_no || ""),
      transactionId: String(resource.transaction_id || "").slice(0, 64),
      tradeState: String(resource.trade_state || ""),
      amountFen: Number(resource.amount?.total ?? 0),
      currency: String(resource.amount?.currency || "CNY"),
      appid: String(resource.appid || ""),
      mchid: String(resource.mchid || ""),
    };
    return { ok: true, status: 200, reason: "", event };
  }

  // Active query fallback: GET /v3/pay/transactions/out-trade-no/{no}?mchid=…
  async queryTransaction(outTradeNo) {
    const urlPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}?mchid=${encodeURIComponent(this.config.wechat.mchId)}`;
    const res = await this._signedRequest("GET", urlPath, undefined);
    if (res.status !== 200) {
      this.log.record("wechat-query", { upstreamStatus: res.status, reason: "non-2xx" });
      return { ok: false, status: res.status, event: null };
    }
    const payload = res.json ?? {};
    return {
      ok: true,
      status: res.status,
      event: {
        outTradeNo: String(payload.out_trade_no || outTradeNo),
        transactionId: String(payload.transaction_id || "").slice(0, 64),
        tradeState: String(payload.trade_state || ""),
        amountFen: Number(payload.amount?.total ?? 0),
        currency: String(payload.amount?.currency || "CNY"),
        appid: String(payload.appid || ""),
        mchid: String(payload.mchid || ""),
      },
    };
  }
}
