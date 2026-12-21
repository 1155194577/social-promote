import type { Plan } from "./catalog.ts";

export type SiteKind = "landing" | "blog";
export type SiteStatus = "draft" | "published";
export type SiteSection = { heading: string; body: string };
export type SitePageUsage = { count: number; limit: number | null; plan: Plan | "admin" };

export const sitePageCaps = { beta: 3, starter: 3, pro: 25, growth: null } satisfies Record<Plan, number | null>;

export interface SiteContent {
  kind: SiteKind;
  template_id: string;
  title: string;
  slug: string;
  summary: string;
  content_markdown: string;
  sections: SiteSection[];
  hero_image_url: string;
  cta_label: string;
  cta_url: string;
  seo_title: string;
  seo_description: string;
  og_image_url: string;
  author_name: string;
  tags: string[];
}

export interface SitePage extends SiteContent {
  id: string;
  status: SiteStatus;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export function sitePageSavePayload(content: SiteContent, tags: string, status?: SiteStatus, expectedUpdatedAt?: string) {
  if (status === "draft" && expectedUpdatedAt !== undefined) return { status, expectedUpdatedAt };
  return { ...content, tags: tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean), ...(status && { status }),
    ...(expectedUpdatedAt !== undefined && { expectedUpdatedAt }) };
}

export const siteLimits = { title: 100, slug: 80, summary: 500, content: 20000, sections: 8, heading: 100, sectionBody: 2500,
  url: 2048, cta: 80, seoTitle: 70, seoDescription: 180, author: 100, tags: 10, tag: 40, prompt: 2000 };

function template(id: string, kind: SiteKind, upstream: string, source: string, title: string, summary: string, sections: SiteSection[] = []) {
  return {
    id, kind, title, summary, sections, upstream, license: "MIT", copyright: "Copyright (c) 2013-2023 Start Bootstrap LLC",
    source: `https://github.com/StartBootstrap/startbootstrap-${source}`,
  };
}

export const siteTemplates = [
  template("launch", "landing", "Landing Page", "landing-page", "A better way to launch", "Everything your team needs to go from first idea to a launch worth sharing.", [
    { heading: "Start in minutes", body: "Get from an empty workspace to a clear plan without a lengthy setup." },
    { heading: "Stay in sync", body: "Give everyone a shared view of what matters and what is next." },
    { heading: "See what works", body: "Track the signals that tell you whether your launch is on course." },
  ]),
  template("app", "landing", "New Age", "new-age", "Make room for good habits.", "A little more focus, a lot less friction. Build a routine that fits the way you live.", [
    { heading: "Make it yours", body: "Pick the habits you want to keep and leave the rest behind." },
    { heading: "Find your rhythm", body: "A calm daily view shows your next step without the noise." },
  ]),
  template("studio", "landing", "Agency", "agency", "Good work. Better together.", "An independent design studio for people building something that matters.", [
    { heading: "01 / Strategy", body: "Find what makes your work different, then give it a clear direction." },
    { heading: "02 / Identity", body: "Build a visual language with enough character to be remembered." },
    { heading: "03 / Digital", body: "Bring the story to life through thoughtful, usable websites." },
  ]),
  template("newsletter", "landing", "Creative", "creative", "A letter for the curious.", "A short note on ideas, work, and the things worth paying attention to. Written for humans, not algorithms.", [
    { heading: "What you will get", body: "A practical idea, a thoughtful read, and one question to take into your week." },
    { heading: "Why I write", body: "Good ideas get better when we share them. This letter is a small place to do that." },
  ]),
  template("object", "landing", "Grayscale", "grayscale", "Less, but better.", "A considered collection of everyday objects. Designed to earn a place in your life.", [
    { heading: "Only the essentials", body: "Quiet forms, useful details, and nothing that does not need to be there." },
    { heading: "Made to stay", body: "Familiar materials and simple construction make each object worth keeping." },
  ]),
  template("editorial", "blog", "Clean Blog", "clean-blog", "What we learned by starting small", "A field note on paying attention, making good trade-offs, and getting the first version out the door."),
] as const;

export function slugify(value: string) {
  return value.normalize("NFKD").toLowerCase().normalize("NFC").trim()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-").replace(/^-|-$/g, "")
    .slice(0, siteLimits.slug).replace(/[\uD800-\uDBFF-]$/u, "");
}

export const sitePath = (kind: SiteKind, slug: string) => `/${kind === "blog" ? "blog" : "p"}/${encodeURIComponent(slug)}`;

export function starterContent(id: string): SiteContent {
  const item = siteTemplates.find((entry) => entry.id === id) ?? siteTemplates[0];
  return { kind: item.kind, template_id: item.id, title: item.title, slug: slugify(item.title), summary: item.summary,
    sections: item.sections.map((section) => ({ ...section })), hero_image_url: "", cta_label: item.kind === "landing" ? "Explore more" : "",
    cta_url: "", content_markdown: item.kind === "blog" ? "## Start with what you know\n\nThe first step is rarely the whole plan. A small, specific step gives you something real to learn from.\n\n## Leave space to learn\n\nWrite down what surprised you. It may be the most useful thing you take into the next version." : "",
    seo_title: "", seo_description: "", og_image_url: "", author_name: "", tags: [] };
}

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => entities[char]);

export function safeSiteUrl(value: string) {
  if (!/^https?:\/\//i.test(value) || /\s|[\u0000-\u001f\u007f\\]/u.test(value)) return "";
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

function closingParentheses(line: string) {
  const matches = new Map<number, number>();
  const stack: number[] = [];
  for (const { 0: character, index } of line.matchAll(/[()\s]/g)) {
    if (character === "(") stack.push(index);
    else if (character === ")") {
      const opening = stack.pop();
      if (opening !== undefined) matches.set(opening, index);
    } else stack.length = 0;
  }
  return matches;
}

function inline(line: string): string {
  const tokens = /(!?)\[([^\[\]\n]*)\]\(|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let parentheses: Map<number, number> | undefined;
  let cursor = 0;
  let html = "";
  for (let match = tokens.exec(line); match; match = tokens.exec(line)) {
    const [, image, label, code, strong, emphasis] = match;
    let destination: string | undefined;
    if (label !== undefined) {
      parentheses ??= closingParentheses(line);
      const end = parentheses.get(tokens.lastIndex - 1);
      if (end === undefined || end === tokens.lastIndex) {
        tokens.lastIndex = match.index + 1;
        continue;
      }
      destination = line.slice(tokens.lastIndex, end);
      tokens.lastIndex = end + 1;
    }
    html += escapeHtml(line.slice(cursor, match.index));
    cursor = tokens.lastIndex;
    if (destination) {
      const url = safeSiteUrl(destination);
      html += !url ? escapeHtml(line.slice(match.index, cursor)) : image
        ? `<img loading="lazy" src="${escapeHtml(url)}" alt="${escapeHtml(label)}">`
        : `<a href="${escapeHtml(url)}" rel="noopener noreferrer ugc">${escapeHtml(label)}</a>`;
    } else if (code) html += `<code>${escapeHtml(code)}</code>`;
    else if (strong) html += `<strong>${escapeHtml(strong)}</strong>`;
    else html += `<em>${escapeHtml(emphasis)}</em>`;
  }
  return html + escapeHtml(line.slice(cursor));
}

export function renderSiteMarkdown(markdown: string) {
  const blocks: string[] = [];
  let paragraph: string[] = [], items: string[] = [];
  let list = "";
  let code: string[] | null = null;
  function flush() {
    if (paragraph.length) blocks.push(`<p>${inline(paragraph.join(" "))}</p>`);
    if (items.length) blocks.push(`<${list}>${items.join("")}</${list}>`);
    paragraph = []; items = []; list = "";
  }
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^```[\w-]*$/.test(line)) {
      if (code) { blocks.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`); code = null; }
      else { flush(); code = []; }
      continue;
    }
    if (code) { code.push(raw); continue; }
    if (!line) { flush(); continue; }
    const heading = /^(#{1,5}) +(.+)$/.exec(line);
    const item = /^(?:([-*+])|\d+\.) +(.+)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length + 1;
      blocks.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (item) {
      const type = item[1] ? "ul" : "ol";
      if (type !== list) { flush(); list = type; }
      items.push(`<li>${inline(item[2])}</li>`);
    } else if (line.startsWith("> ")) {
      flush();
      blocks.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
    } else {
      if (list) flush();
      paragraph.push(line);
    }
  }
  flush();
  if (code) blocks.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
  return blocks.join("");
}

export const siteCsp = "default-src 'none'; style-src 'unsafe-inline'; img-src https: http:; base-uri 'none'; form-action 'none'";

export function renderSitePage(page: SiteContent & { published_at?: string | null }, origin: string, preview = false,
  analytics?: { head: string; csp: string }) {
  const e = escapeHtml;
  const template = siteTemplates.find((item) => item.id === page.template_id && item.kind === page.kind)
    ?? siteTemplates.find((item) => item.kind === page.kind)!;
  const canonical = origin + sitePath(page.kind, page.slug);
  const title = page.seo_title || page.title;
  const summary = page.seo_description || page.summary.slice(0, siteLimits.seoDescription);
  const hero = safeSiteUrl(page.hero_image_url);
  const share = safeSiteUrl(page.og_image_url) || hero;
  const cta = safeSiteUrl(page.cta_url);
  const sectionLink = preview && page.sections.length ? "#details" : "";
  const date = page.published_at?.slice(0, 10);
  const meta = (name: string, value: string) => `<meta ${name.startsWith("og:") || name.startsWith("article:") ? "property" : "name"}="${name}" content="${e(value)}">`;
  const graphic = hero ? `<img class="hero-image" src="${e(hero)}" alt="">` : `<div class="art" aria-hidden="true"><div><i></i><i></i><i></i><i></i></div></div>`;
  const content = page.kind === "blog" ? `<article><header class="hero">
    <div class="hero-copy"><h1>${e(page.title)}</h1>${page.summary ? `<p>${e(page.summary)}</p>` : ""}
    <div class="byline">${e(page.author_name)}${date ? ` <time datetime="${e(date)}">${e(date)}</time>` : ""}</div></div></header>
    ${hero ? graphic : ""}<div class="prose">${renderSiteMarkdown(page.content_markdown)}
    ${page.tags.length ? `<ul class="tags">${page.tags.map((tag) => `<li>${e(tag)}</li>`).join("")}</ul>` : ""}</div></article>`
    : `<header class="hero"><div class="hero-copy"><h1>${e(page.title)}</h1>${page.summary ? `<p>${e(page.summary)}</p>` : ""}
    ${page.cta_label && (cta || sectionLink) ? `<a class="cta" href="${e(cta || sectionLink)}" rel="noopener noreferrer">${e(page.cta_label)} <span aria-hidden="true">↗</span></a>` : ""}</div>${graphic}</header>
    ${page.sections.length ? `<div id="details" class="sections">${page.sections.map(({ heading, body }, i) => `<section>
      <span class="number" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span><div>${heading ? `<h2>${e(heading)}</h2>` : ""}${renderSiteMarkdown(body)}</div></section>`).join("")}</div>` : ""}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="${analytics ? e(analytics.csp) : siteCsp}"><title>${e(title)}</title>
    ${preview ? meta("robots", "noindex,nofollow") : `<link rel="canonical" href="${e(canonical)}">`}
    ${meta("description", summary)}${meta("og:title", title)}${meta("og:description", summary)}
    ${meta("og:url", canonical)}${meta("og:type", page.kind === "blog" ? "article" : "website")}
    ${meta("twitter:card", share ? "summary_large_image" : "summary")}${meta("twitter:title", title)}${meta("twitter:description", summary)}
    ${share ? meta("og:image", share) + meta("twitter:image", share) : ""}
    ${page.kind === "blog" ? (page.published_at ? meta("article:published_time", page.published_at) : "") +
      page.tags.map((tag) => meta("article:tag", tag)).join("") : ""}
    <!-- Layout adapted from ${template.upstream} by Start Bootstrap LLC (MIT): ${template.source} -->
    <style>${baseCss}${themeCss[template.id]}</style>${analytics?.head ?? ""}</head><body class="${template.id}"><main>${content}</main></body></html>`;
}

const baseCss = `
*{box-sizing:border-box}body{margin:0;font:17px/1.65 system-ui,sans-serif;color:var(--ink,#192337);background:var(--paper,#fff);overflow-wrap:anywhere}main{min-height:100vh}a{color:inherit}img{display:block;max-width:100%;height:auto;border-radius:12px}p{margin:0 0 1em}h1,h2,h3{line-height:1.04;margin:0 0 .38em;letter-spacing:-.045em}h1{font-size:clamp(2.7rem,7vw,6.5rem);text-wrap:balance}h2{font-size:clamp(1.5rem,3vw,2.6rem)}.hero{display:grid;align-items:center;gap:clamp(1.8rem,5vw,4.5rem);padding:clamp(3rem,9vw,8rem) max(6vw,calc((100% - 72rem)/2));background:var(--hero,#eef4ff)}.hero-copy p{font-size:clamp(1.06rem,2.1vw,1.45rem);max-width:40rem}.cta{display:inline-flex;gap:1em;margin-top:.7em;padding:.7em 1.2em;border-radius:99px;background:var(--accent,#2547d0);color:var(--button,#fff);font-weight:700;text-decoration:none}.cta:hover{text-decoration:underline}a:focus-visible{outline:3px solid currentColor;outline-offset:4px}.hero-image{width:100%;max-height:34rem;object-fit:cover}.art{min-width:0;min-height:clamp(10rem,28vw,24rem);display:grid;place-items:center;overflow:hidden;border-radius:20px;background:var(--art,#c5d5ff)}.art>div{width:55%;display:grid;gap:.6rem;padding:9%;border-radius:17px;background:var(--art-panel,#fff);box-shadow:0 26px 70px #11132a33;transform:rotate(-8deg)}.art i{display:block;height:.5em;border-radius:1em;background:var(--accent,#2547d0);opacity:.35}.art i:nth-child(2){width:75%}.art i:nth-child(3){width:55%}.art i:nth-child(4){width:88%}.sections{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1.25rem;width:min(88%,72rem);margin:auto;padding:clamp(2.8rem,6vw,5rem) 0}.sections section{padding:1.7rem;border-radius:18px;background:var(--card,#f2f5fc)}.number{display:block;margin-bottom:.9rem;font:700 .8rem/1.4 system-ui;letter-spacing:.12em;color:var(--index,var(--accent,#2547d0))}.sections p:last-child,.prose p:last-child{margin-bottom:0}pre{white-space:pre-wrap;overflow:auto}blockquote{margin-inline:.5rem;padding-inline-start:1em;border-inline-start:3px solid currentColor}.prose li,.sections li{margin-block:.4em}
@media(min-width:700px){.hero{grid-template-columns:1.18fr 1fr}}@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
`;

const themeCss: Record<string, string> = {
  launch: `body{--hero:#e9efff;--accent:#393dbe;--art:linear-gradient(135deg,#a3b6fc,#ddd3fc);--card:#f1f3ff}.hero-copy{max-width:42rem}.art>div{width:72%;transform:rotate(-5deg);border:1px solid #d9dafa}.art i:first-child{height:2.4em;opacity:.65}.sections section{border:1px solid #dfe5fb}`,
  app: `body{--hero:#f5edff;--ink:#29134c;--accent:#6722b4;--art:radial-gradient(ellipse at center,#ea70d8,#5d26ba 69%,transparent 70%);--card:#faf5ff}.art>div{width:39%;min-width:7rem;min-height:clamp(9rem,21vw,19rem);align-content:center;border:5px solid #311751;border-radius:24px;background:linear-gradient(#fff,#ead7ff);transform:rotate(9deg)}.sections section{border-bottom:4px solid #ceadf2}`,
  studio: `body{--ink:#fffaec;--paper:#25241f;--hero:#1b1a16;--art:repeating-linear-gradient(145deg,#e5a951 0 17px,#f8d799 17px 35px);--art-panel:#282520;--accent:#ffc360;--button:#1b1a16;--card:#33312a}.hero h1{text-transform:uppercase;font-weight:950;font-size:clamp(2.4rem,6.2vw,5.7rem)}.art,.sections section{border-radius:0}.sections section{border-top:2px solid #ffc360}.art>div{transform:rotate(12deg);border-radius:0}`,
  newsletter: `body{--paper:#fff7ee;--hero:#a63322;--accent:#ffe4a9;--button:#552218;--card:#ffe9d5;--index:#8b301f}.hero{display:block;text-align:center;color:#fff7ee}.hero-copy p{margin-inline:auto}.hero h1{font:italic 700 clamp(3rem,9vw,8rem)/.95 Georgia,serif;letter-spacing:-.075em}.art{display:none}.hero-image{width:min(100%,42rem);margin:2.5rem auto 0}.sections{width:min(88%,55rem)}.sections section{border-radius:5px}.sections h2{font-family:Georgia,serif}`,
  object: `body{--ink:#f4f2eb;--paper:#171a19;--hero:#202624;--accent:#d4e3d3;--button:#202624;--art:radial-gradient(ellipse at 54% 36%,#777c72,#383e3a 60%,#171a19);--art-panel:#b5b5a5;--card:#222725}.hero h1{font-weight:350;letter-spacing:-.075em}.art>div{width:42%;aspect-ratio:1;transform:rotate(24deg);border-radius:30% 52% 38% 49%;box-shadow:18px 24px 40px #1119,inset 9px 9px 14px #fff3;background:linear-gradient(140deg,#b3b8aa,#6c726a)}.art i{display:none}.sections{display:block}.sections section{display:grid;grid-template-columns:3rem 1fr;gap:1rem;padding:2rem 1rem;border-radius:0;border-bottom:1px solid #62675e}.number{padding-top:.6em}`,
  editorial: `body{--paper:#faf8f3;--hero:#e9e6d9;--ink:#262b26}.hero{display:block;text-align:center;border-top:8px solid #304439}.hero p{margin:0 auto 1em}.hero h1{font-family:Georgia,serif;max-width:17ch;margin-inline:auto}.byline{font:700 .86rem system-ui;color:#394a3e}.byline time:not(:first-child){margin-inline-start:.8em}.hero-image{width:min(88%,60rem);margin:2rem auto 0}.prose{width:min(88%,42rem);margin:auto;padding:3rem 0;font:1.16rem/1.82 Georgia,serif}.prose :is(h2,h3,h4){margin-top:1.4em}.prose img{margin:1.4rem auto}.tags{display:flex;flex-wrap:wrap;gap:.65rem;padding:1.25rem 0 0;list-style:none;border-top:1px solid #bcbfb4;margin:2rem 0 0}.tags li{margin:0;padding:.3rem .8rem;border-radius:99px;background:#e5eadf;font:650 .82rem system-ui}`,
};
