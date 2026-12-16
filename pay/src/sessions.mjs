// Proxy sessions. The client holds only an opaque `sess_…` token; the
// upstream nap_ token stays in the server-side store (0600) and is never
// returned to the client.

import { createHmac } from "node:crypto";
import { randomBase64Url, constantTimeEqual } from "./util.mjs";
import { ERR } from "./errors.mjs";

export class SessionService {
  constructor(store, config, log) {
    this.store = store;
    this.config = config;
    this.log = log;
    this.cache = new Map();
  }

  _tag(id) {
    return createHmac("sha256", this.config.sessionSecret).update(id).digest("base64url");
  }

  async _load() {
    if (this.cache.size > 0) return this.cache;
    const raw = await this.store.readJson("sessions.json", {});
    for (const [id, record] of Object.entries(raw)) this.cache.set(id, record);
    return this.cache;
  }

  async _persist() {
    const out = Object.fromEntries(this.cache);
    await this.store.writeJson("sessions.json", out);
  }

  async create({ upstreamToken, userId, username, displayName }) {
    const id = randomBase64Url(32);
    const now = Date.now();
    const record = {
      upstreamToken,
      userId,
      username,
      displayName,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.config.sessionTtlMs).toISOString(),
      revoked: false,
      tag: this._tag(id),
    };
    this.cache.set(id, record);
    await this._persist();
    return {
      session: `sess_${id}`,
      expiresAt: record.expiresAt,
      user: { id: userId, username, displayName },
    };
  }

  async resolve(authorization) {
    if (!authorization) throw ERR.SESSION_REQUIRED();
    const match = /^Bearer\s+sess_([A-Za-z0-9_\-]+)$/.exec(authorization.trim());
    if (!match) throw ERR.SESSION_INVALID();
    const id = match[1];

    await this._load();
    const record = this.cache.get(id);
    if (!record || record.revoked || !constantTimeEqual(record.tag, this._tag(id))) {
      throw ERR.SESSION_INVALID();
    }
    if (Date.parse(record.expiresAt) <= Date.now()) {
      throw ERR.SESSION_INVALID();
    }
    return { id, ...record };
  }

  async revoke(id) {
    await this._load();
    const record = this.cache.get(id);
    if (!record) throw ERR.SESSION_INVALID();
    record.revoked = true;
    await this._persist();
  }
}
