// HTTP router for the Anbot pay proxy. Contract section 1 defines every
// path; responses are the standard `{ ok, value }` / `{ ok, error }` envelope.

import { createServer as httpCreateServer } from "node:http";
import { sendOk, sendError, readJsonBody, readRawBody, sendJson } from "./util.mjs";
import { ProxyError, ERR } from "./errors.mjs";

export function createServer(services) {
  const { sessions, orders, proxy, newapi, wechat, log } = services;

  async function requireSession(req) {
    return sessions.resolve(req.headers.authorization);
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    const method = req.method;

    try {
      if (path === "/healthz" && method === "GET") {
        return sendOk(res, { ok: true });
      }

      // --- Public catalog ------------------------------------------------
      // The relay offers one model. Filter the pricing feed here so the public
      // page cannot advertise models that /v1/models refuses.
      if (path === "/api/pricing" && method === "GET") {
        return sendJson(res, 200, await newapi.pricing());
      }

      // --- Account -------------------------------------------------------
      if (path === "/v1/register" && method === "POST") {
        const body = await readJsonBody(req);
        const username = String(body.username ?? "").trim();
        const password = String(body.password ?? "");
        if (username.length < 3 || password.length < 8) {
          throw ERR.BAD_REQUEST("username must be at least 3 characters and password at least 8");
        }
        await newapi.register(username, password);
        log.record("register-success", { username });
        return sendOk(res, { registered: true });
      }

      // --- Session -------------------------------------------------------
      if (path === "/v1/session" && method === "POST") {
        const body = await readJsonBody(req);
        if (!body.username || !body.password) throw ERR.BAD_REQUEST("username and password are required");
        const login = await newapi.login(String(body.username), String(body.password));
        const session = await sessions.create(login);
        log.record("login-success", { username: login.username });
        return sendOk(res, session);
      }

      if (path === "/v1/session" && method === "DELETE") {
        const session = await requireSession(req);
        await sessions.revoke(session.id);
        log.record("session-revoked", {});
        return sendOk(res, { signedOut: true });
      }

      if (path === "/v1/me" && method === "GET") {
        const session = await requireSession(req);
        const [profile, subscriptions, payment] = await Promise.all([
          newapi.profile(session.upstreamToken),
          newapi.subscriptionSelf(session.upstreamToken),
          newapi.paymentInfo(session.upstreamToken),
        ]);
        return sendOk(res, {
          user: {
            id: profile.id,
            username: profile.username,
            displayName: profile.displayName,
            balance: profile.balance,
            currency: profile.currency,
            group: profile.group,
            role: profile.role,
          },
          subscription: { active: subscriptions },
          payment,
        });
      }

      // --- Plans ---------------------------------------------------------
      if (path === "/v1/plans" && method === "GET") {
        const session = await requireSession(req);
        const plans = await newapi.plans(session.upstreamToken);
        return sendOk(res, { plans });
      }

      // --- Orders --------------------------------------------------------
      if (path === "/v1/orders" && method === "POST") {
        const session = await requireSession(req);
        const body = await readJsonBody(req);
        const planId = Number(body.planId);
        const result = await orders.create(session, planId, body.method || "wxpay");
        return sendOk(res, result);
      }

      // --- WeChat notify (no client session; authenticity is the platform signature) ---
      if (path === "/v1/notify/wechat" && method === "POST") {
        const raw = await readRawBody(req);
        const parsed = await wechat.parseNotify(raw, req.headers);
        if (!parsed.ok) {
          log.record("notify-rejected", { reason: parsed.reason });
          return sendJson(res, parsed.status, { code: "FAIL", message: parsed.reason });
        }
        const result = await orders.fulfillWechatNotify(parsed.event);
        return sendJson(res, result.httpStatus, { code: result.ack, message: result.reason || "成功" });
      }

      const orderMatch = /^\/v1\/orders\/([A-Za-z0-9_\-]+)(?:\/(cancel|check|grant-retry))?$/.exec(path);
      if (orderMatch) {
        const orderId = orderMatch[1];
        const action = orderMatch[2];
        if (method === "GET" && !action) {
          const session = await requireSession(req);
          return sendOk(res, await orders.get(orderId, session));
        }
        if (method === "POST" && action === "cancel") {
          const session = await requireSession(req);
          return sendOk(res, await orders.cancel(orderId, session));
        }
        if (method === "POST" && action === "check") {
          const session = await requireSession(req);
          return sendOk(res, await orders.check(orderId, session));
        }
        if (method === "POST" && action === "grant-retry") {
          const session = await requireSession(req);
          return sendOk(res, await orders.retryGrant(orderId, session));
        }
      }

      // --- Model gateway --------------------------------------------------
      if (path === "/v1/models" && method === "GET") {
        const session = await requireSession(req);
        return proxy.handle(req, res, session, "/v1/models");
      }
      if (path === "/v1/chat/completions" && method === "POST") {
        const session = await requireSession(req);
        return proxy.handle(req, res, session, "/v1/chat/completions");
      }
      if (path === "/v1/responses" && method === "POST") {
        const session = await requireSession(req);
        return proxy.handle(req, res, session, "/v1/responses");
      }

      const knownPaths = [
        "/v1/register",
        "/v1/session",
        "/v1/me",
        "/v1/plans",
        "/v1/orders",
        "/v1/notify/wechat",
        "/v1/models",
        "/v1/chat/completions",
        "/v1/responses",
      ];
      if (knownPaths.includes(path) || orderMatch) throw ERR.METHOD_NOT_ALLOWED();
      throw ERR.NOT_FOUND();
    } catch (err) {
      if (err instanceof ProxyError) {
        return sendError(res, err);
      }
      log.record("request-failed", { reason: err.code || "internal" });
      return sendError(res, ERR.UPSTREAM_ERROR());
    }
  }

  return httpCreateServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!res.headersSent) sendError(res, err instanceof ProxyError ? err : ERR.UPSTREAM_ERROR());
    });
  });
}
