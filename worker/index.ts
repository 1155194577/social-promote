import { Hono } from "hono";
import { admin } from "./admin";
import { authenticate, auth, authorizeAdmin } from "./auth";
import { billing, webhooks } from "./billing";
import { campaigns } from "./campaigns";
import { HttpError, site, type App, type Env } from "./core";
import { analytics, redirects } from "./traction";
import { social, runQueue } from "./social";
import { onboarding } from "./onboarding";
import { videos } from "./videos";
import { apiKeys } from "./api-keys";
import { agentRest, mcp, openapi } from "./agent-api";
import { sharedStudio, studio } from "./studio";
import { engagement, runEngagement } from "./engagement";
import { experiments } from "./experiments";
import { publicSupport, publicSupportPath, support } from "./support";
import { evergreen, runEvergreen } from "./evergreen";
import { crm, publicLeads } from "./crm";
import { brandDNA } from "./brand-dna";
import { decisions } from "./decisions";

const app = new Hono<App>();
app.onError((error, c) => {
  if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
  console.error("Request failed", c.req.method, c.req.path, error.name);
  return c.json({ error: "Something went wrong. Try again shortly." }, 500);
});
app.notFound((c) => c.json({ error: "Not found." }, 404));
app.use("/api/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  const bearerEndpoint = c.req.path === "/api/v1" || c.req.path.startsWith("/api/v1/");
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
for (const path of ["campaigns", "traction", "social", "billing", "admin", "onboarding", "api-keys", "studio", "engagement", "experiments", "support", "evergreen", "crm", "videos", "brand-dna", "decisions"]) {
  app.use(`/api/${path}`, authenticate);
  app.use(`/api/${path}/*`, authenticate);
}
app.use("/api/admin/*", authorizeAdmin);
app.route("/api/campaigns", campaigns);
app.route("/api/videos", videos);
app.route("/api/onboarding", onboarding);
app.route("/api/brand-dna", brandDNA);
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
app.route("/api/v1", agentRest);
app.route("/mcp", mcp);
app.get("/openapi.json", openapi);
app.route("/r", redirects);

export default {
  fetch: app.fetch,
  scheduled(_event, env, ctx) {
    ctx.waitUntil(runQueue(env));
    ctx.waitUntil(runEngagement(env));
    ctx.waitUntil(runEvergreen(env));
  },
} satisfies ExportedHandler<Env>;
