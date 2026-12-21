import { HttpError } from "./core.ts";

const publicTarget = () => new HttpError(400, "Scan URLs must point to public HTTP or HTTPS pages.");
const internalNames = /(?:^|\.)(?:localhost|local|internal|invalid|test|example|onion|lan|corp|home|arpa|alt)$/i;
const ipv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const hostnamePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const maxBody = 384 * 1024;
const redirects = new Set([301, 302, 303, 307, 308]);

function isPublicAddress(address: string) {
  if (ipv4.test(address)) {
    const [a, b, c, d] = address.split(".").map(Number);
    return Math.max(a, b, c, d) <= 255 &&
      !([0, 10, 127].includes(a) || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
        (a === 168 && b === 63 && c === 129 && d === 16) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
        (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
        (a === 203 && b === 0 && c === 113));
  }
  try {
    const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
    return /^[23][0-9a-f]{3}:/.test(canonical) &&
      !/^(?:2001:(?:[0-9a-f]{1,2}(?=:)|[01][0-9a-f]{2}(?=:)|(?=:)|db8:)|2002:|3fff:)/.test(canonical);
  } catch {
    return false;
  }
}

export function scanUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw publicTarget(); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) throw publicTarget();
  const host = url.hostname.replace(/\.$/, "");
  if (ipv4.test(host) || host.startsWith("[")) {
    if (!isPublicAddress(host.replace(/^\[|\]$/g, ""))) throw publicTarget();
  } else if (!hostnamePattern.test(host) || host.length > 253 || internalNames.test(host)) {
    throw publicTarget();
  }
  url.hostname = host;
  url.hash = "";
  return url;
}

function charset(contentType: string | null) {
  const match = contentType?.match(/(?:^|;)\s*charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]+))/i);
  return match?.slice(1).find((value) => value !== undefined);
}

async function htmlCharset(bytes: Uint8Array) {
  let encoding: string | undefined;
  const rewriter = new HTMLRewriter().on("meta", { element(element) {
    encoding ??= element.getAttribute("charset") ??
      (element.getAttribute("http-equiv")?.toLowerCase() === "content-type" ? charset(element.getAttribute("content")) : undefined);
  } });
  const prefix = new TextDecoder().decode(bytes.subarray(0, 1024));
  await rewriter.transform(new Response(prefix)).arrayBuffer();
  return encoding;
}

async function readBoundedText(response: Response, maxBytes: number, sniffHtml: boolean, allowTruncation: boolean) {
  if (!response.body) return { body: "", truncated: false };
  const reader = response.body.getReader();
  try {
    if (!allowTruncation && Number(response.headers.get("content-length")) > maxBytes) throw new Error("Response too large");
    const bytes = new Uint8Array(maxBytes);
    let size = 0;
    let truncated = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxBytes) {
        if (!allowTruncation) throw new Error("Response too large");
        bytes.set(value.subarray(0, maxBytes - size), size);
        size = maxBytes;
        truncated = true;
        break;
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
    const data = bytes.subarray(0, size);
    const encoding = charset(response.headers.get("content-type")) ?? (sniffHtml ? await htmlCharset(data) : undefined);
    let decoder: TextDecoder;
    try { decoder = new TextDecoder(encoding); } catch { decoder = new TextDecoder(); }
    return { body: decoder.decode(data), truncated };
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function readText(response: Response, maxBytes: number, sniffHtml = false) {
  return (await readBoundedText(response, maxBytes, sniffHtml, false)).body;
}

export function readTextPrefix(response: Response, maxBytes: number) {
  return readBoundedText(response, maxBytes, false, true);
}

async function lookup(host: string, type: number, signal: AbortSignal) {
  const dns = new URL("https://cloudflare-dns.com/dns-query");
  dns.searchParams.set("name", host);
  dns.searchParams.set("type", String(type));
  const response = await fetch(dns, { headers: { Accept: "application/dns-json" }, signal, redirect: "manual" });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new Error("DNS lookup failed");
  }
  const data: { Status?: number; TC?: boolean; Answer?: { type: number; data: string }[] } = JSON.parse(await readText(response, 32 * 1024));
  if (data.TC || (data.Status !== 0 && data.Status !== 3)) throw new Error("DNS lookup failed");
  return (data.Answer ?? []).filter((row) => row.type === 1 || row.type === 28).map((row) => row.data);
}

export async function verifyPublicDns(host: string, signal: AbortSignal) {
  if (ipv4.test(host) || host.startsWith("[")) {
    const address = host.replace(/^\[|\]$/g, "");
    if (!isPublicAddress(address)) throw publicTarget();
    return [address];
  }
  const answers = (await Promise.all([lookup(host, 1, signal), lookup(host, 28, signal)])).flat();
  if (answers.some((address) => !isPublicAddress(address))) throw publicTarget();
  if (!answers.length) throw new Error("No public address");
  return answers;
}

export async function readPublicPage(initial: URL, deadline: AbortSignal, accept: "html" | "css" = "html", allowedHosts?: readonly string[]) {
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(6500)]);
  let url = initial;
  for (let hop = 0; hop <= 3; hop++) {
    signal.throwIfAborted();
    url = scanUrl(url.href);
    if (accept === "css" && url.origin !== initial.origin) throw new Error("Cross-origin stylesheet");
    if (allowedHosts && !allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) throw new Error("Off-platform redirect");
    await verifyPublicDns(url.hostname, signal);
    // Cloudflare also checks the actual egress IP; the DoH preflight alone is not rebinding protection.
    const response = await fetch(url, {
      signal, redirect: "manual", cache: "no-store",
      headers: { Accept: accept === "css" ? "text/css" : "text/html, application/xhtml+xml", "User-Agent": "SocialPromoteBrandScanner/1.0" },
    });
    const location = redirects.has(response.status) && response.headers.get("location");
    const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (response.ok && (accept === "html" ? ["text/html", "application/xhtml+xml"].includes(contentType ?? "") : contentType === "text/css")) {
      return { url, body: await readText(response, maxBody, accept === "html") };
    }
    void response.body?.cancel().catch(() => {});
    if (!location) break;
    try { url = new URL(location, url); } catch { break; }
  }
  throw new Error("Page unavailable");
}
