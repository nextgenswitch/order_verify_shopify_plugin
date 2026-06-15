# Order Verify Call for Shopify

A standalone Shopify app that reproduces the WooCommerce **Order Verify Call** workflow through NextGenSwitch — deployed on **Cloudflare Workers** with **Supabase** (PostgreSQL) for persistence.

## Features

- Installs on a Shopify store through OAuth.
- Registers `orders/create`, `orders/updated`, and `app/uninstalled` webhooks.
- Calls customers automatically for configured financial or fulfillment states.
- Lets customers press `1` to confirm, `2` to cancel, or `0` for support.
- Uses public MP3/WAV prompts or text-to-speech fallbacks.
- Stores verification status, call ID, and errors in Shopify order metafields.
- Adds a human-readable verification tag to each order.
- Cancels the Shopify order when the customer presses `2`.
- Provides manual retry controls in the app dashboard.
- Encrypts Shopify access tokens and NextGenSwitch credentials at rest.
- Verifies Shopify OAuth requests, Shopify webhooks, callback tokens, and admin CSRF tokens.

## Requirements

- A [Cloudflare](https://dash.cloudflare.com/) account (free tier works).
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/) (`npm install` sets it up).
- A [Supabase](https://supabase.com/) project.
- A Shopify app with `read_orders,write_orders` scopes.
- NextGenSwitch API URL, API key, API secret, and caller ID/DID.

## Supabase setup

1. Create a new Supabase project (or use an existing one).
2. Open the **SQL Editor** in the Supabase Dashboard.
3. Paste the contents of `supabase/schema.sql` and run it.
4. Copy the **Project URL** and **service_role key** from **Settings → API**.

## Shopify app configuration

Create an app in the Shopify Dev Dashboard and configure:

```text
App URL:                   https://your-worker.your-subdomain.workers.dev/
Allowed redirection URL:  https://your-worker.your-subdomain.workers.dev/auth/callback
```

Set these mandatory compliance webhook URLs in the dashboard if the app will be distributed publicly:

```text
Customer data request: https://your-worker.your-subdomain.workers.dev/webhooks/customers-data-request
Customer data erasure: https://your-worker.your-subdomain.workers.dev/webhooks/customers-redact
Shop data erasure:     https://your-worker.your-subdomain.workers.dev/webhooks/shop-redact
```

The runtime order webhooks are registered automatically after OAuth installation.

## Configuration

### Secrets (set via Wrangler CLI)

These values are never stored in code or config files:

```bash
npx wrangler secret put SHOPIFY_API_KEY
npx wrangler secret put SHOPIFY_API_SECRET
npx wrangler secret put MASTER_KEY
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

Generate `MASTER_KEY` with a password manager or:

```bash
openssl rand -base64 48
```

### Non-secret variables

Edit `wrangler.jsonc` to set `APP_URL`, `SHOPIFY_SCOPES`, and `SHOPIFY_API_VERSION`.

### Local development

Create a `.dev.vars` file (gitignored) with all secrets for local development:

```env
SHOPIFY_API_KEY=your-key
SHOPIFY_API_SECRET=your-secret
MASTER_KEY=your-master-key-at-least-32-chars
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
```

Then run:

```bash
npm install
npm run dev
```

## Deployment

```bash
npm run deploy
```

Install it on a development store by visiting:

```text
https://your-worker.your-subdomain.workers.dev/auth?shop=your-store.myshopify.com
```

After installation, save the NextGenSwitch settings before enabling automatic calls.

## Order trigger mapping

Shopify does not use WooCommerce order statuses. The app maps trigger choices as follows:

- `created`: order has no reported financial status.
- `pending`, `authorized`, `partially_paid`, `paid`: Shopify financial status.
- `fulfilled`: Shopify fulfillment status.

Only the first matching webhook starts an automatic call. Manual retry always starts a new call.

## Stored order metafields

The app writes these fields under the `order_verify_call` namespace:

```text
status
call_id
updated_at
last_error
```

## Production notes

- Keep `MASTER_KEY` stable; changing it makes previously encrypted credentials unreadable.
- Supabase handles persistence and multi-instance concurrency — no need for a local file store.
- Configure a custom domain via the Cloudflare dashboard for production use.
- Configure the mandatory Shopify privacy webhooks before public distribution.
- Supabase connection pooling is handled automatically by the `@supabase/supabase-js` client.

## Tests

```bash
npm test
```
