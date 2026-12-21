<h1 align="center">SocialPromote</h1>
<p align="center"><strong><a href="https://promote.johnny-co.tech">Live site: promote.johnny-co.tech</a></strong></p>
<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/1155194577/social-promote"><img alt="Deploy it on my Cloudflare" src="https://img.shields.io/badge/Deploy_it_on_my_Cloudflare-F38020?style=flat-square&amp;logo=cloudflare&amp;logoColor=white"></a>
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2F1155194577%2Fsocial-promote&amp;project-name=social-promote&amp;repository-name=social-promote&amp;stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22supabase%22%2C%22productSlug%22%3A%22supabase%22%7D%5D"><img alt="Deploy it on my Vercel" src="https://vercel.com/button"></a>
</p>
<p align="center">Turn one product into native social drafts, then see which posts drive traffic.</p>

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

- **Draft for standard or regional channels.** Get hooks, copy, and hashtags for X, LinkedIn, Threads, Instagram, Facebook, YouTube, TikTok, Reddit, Discord, Xiaohongshu, WeChat, WhatsApp, Carousell, Telegram, and Substack. Select a market on the map for local channel recommendations, language, tone, and posting windows, or add an uncommon social platform by name.
  - **Germany / DACH:** Draft in German for XING, Kleinanzeigen (Germany), willhaben (Austria), and Ricardo or tutti.ch (Switzerland). The preset includes reminders about Impressum, data protection, and consent for cold outreach.
  - **Central Asia:** Draft for Telegram, VK, OLX.kz, Kaspi.kz, OLX.uz, Uzum, and 2GIS with Russian, Kazakh, and Uzbek copy guidance.
  - The new regional channels are manual copy packs. Save a regional channel in Preferences to include it in Global / Custom campaigns. Check the site's listing and promotion rules before posting, and omit links or hashtags where they aren't allowed.
- **Make drafts your own.** The optional onboarding questions set default product details, audience, campaign goal, tone, and channel. Edit them any time under Preferences.
- **Scan your Brand DNA.** In onboarding or Preferences, confirm you’re authorized to scan a public website and optional social profiles. Review and edit the resulting brand voice, palette, audience, and writing guidance. Social sites and some protected websites may block scanning; paste public sample posts or a bio instead. New campaign drafts, HyperFrames storyboards, and customer-service reply drafts under Traction use your saved profile.
- **See what drives traffic.** Each draft gets a `/r/<code>` link with platform and campaign UTMs. Traction shows countries, social platforms, UTC hourly and daily trends, devices, conversions, and a CSV with region and city.
- **Track published engagement.** Traction shows likes, comments, shares, views, and recent replies. Log totals and comments from any channel, including Xiaohongshu, WeChat, WhatsApp, and Carousell, or sync from a connected analytics account.
- **Connect web analytics and lead destinations.** In **Connections → Web & Newsletter Connectors**, configure GA4, PostHog, Meta Pixel, and TikTok Pixel on your published Pages & Blog, or add a Google Search Console verification tag. Connect a Substack publication to check its public RSS feed; publish drafts to Substack manually. Forward public lead submissions to Resend or send selected events to an HTTPS webhook, including a Zapier hook. Private connector credentials require `SOCIAL_TOKEN_KEY`. Update your site's privacy disclosures before enabling analytics or sending lead information to third parties.
- **Compare two versions.** Start an A/B test on a campaign draft to get a second copy pack and tracked link. Compare click and conversion rates since the test began, alongside engagement totals for the tracked posts.
- **Decide what to do next.** The Decision Engine recommends variant, platform, and posting-window allocation, puts the highest-intent leads first, and separates FAQ replies from tickets needing a human.
- **Run a support desk.** Open **Support desk**, choose a campaign, and copy its public form's iframe code. Synced and manually recorded comments enter the same queue as form submissions; log DMs manually. Add product FAQ snippets, triage by category and urgency, and use the escalation status to hand off to a human. AI reply drafts use one generation allowance (one credit on Free Beta). Review the draft before copying, opening your email composer, or replying directly to eligible comments on a connected X publication.
- **Repost evergreen winners.** Open **Auto-reposting** to see recommended UTC windows for all platforms. The recommendations use recent click and conversion activity, or suggested defaults without history. An enabled rule checks published variants against a minimum click, engagement, or conversion count and queues one winning variant per interval, with a fresh AI hook, for eligible X, LinkedIn, or Threads connections. Existing publishing charges and delivery behavior apply. Disabling a rule does not cancel a repost already in the publishing queue.
- **Publish on your schedule.** Enable OAuth for X, LinkedIn, or Threads to publish text now or queue posts. Every platform has a one-tap copy pack; manual publishing is the default on the live beta while provider credentials are absent.
- **Make a promo video.** Open Video Studio, enter a product URL or pitch, and choose 9:16, 16:9, or square. Edit the three scenes and theme, scrub or play the preview, then download the HyperFrames project ZIP. To render an MP4, extract the ZIP and run `npx hyperframes render --output promo.mp4` with Node.js 22.19+ and FFmpeg installed. Download your project before leaving the studio to keep your edits.
- **Make a 3D product video.** In **3D Studio**, upload a GLB, GLTF, STL, a self-contained USDZ (including an iOS LiDAR mesh export), or a product image. Uploads are limited to 32 MB total. Stage it under editable lighting and record a turntable video.
- **Start free, upgrade later.** Free Beta grants 50 starter credits by default. Generating a campaign's drafts or one promo video uses one credit from the shared generation allowance. Queuing a post costs one credit, whether it later succeeds, fails, or is cancelled. Paid plans use their included monthly allowances instead. Monthly counters reset on the first day of each month UTC.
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
| Workers AI | Generates structured drafts from the supplied product details and saved Brand DNA. Public pages are fetched separately only during an opted-in Brand DNA scan. |
| Cloudflare D1 | Stores accounts, tracked links, click and conversion events, engagement and comments, the quota ledger, the publishing queue, and encrypted provider credentials. |
| Cron Trigger | Checks the publish queue and a bounded batch of engagement syncs every minute. No automatic publish retries for uncertain deliveries; verify on the provider before resubmitting. |

### Attribution, conversion tracking, and A/B tests

- A tracked redirect records Cloudflare country, region and city, the referrer hostname (not its path or query), and coarse browser, OS and device labels. It uses a 30-day first-party cookie for unique-browser estimates; no IP address or raw user-agent is stored in analytics. Bot-pattern traffic still appears in clicks but is excluded from unique-browser counts. Legacy clicks contribute to totals with unknown dimensions. Use or disclose analytics cookies as required for your audience.
- Redirects keep the destination query and add UTMs plus an opaque `sp_click` token. Preserve this value from the landing page until a successful conversion. On the success page, load `https://promote.johnny-co.tech/r/conversion.gif?click=<sp_click>`, or send `POST https://promote.johnny-co.tech/r/conversion` with `Content-Type: application/json`, `Authorization: Bearer <campaign key>`, and body `{"click":"<sp_click>"}`. Generate the key in Campaigns → Conversion tracking setup; keep it server-side. A click can convert once across the two methods. Prefer the authenticated webhook when conversions must originate on your server.
- A/B links don't randomly split traffic; publish variants to comparable, preferably randomly assigned audiences. The comparison uses distinct browsers with at least one conversion per variant. A two-sided proportions test declares a winner at 95% only when each variant has at least five conversions and five non-conversions and no browser clicked both variants. Lift is B relative to A, unavailable when A's rate is zero. This does not correct for audience or timing differences.

### Decision Engine

The workspace tab and `/api/decisions/*` use the same signed-in workspace data. Use the portal origin and JSON for writes.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/decisions/bandits?campaignId=<id>` | Thompson-sampled win estimates and allocation weights for A/B variants, referring platforms, and six-hour UTC posting windows. Defaults to the newest campaign. |
| `GET /api/decisions/lead-scores` | CRM leads ordered by next-action priority and score, with a reason and points for every factor. |
| `GET /api/decisions/triage` | Read the confidence gate and the 50 most recent tickets. |
| `POST /api/decisions/triage` | Classify and queue an inquiry with `subject`, `message`, and optional `dealValue` (whole USD). |
| `PATCH /api/decisions/triage` | Set the workspace’s FAQ match `threshold` (0.50–1, default 0.90) for new tickets. |

- Bandits use one Bernoulli observation per non-bot click with at most one tracked conversion, a Beta(1, 9) prior, and a 5% uniform exploration share. Variant observations start when the A/B test starts. A click is attributed to the most recent known posting time of its variant, so reruns sharing a link cannot be distinguished exactly. Set the original UTC publication time when logging manually published posts. Estimated regret is the difference between the expected best posterior and the observed mix per 1,000 clicks; lift compares the recommendation with that mix. The recommendations do not reroute traffic or establish causality.
- Open **Next best actions** in **Leads & CRM** to score the same leads you manage in the pipeline. When adding a lead there (or via `POST /api/crm/leads`), you can set a two-letter `targetCountry` and link the customer’s `sp_click` token with permission. The score uses distinct tracked links, a match to the lead’s target country, the latest platform’s smoothed campaign conversion rate (with at least ten clicks), visits separated by at least 30 minutes, the largest open USD deal, and time since the last visit. Browser activity is scoped to the linked campaign; non-USD deals are not compared without exchange rates.
- Support triage matches built-in FAQs in English. The queue stores approved FAQ reply text but does not send it. Low-confidence, negative or frustrated, high-urgency, and high-value (US$5,000+) inquiries are flagged for human follow-up.

### Engagement sync

Use **Track published post** with the platform post ID for an externally published post. Queued posts are registered after they publish. In **Connections**, save a provider access token for the analytics account, or reuse an X/LinkedIn/Threads publishing connection with the necessary read scopes. Analytics-only tokens are encrypted and must be replaced when they expire. Sync from Traction or let the cron check each eligible post approximately every six hours. Missing permissions, missing tokens, disabled comments, or unsupported metrics leave existing data intact and do not block manual logging.

| Provider | Access and availability |
| --- | --- |
| YouTube | YouTube Data API `youtube.readonly`; video statistics and recent comment threads. Public Data API does not expose shares. |
| Reddit | Reddit OAuth `read`; upvote count is approximate. Reddit does not expose shares or views through this endpoint. |
| X | `tweet.read`; app tier must permit lookup and recent search for reply threads. |
| LinkedIn | Community Management access with member or organization social read permissions for the post. Write-only publishing permissions alone are not sufficient. |
| Threads | A token with `threads_manage_insights` and `threads_read_replies` in addition to basic access. |
| Instagram / Facebook | Professional Instagram account or a Facebook Page with Graph read, comment and insights access as applicable. Metrics vary by media type and permissions. |
| TikTok | Display API `video.list` for owned videos. Supplies counters, not comment text. |
| Discord | Bot token with View Channel and Read Message History; Message Content access when required. Use `channelId/messageId`. Counts reactions and thread replies; no views or shares. |

### Configuration and deployment

Use **Deploy it on my Cloudflare** above to create a copy in your Git account and deploy it to your Cloudflare account. On the setup page, replace `SITE_URL` with your chosen Worker origin, such as `https://social-promote-self-hosted.<your-subdomain>.workers.dev`. Cloudflare provisions the D1 database and binds Workers AI; the default deploy command applies the D1 migrations. Stripe and OAuth credentials are optional.

To deploy manually, create a D1 database with `npx wrangler d1 create social-promote-self-hosted-db`, set its ID and your `SITE_URL` in `wrangler.jsonc`, then run `npm run deploy` using Wrangler authentication. For the hosted demo at `promote.johnny-co.tech`, apply migrations with `npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc` and deploy with `npm run deploy:production`.

Brand DNA scans check public A/AAAA answers and every redirect before requesting a page. The deployed Worker also relies on Cloudflare’s [outbound IP protections](https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections) for the actual connection and uses `global_fetch_strictly_public` to keep same-zone requests on public routes. Use local Wrangler only for trusted development inputs; it does not enforce the production edge’s IP protections.

| Key | Kind | Purpose |
| --- | --- | --- |
| `SITE_URL` | Variable | Canonical portal origin used for session security, callbacks, and links. |
| `ADMIN_EMAILS` | Variable | Comma-separated administrator addresses. The allowlist alone does not grant access; provision each account explicitly. |
| `LOCAL_FIXTURES` | Local variable | Set to `true` with a `localhost` origin to use sample drafts instead of Workers AI. |
| `ELEVENLABS_API_URL` | Optional variable | Base URL for Video Studio voice synthesis and voice listing, e.g. `https://voice.example.com/elevenlabs` for VoiceStudio or `https://api.elevenlabs.io` for ElevenLabs. |
| `ELEVENLABS_VOICE_ID` | Optional variable | Voice to use when none is selected in the portal. Defaults to `default`, VoiceStudio’s active-engine voice. For ElevenLabs, set this to an actual voice ID. |
| `ELEVENLABS_MODEL_ID` | Optional variable | Override the synthesis model. When unset, language-specific requests use `eleven_flash_v2_5`, and requests without a language use the provider default. VoiceStudio maps ElevenLabs model IDs to its active engine. |
| `ELEVENLABS_API_KEY` | Optional secret | Sent as `xi-api-key`. Use the VoiceStudio backend’s `OMNIVOICE_API_KEY` or your ElevenLabs API key as appropriate. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Secrets | Google OAuth web application credentials for signing in to SocialPromote. |
| `STRIPE_SECRET_KEY` | Secret | Stripe test or live secret API key. |
| `STRIPE_WEBHOOK_SECRET` | Secret | Signing secret for `/api/webhooks/stripe`. |
| `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_GROWTH` | Secrets | Stripe recurring monthly Price IDs for the three paid plans. |
| `SOCIAL_TOKEN_KEY` | Secret | Base64url-encoded 32-byte key to encrypt publishing and analytics tokens in D1. Rotating it requires reconnecting affected accounts. |
| `X_CLIENT_ID`, `X_CLIENT_SECRET` | Secrets | X OAuth2 app with permission to post on behalf of a user. |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Secrets | LinkedIn app with Sign In (OIDC) and Share on LinkedIn. |
| `THREADS_CLIENT_ID`, `THREADS_CLIENT_SECRET` | Secrets | Threads app with `threads_basic` and `threads_content_publish`. |

Set a Worker secret interactively with `npx wrangler secret put KEY` for self-hosted deployments or `npx wrangler secret put KEY --config wrangler.production.jsonc` for the hosted demo. Subscribe Stripe to `checkout.session.completed` and `customer.subscription.created`, `.updated`, and `.deleted`. Enable the Stripe customer portal separately for customer-managed subscriptions. Register the exact OAuth redirect URI `<SITE_URL>/api/social/<platform>/callback` for each enabled connector.

For **Video Studio → Add Voice → AI Script & TTS**, you can use a [VoiceStudio server](https://github.com/debpalash/VoiceStudio/blob/main/docs/elevenlabs-api.md) or ElevenLabs. Copy `.dev.vars.example` to `.dev.vars` for local testing; the desktop URL only works when the local Worker can reach it. For a deployed Worker, use a reachable HTTPS endpoint and store the key as a Worker secret. Voiceover text is sent to the configured provider; if it is unavailable or unset, synthesis uses Workers AI MeloTTS (or local fixtures when enabled). Script generation and transcription are unchanged.

For **Continue with Google**, create a **Web application** OAuth client in Google Auth Platform, register `https://promote.johnny-co.tech/api/auth/google/callback` as an authorized redirect URI (or `<SITE_URL>/api/auth/google/callback` on another deployment), and add both Google credentials as Wrangler secrets. Until both are set, the app hides the Google button and email/password sign-in still works. Existing users sign in with their password first, then use **Link Google account** in **Preferences** with a Google account matching their verified workspace email. Administrator access remains password-only.

To provision an administrator for the hosted demo, ensure the address is already in `ADMIN_EMAILS` and the target D1 migrations have been applied. With Bash:

```sh
export ADMIN_EMAIL=admin@example.com     # replace with the allowlisted address
read -rs -p 'Admin password: ' ADMIN_PASSWORD; echo; export ADMIN_PASSWORD
WRANGLER_CONFIG=wrangler.production.jsonc node scripts/provision-admin.mjs --remote
unset ADMIN_PASSWORD
```

Omit `WRANGLER_CONFIG=wrangler.production.jsonc` for a self-hosted deployment. For local D1, omit both the config override and `--remote`, and pass the same email via `--var ADMIN_EMAILS:admin@example.com` when starting the Worker. Run the same provisioning command to reset a password; it always replaces the password and revokes existing sessions.

#### Deploy to Vercel + Supabase

Use **Deploy it on my Vercel** above to copy this repository into your Git account and provision or connect Supabase through the Vercel Marketplace. Vercel serves both the app and API; Supabase supplies Postgres, not the web hosting.

- To connect an existing database manually, set `POSTGRES_URL` or `DATABASE_URL` to its server-side Postgres connection URI (use the Supabase pooler for serverless connections). The adapter also recognizes `POSTGRES_PRISMA_URL` and `SUPABASE_DB_URL`. Use a separate database per deployment environment: the app creates its schema on the first database-backed request using the database owner role. Never expose the URI to the browser.
- `SITE_URL` defaults to your Vercel production domain. Set it to the canonical HTTPS origin if using a custom domain, and set it separately for previews that need same-origin sign-in. Put optional Stripe and OAuth credentials in Vercel environment variables using the same names above.
- Without Workers AI, Vercel generates sample drafts and replies by default. Brand DNA uses pasted bios or posts on Vercel; automatic page scanning requires the Cloudflare runtime's HTML parser and outbound IP protections. Vercel applies rate limits per function instance; use Vercel Firewall for deployment-wide limits on authentication and public lead capture.
- For administrator access, set `ADMIN_EMAILS` in Vercel. From a checkout with dependencies installed, follow the provisioning command above with your server-side Postgres URI in the local environment and use `--postgres` in place of `--remote`.
- Scheduled publishing and engagement refresh need a scheduler. Set `CRON_SECRET` and configure a Vercel Cron job for `/api/cron` at a frequency your plan supports, or send authenticated GET requests there from a scheduler using `Authorization: Bearer <CRON_SECRET>`. Vercel's Hobby plan limits cron to once per day.

## Contributing

Run `npm run typecheck`, `npm run build`, and `npm test` before opening a PR. For API E2E, set `BASE_URL`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`, then run `npm run test:e2e` in a beta/demo environment. The script creates test accounts, generates campaigns, changes the beta grant temporarily, and restores the setting. Run it where those temporary changes and test data are acceptable. Never commit credentials or screenshots containing credentials.

For Video Studio browser E2E, run `npx playwright install chromium` and `BASE_URL=http://localhost:8787 npm run test:e2e:video`. This creates a disposable beta account and checks generation, preview playback and edits, the project ZIP, and the generation ledger. No administrator account is required. Set `BASE_URL` to test another deployment or `CHROME_PATH` to use an installed Chrome binary.

With the local worker running and all migrations applied, run `npm run test:studio-e2e` to exercise real WebGL and MediaRecorder in headless Chrome (override the browser with `CHROME_BIN`). Install `ffmpeg` to verify the exported soundtrack. The test creates a new beta account and campaign, and deletes the recording after testing its share link. Use `BASE_URL` only to point it at an isolated test deployment.

The support-desk and evergreen Worker E2E test runs in `npm test` with in-memory D1. To also check the landing page in headless Chrome and exercise the flows over HTTP, use an isolated local Wrangler state directory. Apply migrations with `--local --persist-to <state>`, then start dev with the quickstart flags plus `--persist-to <state> --test-scheduled --var SOCIAL_TOKEN_KEY:fixture --var X_CLIENT_ID:fixture --var X_CLIENT_SECRET:fixture`. Run `DESK_E2E_LOCAL_STATE=<state> node --test test/desk.e2e.test.mjs`; the test installs a fake connection and verifies queue creation without sending a live post.

Licensed under the [MIT License](LICENSE).
