// Security utilities — Cloudflare Workers (Web Crypto API).
// All HMAC / encryption functions are async because crypto.subtle returns Promises.

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  return bytes;
}

function toBase64(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

function toBase64Url(buffer) {
  return toBase64(buffer).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64(str) {
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function fromBase64Url(str) {
  return fromBase64(str.replace(/-/g, "+").replace(/_/g, "/"));
}

export function safeEqual(a, b) {
  const left = new TextEncoder().encode(String(a));
  const right = new TextEncoder().encode(String(b));
  if (left.length !== right.length) return false;
  let result = 0;
  for (let i = 0; i < left.length; i++) result |= left[i] ^ right[i];
  return result === 0;
}

async function importHmacKey(secret) {
  const keyData = new TextEncoder().encode(secret);
  return crypto.subtle.importKey("raw", keyData, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

export async function hmacHex(secret, value) {
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return toHex(signature);
}

export async function hmacBase64(secret, value) {
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return toBase64(signature);
}

export async function verifyShopifyQuery(query, secret) {
  const received = query.get("hmac") || "";
  const message = [...query.entries()]
    .filter(([key]) => key !== "hmac" && key !== "signature")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  return safeEqual(received, await hmacHex(secret, message));
}

export async function verifyWebhook(rawBody, receivedHmac, secret) {
  return safeEqual(receivedHmac || "", await hmacBase64(secret, rawBody));
}

export function randomToken(bytes = 32) {
  const array = new Uint8Array(bytes);
  crypto.getRandomValues(array);
  return toBase64Url(array);
}

async function encryptionKey(masterKey) {
  const rawHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(masterKey));
  return crypto.subtle.importKey("raw", rawHash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encrypt(value, masterKey) {
  if (!value) return "";
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(masterKey);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(String(value)));
  // AES-GCM in Web Crypto appends the 16-byte auth tag to the ciphertext.
  // Split them to maintain the original iv.tag.ciphertext format.
  const combined = new Uint8Array(ciphertext);
  const encrypted = combined.slice(0, combined.length - 16);
  const tag = combined.slice(combined.length - 16);
  return [toBase64Url(iv), toBase64Url(tag), toBase64Url(encrypted)].join(".");
}

export async function decrypt(value, masterKey) {
  if (!value) return "";
  const [ivStr, tagStr, ciphertextStr] = value.split(".");
  const iv = fromBase64Url(ivStr);
  const tag = fromBase64Url(tagStr);
  const ciphertext = fromBase64Url(ciphertextStr);
  // Reassemble: Web Crypto expects ciphertext + tag concatenated.
  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext, 0);
  combined.set(tag, ciphertext.length);
  const key = await encryptionKey(masterKey);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, combined);
  return new TextDecoder().decode(plaintext);
}

export function signCookie(shop, secret) {
  // Returns a Promise<string> — caller must await.
  return hmacHex(secret, shop).then((mac) => `${encodeURIComponent(shop)}.${mac}`);
}

export async function readSignedCookie(value, secret) {
  if (!value) return null;
  const split = value.lastIndexOf(".");
  if (split < 1) return null;
  const shop = decodeURIComponent(value.slice(0, split));
  return safeEqual(value.slice(split + 1), await hmacHex(secret, shop)) ? shop : null;
}
