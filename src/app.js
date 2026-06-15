import { URL } from "node:url";
import { decrypt, encrypt, hmacHex, randomToken, readSignedCookie, safeEqual, signCookie, verifyShopifyQuery, verifyWebhook } from "./security.js";
import { cancelOrder, exchangeAccessToken, getOrder, normalizeShop, recordVerification, registerWebhooks, requireAccessScopes } from "./shopify.js";
import { placeNextGenCall } from "./nextgen.js";
import { adminPage } from "./html.js";
import { dtmfResponse, initialPrompt } from "./xml.js";
import { mapProviderStatus, orderTrigger } from "./status.js";

const COOKIE = "ovc_shop";
const SETTINGS_KEYS = ["apiUrl", "fromNumber", "supportNumber", "audioPrompt", "audioConfirmed", "audioCancelled", "audioTransferred", "audioInvalid", "audioNoInput"];

function send(res, status, body, contentType = "text/plain; charset=utf-8", headers = {}) {
  res.writeHead(status, { "Content-Type": contentType, "Content-Length": Buffer.byteLength(body), ...headers });
  res.end(body);
}

function redirect(res, location, headers = {}) {
  res.writeHead(302, { Location: location, ...headers });
  res.end();
}

async function readBody(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Request body too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || "").split(";").filter(Boolean).map((item) => {
    const index = item.indexOf("=");
    return [item.slice(0, index).trim(), item.slice(index + 1).trim()];
  }));
}

function shopFromSession(req, config) {
  return readSignedCookie(cookies(req)[COOKIE], config.apiSecret);
}

function cookieHeader(shop, config) {
  const secure = config.appUrl.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE}=${signCookie(shop, config.apiSecret)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`;
}

function publicSettings(shopRecord, config) {
  const settings = shopRecord?.settings || {};
  return {
    ...settings,
    apiKey: settings.apiKeyEnc ? decrypt(settings.apiKeyEnc, config.masterKey) : "",
    apiSecret: settings.apiSecretEnc ? decrypt(settings.apiSecretEnc, config.masterKey) : "",
  };
}

function accessToken(shopRecord, config) {
  return decrypt(shopRecord.accessTokenEnc, config.masterKey);
}

function callbackUrl(config, kind, shop, orderId, token) {
  return `${config.appUrl}/callbacks/${kind}/${encodeURIComponent(shop)}/${encodeURIComponent(orderId)}?token=${encodeURIComponent(token)}`;
}

function phoneFromOrder(order) {
  return String(order.billing_address?.phone || order.billingAddress?.phone || order.phone || order.customer?.phone || "").replace(/[^0-9+]/g, "");
}

async function syncStatus(config, store, shop, orderId, status, extra = {}) {
  const shopRecord = store.getShop(shop);
  await store.setCall(shop, orderId, { status, ...extra });
  if (!shopRecord) return;
  try {
    await recordVerification(config, shop, accessToken(shopRecord, config), orderId, status, extra.callId, extra.lastError);
  } catch (error) {
    console.error("Could not record Shopify verification status", { shop, orderId, error: error.message });
  }
}

async function placeVerificationCall(config, store, shop, order, force = false) {
  const orderId = String(order.id || "").replace(/^gid:\/\/shopify\/Order\//, "");
  const shopRecord = store.getShop(shop);
  if (!shopRecord) throw new Error("Shop is not installed");
  const settings = publicSettings(shopRecord, config);
  for (const key of ["apiUrl", "apiKey", "apiSecret", "fromNumber"]) {
    if (!settings[key]) throw new Error("NextGenSwitch settings are incomplete");
  }
  const existing = store.getCall(shop, orderId);
  if (!force && existing?.requestedAt) return existing;
  const phone = phoneFromOrder(order);
  if (!phone) throw new Error("The order has no valid phone number");

  const callbackToken = randomToken();
  const dtmfUrl = callbackUrl(config, "dtmf", shop, orderId, callbackToken);
  const statusUrl = callbackUrl(config, "status", shop, orderId, callbackToken);
  await syncStatus(config, store, shop, orderId, "initiating", {
    orderName: order.name || existing?.orderName || `#${orderId}`,
    phone,
    requestedAt: new Date().toISOString(),
    callbackTokenHash: hmacHex(config.masterKey, callbackToken),
    lastError: "",
  });

  try {
    const result = await placeNextGenCall(settings, {
      to: phone,
      statusCallback: statusUrl,
      responseXml: initialPrompt(dtmfUrl, settings),
    });
    return await syncStatus(config, store, shop, orderId, "initiated", { callId: result.callId });
  } catch (error) {
    await syncStatus(config, store, shop, orderId, "failed", { lastError: error.message });
    throw error;
  }
}

function validCallback(store, config, shop, orderId, token) {
  const call = store.getCall(shop, orderId);
  return call && safeEqual(call.callbackTokenHash, hmacHex(config.masterKey, token || ""));
}

function csrfToken(config, shop) {
  return hmacHex(config.masterKey, `csrf:${shop}`);
}

function validCsrf(config, shop, form) {
  return safeEqual(form.get("csrf") || "", csrfToken(config, shop));
}

export function createApp(config, store) {
  return async function app(req, res) {
    try {
      const url = new URL(req.url, config.appUrl);

      if (req.method === "GET" && url.pathname === "/health") return send(res, 200, "OK");

      if (req.method === "GET" && url.pathname === "/auth") {
        const shop = normalizeShop(url.searchParams.get("shop"));
        const state = randomToken(24);
        await store.createOAuthState(shop, state);
        const auth = new URL(`https://${shop}/admin/oauth/authorize`);
        auth.searchParams.set("client_id", config.apiKey);
        auth.searchParams.set("scope", config.scopes);
        auth.searchParams.set("redirect_uri", `${config.appUrl}/auth/callback`);
        auth.searchParams.set("state", state);
        return redirect(res, auth.toString());
      }

      if (req.method === "GET" && url.pathname === "/auth/callback") {
        const shop = normalizeShop(url.searchParams.get("shop"));
        if (!verifyShopifyQuery(url.searchParams, config.apiSecret)) return send(res, 403, "Invalid Shopify signature");
        if (!await store.consumeOAuthState(url.searchParams.get("state"), shop)) return send(res, 403, "Invalid or expired OAuth state");
        const token = await exchangeAccessToken(config, shop, url.searchParams.get("code"));
        const requiredScopes = config.scopes.split(",").map((scope) => scope.trim()).filter(Boolean);
        await requireAccessScopes(shop, token, requiredScopes);
        await store.setShop(shop, { accessTokenEnc: encrypt(token, config.masterKey), installedAt: new Date().toISOString() });
        await registerWebhooks(config, shop, token);
        return redirect(res, "/", { "Set-Cookie": cookieHeader(shop, config) });
      }

      if (req.method === "POST" && url.pathname.startsWith("/webhooks/")) {
        const raw = await readBody(req);
        if (!verifyWebhook(raw, req.headers["x-shopify-hmac-sha256"], config.apiSecret)) return send(res, 401, "Invalid webhook signature");
        const shop = normalizeShop(req.headers["x-shopify-shop-domain"]);
        const payload = JSON.parse(raw.toString("utf8"));
        send(res, 200, "OK");
        if (url.pathname === "/webhooks/app-uninstalled") return void store.deleteShop(shop).catch(console.error);
        if (url.pathname === "/webhooks/shop-redact") return void store.deleteShop(shop).catch(console.error);
        if (["/webhooks/customers-data-request", "/webhooks/customers-redact"].includes(url.pathname)) return;
        const shopRecord = store.getShop(shop);
        const settings = publicSettings(shopRecord, config);
        const orderId = String(payload.id);
        const trigger = orderTrigger(payload);
        if (settings.enabled && (settings.triggerStatuses || []).includes(trigger) && !store.getCall(shop, orderId)?.requestedAt) {
          void placeVerificationCall(config, store, shop, payload).catch((error) => console.error("Automatic verification call failed", { shop, orderId, error: error.message }));
        }
        return;
      }

      const callbackMatch = url.pathname.match(/^\/callbacks\/(dtmf|status)\/([^/]+)\/([^/]+)$/);
      if (req.method === "POST" && callbackMatch) {
        const [, kind, rawShop, rawOrderId] = callbackMatch;
        const shop = normalizeShop(decodeURIComponent(rawShop));
        const orderId = decodeURIComponent(rawOrderId);
        if (!validCallback(store, config, shop, orderId, url.searchParams.get("token"))) return send(res, 403, "Invalid callback token");
        const body = new URLSearchParams((await readBody(req)).toString("utf8"));
        const shopRecord = store.getShop(shop);
        if (!shopRecord) return send(res, 404, "Shop is not installed");
        const settings = publicSettings(shopRecord, config);

        if (kind === "status") {
          const providerStatus = body.get("status") || body.get("CallStatus") || body.get("call_status") || "";
          const current = store.getCall(shop, orderId)?.status;
          await syncStatus(config, store, shop, orderId, mapProviderStatus(providerStatus, current), { providerStatus: providerStatus.toLowerCase() });
          return send(res, 200, "OK");
        }

        const digit = String(body.get("digits") ?? body.get("Digits") ?? "").trim();
        let status = "invalid";
        if (digit === "1") status = "confirmed";
        else if (digit === "2") status = "cancelled";
        else if (digit === "0" && settings.supportNumber) status = "transferred";
        else if (!digit) status = "no_input";

        if (status === "cancelled") {
          try {
            await cancelOrder(config, shop, accessToken(shopRecord, config), orderId);
          } catch (error) {
            await syncStatus(config, store, shop, orderId, "cancellation_failed", { lastError: error.message });
            return send(res, 200, dtmfResponse("invalid", callbackUrl(config, "dtmf", shop, orderId, url.searchParams.get("token")), settings), "application/xml; charset=utf-8");
          }
        }
        if (status !== "invalid") await syncStatus(config, store, shop, orderId, status);
        const action = callbackUrl(config, "dtmf", shop, orderId, url.searchParams.get("token"));
        return send(res, 200, dtmfResponse(digit, action, settings), "application/xml; charset=utf-8");
      }

      const shop = shopFromSession(req, config);
      if (!shop || !store.getShop(shop)) {
        const requestedShop = url.searchParams.get("shop");
        if (requestedShop) return redirect(res, `/auth?shop=${encodeURIComponent(requestedShop)}`);
        return send(res, 401, "Open this app from Shopify Admin or visit /auth?shop=your-store.myshopify.com");
      }

      if (req.method === "GET" && url.pathname === "/") {
        const settings = publicSettings(store.getShop(shop), config);
        const calls = Object.values(store.data.calls).filter((call) => call.shop === shop).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        return send(res, 200, adminPage(shop, settings, calls, csrfToken(config, shop), url.searchParams.get("saved") ? "Settings saved." : ""), "text/html; charset=utf-8");
      }

      if (req.method === "POST" && url.pathname === "/settings") {
        const form = new URLSearchParams((await readBody(req)).toString("utf8"));
        if (!validCsrf(config, shop, form)) return send(res, 403, "Invalid CSRF token");
        const old = store.getShop(shop).settings || {};
        const settings = {
          enabled: form.get("enabled") === "1",
          triggerStatuses: form.getAll("triggerStatuses"),
          apiKeyEnc: encrypt(form.get("apiKey") || "", config.masterKey),
          apiSecretEnc: form.get("apiSecret") ? encrypt(form.get("apiSecret"), config.masterKey) : old.apiSecretEnc || "",
        };
        for (const key of SETTINGS_KEYS) settings[key] = String(form.get(key) || "").trim();
        settings.apiUrl = settings.apiUrl.replace(/\/$/, "");
        await store.setShop(shop, { settings });
        return redirect(res, "/?saved=1");
      }

      const retryMatch = url.pathname.match(/^\/orders\/([^/]+)\/retry$/);
      if (req.method === "POST" && retryMatch) {
        const form = new URLSearchParams((await readBody(req)).toString("utf8"));
        if (!validCsrf(config, shop, form)) return send(res, 403, "Invalid CSRF token");
        const orderId = decodeURIComponent(retryMatch[1]);
        const shopRecord = store.getShop(shop);
        const order = await getOrder(config, shop, accessToken(shopRecord, config), orderId);
        if (!order) return send(res, 404, "Order not found");
        await placeVerificationCall(config, store, shop, order, true);
        return redirect(res, "/");
      }

      return send(res, 404, "Not found");
    } catch (error) {
      console.error(error);
      return send(res, error.status || 500, error.status ? error.message : "Internal server error");
    }
  };
}
