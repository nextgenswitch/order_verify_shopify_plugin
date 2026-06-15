import fs from "node:fs/promises";
import path from "node:path";

const EMPTY = { shops: {}, calls: {}, oauthStates: {} };

export class Store {
  constructor(file) {
    this.file = file;
    this.data = structuredClone(EMPTY);
    this.writeChain = Promise.resolve();
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    try {
      this.data = { ...structuredClone(EMPTY), ...JSON.parse(await fs.readFile(this.file, "utf8")) };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await this.persist();
    }
  }

  async persist() {
    this.writeChain = this.writeChain.then(async () => {
      const temp = `${this.file}.tmp`;
      await fs.writeFile(temp, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
      await fs.rename(temp, this.file);
    });
    return this.writeChain;
  }

  getShop(shop) { return this.data.shops[shop] || null; }
  getCall(shop, orderId) { return this.data.calls[`${shop}:${orderId}`] || null; }

  async setShop(shop, value) {
    this.data.shops[shop] = { ...(this.data.shops[shop] || {}), ...value, updatedAt: new Date().toISOString() };
    await this.persist();
    return this.data.shops[shop];
  }

  async deleteShop(shop) {
    delete this.data.shops[shop];
    for (const key of Object.keys(this.data.calls)) if (key.startsWith(`${shop}:`)) delete this.data.calls[key];
    await this.persist();
  }

  async setCall(shop, orderId, value) {
    const key = `${shop}:${orderId}`;
    this.data.calls[key] = { ...(this.data.calls[key] || {}), ...value, shop, orderId, updatedAt: new Date().toISOString() };
    await this.persist();
    return this.data.calls[key];
  }

  async createOAuthState(shop, state) {
    this.data.oauthStates[state] = { shop, expiresAt: Date.now() + 10 * 60 * 1000 };
    await this.persist();
  }

  async consumeOAuthState(state, shop) {
    const value = this.data.oauthStates[state];
    delete this.data.oauthStates[state];
    await this.persist();
    return Boolean(value && value.shop === shop && value.expiresAt > Date.now());
  }
}
