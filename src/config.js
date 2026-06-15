// Configuration — reads from Cloudflare Workers environment bindings (env object).
// No Node.js built-ins are used.

function required(env, name) {
  const value = (env[name] ?? "").trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function loadConfig(env, { requireShopify = true } = {}) {
  const appUrl = (env.APP_URL || "http://localhost:8787").replace(/\/$/, "");
  const config = {
    appUrl,
    apiKey: (env.SHOPIFY_API_KEY || "").trim(),
    apiSecret: (env.SHOPIFY_API_SECRET || "").trim(),
    scopes: env.SHOPIFY_SCOPES || "read_orders,write_orders",
    apiVersion: env.SHOPIFY_API_VERSION || "2026-04",
    masterKey: (env.MASTER_KEY || "").trim(),
    supabaseUrl: (env.SUPABASE_URL || "").trim(),
    supabaseServiceRoleKey: (env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
  };

  if (requireShopify) {
    required(env, "SHOPIFY_API_KEY");
    required(env, "SHOPIFY_API_SECRET");
    required(env, "MASTER_KEY");
    if (config.masterKey.length < 32) throw new Error("MASTER_KEY must be at least 32 characters");
    required(env, "SUPABASE_URL");
    required(env, "SUPABASE_SERVICE_ROLE_KEY");
  }
  return config;
}
