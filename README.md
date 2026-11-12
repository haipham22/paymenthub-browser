# OnePay VietQR PWA

[![Deploy to Cloudflare Workers](https://github.com/haipham22/paymenthub-browser/actions/workflows/deploy.yml/badge.svg)](https://github.com/haipham22/paymenthub-browser/actions/workflows/deploy.yml)

The APK is a native Android app, not a WebView app, so it cannot be converted byte-for-byte into a PWA. This project recreates the app flow as an installable web app:

1. Scan a `888888...0208QRIBFTTA` VietQR code.
2. Call OnePay's `getbill` API through the Worker proxy.
3. Enter/confirm amount and remark.
4. Call OnePay's `paybill` API and show success/failure.

Runs on **Cloudflare Workers** (static assets + API proxy in one Worker). HTTP Basic Authentication is optional: leave the two auth secrets empty/missing to disable it.

## Why a proxy is required

- The checksum secret is embedded in the APK, but it must not be copied into browser JavaScript.
- OnePay APIs may not allow browser CORS.
- PWA + camera require HTTPS in production (workers.dev provides it).

## Configure

Secrets live in GitHub repo secrets, never in the repo. CI pushes them to the Worker on every deploy:

- `CLOUDFLARE_API_TOKEN` — API token with **Workers Scripts: Edit** permission
- `CLOUDFLARE_ACCOUNT_ID`
- `DEV_VARS` — payment-only variables (see `.dev.vars.example`), excluding Basic Auth
- `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD` — separate optional GitHub secrets; if either/both are absent or empty, authentication is disabled

Non-secret defaults (`ONEPAY_BASE_URL`, `TIMEZONE`) are in `wrangler.jsonc`.

## Run locally

```bash
cp .dev.vars.example .dev.vars   # fill the same values incl. optional BASIC_AUTH_USER/PASSWORD
pnpm dev                          # http://localhost:8787
```

## Deploy

Manual: `pnpm deploy`

CI: on push to `main`, `.github/workflows/deploy.yml` runs `wrangler deploy`, then syncs the secrets above.

- `CLOUDFLARE_API_TOKEN` — API token with **Workers Scripts: Edit** permission
- `CLOUDFLARE_ACCOUNT_ID`

Then open `https://paymenthub-browser.<your-subdomain>.workers.dev`, log in with the Basic auth credentials.

If Basic Auth is disabled, the site/API is public. Only do this for internal networks/testing.

## Custom domain (recommended for Vietnam)

`*.workers.dev` is frequently blocked or slow on Vietnamese ISPs. For real phone use, attach a domain on your Cloudflare account — either in the dashboard (Worker → Settings → Domains & Routes) or add to `wrangler.jsonc`:

```jsonc
"routes": [{ "pattern": "qr.example.com", "custom_domain": true }]
```

## PWA installation

Open the HTTPS site and use the browser's **Add to Home Screen / Install app** action. The browser remembers Basic auth credentials after the first login.
