// On-disk persistence for sessions, orders and the sk- cache.
// Files are written atomically and tightened to 0600; directories 0700.

import { mkdir, readFile, writeFile, rename, chmod } from "node:fs/promises";
import { join } from "node:path";

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.ordersDir = join(dir, "orders");
  }

  async init() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await mkdir(this.ordersDir, { recursive: true, mode: 0o700 });
    await this._tighten(join(this.dir, "sessions.json"));
    await this._tighten(join(this.dir, "keys.json"));
  }

  async _tighten(file) {
    try {
      await chmod(file, 0o600);
    } catch {
      // File does not exist yet; permission applies on next write.
    }
  }

  async readJson(name, fallback) {
    const file = join(this.dir, name);
    try {
      const text = await readFile(file, "utf8");
      return JSON.parse(text);
    } catch {
      return fallback;
    }
  }

  async writeJson(name, data) {
    const file = join(this.dir, name);
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, file);
    return file;
  }

  async listOrderIds() {
    try {
      const { readdir } = await import("node:fs/promises");
      const entries = await readdir(this.ordersDir);
      return entries.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5));
    } catch {
      return [];
    }
  }

  // Cross-order idempotency: find an order already holding this
  // (provider, transaction_id) pair.
  async findByTransaction(provider, transactionId) {
    if (!transactionId) return null;
    const ids = await this.listOrderIds();
    for (const id of ids) {
      const order = await this.readOrder(id);
      if (
        order &&
        order.provider === provider &&
        order.transactionId === transactionId
      ) {
        return order;
      }
    }
    return null;
  }

  async readOrder(orderId) {
    const file = join(this.ordersDir, `${orderId}.json`);
    try {
      const text = await readFile(file, "utf8");
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async writeOrder(order) {
    const file = join(this.ordersDir, `${order.orderId}.json`);
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(order, null, 2), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, file);
    await this._tighten(file);
  }
}
