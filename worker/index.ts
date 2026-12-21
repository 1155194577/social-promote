import { Hono } from "hono";
import { admin } from "./admin.ts";
import { authenticate, auth, authorizeAdmin } from "./auth.ts";
import { billing, webhooks } from "./billing.ts";
import { campaigns } from "./campaigns.ts";
import { HttpError, site, type App, type Env } from "./core.ts";
import { analytics, redirects } from "./traction.ts";
import { connectors } from "./connectors.ts";
import { social, runQueue } from "./social.ts";
import { onboarding } from "./onboarding.ts";
import { videos } from "./videos.ts";
import { apiKeys } from "./api-keys.ts";
import { agentRest, mcp, openapi } from "./agent-api.ts";
import { sharedStudio, studio } from "./studio.ts";
import { engagement, runEngagement } from "./engagement.ts";
import { experiments } from "./experiments.ts";
import { crm, publicLeads } from "./crm.ts";
import { brandDNA } from "./brand-dna.ts";
import { decisions } from "./decisions.ts";
import { publicSupport, publicSupportPath, support } from "./support.ts";
import { evergreen, runEvergreen } from "./evergreen.ts";
import { assets, publicAssets } from "./assets.ts";
import { comfyAgent, comfyApiPath, comfyStudio } from "./comfyui.ts";
import { promoteGitHubRepo, publicSitePage, sitePages } from "./site-pages.ts";

export const app = new Hono<App>();
app.onError((error, c) => {
  if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
  console.error("Request failed", c.req.method, c.req.path, error.name);
  return c.json({ error: "Something went wrong. Try again shortly." }, 500);
});
app.notFound((c) => c.json({ error: "Not found." }, 404));
app.use("/api/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  const bearerEndpoint = c.req.path === "/api/v1" || c.req.path.startsWith("/api/v1/") || c.req.path.startsWith(comfyApiPath + "/");
  const supportSubmission = ["POST", "OPTIONS"].includes(c.req.method) && publicSupportPath.test(c.req.path);
  const captureEndpoint = c.req.path.startsWith("/api/public/leads/");
  if (!bearerEndpoint && !supportSubmission && !captureEndpoint && !["GET", "HEAD"].includes(c.req.method) && c.req.path !== "/api/webhooks/stripe" && c.req.header("Origin") !== site(c)) {
    throw new HttpError(403, "This request must come from this portal.");
  }
  await next();
});
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/beta", async (c) => c.json({ betaCredits: await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'beta_credits'").first<number>("value") }));
app.route("/api/webhooks", webhooks);
app.route("/api/auth", auth);
app.route("/api/studio/shared", sharedStudio);
app.route("/api/public/support", publicSupport);
app.route("/api/public/leads", publicLeads);
app.route("/api/public/assets", publicAssets);
for (const path of ["campaigns", "traction", "social", "billing", "admin", "onboarding", "api-keys", "studio", "engagement", "experiments", "support", "evergreen", "crm", "videos", "brand-dna", "decisions", "assets", "comfyui-studio", "site-pages", "connectors"]) {
  app.use(`/api/${path}`, authenticate);
  app.use(`/api/${path}/*`, authenticate);
}
app.use("/api/admin/*", authorizeAdmin);
app.post("/api/campaigns/github-import", promoteGitHubRepo);
app.route("/api/campaigns", campaigns);
app.route("/api/videos", videos);
app.route("/api/onboarding", onboarding);
app.route("/api/brand-dna", brandDNA);
app.route("/api/assets", assets);
app.route("/api/site-pages", sitePages);
app.route("/api/connectors", connectors);
app.route("/api/studio", studio);
app.route("/api/traction", analytics);
app.route("/api/engagement", engagement);
app.route("/api/experiments", experiments);
app.route("/api/support", support);
app.route("/api/evergreen", evergreen);
app.route("/api/crm", crm);
app.route("/api/decisions", decisions);
app.route("/api/social", social);
app.route("/api/billing", billing);
app.route("/api/admin", admin);
app.route("/api/api-keys", apiKeys);
app.route(comfyApiPath, comfyAgent);
app.route("/api/comfyui-studio", comfyStudio);
app.route("/api/v1", agentRest);
app.route("/mcp", mcp);
app.get("/openapi.json", openapi);
app.route("/r", redirects);
app.get("/p/:slug", (c) => publicSitePage(c, "landing"));
app.get("/blog/:slug", (c) => publicSitePage(c, "blog"));

export default {
  fetch: app.fetch,
  scheduled(_event, env, ctx) {
    ctx.waitUntil(runQueue(env));
    ctx.waitUntil(runEngagement(env));
    ctx.waitUntil(runEvergreen(env));
  },
} satisfies ExportedHandler<Env>;
