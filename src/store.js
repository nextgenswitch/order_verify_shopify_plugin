// Supabase-backed data store — replaces the JSON-file Store.
// Uses parameterized queries via the Supabase client (never string concatenation).

export class SupabaseStore {
  constructor(supabase) {
    this.supabase = supabase;
  }

  async getShop(shop) {
    const { data, error } = await this.supabase.from("shops").select("*").eq("shop", shop).maybeSingle();
    if (error) throw new Error(`Supabase getShop: ${error.message}`);
    if (!data) return null;
    return {
      accessTokenEnc: data.access_token_enc,
      installedAt: data.installed_at,
      settings: data.settings || {},
      updatedAt: data.updated_at,
    };
  }

  async setShop(shop, value) {
    const existing = await this.getShop(shop);
    const merged = { ...(existing || {}), ...value, updatedAt: new Date().toISOString() };
    const row = {
      shop,
      access_token_enc: merged.accessTokenEnc || "",
      installed_at: merged.installedAt || null,
      settings: merged.settings || {},
      updated_at: merged.updatedAt,
    };
    const { error } = await this.supabase.from("shops").upsert(row, { onConflict: "shop" });
    if (error) throw new Error(`Supabase setShop: ${error.message}`);
    return merged;
  }

  async deleteShop(shop) {
    // Calls are deleted by CASCADE on the foreign key.
    const { error } = await this.supabase.from("shops").delete().eq("shop", shop);
    if (error) throw new Error(`Supabase deleteShop: ${error.message}`);
  }

  async getCall(shop, orderId) {
    const { data, error } = await this.supabase.from("calls").select("*").eq("shop", shop).eq("order_id", orderId).maybeSingle();
    if (error) throw new Error(`Supabase getCall: ${error.message}`);
    if (!data) return null;
    return this._mapCallRow(data);
  }

  async setCall(shop, orderId, value) {
    const existing = await this.getCall(shop, orderId);
    const merged = { ...(existing || {}), ...value, shop, orderId, updatedAt: new Date().toISOString() };
    const row = {
      shop,
      order_id: orderId,
      status: merged.status || "",
      call_id: merged.callId || "",
      order_name: merged.orderName || "",
      phone: merged.phone || "",
      requested_at: merged.requestedAt || null,
      callback_token_hash: merged.callbackTokenHash || "",
      provider_status: merged.providerStatus || "",
      last_error: merged.lastError || "",
      updated_at: merged.updatedAt,
    };
    const { error } = await this.supabase.from("calls").upsert(row, { onConflict: "shop,order_id" });
    if (error) throw new Error(`Supabase setCall: ${error.message}`);
    return merged;
  }

  async getCalls(shop, limit = 25) {
    const { data, error } = await this.supabase
      .from("calls")
      .select("*")
      .eq("shop", shop)
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(`Supabase getCalls: ${error.message}`);
    return (data || []).map((row) => this._mapCallRow(row));
  }

  async createOAuthState(shop, state) {
    const row = { state, shop, expires_at: Date.now() + 10 * 60 * 1000 };
    const { error } = await this.supabase.from("oauth_states").insert(row);
    if (error) throw new Error(`Supabase createOAuthState: ${error.message}`);
  }

  async consumeOAuthState(state, shop) {
    const { data, error } = await this.supabase.from("oauth_states").select("*").eq("state", state).maybeSingle();
    if (error) throw new Error(`Supabase consumeOAuthState: ${error.message}`);
    // Always delete the state row (consumed or not)
    await this.supabase.from("oauth_states").delete().eq("state", state);
    return Boolean(data && data.shop === shop && data.expires_at > Date.now());
  }

  _mapCallRow(row) {
    return {
      shop: row.shop,
      orderId: row.order_id,
      status: row.status,
      callId: row.call_id,
      orderName: row.order_name,
      phone: row.phone,
      requestedAt: row.requested_at,
      callbackTokenHash: row.callback_token_hash,
      providerStatus: row.provider_status,
      lastError: row.last_error,
      updatedAt: row.updated_at,
    };
  }
}
