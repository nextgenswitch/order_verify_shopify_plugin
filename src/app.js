import { decrypt, encrypt, hmacHex, randomToken, readSignedCookie, safeEqual, signCookie, verifyShopifyQuery, verifyWebhook } from "./security.js";
import { cancelOrder, exchangeAccessToken, getOrder, normalizeShop, recordVerification, registerWebhooks, requireAccessScopes } from "./shopify.js";
import { placeNextGenCall } from "./nextgen.js";
import { adminPage } from "./html.js";
import { dtmfResponse, initialPrompt } from "./xml.js";
import { mapProviderStatus, orderTrigger } from "./status.js";

const COOKIE = "ovc_shop";
const SETTINGS_KEYS = ["apiUrl", "fromNumber", "supportNumber", "audioPrompt", "audioConfirmed", "audioCancelled", "audioTransferred", "audioInvalid", "audioNoInput"];

function send(status, body, contentType = "text/plain; charset=utf-8", headers = {}) {
  return new Response(body, { status, headers: { "Content-Type": contentType, ...headers } });
}

function redirect(location, headers = {}) {
  return new Response(null, { status: 302, headers: { Location: location, ...headers } });
}

async function readBody(request, limit = 1_000_000) {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > limit) {
    throw Object.assign(new Error("Request body too large"), { status: 413 });
  }
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > limit) {
    throw Object.assign(new Error("Request body too large"), { status: 413 });
  }
  return new Uint8Array(buffer);
}

function cookies(request) {
  return Object.fromEntries(String(request.headers.get("cookie") || "").split(";").filter(Boolean).map((item) => {
    const index = item.indexOf("=");
    return [item.slice(0, index).trim(), item.slice(index + 1).trim()];
  }));
}

async function shopFromSession(request, config) {
  return readSignedCookie(cookies(request)[COOKIE], config.apiSecret);
}

async function cookieHeader(shop, config) {
  const signed = await signCookie(shop, config.apiSecret);
  const secure = config.appUrl.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE}=${signed}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`;
}

async function publicSettings(shopRecord, config) {
  const settings = shopRecord?.settings || {};
  return {
    ...settings,
    apiKey: settings.apiKeyEnc ? await decrypt(settings.apiKeyEnc, config.masterKey) : "",
    apiSecret: settings.apiSecretEnc ? await decrypt(settings.apiSecretEnc, config.masterKey) : "",
  };
}

async function accessToken(shopRecord, config) {
  return decrypt(shopRecord.accessTokenEnc, config.masterKey);
}

function callbackUrl(config, kind, shop, orderId, token) {
  return `${config.appUrl}/callbacks/${kind}/${encodeURIComponent(shop)}/${encodeURIComponent(orderId)}?token=${encodeURIComponent(token)}`;
}

function phoneFromOrder(order) {
  return String(order.billing_address?.phone || order.billingAddress?.phone || order.phone || order.customer?.phone || "").replace(/[^0-9+]/g, "");
}

async function syncStatus(config, store, shop, orderId, status, extra = {}) {
  const shopRecord = await store.getShop(shop);
  await store.setCall(shop, orderId, { status, ...extra });
  if (!shopRecord) return;
  try {
    await recordVerification(config, shop, await accessToken(shopRecord, config), orderId, status, extra.callId, extra.lastError);
  } catch (error) {
    console.error("Could not record Shopify verification status", { shop, orderId, error: error.message });
  }
}

async function placeVerificationCall(config, store, shop, order, force = false) {
  const orderId = String(order.id || "").replace(/^gid:\/\/shopify\/Order\//, "");
  const shopRecord = await store.getShop(shop);
  if (!shopRecord) throw new Error("Shop is not installed");
  const settings = await publicSettings(shopRecord, config);
  for (const key of ["apiUrl", "apiKey", "apiSecret", "fromNumber"]) {
    if (!settings[key]) throw new Error("NextGenSwitch settings are incomplete");
  }
  const existing = await store.getCall(shop, orderId);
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
    callbackTokenHash: await hmacHex(config.masterKey, callbackToken),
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

async function validCallback(store, config, shop, orderId, token) {
  const call = await store.getCall(shop, orderId);
  return call && safeEqual(call.callbackTokenHash, await hmacHex(config.masterKey, token || ""));
}

async function csrfToken(config, shop) {
  return hmacHex(config.masterKey, `csrf:${shop}`);
}

async function validCsrf(config, shop, form) {
  return safeEqual(form.get("csrf") || "", await csrfToken(config, shop));
}

export function createApp(config, store) {
  return async function app(request, ctx) {
    try {
      const url = new URL(request.url);

      if (request.method === "GET" && url.pathname === "/health") return send(200, "OK");

      if (request.method === "GET" && url.pathname === "/auth") {
        const shop = normalizeShop(url.searchParams.get("shop"));
        const state = randomToken(24);
        await store.createOAuthState(shop, state);
        const auth = new URL(`https://${shop}/admin/oauth/authorize`);
        auth.searchParams.set("client_id", config.apiKey);
        auth.searchParams.set("scope", config.scopes);
        auth.searchParams.set("redirect_uri", `${config.appUrl}/auth/callback`);
        auth.searchParams.set("state", state);
        return redirect(auth.toString());
      }

      if (request.method === "GET" && url.pathname === "/auth/callback") {
        const shop = normalizeShop(url.searchParams.get("shop"));
        if (!await verifyShopifyQuery(url.searchParams, config.apiSecret)) return send(403, "Invalid Shopify signature");
        if (!await store.consumeOAuthState(url.searchParams.get("state"), shop)) return send(403, "Invalid or expired OAuth state");
        const token = await exchangeAccessToken(config, shop, url.searchParams.get("code"));
        const requiredScopes = config.scopes.split(",").map((scope) => scope.trim()).filter(Boolean);
        await requireAccessScopes(shop, token, requiredScopes);
        await store.setShop(shop, { accessTokenEnc: await encrypt(token, config.masterKey), installedAt: new Date().toISOString() });
        await registerWebhooks(config, shop, token);
        return redirect("/", { "Set-Cookie": await cookieHeader(shop, config) });
      }

      if (request.method === "POST" && url.pathname.startsWith("/webhooks/")) {
        const raw = await readBody(request);
        const rawText = new TextDecoder().decode(raw);
        if (!await verifyWebhook(rawText, request.headers.get("x-shopify-hmac-sha256"), config.apiSecret)) return send(401, "Invalid webhook signature");
        const shop = normalizeShop(request.headers.get("x-shopify-shop-domain"));
        const payload = JSON.parse(rawText);
        // Acknowledge the webhook immediately with a 200 response.
        // Background processing follows via waitUntil in the worker entry point.
        if (url.pathname === "/webhooks/app-uninstalled") {
          const promise = store.deleteShop(shop).catch(console.error);
          if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(promise);
          return send(200, "OK");
        }
        if (url.pathname === "/webhooks/shop-redact") {
          const promise = store.deleteShop(shop).catch(console.error);
          if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(promise);
          return send(200, "OK");
        }
        if (["/webhooks/customers-data-request", "/webhooks/customers-redact"].includes(url.pathname)) return send(200, "OK");
        const shopRecord = await store.getShop(shop);
        const settings = await publicSettings(shopRecord, config);
        const orderId = String(payload.id);
        const trigger = orderTrigger(payload);
        const existingCall = await store.getCall(shop, orderId);
        if (settings.enabled && (settings.triggerStatuses || []).includes(trigger) && !existingCall?.requestedAt) {
          const promise = placeVerificationCall(config, store, shop, payload).catch((error) => console.error("Automatic verification call failed", { shop, orderId, error: error.message }));
          if (ctx && typeof ctx.waitUntil === "function") {
            ctx.waitUntil(promise);
          }
        }
        return send(200, "OK");
      }

      const callbackMatch = url.pathname.match(/^\/callbacks\/(dtmf|status)\/([^/]+)\/([^/]+)$/);
      if (request.method === "POST" && callbackMatch) {
        const [, kind, rawShop, rawOrderId] = callbackMatch;
        const shop = normalizeShop(decodeURIComponent(rawShop));
        const orderId = decodeURIComponent(rawOrderId);
        if (!await validCallback(store, config, shop, orderId, url.searchParams.get("token"))) return send(403, "Invalid callback token");
        const bodyText = new TextDecoder().decode(await readBody(request));
        console.log(`[Callback DTMF/Status] Received body:`, bodyText);
        const body = new URLSearchParams(bodyText);
        const shopRecord = await store.getShop(shop);
        if (!shopRecord) return send(404, "Shop is not installed");
        const settings = await publicSettings(shopRecord, config);

        if (kind === "status") {
          const providerStatus = body.get("status") || body.get("CallStatus") || body.get("call_status") || "";
          const currentCall = await store.getCall(shop, orderId);
          const current = currentCall?.status;
          await syncStatus(config, store, shop, orderId, mapProviderStatus(providerStatus, current), { providerStatus: providerStatus.toLowerCase() });
          return send(200, "OK");
        }

        const digit = String(body.get("digits") ?? body.get("Digits") ?? "").trim();
        let status = "invalid";
        if (digit === "1") status = "confirmed";
        else if (digit === "2") status = "cancelled";
        else if (digit === "0" && settings.supportNumber) status = "transferred";
        else if (!digit) status = "no_input";

        if (status === "cancelled") {
          try {
            await cancelOrder(config, shop, await accessToken(shopRecord, config), orderId);
          } catch (error) {
            await syncStatus(config, store, shop, orderId, "cancellation_failed", { lastError: error.message });
            return send(200, dtmfResponse("invalid", callbackUrl(config, "dtmf", shop, orderId, url.searchParams.get("token")), settings), "application/xml; charset=utf-8");
          }
        }
        if (status !== "invalid") await syncStatus(config, store, shop, orderId, status);
        const action = callbackUrl(config, "dtmf", shop, orderId, url.searchParams.get("token"));
        return send(200, dtmfResponse(digit, action, settings), "application/xml; charset=utf-8");
      }

      const shop = await shopFromSession(request, config);
      if (!shop || !await store.getShop(shop)) {
        const requestedShop = url.searchParams.get("shop");
        if (requestedShop) return redirect(`/auth?shop=${encodeURIComponent(requestedShop)}`);
        return send(401, "Open this app from Shopify Admin or visit /auth?shop=your-store.myshopify.com");
      }

      if (request.method === "GET" && url.pathname === "/") {
        const shopRecord = await store.getShop(shop);
        const settings = await publicSettings(shopRecord, config);
        const calls = await store.getCalls(shop);
        return send(200, adminPage(shop, settings, calls, await csrfToken(config, shop), config.appUrl, url.searchParams.get("saved") ? "Settings saved." : ""), "text/html; charset=utf-8");
      }

      if (request.method === "POST" && url.pathname === "/settings") {
        const form = new URLSearchParams(new TextDecoder().decode(await readBody(request)));
        if (!await validCsrf(config, shop, form)) return send(403, "Invalid CSRF token");
        const shopRecord = await store.getShop(shop);
        const old = shopRecord.settings || {};
        const settings = {
          enabled: form.get("enabled") === "1",
          triggerStatuses: form.getAll("triggerStatuses"),
          apiKeyEnc: await encrypt(form.get("apiKey") || "", config.masterKey),
          apiSecretEnc: form.get("apiSecret") ? await encrypt(form.get("apiSecret"), config.masterKey) : old.apiSecretEnc || "",
        };
        for (const key of SETTINGS_KEYS) settings[key] = String(form.get(key) || "").trim();
        settings.apiUrl = settings.apiUrl.replace(/\/$/, "");
        await store.setShop(shop, { settings });
        return redirect("/?saved=1");
      }

      const retryMatch = url.pathname.match(/^\/orders\/([^/]+)\/retry$/);
      if (request.method === "POST" && retryMatch) {
        const form = new URLSearchParams(new TextDecoder().decode(await readBody(request)));
        if (!await validCsrf(config, shop, form)) return send(403, "Invalid CSRF token");
        const orderId = decodeURIComponent(retryMatch[1]);
        const shopRecord = await store.getShop(shop);
        const order = await getOrder(config, shop, await accessToken(shopRecord, config), orderId);
        if (!order) return send(404, "Order not found");
        await placeVerificationCall(config, store, shop, order, true);
        return redirect("/");
      }

      return send(404, "Not found");
    } catch (error) {
      console.error(error);
      return send(error.status || 500, error.status ? error.message : "Internal server error");
    }
  };
}
