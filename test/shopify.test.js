import test from "node:test";
import assert from "node:assert/strict";
import { normalizeShop } from "../src/shopify.js";

test("normalizes Shopify shop domains", () => {
  assert.equal(normalizeShop("HTTPS://Example-Store.myshopify.com/"), "example-store.myshopify.com");
  assert.throws(() => normalizeShop("example.com"), /Invalid Shopify shop domain/);
});
