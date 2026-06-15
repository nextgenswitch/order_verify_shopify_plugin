import test from "node:test";
import assert from "node:assert/strict";
import { decrypt, encrypt, hmacHex, verifyShopifyQuery, verifyWebhook } from "../src/security.js";

test("encrypts and decrypts secrets", async () => {
  const encrypted = await encrypt("secret value", "a".repeat(32));
  assert.notEqual(encrypted, "secret value");
  assert.equal(await decrypt(encrypted, "a".repeat(32)), "secret value");
});

test("verifies Shopify OAuth query HMAC", async () => {
  const query = new URLSearchParams({ code: "abc", shop: "test.myshopify.com", timestamp: "123" });
  query.set("hmac", await hmacHex("secret", "code=abc&shop=test.myshopify.com&timestamp=123"));
  assert.equal(await verifyShopifyQuery(query, "secret"), true);
});

test("verifies webhook HMAC", async () => {
  const body = '{"id":1}';
  const { hmacBase64 } = await import("../src/security.js");
  assert.equal(await verifyWebhook(body, await hmacBase64("secret", body), "secret"), true);
});
