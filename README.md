<h1 align="center">SocialPromote</h1>
<p align="center">Turn one product into 12 native social drafts, then see which posts drive traffic.</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-5940d2"></a>
  <a href="https://promote.johnny-co.tech"><img alt="Open the live demo" src="https://img.shields.io/badge/live-demo-5940d2"></a>
  <a href="https://github.com/1155194577/social-promote/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/1155194577/social-promote/actions/workflows/ci.yml/badge.svg"></a>
</p>

<a href="https://promote.johnny-co.tech"><img alt="Live SocialPromote landing page with its example campaign and beta signup call to action" src="docs/landing.png"></a>

[Live portal](https://promote.johnny-co.tech) · [Campaign studio](docs/campaigns.png) · [Traction dashboard](docs/traction.png)

## 30-second quickstart

Requires Node.js 24. This runs locally with a SQLite-backed D1 and sample drafts; no Cloudflare, Stripe, or social credentials are needed.

```sh
git clone https://github.com/1155194577/social-promote.git
cd social-promote
npm ci
npx wrangler d1 migrations apply DB --local
npm run dev -- --local --infer-origin-from-routes=false --var SITE_URL:http://localhost:8787 --var LOCAL_FIXTURES:true
```

Open <http://localhost:8787>, join the beta, and generate a campaign using any public HTTPS product URL. Add a product description for more specific copy with live Workers AI; the local fixture uses the description as-is.

## What you can do

- **Draft for 12 channels.** Get hooks, copy, and hashtags for X, LinkedIn, Threads, Instagram, Facebook, YouTube, TikTok, Reddit, Discord, Xiaohongshu, WeChat, and WhatsApp.
- **Make drafts your own.** The optional onboarding questions set default product details, audience, campaign goal, tone, and channel. Edit them any time under Preferences.
- **See what drives traffic.** Each draft gets a `/r/<code>` link with platform and campaign UTMs. Traction shows clicks, referrers, channel breakdowns, trends, and top posts.
- **Publish on your schedule.** Enable OAuth for X, LinkedIn, or Threads to publish text now or queue posts. Every platform has a one-tap copy pack; manual publishing is the default on the live beta while provider credentials are absent.
- **Make a promo video.** Open Video Studio, enter a product URL or pitch, and choose 9:16, 16:9, or square. Edit the three scenes and theme, scrub or play the preview, then download the HyperFrames project ZIP. To render an MP4, extract the ZIP and run `npx hyperframes render --output promo.mp4` with Node.js 22.19+ and FFmpeg installed. Download your project before leaving the studio to keep your edits.
- **Start free, upgrade later.** Free Beta grants 50 starter credits by default. Generating all 12 drafts or one promo video uses one credit from the shared generation allowance. Queuing a post costs one credit, whether it later succeeds, fails, or is cancelled. Paid plans use their included monthly allowances instead. Monthly counters reset on the first day of each month UTC.
- **Operate the beta.** The admin portal manages credit adjustments, monthly quota overrides, plan overrides, signup grants, and aggregate usage. Stripe Checkout and the Billing Portal are in demo mode until configured.

## Connect an AI agent

Sign in and open **Connect AI Agent** to create a personal API key and copy setup for Claude Code, Cursor, Codex, OpenCode, or curl. The portal shows the full key once; save it securely. Revoke a key there at any time to block further use.

- Remote MCP: `POST https://promote.johnny-co.tech/mcp` (Streamable HTTP).
- REST: `https://promote.johnny-co.tech/api/v1/`; see the [OpenAPI document](https://promote.johnny-co.tech/openapi.json).
- Send `Authorization: Bearer <api_key>` with MCP and REST requests. The key acts on your own account and shares the portal's quota and beta credits.
- Agents create an empty campaign with `create_campaign`, then use its ID with `generate_posts` to fill it with social drafts. Scheduling requires a supported, connected social account. `generate_hyperframe_video` returns a timed, 15-second storyboard, not a rendered video.

## Architecture

| Layer | What it does |
| --- | --- |
| React + Material UI + Vite | Public landing page, campaign workspace, traction dashboard, billing, and admin. Built as Worker static assets. |
| Cloudflare Workers + Hono | Same-origin JSON API, cookie sessions, OAuth callbacks, Stripe webhook, and tracked redirects. |
| Workers AI | Generates a structured draft for each channel using the provided URL and description. It does not fetch product pages. |
| Cloudflare D1 | Stores accounts, per-post links, clicks (referrer hostname only), quota/credit ledger, publish queue, and encrypted provider credentials. |
| Cron Trigger | Checks the publish queue every minute. No automatic retries for uncertain deliveries; verify on the provider before resubmitting. |

### Configuration and deployment

Set `SITE_URL`, the D1 database ID, account ID, and your custom domain in `wrangler.jsonc` for your own deployment. Apply migrations with `npx wrangler d1 migrations apply DB --remote` and deploy with `npm run deploy` using Wrangler authentication.

| Key | Kind | Purpose |
| --- | --- | --- |
| `SITE_URL` | Variable | Canonical portal origin used for session security, callbacks, and links. |
| `ADMIN_EMAILS` | Variable | Comma-separated administrator addresses. The allowlist alone does not grant access; provision each account explicitly. |
| `LOCAL_FIXTURES` | Local variable | Set to `true` with a `localhost` origin to use sample drafts instead of Workers AI. |
| `STRIPE_SECRET_KEY` | Secret | Stripe test or live secret API key. |
| `STRIPE_WEBHOOK_SECRET` | Secret | Signing secret for `/api/webhooks/stripe`. |
| `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_GROWTH` | Secrets | Stripe recurring monthly Price IDs for the three paid plans. |
| `SOCIAL_TOKEN_KEY` | Secret | Base64url-encoded 32-byte key to encrypt OAuth tokens in D1. Rotating it requires reconnecting affected accounts. |
| `X_CLIENT_ID`, `X_CLIENT_SECRET` | Secrets | X OAuth2 app with permission to post on behalf of a user. |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Secrets | LinkedIn app with Sign In (OIDC) and Share on LinkedIn. |
| `THREADS_CLIENT_ID`, `THREADS_CLIENT_SECRET` | Secrets | Threads app with `threads_basic` and `threads_content_publish`. |

Set a Worker secret interactively with `npx wrangler secret put KEY`. Subscribe Stripe to `checkout.session.completed` and `customer.subscription.created`, `.updated`, and `.deleted`. Enable the Stripe customer portal separately for customer-managed subscriptions. Register the exact OAuth redirect URI `<SITE_URL>/api/social/<platform>/callback` for each enabled connector.

To provision an administrator, ensure the address is already in `ADMIN_EMAILS` and the target D1 migration has been applied. With Bash:

```sh
export ADMIN_EMAIL=admin@example.com     # replace with the allowlisted address
read -rs -p 'Admin password: ' ADMIN_PASSWORD; echo; export ADMIN_PASSWORD
node scripts/provision-admin.mjs --remote
unset ADMIN_PASSWORD
```

Omit `--remote` for local D1 and pass the same email via `--var ADMIN_EMAILS:admin@example.com` when starting the Worker. Run the same provisioning command to reset a password; it always replaces the password and revokes existing sessions.

## Contributing

Run `npm run typecheck`, `npm run build`, and `npm test` before opening a PR. For API E2E, set `BASE_URL`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`, then run `npm run test:e2e` in a beta/demo environment. The script creates test accounts, generates campaigns, changes the beta grant temporarily, and restores the setting. Run it where those temporary changes and test data are acceptable. Never commit credentials or screenshots containing credentials.

For Video Studio browser E2E, run `npx playwright install chromium` and `BASE_URL=http://localhost:8787 npm run test:e2e:video`. This creates a disposable beta account and checks generation, preview playback and edits, the project ZIP, and the generation ledger. No administrator account is required. Set `BASE_URL` to test another deployment or `CHROME_PATH` to use an installed Chrome binary.

With the local worker running and all migrations applied, run `npm run test:studio-e2e` to exercise real WebGL and MediaRecorder in headless Chrome (override the browser with `CHROME_BIN`). It creates a new beta account and campaign, and deletes the recording after testing its share link. Use `BASE_URL` only to point it at an isolated test deployment.

Licensed under the [MIT License](LICENSE).
