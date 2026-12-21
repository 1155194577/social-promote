import { Hono } from "hono";
import { connectorEvents, connectorIds, posthogHost, type ConnectorConfig, type ConnectorEvent, type ConnectorId } from "../shared/connectors.ts";
import { readText, readTextPrefix, scanUrl, verifyPublicDns } from "./brand-network.ts";
import { hash, HttpError, json, now, type App, type Ctx, type Env } from "./core.ts";
import { open, seal } from "./social.ts";

type Row = { provider: ConnectorId; config_json: string; secret: string | null; updated_at: number };
type TractionEvent = { type: "click" | "conversion"; id: string; visitor: string; campaignId: string; platform: string; sourceUrl: string; source?: "pixel" | "webhook" };
type LeadEvent = { id: string; campaignId: string; name: string; email: string; company: string | null };
type ForwardedEvent = TractionEvent | { type: "lead"; lead: LeadEvent };

const measurement = /^G-[A-Z0-9]{4,20}$/i;
const posthogKey = /^ph[cx]_[A-Za-z0-9_-]{8,}$/;
const verification = /^[A-Za-z0-9_-]{8,128}$/;
const metaId = /^\d{5,25}$/;
const tiktokId = /^[A-Z0-9]{6,32}$/i;
const email = /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/;
const fieldNames = { ga4: "apiSecret", posthog: "apiKey", meta_pixel: "accessToken", tiktok_pixel: "accessToken", resend: "apiKey", webhook: "signingSecret" } as const;
const secretContext = "external-connector";

function providerOf(value: string) {
  const provider = connectorIds.find((id) => id === value);
  if (!provider) throw new HttpError(404, "Connector not found.");
  return provider;
}

function configString(data: Record<string, unknown>, key: keyof ConnectorConfig, pattern: RegExp, limit = 256, optional = false) {
  const raw = data[key];
  if (optional && (raw === undefined || raw === "")) return undefined;
  if (typeof raw !== "string" || raw.length > limit || !pattern.test(raw.trim())) throw new HttpError(400, `Enter a valid ${key}.`);
  return raw.trim();
}

function httpsUrl(value: string, field: string, baseOnly = false, originOnly = false) {
  try {
    if (!/^https:\/\//i.test(value) || /[\s<>"'\\]/.test(value)) throw new Error();
    const url = scanUrl(value);
    if (url.protocol !== "https:" || new URL(value).hash || (baseOnly && url.search) || (originOnly && url.pathname !== "/")) throw new Error();
    return baseOnly ? url.href.replace(/\/+$/, "") : url.href;
  } catch {
    throw new HttpError(400, `Enter a valid public HTTPS ${field}.`);
  }
}

function normalize(provider: ConnectorId, data: Record<string, unknown>): ConnectorConfig {
  const required = (key: keyof ConnectorConfig, pattern: RegExp) => configString(data, key, pattern)!;
  const url = (key: "host" | "publicationUrl" | "siteUrl" | "url", optional = false) => {
    const value = configString(data, key, /./, 2000, optional);
    return value && httpsUrl(value, key, key === "host" || key === "publicationUrl", key === "host");
  };
  switch (provider) {
    case "ga4": return { measurementId: required("measurementId", measurement).toUpperCase() };
    case "posthog": return { host: url("host", true) ?? posthogHost };
    case "substack": return { publicationUrl: url("publicationUrl") };
    case "gsc": return { verificationToken: required("verificationToken", verification), siteUrl: url("siteUrl", true) };
    case "meta_pixel": return { pixelId: required("pixelId", metaId) };
    case "tiktok_pixel": return { pixelId: required("pixelId", tiktokId).toUpperCase() };
    case "resend": return {
      fromEmail: required("fromEmail", email), notifyEmail: configString(data, "notifyEmail", email, 256, true),
      audienceId: configString(data, "audienceId", /^[A-Za-z0-9_-]{1,128}$/, 128, true),
    };
    case "webhook": {
      const input = data.events ?? connectorEvents;
      if (!Array.isArray(input) || input.some((event) => !connectorEvents.includes(event))) throw new HttpError(400, "Choose valid webhook events.");
      return { url: url("url"), events: [...new Set<ConnectorEvent>(input)] };
    }
  }
}

function secretOf(provider: ConnectorId, input: Record<string, unknown>) {
  if (!Object.hasOwn(fieldNames, provider)) return;
  const field = fieldNames[provider as keyof typeof fieldNames];
  const raw = input[field];
  if (raw === undefined || raw === "") return;
  if (raw === null && provider !== "posthog" && provider !== "resend") return null;
  const pattern = provider === "posthog" ? posthogKey : provider === "resend" ? /^re_[A-Za-z0-9_-]{8,}$/ : /^[\x21-\x7e]+$/;
  if (typeof raw !== "string" || raw.length > 1024 || !pattern.test(raw.trim())) throw new HttpError(400, `Enter a valid ${field}.`);
  return raw.trim();
}

const status = (row?: Row) => row
  ? { connected: true, config: normalize(row.provider, JSON.parse(row.config_json)), hasSecret: row.secret !== null, updatedAt: row.updated_at }
  : { connected: false, config: {}, hasSecret: false, updatedAt: null };

const select = "SELECT provider, config_json, secret, updated_at FROM external_connectors WHERE user_id = ?";
const find = (env: Env, userId: string, provider: ConnectorId) =>
  env.DB.prepare(`${select} AND provider = ?`).bind(userId, provider).first<Row>();

async function credential(env: Env, userId: string, row: Row) {
  if (!row.secret) return;
  if (row.provider === "posthog" && /^phc_[A-Za-z0-9_-]{8,}$/.test(row.secret)) return row.secret;
  return (await open(env, { user_id: userId, platform: row.provider, account_id: secretContext, token: row.secret })).access;
}

export const connectors = new Hono<App>();
connectors.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(select).bind(c.get("user").id).all<Row>();
  const rows = new Map(results.map((row) => [row.provider, row]));
  return c.json({ connectors: Object.fromEntries(connectorIds.map((id) => [id, status(rows.get(id))])) });
});

connectors.put("/:provider", async (c) => {
  const provider = providerOf(c.req.param("provider"));
  const userId = c.get("user").id;
  const input = await json(c);
  const config = normalize(provider, input);
  const secret = secretOf(provider, input);
  let stored = null;
  if (secret) {
    if (c.env.SOCIAL_TOKEN_KEY) stored = await seal(c.env, { access: secret }, userId, provider, secretContext);
    else if (provider === "posthog" && secret.startsWith("phc_")) stored = secret;
    else throw new HttpError(503, "Secure connector credential storage is not configured.");
  }
  const required = provider === "posthog" || provider === "resend";
  const configJson = JSON.stringify(config);
  const row = await c.env.DB.prepare(`INSERT INTO external_connectors (user_id, provider, config_json, secret, updated_at)
    SELECT ?, ?, ?, ?, ? WHERE ? = 0 OR CAST(? AS TEXT) IS NOT NULL OR EXISTS (
      SELECT 1 FROM external_connectors WHERE user_id = ? AND provider = ? AND secret IS NOT NULL
    )
    ON CONFLICT(user_id, provider) DO UPDATE SET config_json = excluded.config_json,
    secret = CASE WHEN ? = 1 THEN external_connectors.secret ELSE excluded.secret END, updated_at = excluded.updated_at
    WHERE ? = 0 OR ? = 0 OR external_connectors.config_json = excluded.config_json
    RETURNING provider, config_json, secret, updated_at`)
    .bind(userId, provider, configJson, stored, now(), Number(required), stored, userId, provider,
      Number(secret === undefined), Number(provider === "posthog"), Number(secret === undefined)).first<Row>();
  if (!row) throw new HttpError(400, provider === "posthog" ? "Enter the PostHog project key when connecting or changing the host." : "Enter a Resend API key.");
  return c.json(status(row));
});

connectors.delete("/:provider", async (c) => {
  await c.env.DB.prepare("DELETE FROM external_connectors WHERE user_id = ? AND provider = ?")
    .bind(c.get("user").id, providerOf(c.req.param("provider"))).run();
  return c.json({ ok: true });
});

async function outbound(env: Env, target: string, init: RequestInit = {}, custom = false) {
  const signal = AbortSignal.timeout(10_000);
  const options = { ...init, signal, redirect: "manual" as const };
  if (!custom) return fetch(target, options);
  const url = new URL(httpsUrl(target, "destination URL"));
  const addresses = await verifyPublicDns(url.hostname, signal);
  if (env.CONNECTOR_FETCH) return env.CONNECTOR_FETCH(url, options, addresses);
  if (env.RUNTIME === "vercel") throw new Error("Connector transport unavailable");
  return fetch(url, options);
}

function post(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) };
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function webhookRequest(payload: unknown, secret?: string) {
  const init = post(payload);
  if (!secret) return init;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = hex(await crypto.subtle.sign("HMAC", key, encoder.encode(init.body as string)));
  return { ...init, headers: { ...init.headers, "X-SocialPromote-Signature": `sha256=${signature}` } };
}

async function publishTraffic(env: Env, provider: ConnectorId, config: ConnectorConfig, secret: string, event?: TractionEvent) {
  const name = event?.type === "click" ? "social_promote_click" : event ? "social_promote_conversion" : "social_promote_test";
  const props = event ? { campaign_id: event.campaignId, platform: event.platform, conversion_source: event.source } : {};
  const client = event?.visitor || "social-promote-test";
  const id = event?.id || crypto.randomUUID();
  if (provider === "ga4") {
    const path = event ? "mp/collect" : "debug/mp/collect";
    const params = new URLSearchParams({ measurement_id: config.measurementId!, api_secret: secret });
    return outbound(env, `https://www.google-analytics.com/${path}?${params}`, post({
      client_id: client, events: [{ name, params: { ...props, engagement_time_msec: 1 } }],
    }));
  }
  if (provider === "posthog") {
    return outbound(env, `${config.host}/capture/`, post({ api_key: secret, event: event ? name : "$social_promote_test",
      properties: { ...props, distinct_id: client, $insert_id: id, $geoip_disable: true } }), true);
  }
  const externalId = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(client)));
  const eventName = event?.type === "click" ? "ViewContent" : event ? "Lead" : "SocialPromoteTest";
  if (provider === "meta_pixel") {
    return outbound(env, `https://graph.facebook.com/v21.0/${config.pixelId}/events`, post({
      data: [{ event_name: eventName, event_time: now(), event_id: id, action_source: event ? "website" : "system_generated",
        event_source_url: event?.sourceUrl, user_data: { external_id: [externalId] }, custom_data: props }],
    }, bearer(secret)));
  }
  return outbound(env, "https://business-api.tiktok.com/open_api/v1.3/event/track/", post({
    event_source: "web", event_source_id: config.pixelId, data: [{
      event: event?.type === "conversion" ? "SubmitForm" : eventName, event_id: id, event_time: now(), user: { external_id: externalId },
      page: event?.sourceUrl ? { url: event.sourceUrl } : undefined, properties: props,
    }],
  }, { "Access-Token": secret }));
}

function reportStatus(response: Response) {
  void response.body?.cancel().catch(() => {});
  return { ok: response.ok, status: response.status };
}

connectors.post("/:provider/test", async (c) => {
  const provider = providerOf(c.req.param("provider"));
  const userId = c.get("user").id;
  const row = await find(c.env, userId, provider);
  if (!row) throw new HttpError(404, "Save the connector before testing it.");
  try {
    const config = normalize(provider, JSON.parse(row.config_json));
    const secret = await credential(c.env, userId, row);
    switch (provider) {
      case "ga4":
      case "meta_pixel":
      case "tiktok_pixel":
      case "posthog": {
        if (!secret || provider === "tiktok_pixel") return c.json({ ok: true, configurationOnly: true });
        const response = await publishTraffic(c.env, provider, config, secret);
        if (provider !== "ga4" || !response.ok) return c.json(reportStatus(response));
        const result = JSON.parse(await readText(response, 32_768)) as { validationMessages: { validationCode?: string; fieldPath?: string; description?: string }[] };
        const messages = result.validationMessages.map(({ validationCode, fieldPath, description }) =>
          [validationCode, fieldPath, description].filter(Boolean).join(": ").split(secret).join("[redacted]").slice(0, 300));
        return c.json({ ok: !messages.length, messages, payloadOnly: true });
      }
      case "gsc":
        return c.json(config.siteUrl ? reportStatus(await outbound(c.env, config.siteUrl, { method: "HEAD" }, true)) : { ok: true, configurationOnly: true });
      case "substack": {
        const response = await outbound(c.env, `${config.publicationUrl}/feed`, { headers: { Accept: "application/rss+xml, application/xml, text/xml" } }, true);
        if (!response.ok) return c.json(reportStatus(response));
        const { body, truncated } = await readTextPrefix(response, 512 * 1024);
        const channel = /<channel(?:\s[^>]*)?>/i.exec(body);
        if (!channel) throw new Error("Not an RSS channel");
        const content = body.slice(channel.index + channel[0].length);
        const tags = /<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<!--[\s\S]*?(?:-->|$)|<\/(?:channel|title)>|<(?:item|title)(?:\s[^>]*)?\/?>/gi;
        let title = "";
        let titleStart = -1;
        let itemCount = 0;
        let complete = false;
        for (const { 0: tag, index } of content.matchAll(tags)) {
          if (/^<\/channel>/i.test(tag)) { complete = true; break; }
          if (/^<item/i.test(tag)) itemCount++;
          else if (!itemCount && !title && /^<title/i.test(tag)) titleStart = index + tag.length;
          else if (!itemCount && !title && titleStart >= 0 && /^<\/title>/i.test(tag)) {
            title = content.slice(titleStart, index).trim().replace(/^<!\[CDATA\[|\]\]>$/g, "").trim().slice(0, 200);
          }
        }
        if (!complete && !truncated) throw new Error("Incomplete RSS channel");
        return c.json({ ok: true, title, itemCount, truncated: !complete });
      }
      case "resend":
        return c.json(reportStatus(await outbound(c.env, "https://api.resend.com/domains", { headers: bearer(secret!) })));
      case "webhook":
        return c.json(reportStatus(await outbound(c.env, config.url!, await webhookRequest({
          event: "test", source: "social-promote", timestamp: now(),
        }, secret), true)));
    }
  } catch {
    throw new HttpError(502, "The connector could not be reached or returned an invalid response.");
  }
});

async function forward(env: Env, userId: string, event: ForwardedEvent) {
  const providers: ConnectorId[] = event.type === "lead" ? ["resend", "webhook"] : ["ga4", "posthog", "meta_pixel", "tiktok_pixel", "webhook"];
  const { results } = await env.DB.prepare(`${select} AND provider IN (${providers.map(() => "?").join(", ")})`).bind(userId, ...providers).all<Row>();
  await Promise.allSettled(results.map(async (row) => {
    const config = normalize(row.provider, JSON.parse(row.config_json));
    const secret = await credential(env, userId, row);
    if (row.provider === "webhook") {
      if (!config.events?.includes(event.type)) return;
      const data = event.type === "lead" ? event.lead : {
        id: event.id, campaignId: event.campaignId, platform: event.platform, source: event.source,
      };
      reportStatus(await outbound(env, config.url!, await webhookRequest({ event: event.type, source: "social-promote", timestamp: now(), data }, secret), true));
    } else if (event.type !== "lead") {
      if (secret) reportStatus(await publishTraffic(env, row.provider, config, secret, event));
    } else if (row.provider === "resend" && secret) {
      const { lead } = event;
      const headers = bearer(secret);
      await Promise.allSettled([
        config.audienceId && outbound(env, `https://api.resend.com/audiences/${config.audienceId}/contacts`, post({
          email: lead.email, first_name: lead.name, unsubscribed: true,
        }, headers)).then(reportStatus),
        config.notifyEmail && outbound(env, "https://api.resend.com/emails", post({
          from: config.fromEmail, to: [config.notifyEmail], subject: "New SocialPromote lead",
          text: [lead.name, lead.email, lead.company].filter(Boolean).join("\n"),
        }, headers)).then(reportStatus),
      ]);
    }
  }));
}

export async function forwardTractionEvent(env: Env, userId: string, event: TractionEvent) {
  await forward(env, userId, { ...event, visitor: await hash(`${userId}:${event.visitor}`) });
}

export async function forwardLeadCapture(env: Env, userId: string, lead: LeadEvent) {
  await forward(env, userId, { type: "lead", lead });
}

export function queueConnectorEvent(c: Ctx, deliver: () => Promise<void>) {
  let execution: Ctx["executionCtx"];
  try { execution = c.executionCtx; } catch { return; }
  execution?.waitUntil(Promise.resolve().then(deliver).catch(() => {}));
}

const js = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");
const scripts = {
  ga4: "https://www.googletagmanager.com",
  posthog: "https://cdn.jsdelivr.net/npm/posthog-js@1.467.2/dist/array.no-external.js",
  meta: "https://connect.facebook.net",
  tiktok: "https://analytics.tiktok.com",
};

export async function renderAnalyticsSnippets(env: Env, userId: string,
  policy?: { nonce: string; scripts: Set<string>; connections: Set<string> }) {
  const { results } = await env.DB.prepare(`${select} AND provider IN ('ga4', 'posthog', 'gsc', 'meta_pixel', 'tiktok_pixel')`).bind(userId).all<Row>();
  const nonce = policy ? ` nonce="${policy.nonce}"` : "";
  const inline = (code: string) => `<script${nonce}>${code}</script>`;
  const allow = (script: string, ...connections: string[]) => {
    policy?.scripts.add(script);
    connections.forEach((origin) => policy?.connections.add(origin));
  };
  const tags: string[] = [];
  for (const row of results) {
    try {
      const config = normalize(row.provider, JSON.parse(row.config_json));
      switch (row.provider) {
        case "gsc":
          tags.push(`<meta name="google-site-verification" content="${config.verificationToken}">`);
          break;
        case "ga4":
          allow(scripts.ga4, scripts.ga4, "https://*.google-analytics.com", "https://*.analytics.google.com");
          tags.push(`<script async src="${scripts.ga4}/gtag/js?id=${config.measurementId}"></script>`,
            inline(`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());gtag("config",${js(config.measurementId!)});`));
          break;
        case "posthog": {
          const secret = await credential(env, userId, row);
          if (!secret || !/^phc_[A-Za-z0-9_-]{8,}$/.test(secret)) break;
          allow(scripts.posthog, config.host!);
          tags.push(`<script defer src="${scripts.posthog}"></script>`,
            inline(`document.addEventListener("DOMContentLoaded",function(){window.posthog?.init(${js(secret)},{api_host:${js(config.host!)},person_profiles:"identified_only",autocapture:false,disable_session_recording:true,disable_surveys:true,disable_external_dependency_loading:true});});`));
          break;
        }
        case "meta_pixel":
          allow(scripts.meta, "https://www.facebook.com");
          tags.push(inline(`!function(w,d){var f=w.fbq=function(){f.callMethod?f.callMethod.apply(f,arguments):f.queue.push(arguments)};w._fbq=f;f.push=f;f.loaded=true;f.version="2.0";f.queue=[];var s=d.createElement("script");s.async=true;s.src="${scripts.meta}/en_US/fbevents.js";d.head.appendChild(s)}(window,document);fbq("init",${js(config.pixelId!)});fbq("track","PageView");`));
          break;
        case "tiktok_pixel":
          allow(scripts.tiktok, scripts.tiktok);
          tags.push(inline(`window.TiktokAnalyticsObject="ttq";var ttq=window.ttq=window.ttq||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"];ttq.setAndDefer=function(o,m){o[m]=function(){o.push([m].concat(Array.prototype.slice.call(arguments)))}};ttq.methods.forEach(function(m){ttq.setAndDefer(ttq,m)});var id=${js(config.pixelId!)};ttq._i={};ttq._i[id]=[];ttq._i[id]._u="${scripts.tiktok}/i18n/pixel/events.js";ttq._t={};ttq._t[id]=+new Date();ttq._o={};ttq._o[id]={};var s=document.createElement("script");s.async=true;s.src=ttq._i[id]._u+"?sdkid="+id+"&lib=ttq";document.head.appendChild(s);ttq.page();`));
          break;
      }
    } catch { /* Invalid or unavailable connector settings should not stop a public page. */ }
  }
  return tags.join("\n");
}
