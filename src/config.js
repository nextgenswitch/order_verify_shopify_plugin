import path from "node:path";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function loadConfig({ requireShopify = true } = {}) {
  const appUrl = process.env.APP_URL?.replace(/\/$/, "") || "http://localhost:3000";
  const config = {
    port: Number(process.env.PORT || 3000),
    appUrl,
    apiKey: process.env.SHOPIFY_API_KEY?.trim() || "",
    apiSecret: process.env.SHOPIFY_API_SECRET?.trim() || "",
    scopes: process.env.SHOPIFY_SCOPES || "read_orders,write_orders",
    apiVersion: process.env.SHOPIFY_API_VERSION || "2026-04",
    masterKey: process.env.MASTER_KEY || "",
    dataFile: path.resolve(process.env.DATA_FILE || "./data/store.json"),
  };

  if (requireShopify) {
    required("SHOPIFY_API_KEY");
    required("SHOPIFY_API_SECRET");
    required("MASTER_KEY");
    if (config.masterKey.length < 32) throw new Error("MASTER_KEY must be at least 32 characters");
  }
  return config;
}
