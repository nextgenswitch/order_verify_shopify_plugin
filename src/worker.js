// Cloudflare Workers entry point — replaces src/server.js.
import { createClient } from "@supabase/supabase-js";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { SupabaseStore } from "./store.js";

export default {
  async fetch(request, env, ctx) {
    const config = loadConfig(env);
    const supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const store = new SupabaseStore(supabase);
    const app = createApp(config, store);
    return app(request, ctx);
  },
};
