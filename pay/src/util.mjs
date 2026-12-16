import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { ERR } from "./errors.mjs";

export function randomBase64Url(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(input) {
  return createHash("sha256").update(input).digest("hex");
}

export function constantTimeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function sendOk(res, value) {
  sendJson(res, 200, { ok: true, value });
}

export function sendError(res, err) {
  const code = err.code || "UPSTREAM_ERROR";
  const message = err.message || "Internal error";
  const error = { code, message };
  if (err.details) error.details = err.details;
  sendJson(res, err.httpStatus || 500, { ok: false, error });
}

export async function readRawBody(req, maxBytes = 256 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw ERR.BAD_REQUEST("request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readJsonBody(req, maxBytes = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw ERR.BAD_REQUEST("request body too large");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw ERR.BAD_REQUEST("invalid JSON body");
  }
}

// Fetch with an explicit timeout and an optional response-size cap.
// `maxBytes` caps the accumulated body; excess bytes are discarded.
export async function fetchUpstream(url, options = {}) {
  const {
    method = "GET",
    headers = {},
    body,
    timeoutMs = 15000,
    maxBytes = Infinity,
    redirect = "follow",
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method,
      headers,
      body,
      redirect,
      signal: controller.signal,
      // The proxy talks to its own upstream; no browser-style credentials.
      credentials: "omit",
    });

    const chunks = [];
    let size = 0;
    const reader = response.body?.getReader();
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size <= maxBytes) chunks.push(Buffer.from(value));
      }
    }
    const buffer = Buffer.concat(chunks);
    const text = buffer.toString("utf8");
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return {
      status: response.status,
      headers: response.headers,
      buffer,
      text,
      json,
      truncated: size > maxBytes,
      finalUrl: response.url,
    };
  } catch (err) {
    if (err.name === "AbortError") {
      throw Object.assign(new Error("upstream timeout"), { code: "UPSTREAM_ERROR", upstream: true });
    }
    throw Object.assign(new Error("upstream network error"), {
      code: "UPSTREAM_ERROR",
      upstream: true,
      cause: err,
    });
  } finally {
    clearTimeout(timer);
  }
}
