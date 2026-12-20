import { Hono } from "hono";
import { authenticateKey } from "./api-keys.ts";
import { createCampaign, generatePosts, generateVideoDraft, listCampaigns } from "./campaigns.ts";
import { HttpError, json, site, summary, type App, type Ctx } from "./core.ts";
import { readRequestText } from "./request-body.ts";
import { schedulePost } from "./social.ts";
import { traction } from "./traction.ts";

type Data = Record<string, unknown>;
type Operation = {
  name: string;
  description: string;
  method: "get" | "post";
  path: string;
  status: 200 | 201 | 202;
  inputSchema: { type: "object"; properties: Record<string, Data>; required?: string[] };
  run: (c: Ctx, args: Data) => Promise<Data>;
};
const object = (properties: Record<string, Data> = {}, required?: string[]) => ({ type: "object" as const, properties, ...(required ? { required } : {}) });
const string = (description: string, format?: string, maxLength?: number) => ({ type: "string", description, format, maxLength });
const campaignId = object({ campaignId: string("ID of a campaign in your account.", "uuid") }, ["campaignId"]);
const operations: Operation[] = [
  {
    name: "create_campaign", description: "Create an empty campaign. Call generate_posts with its ID to generate social drafts. Omitted fields use your portal Preferences; provide a public HTTPS URL if no default is saved.",
    method: "post", path: "/campaigns", status: 201, run: createCampaign,
    inputSchema: object({ title: string("Product name.", undefined, 100), url: string("Public HTTPS product URL.", "uri", 2048), description: string("Product description for drafts.", undefined, 2400) }),
  },
  {
    name: "generate_posts", description: "Generate and save platform-native social drafts for an empty campaign. Uses one generation allowance and one credit on Beta.",
    method: "post", path: "/posts/generate", status: 200, run: generatePosts, inputSchema: campaignId,
  },
  {
    name: "schedule_post", description: "Queue an existing draft for publishing through a connected account. Uses one publishing allowance and one credit on Beta.",
    method: "post", path: "/posts/schedule", status: 202, run: schedulePost,
    inputSchema: object({ postId: string("ID of a post in your account.", "uuid"), variant: { type: "string", enum: ["A", "B"], default: "A" }, scheduledAt: string("ISO 8601 time within 90 days; defaults to now.", "date-time"),
      assetId: { ...string("Asset ID to attach; null detaches it. Omit to keep the draft attachment.", "uuid"), type: ["string", "null"] },
    }, ["postId"]),
  },
  {
    name: "list_campaigns", description: "List up to 40 recent campaigns and their drafts.",
    method: "get", path: "/campaigns", status: 200, run: listCampaigns, inputSchema: object(),
  },
  {
    name: "get_traction_metrics", description: "Get click counts, referrers, top posts, and the recent click timeline for your account.",
    method: "get", path: "/traction", status: 200, run: (c) => traction(c.env.DB, c.get("user").id), inputSchema: object(),
  },
  {
    name: "get_quota_status", description: "Get your plan, beta credit balance, and monthly generation and publishing usage.",
    method: "get", path: "/quota", status: 200, run: (c) => summary(c.env.DB, c.get("user")), inputSchema: object(),
  },
  {
    name: "generate_hyperframe_video", description: "Create a timed 15-second vertical storyboard from a campaign. Returns a draft only, not a rendered video. Uses one generation allowance and one credit on Beta.",
    method: "post", path: "/videos/draft", status: 200, run: generateVideoDraft, inputSchema: campaignId,
  },
];
const tools = operations.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
const record = (value: unknown): value is Data => !!value && typeof value === "object" && !Array.isArray(value);
function validate(operation: Operation, data: Data) {
  for (const name of operation.inputSchema.required ?? []) {
    if (!Object.hasOwn(data, name)) throw new HttpError(400, `Missing ${name}.`);
  }
  for (const [name, value] of Object.entries(data)) {
    const property = Object.hasOwn(operation.inputSchema.properties, name) && operation.inputSchema.properties[name];
    if (property && typeof value !== "string" && !(value === null && Array.isArray(property.type) && property.type.includes("null"))) {
      throw new HttpError(400, `Send ${name} as a string${Array.isArray(property.type) ? " or null" : ""}.`);
    }
  }
}

export const agentRest = new Hono<App>();
agentRest.use("*", authenticateKey);
for (const operation of operations) {
  agentRest.on(operation.method.toUpperCase(), operation.path, async (c) => {
    const data = operation.method === "get" ? {} : await json(c);
    validate(operation, data);
    return c.json(await operation.run(c, data), operation.status);
  });
}

const text = { type: "string" };
const number = { type: "integer" };
const array = (items: Data) => ({ type: "array", items });
const fields = (properties: Record<string, Data>) => object(properties, Object.keys(properties));
const draftProperties = { id: text, platform: text, hook: text, body: text, hashtags: array(text), trackedUrl: { type: "string", format: "uri" }, copy: text };
const assetProperties = {
  assetId: { type: ["string", "null"] },
  asset: { ...fields({ id: text, campaign_id: { type: ["string", "null"] }, name: text, category: text, mime_type: text,
    file_ext: text, size_bytes: number, url: { type: "string", format: "uri" }, created_at: text }), type: ["object", "null"] },
};
const postDraft = object({ ...draftProperties, ...assetProperties, alternate: object({ ...draftProperties, ...assetProperties }, Object.keys(draftProperties)) }, Object.keys(draftProperties));
const campaign = fields({ id: text, title: text, url: { type: "string", format: "uri" }, posts: array(postDraft) });
const meter = fields({ used: number, limit: number });
const breakdown = array(fields({ label: text, clicks: number }));
const responses: Record<string, Data> = {
  create_campaign: fields({ campaign }),
  generate_posts: fields({ campaign }),
  schedule_post: fields({ id: text, status: { const: "queued" }, scheduledAt: number }),
  list_campaigns: fields({ campaigns: array(campaign) }),
  get_traction_metrics: fields({
    campaigns: number, clicks: number, conversions: number, visitors: number, repeats: number,
    platforms: array(fields({ platform: text, clicks: number })),
    referrers: array(fields({ referrer: text, clicks: number })),
    posts: array(fields({ id: text, platform: text, variant: { type: "string", enum: ["A", "B"] }, hook: text, title: text, code: text, clicks: number })),
    timeline: array(fields({ date: { type: "string", format: "date" }, clicks: number })),
    hourly: array(fields({ date: { type: "string", format: "date-time" }, clicks: number })),
    countries: breakdown, devices: breakdown, systems: breakdown, browsers: breakdown,
  }),
  get_quota_status: fields({
    id: text, email: text, plan: text, billingPlan: text, credits: number,
    usage: fields({ generation: meter, publishing: meter }),
  }),
  generate_hyperframe_video: object({
    campaignId: text, status: { const: "draft" }, title: text, aspectRatio: text, durationSeconds: number,
    scenes: array(object({ startSeconds: number, endSeconds: number, onScreenText: text, visual: text, link: { type: "string", format: "uri" } }, ["startSeconds", "endSeconds", "onScreenText", "visual"])),
    theme: fields({ palette: array(text), tone: text, soul: text }),
  }, ["campaignId", "status", "title", "aspectRatio", "durationSeconds", "scenes"]),
};
const paths: Record<string, Record<string, unknown>> = {};
const errors = {
  400: "Invalid input",
  401: "Missing, invalid, or revoked key",
  402: "Insufficient beta credits",
  404: "Campaign or post not found",
  409: "Operation conflicts with current state",
  429: "Monthly quota reached",
  502: "Draft generation failed",
};
for (const { name, description, method, path, status, inputSchema } of operations) {
  (paths["/api/v1" + path] ??= {})[method] = {
    operationId: name,
    description,
    ...(method === "post" ? { requestBody: { required: true, content: { "application/json": { schema: inputSchema } } } } : {}),
    responses: {
      [status]: { description: "Success", content: { "application/json": { schema: responses[name] } } },
      ...Object.fromEntries(Object.entries(errors).map(([code, label]) => [code, { description: label, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } }])),
    },
  };
}
export const openapi = (c: Ctx) => c.json({
  openapi: "3.1.0",
  info: { title: "Social Promote Agent API", version: "1.0.0" },
  servers: [{ url: site(c) }],
  security: [{ personalApiKey: [] }],
  paths,
  components: {
    securitySchemes: { personalApiKey: { type: "http", scheme: "bearer", bearerFormat: "sp_live_…", description: "Create a personal key in the portal's Connect AI Agent tab." } },
    schemas: { Error: object({ error: string("Error message.") }, ["error"]) },
  },
});

const batchVersion = "2025-03-26";
const versions = ["2025-11-25", "2025-06-18", batchVersion];
export const mcp = new Hono<App>();
mcp.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  const origin = c.req.header("Origin");
  if (origin !== undefined && origin !== site(c)) throw new HttpError(403, "Invalid request origin.");
  await next();
});
mcp.use("*", authenticateKey);
mcp.on(["GET", "DELETE"], "/", (c) => {
  c.header("Allow", "POST");
  return c.body(null, 405);
});
const rpcFailure = (code: number, message: string, id: string | number | null = null, status: 200 | 400 = 200) =>
  { return { body: { jsonrpc: "2.0", id, error: { code, message } }, status }; };

mcp.post("/", async (c) => {
  const version = c.req.header("MCP-Protocol-Version") ?? batchVersion;
  if (!versions.includes(version)) return c.json(rpcFailure(-32600, "Unsupported MCP protocol version.").body, 400);
  if (c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") return c.json(rpcFailure(-32600, "Send a JSON request.").body, 400);
  const raw = await readRequestText(c.req.raw, 25000);
  if (raw === null) return c.json(rpcFailure(-32600, "Request too large.").body, 400);
  let packet: unknown;
  try { packet = JSON.parse(raw); }
  catch { return c.json(rpcFailure(-32700, "Invalid JSON.").body, 400); }
  if (Array.isArray(packet)) {
    if (version !== batchVersion) return c.json(rpcFailure(-32600, "JSON-RPC batches are not supported by this protocol version.").body, 400);
    if (!packet.length) return c.json(rpcFailure(-32600, "Invalid JSON-RPC message.").body, 400);
    const responses = [];
    for (const message of packet) {
      const response = await dispatch(c, message);
      if (response) responses.push(response.body);
    }
    return responses.length ? c.json(responses) : c.body(null, 202);
  }
  const response = await dispatch(c, packet);
  return response ? c.json(response.body, response.status) : c.body(null, 202);
});

async function dispatch(c: Ctx, packet: unknown) {
  const failure = rpcFailure;
  if (!record(packet) || packet.jsonrpc !== "2.0") return failure(-32600, "Invalid JSON-RPC message.", null, 400);
  const { id, method, params } = packet;
  const response = !Object.hasOwn(packet, "method") && (Object.hasOwn(packet, "result") !== Object.hasOwn(packet, "error"));
  if (response && (typeof id === "string" || typeof id === "number")) return null;
  if (typeof method !== "string" || (id !== undefined && typeof id !== "string" && typeof id !== "number")) return failure(-32600, "Invalid JSON-RPC message.", null, 400);
  if (id === undefined) return null;
  if (params !== undefined && !record(params)) return failure(-32602, "Expected an object for params.", id);
  const ok = (result: Data) => ({ body: { jsonrpc: "2.0", id, result }, status: 200 as const });
  switch (method) {
    case "initialize": {
      const requested = params?.protocolVersion;
      if (typeof requested !== "string") return failure(-32602, "Expected a protocol version.", id);
      return ok({ protocolVersion: versions.includes(requested) ? requested : versions[0], capabilities: { tools: {} }, serverInfo: { name: "social-promote", version: "1.0.0" } });
    }
    case "ping": return ok({});
    case "tools/list": return ok({ tools });
    case "tools/call": {
      const operation = operations.find(({ name }) => name === params?.name);
      if (!operation) return failure(-32602, "Unknown tool.", id);
      const args = params?.arguments ?? {};
      if (!record(args)) return failure(-32602, "Expected an object for tool arguments.", id);
      try {
        validate(operation, args);
        const result = await operation.run(c, args);
        return ok({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
      } catch (error) {
        if (!(error instanceof HttpError)) {
          console.error("MCP tool failed", operation.name, error instanceof Error ? error.name : "UnknownError");
          return failure(-32603, "Something went wrong. Try again shortly.", id);
        }
        return ok({ isError: true, content: [{ type: "text", text: error.message }], structuredContent: { status: error.status, error: error.message } });
      }
    }
    default: return failure(-32601, "Method not found.", id);
  }
}
