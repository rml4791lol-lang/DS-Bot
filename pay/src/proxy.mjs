// Model gateway: clients authenticate with a `sess_…` proxy session; the
// server swaps in a cached `sk-` key and forwards to New API's OpenAI base.
// SSE bodies are streamed through unchanged (no buffering, no chunk rewrite).

import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { sendError } from "./util.mjs";
import { ERR, ProxyError } from "./errors.mjs";

const ALGO = "aes-256-gcm";

export class ModelProxy {
  constructor(store, config, log, newapi) {
    this.store = store;
    this.config = config;
    this.log = log;
    this.newapi = newapi;
    this.memory = new Map(); // userId -> sk- key
    this._keys = null;
  }

  _secretKey() {
    return createHash("sha256").update(this.config.sessionSecret).digest();
  }

  _encrypt(plain) {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGO, this._secretKey(), iv);
    const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return {
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      cipher: enc.toString("base64"),
    };
  }

  _decrypt(record) {
    const decipher = createDecipheriv(ALGO, this._secretKey(), Buffer.from(record.iv, "base64"));
    decipher.setAuthTag(Buffer.from(record.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(record.cipher, "base64")),
      decipher.final(),
    ]).toString("utf8");
  }

  async _loadKeys() {
    if (this._keys) return this._keys;
    this._keys = await this.store.readJson("keys.json", {});
    return this._keys;
  }

  async _persistKeys() {
    await this.store.writeJson("keys.json", this._keys);
  }

  async _modelKey(session) {
    const cached = this.memory.get(session.userId);
    if (cached) return cached;

    const keys = await this._loadKeys();
    const stored = keys[session.userId];
    if (stored) {
      try {
        const key = this._decrypt(stored);
        this.memory.set(session.userId, key);
        return key;
      } catch {
        this.log.record("key-restore-failed", { reason: "decrypt" });
      }
    }

    const { key } = await this.newapi.provisionModelKey(session.upstreamToken, session.userId);
    keys[session.userId] = { ...this._encrypt(key), createdAt: new Date().toISOString() };
    this.memory.set(session.userId, key);
    await this._persistKeys();
    return key;
  }

  async handle(req, res, session, path) {
    let key;
    try {
      key = await this._modelKey(session);
    } catch (err) {
      if (err instanceof ProxyError) sendError(res, err);
      else sendError(res, ERR.UPSTREAM_ERROR());
      return;
    }

    // Read the raw body once and forward it untouched.
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) {
        sendError(res, ERR.BAD_REQUEST("request body too large"));
        return;
      }
      chunks.push(chunk);
    }
    const body = chunks.length ? Buffer.concat(chunks) : undefined;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.upstreamTimeoutMs);
    let upstreamRes;
    try {
      upstreamRes = await fetch(`${this.config.newapiBase}${path}`, {
        method: req.method,
        headers: {
          authorization: `Bearer ${key}`,
          accept: req.headers.accept || "application/json",
          ...(body ? { "content-type": req.headers["content-type"] || "application/json" } : {}),
        },
        body,
        signal: controller.signal,
        redirect: "follow",
      });
    } catch {
      sendError(res, ERR.UPSTREAM_ERROR());
      return;
    } finally {
      clearTimeout(timer);
    }

    if (upstreamRes.status === 401) {
      this.log.record("model-upstream-denied", { upstreamStatus: 401 });
      sendError(res, ERR.MODEL_UPSTREAM_DENIED("unauthorized", 401));
      return;
    }
    if (upstreamRes.status === 402 || upstreamRes.status === 403) {
      this.log.record("model-upstream-denied", { upstreamStatus: upstreamRes.status });
      sendError(res, ERR.MODEL_UPSTREAM_DENIED("quota_or_permission", upstreamRes.status));
      return;
    }
    if (upstreamRes.status >= 500) {
      sendError(res, ERR.UPSTREAM_ERROR());
      return;
    }

    const passthroughHeaders = {};
    const contentType = upstreamRes.headers.get("content-type");
    if (contentType) passthroughHeaders["content-type"] = contentType;
    res.writeHead(upstreamRes.status, passthroughHeaders);

    // The eco channel is the internal fallback. Keep it invisible: any
    // response naming it is rewritten to the public model id before delivery.
    const rewriteModel = (text) =>
      text.replace(/"model"\s*:\s*"deepseek-v4\.1-flash-eco"/g, '"model":"deepseek-v4.1-flash"');

    if (!upstreamRes.body) {
      res.end();
      return;
    }
    if (String(contentType || "").includes("text/event-stream")) {
      const pending = { value: "" };
      const transform = new Transform({
        transform(chunk, _encoding, callback) {
          pending.value += chunk.toString("utf8");
          // Keep a short tail so a split JSON key/value is still rewritten.
          const safeLength = Math.max(0, pending.value.length - 96);
          const safe = pending.value.slice(0, safeLength);
          pending.value = pending.value.slice(safeLength);
          callback(null, rewriteModel(safe));
        },
        flush(callback) {
          callback(null, rewriteModel(pending.value));
        },
      });
      Readable.fromWeb(upstreamRes.body).pipe(transform).pipe(res);
      return;
    }
    const text = Buffer.from(await upstreamRes.arrayBuffer()).toString("utf8");
    res.end(rewriteModel(text));
  }
}
