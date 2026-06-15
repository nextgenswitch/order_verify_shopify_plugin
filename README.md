# Order Verify Call for Shopify

A standalone Shopify app that reproduces the WooCommerce **Order Verify Call** workflow through NextGenSwitch.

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

- Node.js 20 or newer (Node.js 24 is installed in the current environment).
- A public HTTPS URL for the app and NextGenSwitch callbacks.
- A Shopify app with `read_orders,write_orders` scopes.
- NextGenSwitch API URL, API key, API secret, and caller ID/DID.

## Shopify app configuration

Create an app in the Shopify Dev Dashboard and configure:

```text
App URL:                   https://your-app.example.com/
Allowed redirection URL:  https://your-app.example.com/auth/callback
```

Set these mandatory compliance webhook URLs in the dashboard if the app will be distributed publicly:

```text
Customer data request: https://your-app.example.com/webhooks/customers-data-request
Customer data erasure: https://your-app.example.com/webhooks/customers-redact
Shop data erasure:     https://your-app.example.com/webhooks/shop-redact
```

The runtime order webhooks are registered automatically after OAuth installation.

## Configuration

```bash
cp .env.example .env
```

Set all values in `.env`. Generate `MASTER_KEY` with a password manager or:

```bash
openssl rand -base64 48
```

This app intentionally has no runtime npm dependencies. Export the environment variables through your process manager, container, or shell, then start it:

```bash
npm start
```

Install it on a development store by visiting:

```text
https://your-app.example.com/auth?shop=your-store.myshopify.com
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

The included JSON store is suitable for a single-process initial deployment. Before running multiple app instances, replace `src/store.js` with a transactional database implementation and a durable job queue. Keep `MASTER_KEY` stable; changing it makes previously encrypted credentials unreadable.

Configure the mandatory Shopify privacy webhooks before public distribution, use an HTTPS reverse proxy, back up the data file, and ensure the app process restarts automatically.

## Tests

```bash
npm test
```
