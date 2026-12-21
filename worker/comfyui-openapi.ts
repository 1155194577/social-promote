import { comfyMediaTypes } from "../shared/comfy-media.ts";

const object = (required: Record<string, unknown>, optional?: Record<string, unknown>) =>
  ({ type: "object", properties: { ...required, ...optional }, required: Object.keys(required) });
const string = { type: "string" };
const strings = { type: "array", items: string };
const binary = { type: "string", format: "binary" };
const json = (schema: unknown) => ({ "application/json": { schema } });
const response = (description: string, schema: unknown) => ({ description, content: json(schema) });
const body = (schema: unknown) => ({ required: true, content: json(schema) });
const path = (name: string, schema: unknown) => ({ name, in: "path", required: true, schema });
const job = path("job", string);
const error = object({ error: string });
const errors = Object.fromEntries(Object.entries({
  400: "Invalid request", 401: "Invalid or revoked API key", 404: "Job or output not found", 413: "Request too large",
  416: "Byte range not satisfiable", 429: "Rate limit exceeded", 502: "Upstream failure", 503: "Backend not configured",
}).map(([code, description]) => [code, response(description, error)]));
const ok = (schema: unknown) => ({ 200: response("OK", schema), ...errors });
const accepted = { 202: response("Queued", object({ job: string })), ...errors };
const media = object({ name: string, type: { enum: comfyMediaTypes } });
const outputMedia = Object.fromEntries(comfyMediaTypes.map(type => [type, { schema: binary }]));
const entry = object({
  id: string, name: string, kind: { enum: ["model", "node", "integration"] }, note: string, url: string,
  installable: { type: "boolean" }, installed: { type: "boolean" },
}, { size: { type: "integer", description: "Download size in bytes, when installable." } });

export function comfyOpenapi(origin: string) {
  return {
    openapi: "3.1.0",
    info: { title: "Social Promote ComfyUI", version: "1.0.0",
      description: "Create a dedicated API key in the ComfyUI studio. Jobs are private to the submitting account and expire after 24 hours." },
    servers: [{ url: origin + "/api/comfyui" }],
    components: { securitySchemes: { PersonalKey: { type: "http", scheme: "bearer" } } },
    security: [{ PersonalKey: [] }],
    paths: {
      "/jobs": { post: {
        operationId: "submitComfyWorkflow",
        summary: "Queue a ComfyUI API-format workflow",
        requestBody: body(object({
          kind: { enum: ["image", "video", "3d"] },
          workflow: { type: "object", minProperties: 1, maxProperties: 100, additionalProperties:
            object({ class_type: string, inputs: { type: "object" } }) },
        })),
        responses: accepted,
      } },
      "/jobs/{job}": { get: {
        operationId: "getComfyJob", summary: "Check a workflow or installation job", parameters: [job],
        responses: ok(object({ status: { enum: ["running", "completed", "failed"] } },
          { error: string, model: string, node_errors: strings, outputs: { type: "array", items: media } })),
      } },
      "/jobs/{job}/outputs/{index}": { get: {
        operationId: "downloadComfyOutput", summary: "Get a binary output file", parameters: [
          job, path("index", { type: "integer", minimum: 0, maximum: 7 }), { name: "Range", in: "header", schema: string },
        ],
        responses: {
          200: { description: "Media file", content: outputMedia },
          206: { description: "Partial media file", content: outputMedia },
          ...errors,
        },
      } },
      "/models": { get: { operationId: "listComfyModels", summary: "List installed models", responses: ok(object({ models: strings })) } },
      "/nodes": { get: { operationId: "listComfyNodes", summary: "List supported node types", responses: ok(object({ nodes: strings })) } },
      "/catalog": { get: { operationId: "getComfyCatalog", summary: "List downloads, node packs, and model folders",
        responses: ok(object({ entries: { type: "array", items: entry }, model_folders: strings })) } },
      "/models/install": { post: {
        operationId: "installComfyModel", summary: "Install a catalog model or an account model from Hugging Face",
        requestBody: body({ oneOf: [
          { ...object({ id: { type: "string", description: "A model entry ID from GET /catalog." } }), additionalProperties: false },
          { ...object({
            url: { type: "string", format: "uri", description: "A public Hugging Face resolve URL ending in .safetensors or .gguf, up to 25 GiB." },
            folder: { type: "string", description: "A destination in model_folders from GET /catalog." },
          }), additionalProperties: false },
        ] }),
        responses: accepted,
      } },
      "/nodes/install": { post: {
        operationId: "installComfyNodePack", summary: "Install a pinned custom-node pack from the catalog",
        requestBody: body(object({ id: { type: "string", description: "An installable node entry ID from GET /catalog." } })),
        responses: accepted,
      } },
    },
  };
}
