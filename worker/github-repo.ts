import { safeSiteUrl, siteLimits, slugify } from "../shared/site-pages.ts";
import { HttpError } from "./core.ts";
import { readRequestText } from "./request-body.ts";

const githubApi = "https://api.github.com";
const repoPath = /^\/?([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)\/([a-z\d_.-]{1,100})\/?$/i;
const imageFile = /\.(?:png|jpe?g|webp|gif|avif|svg)$/i;
const imageLimit = 4;
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown, limit: number) => typeof value === "string" ? clip(value.trim(), limit) : "";
const clip = (value: string, limit: number) => value.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
const encodePath = (value: string) => value.split("/").map(encodeURIComponent).join("/");

export function parseGitHubRepo(value: unknown) {
  const invalid = () => new HttpError(400, "Enter a GitHub repository URL or owner/repo.");
  if (typeof value !== "string" || value.length > 2048) throw invalid();
  const input = value.trim();
  const path = /^https?:\/\/github\.com\/([^?#]+)(?:[?#].*)?$/i.exec(input)?.[1] ?? input;
  const match = repoPath.exec(path);
  const name = match?.[2].replace(/\.git$/i, "");
  if (!match || !name || name === "." || name === "..") throw invalid();
  return { owner: match[1], name };
}

async function github(path: string, limit: number, optional = false): Promise<unknown> {
  try {
    const fetchOptions: RequestInit = {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "SocialPromote", "X-GitHub-Api-Version": "2022-11-28" },
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    };
    let url = githubApi + path;
    let response = await fetch(url, fetchOptions);
    for (let redirects = 0; response.status === 301 && redirects < 3; redirects++) {
      const location = response.headers.get("Location");
      if (!location) break;
      const target = new URL(location, url);
      if (target.origin !== githubApi || target.username || target.password) break;
      await response.body?.cancel().catch(() => {});
      url = target.href;
      response = await fetch(url, fetchOptions);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 429 || (response.status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after")))) {
        throw new HttpError(429, "GitHub's API rate limit was reached. Try again later.");
      }
      if (response.status === 404 || response.status === 409 && optional) {
        if (optional) return;
        throw new HttpError(404, "GitHub repository not found. Check the URL and make sure the repository is public.");
      }
      throw new HttpError(502, "GitHub could not return repository data. Try again shortly.");
    }
    const raw = await readRequestText(response, limit);
    if (raw === null && optional) return;
    if (raw !== null) return JSON.parse(raw);
  } catch (error) {
    if (error instanceof HttpError) throw error;
  }
  throw new HttpError(502, "GitHub could not return repository data. Try again shortly.");
}

function excerpt(value: string, limit: number) {
  return clip(value
    .replace(/<!--[\s\S]*?(?:-->|$)|<[^<>]+>/g, "")
    .replace(/!\[[^[\]\n]*\](?:\([^()\n]*\)|\[[^[\]\n]*\])/g, "")
    .replace(/\[([^\[\]\n]+)\]\([^()\n]*\)/g, "$1")
    .replace(/\[/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim(), limit);
}

function readmeText(data: Record<string, unknown> | undefined) {
  if (data?.encoding !== "base64" || typeof data.content !== "string") return "";
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(data.content), (char) => char.charCodeAt(0)));
  } catch { return ""; }
}

function readmeImages(markdown: string, fullName: string, branch: string, readmePath: string) {
  const base = `https://raw.githubusercontent.com/${fullName}/refs/heads/${encodePath(branch)}/`;
  const directory = readmePath.split("/").slice(0, -1).join("/");
  const refs = new Map([...markdown.matchAll(/^ {0,3}\[([^\]\n]+)\]:\s*<?([^\s>]+)>?/gm)]
    .map(([, label, target]) => [label.toLowerCase(), target]));
  const candidates = [...markdown.matchAll(/!\[([^\]\n]*)\](?:\(\s*(?:<([^>\n]+)>|([^\s)]+))[^\n)]*\)|\[([^\]\n]*)\])/g)]
    .map(([, label, angle, bare, ref]) => [label, angle ?? bare ?? refs.get((ref || label).toLowerCase()) ?? ""]);
  for (const [tag] of markdown.matchAll(/<img\s[^>]*>/gi)) {
    const [, label = ""] = /\salt=["']([^"']*)["']/i.exec(tag) ?? [];
    const [, source] = /\ssrc=["']([^"']+)["']/i.exec(tag) ?? [];
    if (source) candidates.push([label, source]);
  }
  const images = new Set<string>();
  for (const [label, source] of candidates) {
    if (!source || /\bbadges?\b/i.test(label)) continue;
    try {
      const url = new URL(source.startsWith("/") && !source.startsWith("//") ? source.slice(1) : source,
        source.startsWith("/") ? base : base + (directory ? encodePath(directory) + "/" : ""));
      if (url.protocol !== "https:" || url.username || url.password || url.port || /badge|shields\.io/i.test(url.pathname)) continue;
      const githubFile = /^(\/[^/]+\/[^/]+)\/(?:blob|raw)\//;
      if (url.hostname === "github.com" && githubFile.test(url.pathname)) {
        url.hostname = "raw.githubusercontent.com";
        url.pathname = url.pathname.replace(githubFile, "$1/");
        url.search = "";
      }
      const relative = !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(source);
      if (relative && !url.href.startsWith(base)) continue;
      if ((url.hostname === "raw.githubusercontent.com" && imageFile.test(url.pathname))
        || url.hostname === "user-images.githubusercontent.com"
        || url.hostname === "github.com" && /^\/user-attachments\/assets\/[a-f\d-]+\/?$/i.test(url.pathname)) {
        if (url.href.length <= 700) images.add(url.href);
      }
      if (images.size === imageLimit) break;
    } catch { /* Ignore invalid image references. */ }
  }
  return images;
}

export async function fetchGitHubRepo(input: unknown) {
  const { owner, name } = parseGitHubRepo(input);
  const repo = object(await github(`/repos/${owner}/${name}`, 64_000));
  if (!repo || repo.private !== false) throw new HttpError(404, "GitHub repository not found. Check the URL and make sure the repository is public.");
  const canonical = parseGitHubRepo(repo.full_name);
  const fullName = `${canonical.owner}/${canonical.name}`;
  const endpoint = `/repos/${fullName.toLowerCase()}`;
  const branch = text(repo.default_branch, 500) || "main";
  const [rawReadme, releases] = await Promise.all([
    github(`${endpoint}/readme`, 350_000, true),
    github(`${endpoint}/releases?per_page=3`, 750_000, true),
  ]);
  const readme = object(rawReadme);
  const markdown = readmeText(readme);
  const images = readmeImages(markdown, fullName, branch, text(readme?.path, 1000));
  if (images.size < imageLimit) {
    const tree = object(await github(`${endpoint}/git/trees/${encodeURIComponent(branch)}?recursive=1`, 1_500_000, true).catch(() => undefined));
    for (const value of Array.isArray(tree?.tree) ? tree.tree : []) {
      const item = object(value);
      const path = text(item?.path, 1000);
      if (item?.type !== "blob" || !imageFile.test(path) || !/(?:^|\/)(?:screenshots?(?:\/|[-_.])|screen[-_ ]?shot[-_.])/i.test(path)) continue;
      const image = `https://raw.githubusercontent.com/${fullName}/refs/heads/${encodePath(branch)}/${encodePath(path)}`;
      if (image.length <= 700) images.add(image);
      if (images.size === imageLimit) break;
    }
  }
  const homepage = safeSiteUrl(text(repo.homepage, siteLimits.url));
  return {
    name: canonical.name, fullName, url: `https://github.com/${fullName}`, homepage: homepage.startsWith("https:") ? homepage : "",
    description: text(repo.description, 500), readme: excerpt(markdown, 1900),
    stars: typeof repo.stargazers_count === "number" ? repo.stargazers_count : 0,
    language: text(repo.language, 80),
    topics: Array.isArray(repo.topics) ? repo.topics.slice(0, 10).map((topic) => text(topic, 40)).filter(Boolean) : [],
    releases: (Array.isArray(releases) ? releases : []).flatMap((value) => {
      const release = object(value);
      const tag = text(release?.tag_name, 100);
      return release && !release.draft && tag ? [{ name: text(release.name, 100) || tag, tag, body: excerpt(text(release.body, 3000), 420) }] : [];
    }).slice(0, 3),
    images: [...images],
  };
}

export function githubPromotion(repo: Awaited<ReturnType<typeof fetchGitHubRepo>>, id: string) {
  const markdownUrl = (url: string) => url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\[/g, "%5B");
  const releaseNotes = repo.releases.map(({ name, body, tag }) => `- ${excerpt(name, 100) || tag}${name === tag ? "" : ` (${tag})`}${body ? `: ${body.replace(/\s+/g, " ")}` : ""}`).join("\n");
  const details = [repo.language && `Language: ${repo.language}`, `GitHub stars: ${repo.stars}`, repo.topics.length && `Topics: ${repo.topics.join(", ")}`].filter(Boolean).join("\n");
  const description = [excerpt(repo.description, 350), details, repo.homepage && `Homepage: ${clip(repo.homepage, 200)}`, releaseNotes && `Recent GitHub releases:\n${clip(releaseNotes, 500)}`, repo.readme && `README excerpt:\n${repo.readme}`].filter(Boolean).join("\n\n");
  const summary = excerpt(repo.description, 500) || clip(repo.readme.replace(/^[#\s]+/, "").split("\n")[0], 500) || `Explore ${repo.fullName} on GitHub.`;
  const sections = [
    ...(repo.readme ? [{ heading: "About this project", body: repo.readme }] : []),
    ...(releaseNotes ? [{ heading: "Recent releases", body: releaseNotes }] : []),
    ...(repo.images.length > 1 ? [{ heading: "Screenshots", body: repo.images.slice(1).map((image) => `![Project screenshot](${markdownUrl(image)})`).join("\n\n") }] : []),
    { heading: "Project details", body: [details, `[Browse the repository](${repo.url})`, repo.homepage && `[Visit the project website](${markdownUrl(repo.homepage)})`].filter(Boolean).join("\n\n") },
  ];
  return {
    campaign: { title: repo.name, url: repo.url, description: clip(description, 2400) },
    page: { kind: "landing", title: repo.name, slug: `${slugify(repo.fullName).slice(0, 66).replace(/-+$/, "")}-${id.slice(0, 8)}`,
      summary, sections, hero_image_url: repo.images[0] ?? "", cta_label: "View on GitHub", cta_url: repo.url,
      seo_title: clip(repo.name, siteLimits.seoTitle), seo_description: clip(summary, siteLimits.seoDescription) },
  };
}
