import test from "node:test";
import assert from "node:assert/strict";
import { decrypt, encrypt, hmacHex, verifyShopifyQuery, verifyWebhook } from "../src/security.js";

test("encrypts and decrypts secrets", () => {
  const encrypted = encrypt("secret value", "a".repeat(32));
  assert.notEqual(encrypted, "secret value");
  assert.equal(decrypt(encrypted, "a".repeat(32)), "secret value");
});

test("verifies Shopify OAuth query HMAC", () => {
  const query = new URLSearchParams({ code: "abc", shop: "test.myshopify.com", timestamp: "123" });
  query.set("hmac", hmacHex("secret", "code=abc&shop=test.myshopify.com&timestamp=123"));
  assert.equal(verifyShopifyQuery(query, "secret"), true);
});

test("verifies webhook HMAC", async () => {
  const body = Buffer.from('{"id":1}');
  const { hmacBase64 } = await import("../src/security.js");
  assert.equal(verifyWebhook(body, hmacBase64("secret", body), "secret"), true);
});
