const SHOP_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

export function normalizeShop(value) {
  const shop = String(value || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!SHOP_PATTERN.test(shop)) throw new Error("Invalid Shopify shop domain");
  return shop;
}

export async function exchangeAccessToken(config, shop, code) {
  const response = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: config.apiKey, client_secret: config.apiSecret, code }),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || "Shopify OAuth token exchange failed");
  return data.access_token;
}

export async function getAccessScopes(shop, accessToken) {
  const response = await fetch(`https://${shop}/admin/oauth/access_scopes.json`, {
    headers: { "X-Shopify-Access-Token": accessToken },
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`Could not read granted Shopify scopes (HTTP ${response.status})`);
  return (data.access_scopes || []).map((scope) => scope.handle);
}

export async function requireAccessScopes(shop, accessToken, requiredScopes) {
  const granted = await getAccessScopes(shop, accessToken);
  const missing = requiredScopes.filter((scope) => !granted.includes(scope));
  if (missing.length) {
    throw new Error(`Shopify installed the app without required access scopes: ${missing.join(", ")}. Enable these scopes in the Shopify Dev Dashboard, then reinstall the app.`);
  }
  return granted;
}

export async function graphql(config, shop, accessToken, query, variables = {}) {
  const response = await fetch(`https://${shop}/admin/api/${config.apiVersion}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": accessToken },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`Shopify API returned HTTP ${response.status}`);
  if (payload.errors?.length) throw new Error(payload.errors.map((error) => error.message).join("; "));
  return payload.data;
}

export async function registerWebhooks(config, shop, accessToken) {
  const mutation = `mutation CreateWebhook($topic: WebhookSubscriptionTopic!, $subscription: WebhookSubscriptionInput!) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $subscription) {
      webhookSubscription { id }
      userErrors { field message }
    }
  }`;
  const hooks = [
    ["ORDERS_CREATE", "/webhooks/orders-create"],
    ["ORDERS_UPDATED", "/webhooks/orders-updated"],
    ["APP_UNINSTALLED", "/webhooks/app-uninstalled"],
  ];
  for (const [topic, path] of hooks) {
    const data = await graphql(config, shop, accessToken, mutation, {
      topic,
      subscription: { callbackUrl: `${config.appUrl}${path}`, format: "JSON" },
    });
    const errors = data.webhookSubscriptionCreate.userErrors || [];
    if (errors.length && !errors.some((error) => /already.*taken|already exists/i.test(error.message))) {
      throw new Error(`Could not register Shopify webhook ${topic}: ${errors.map((error) => error.message).join("; ")}`);
    }
  }
}

export function orderGid(orderId) {
  return String(orderId).startsWith("gid://") ? String(orderId) : `gid://shopify/Order/${orderId}`;
}

export async function getOrder(config, shop, token, orderId) {
  const data = await graphql(config, shop, token, `query OrderForVerification($id: ID!) {
    order(id: $id) { id name phone billingAddress { phone } customer { phone } displayFinancialStatus displayFulfillmentStatus }
  }`, { id: orderGid(orderId) });
  return data.order;
}

export async function recordVerification(config, shop, token, orderId, status, callId = "", error = "") {
  const ownerId = orderGid(orderId);
  const metafields = [
    { ownerId, namespace: "order_verify_call", key: "status", type: "single_line_text_field", value: status },
    { ownerId, namespace: "order_verify_call", key: "updated_at", type: "date_time", value: new Date().toISOString() },
  ];
  if (callId) metafields.push({ ownerId, namespace: "order_verify_call", key: "call_id", type: "single_line_text_field", value: callId });
  if (error) metafields.push({ ownerId, namespace: "order_verify_call", key: "last_error", type: "multi_line_text_field", value: error.slice(0, 5000) });

  const mutation = `mutation RecordVerification($metafields: [MetafieldsSetInput!]!, $orderId: ID!, $tags: [String!]!) {
    metafieldsSet(metafields: $metafields) { userErrors { field message } }
    tagsAdd(id: $orderId, tags: $tags) { userErrors { field message } }
  }`;
  const data = await graphql(config, shop, token, mutation, {
    metafields,
    orderId: ownerId,
    tags: [`Voice verification: ${status.replaceAll("_", " ")}`],
  });
  const errors = [...data.metafieldsSet.userErrors, ...data.tagsAdd.userErrors];
  if (errors.length) throw new Error(errors.map((item) => item.message).join("; "));
}

export async function cancelOrder(config, shop, token, orderId) {
  const mutation = `mutation CancelOrder($orderId: ID!) {
    orderCancel(
      orderId: $orderId,
      notifyCustomer: false,
      reason: CUSTOMER,
      refundMethod: { originalPaymentMethodsRefund: true },
      restock: true,
      staffNote: "Cancelled by the customer during the verification call."
    ) { job { id } userErrors { field message } }
  }`;
  const data = await graphql(config, shop, token, mutation, { orderId: orderGid(orderId) });
  if (data.orderCancel.userErrors.length) throw new Error(data.orderCancel.userErrors.map((item) => item.message).join("; "));
  return data.orderCancel.job?.id || null;
}
