import crypto from "node:crypto";

export function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function hmacHex(secret, value) {
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}

export function hmacBase64(secret, value) {
  return crypto.createHmac("sha256", secret).update(value).digest("base64");
}

export function verifyShopifyQuery(query, secret) {
  const received = query.get("hmac") || "";
  const message = [...query.entries()]
    .filter(([key]) => key !== "hmac" && key !== "signature")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  return safeEqual(received, hmacHex(secret, message));
}

export function verifyWebhook(rawBody, receivedHmac, secret) {
  return safeEqual(receivedHmac || "", hmacBase64(secret, rawBody));
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function encryptionKey(masterKey) {
  return crypto.createHash("sha256").update(masterKey).digest();
}

export function encrypt(value, masterKey) {
  if (!value) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(masterKey), iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

export function decrypt(value, masterKey) {
  if (!value) return "";
  const [iv, tag, ciphertext] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(masterKey), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function signCookie(shop, secret) {
  return `${encodeURIComponent(shop)}.${hmacHex(secret, shop)}`;
}

export function readSignedCookie(value, secret) {
  if (!value) return null;
  const split = value.lastIndexOf(".");
  if (split < 1) return null;
  const shop = decodeURIComponent(value.slice(0, split));
  return safeEqual(value.slice(split + 1), hmacHex(secret, shop)) ? shop : null;
}
