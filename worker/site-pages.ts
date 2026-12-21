import { Hono } from "hono";
import {
  safeSiteUrl, renderSitePage, siteCsp, siteLimits, sitePageCaps, sitePath, siteTemplates, slugify, starterContent,
  type SiteContent, type SiteKind, type SitePage, type SitePageUsage, type SiteSection,
} from "../shared/site-pages.ts";
import { checkGeneration, launchCampaign } from "./campaigns.ts";
import { renderAnalyticsSnippets } from "./connectors.ts";
import { charge, HttpError, isAdmin, json, site, str, token, usageFailure, useDraftFixtures, type App, type Ctx } from "./core.ts";
import { readDraftResponse } from "./draft-repair.ts";
import { fetchGitHubRepo, githubPromotion } from "./github-repo.ts";

type SiteRow = Omit<SitePage, "sections" | "tags"> & { sections_json: string; tags_json: string };
const fields = "id, kind, title, slug, status, template_id, summary, content_markdown, sections_json, hero_image_url, cta_label, cta_url, seo_title, seo_description, og_image_url, author_name, tags_json, published_at, created_at, updated_at";
const owner = (c: Ctx) => c.get("user").id;
const asPage = ({ sections_json, tags_json, ...page }: SiteRow): SitePage =>
  ({ ...page, sections: JSON.parse(sections_json) as SiteSection[], tags: JSON.parse(tags_json) as string[] });

function pageUsage(c: Ctx, count: number): SitePageUsage {
  const user = c.get("user");
  const plan = isAdmin(c.env, user) ? "admin" : user.plan_override ?? user.plan;
  return { count, plan, limit: plan === "admin" ? null : sitePageCaps[plan] };
}

function kindOf(value: unknown): SiteKind {
  if (value !== "landing" && value !== "blog") throw new HttpError(400, "Choose landing page or blog post.");
  return value;
}

function text(value: unknown, max: number, field: string, required = false) {
  return str(typeof value === "string" ? value.trim() : value, max, field, !required);
}

function urlOf(value: unknown, field: string) {
  const raw = text(value, siteLimits.url, field);
  const url = safeSiteUrl(raw);
  if (raw && !url) throw new HttpError(400, `Enter an HTTP or HTTPS ${field}.`);
  return url;
}

function sectionList(value: unknown) {
  if (!Array.isArray(value) || value.length > siteLimits.sections) throw new HttpError(400, "Enter up to eight sections.");
  return value.map((section: unknown) => {
    if (!section || typeof section !== "object" || Array.isArray(section)) throw new HttpError(400, "Enter a valid section.");
    const { heading, body } = section as Record<string, unknown>;
    return { heading: text(heading, siteLimits.heading, "section heading"), body: text(body, siteLimits.sectionBody, "section body") };
  }).filter((section) => section.heading || section.body);
}

function tagList(value: unknown) {
  if (!Array.isArray(value) || value.length > siteLimits.tags) throw new HttpError(400, "Enter up to ten tags.");
  return [...new Set(value.map((tag: unknown) => text(tag, siteLimits.tag, "tag")).filter(Boolean))];
}

function contentOf(data: Record<string, unknown>, previous?: SitePage): SiteContent {
  const kind = kindOf(data.kind ?? previous?.kind);
  if (previous && kind !== previous.kind) throw new HttpError(400, "The content type cannot be changed.");
  const template = siteTemplates.find((item) => item.kind === kind && item.id === (data.template_id ?? previous?.template_id ?? (kind === "landing" ? "launch" : "editorial")));
  if (!template) throw new HttpError(400, "Choose a template for this content type.");
  const get = <K extends keyof SiteContent>(key: K) => key in data ? data[key] : previous?.[key];
  const title = text(get("title"), siteLimits.title, "title", true);
  const rawSlug = get("slug");
  const slug = rawSlug === undefined || rawSlug === "" ? slugify(title) : slugify(text(rawSlug, siteLimits.slug, "slug", true));
  if (!/[\p{L}\p{N}]/u.test(slug)) throw new HttpError(400, "Enter a slug containing letters or numbers.");
  return {
    kind, template_id: template.id, title, slug, summary: text(get("summary"), siteLimits.summary, "summary"),
    content_markdown: kind === "blog" ? text(get("content_markdown"), siteLimits.content, "Markdown") : "",
    sections: kind === "landing" ? sectionList(get("sections") ?? []) : [],
    hero_image_url: urlOf(get("hero_image_url"), "hero image URL"),
    cta_label: kind === "landing" ? text(get("cta_label"), siteLimits.cta, "call-to-action label") : "",
    cta_url: kind === "landing" ? urlOf(get("cta_url"), "call-to-action URL") : "",
    seo_title: text(get("seo_title"), siteLimits.seoTitle, "SEO title"),
    seo_description: text(get("seo_description"), siteLimits.seoDescription, "SEO description"),
    og_image_url: urlOf(get("og_image_url"), "social image URL"),
    author_name: kind === "blog" ? text(get("author_name"), siteLimits.author, "author name") : "",
    tags: kind === "blog" ? tagList(get("tags") ?? []) : [],
  };
}

function owned(c: Ctx, id: string) {
  return c.env.DB.prepare(`SELECT ${fields} FROM site_pages WHERE id = ? AND user_id = ?`).bind(id, owner(c)).first<SiteRow>();
}

async function requirePage(c: Ctx, id: string) {
  const row = await owned(c, id);
  if (!row) throw new HttpError(404, "Page not found.");
  return asPage(row);
}

const columns = ["kind", "title", "slug", "template_id", "summary", "content_markdown", "sections_json", "hero_image_url", "cta_label", "cta_url", "seo_title", "seo_description", "og_image_url", "author_name", "tags_json"] as const;
function values({ sections, tags, ...page }: SiteContent) {
  const row = { ...page, sections_json: JSON.stringify(sections), tags_json: JSON.stringify(tags) };
  return columns.map((key) => row[key]);
}

function slugConflict(error: unknown): never {
  if (error instanceof Error && /UNIQUE constraint failed: site_pages\.kind, site_pages\.slug/.test(error.message)) {
    throw new HttpError(409, "That public URL is already in use. Choose another slug.");
  }
  throw error;
}

function statusOf(value: unknown) {
  if (value !== "draft" && value !== "published") throw new HttpError(400, "Choose draft or published.");
  return value;
}

const pageLimitError = (limit: number) =>
  new HttpError(402, `Your plan allows ${limit} pages and posts. Upgrade in Plans & billing or delete an existing item to create another.`);

function insertPage(c: Ctx, id: string, content: SiteContent, status: ReturnType<typeof statusOf>, limit: number | null) {
  const time = new Date().toISOString();
  // If the page allowance is exhausted, fail the batch rather than saving a campaign without its page.
  const statusValue = limit === null ? "?" : "CASE WHEN (SELECT COUNT(*) FROM site_pages WHERE user_id = ?) < ? THEN ? END";
  return c.env.DB.prepare(`INSERT INTO site_pages (id, user_id, ${columns.join(", ")}, status, published_at, created_at, updated_at)
    SELECT ?, ?, ${columns.map(() => "?").join(", ")}, ${statusValue}, ?, ?, ? RETURNING ${fields}`)
    .bind(id, owner(c), ...values(content), ...(limit === null ? [] : [owner(c), limit]), status, status === "published" ? time : null, time, time);
}

function pageInsertFailure(error: unknown, limit: number | null): never {
  if (limit !== null && error instanceof Error && /NOT NULL constraint failed: site_pages\.status|null value in column "status" of relation "site_pages"/i.test(error.message)) {
    throw pageLimitError(limit);
  }
  slugConflict(error);
}

export async function promoteGitHubRepo(c: Ctx) {
  const { repo, regionPreset, customPlatform } = await json(c);
  const { limit } = pageUsage(c, 0);
  if (limit !== null) {
    const count = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM site_pages WHERE user_id = ?").bind(owner(c)).first<number>("count");
    if ((count ?? 0) >= limit) throw pageLimitError(limit);
  }
  await checkGeneration(c);
  const pageId = crypto.randomUUID();
  const { campaign, page } = githubPromotion(await fetchGitHubRepo(repo), pageId);
  const landing = insertPage(c, pageId, contentOf(page), "draft", limit);
  const result = await launchCampaign(c, { ...campaign, regionPreset, customPlatform }, { landing }).catch((error: unknown) => pageInsertFailure(error, limit));
  return c.json({ ...result, pageId }, 201);
}

export const sitePages = new Hono<App>();

sitePages.get("/", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, kind, title, slug, status, updated_at FROM site_pages WHERE user_id = ? ORDER BY updated_at DESC, id DESC").bind(owner(c)).all<Pick<SiteRow, "id" | "kind" | "title" | "slug" | "status" | "updated_at">>();
  return c.json({ pages: results, origin: site(c), usage: pageUsage(c, results.length) });
});
sitePages.get("/templates", (c) => c.json({ templates: siteTemplates }));

sitePages.post("/", async (c) => {
  const data = await json(c, 130000);
  const content = contentOf(data);
  const status = statusOf("status" in data ? data.status : "draft");
  const id = crypto.randomUUID();
  const { limit } = pageUsage(c, 0);
  const [result] = await c.env.DB.batch<SiteRow>([insertPage(c, id, content, status, limit)]).catch((error: unknown) => pageInsertFailure(error, limit));
  return c.json({ page: asPage(result.results[0]) }, 201);
});

sitePages.get("/:id", async (c) => c.json({ page: await requirePage(c, c.req.param("id")) }));
sitePages.patch("/:id", async (c) => {
  const data = await json(c, 130000);
  const previous = await requirePage(c, c.req.param("id"));
  const conflict = "This page was updated in another tab. Reload to see the latest changes.";
  if ("expectedUpdatedAt" in data && data.expectedUpdatedAt !== previous.updated_at) throw new HttpError(409, conflict);
  const content = contentOf(data, previous);
  const status = statusOf("status" in data ? data.status : previous.status);
  const time = new Date(Math.max(Date.now(), Date.parse(previous.updated_at) + 1)).toISOString();
  const publishedAt = status === "published" ? previous.published_at ?? time : null;
  const row = await c.env.DB.prepare(`UPDATE site_pages SET ${columns.map((key) => `${key} = ?`).join(", ")},
    status = ?, published_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND updated_at = ? RETURNING ${fields}`)
    .bind(...values(content), status, publishedAt, time, previous.id, owner(c), previous.updated_at).first<SiteRow>().catch(slugConflict);
  if (!row) throw new HttpError(409, conflict);
  return c.json({ page: asPage(row) });
});
sitePages.delete("/:id", async (c) => {
  const result = await c.env.DB.prepare("DELETE FROM site_pages WHERE id = ? AND user_id = ?").bind(c.req.param("id"), owner(c)).run();
  if (!result.meta.changes) throw new HttpError(404, "Page not found.");
  return c.body(null, 204);
});

sitePages.post("/:id/promote", async (c) => {
  const page = await requirePage(c, c.req.param("id"));
  if (page.status !== "published") throw new HttpError(409, "Publish this page before promoting it.");
  const url = site(c) + sitePath(page.kind, page.slug);
  return c.json(await launchCampaign(c, {
    title: page.title, url, description: [page.summary, page.kind === "blog" ? page.content_markdown : page.sections.map(({ heading, body }) => `${heading}\n${body}`).join("\n\n")].filter(Boolean).join("\n\n").slice(0, 2400),
  }, { sitePage: true }), 201);
});

sitePages.post("/ai-draft", async (c) => {
  const data = await json(c);
  const kind = kindOf(data.kind);
  const template = siteTemplates.find((item) => item.kind === kind && item.id === (data.template_id ?? (kind === "landing" ? "launch" : "editorial")));
  if (!template) throw new HttpError(400, "Choose a template for this content type.");
  const prompt = text(data.prompt, siteLimits.prompt, "draft brief", true);
  const starter = starterContent(template.id);
  const fallback = () => c.json({ draft: { ...starter, summary: prompt.slice(0, siteLimits.summary),
    seo_title: starter.title.slice(0, siteLimits.seoTitle), seo_description: prompt.slice(0, siteLimits.seoDescription) }, source: "template" });
  if (!c.env.AI || useDraftFixtures(c.env)) return fallback();
  await checkGeneration(c);
  const language = typeof data.locale === "string" && ["en", "zh-CN", "zh-HK"].includes(data.locale) ? data.locale : "en";
  const response = await c.env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
    messages: [
      { role: "system", content: `Write a ${kind === "blog" ? "blog post" : "landing page"} in ${language}. Draft from the user's brief; do not invent facts, testimonials, prices or links. Return only JSON with title (100 chars), summary (500), seo_title (70), seo_description (180), and ${kind === "blog"
        ? 'content_markdown (body with headings, no raw HTML), tags (up to 10 strings)'
        : 'sections (3 to 5 objects with heading up to 100 chars and body up to 2500 chars), cta_label (80 chars)'}.` },
      { role: "user", content: JSON.stringify({ brief: prompt, layout: template.upstream }) },
    ],
    response_format: { type: "json_object" }, max_tokens: 2700,
  }).catch(() => null);
  const parsed = readDraftResponse(response);
  if (!parsed) return fallback();
  let draft: SiteContent;
  try {
    const { title, summary, seo_title, seo_description, sections, cta_label, content_markdown, tags } = parsed;
    draft = contentOf({ title, summary, seo_title, seo_description, sections, cta_label, content_markdown, tags, kind, template_id: template.id });
  } catch (error) {
    if (error instanceof HttpError) return fallback();
    throw error;
  }
  if (!draft.summary || !draft.seo_title || !draft.seo_description || !(kind === "blog" ? draft.content_markdown : draft.sections.length)) return fallback();
  await charge(c.env.DB, owner(c), "generation", crypto.randomUUID()).run().catch(usageFailure);
  return c.json({ draft, source: "ai" });
});

export async function publicSitePage(c: Ctx, kind: SiteKind) {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  const slug = c.req.param("slug");
  if (!slug || slug !== slugify(slug)) return c.text("Page not found.", 404);
  const row = await c.env.DB.prepare(`SELECT user_id, ${fields} FROM site_pages WHERE kind = ? AND slug = ? AND status = 'published'`)
    .bind(kind, slug).first<SiteRow & { user_id: string }>();
  if (!row) return c.text("Page not found.", 404);
  const { user_id, ...page } = row;
  const policy = { nonce: token(16), scripts: new Set<string>(), connections: new Set<string>() };
  const head = await renderAnalyticsSnippets(c.env, user_id, policy);
  const csp = policy.scripts.size > 0
    ? `${siteCsp}; script-src 'nonce-${policy.nonce}' ${[...policy.scripts].join(" ")}; connect-src ${[...policy.connections].join(" ")}`
    : siteCsp;
  c.header("Content-Security-Policy", csp + "; frame-ancestors 'none'");
  c.header("Referrer-Policy", "no-referrer");
  return c.html(renderSitePage(asPage(page), site(c), false, head ? { head, csp } : undefined));
}
