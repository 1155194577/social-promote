export type Link = [string, number];
export type Input = string | number | boolean | Link;
export type Node = { class_type: string; inputs: Record<string, Input>; _meta?: { title?: string } };
export type Graph = Record<string, Node>;
export type Position = { x: number; y: number };

export function workflowOutputKind(graph: Graph) {
  const classes = new Set(Object.values(graph).map(node => node.class_type));
  const kinds = ([
    classes.has("SaveImage") ? "image" : null,
    classes.has("SaveVideo") ? "video" : null,
    classes.has("SaveGLB") ? "3d" : null,
  ] as const)
    .filter(kind => kind !== null);
  return kinds.length === 1 ? kinds[0] : null;
}

type NodeSpec = { inputs: Node["inputs"]; optionalInputs?: string[]; outputs?: string[] };
export const nodeSpecs: Record<string, NodeSpec> = {
  CheckpointLoaderSimple: { inputs: { ckpt_name: "v1-5-pruned-emaonly.safetensors" }, outputs: ["MODEL", "CLIP", "VAE"] },
  UNETLoader: { inputs: { unet_name: "", weight_dtype: "default" }, outputs: ["MODEL"] },
  CLIPLoader: { inputs: { clip_name: "", type: "stable_diffusion", device: "default" }, outputs: ["CLIP"] },
  DualCLIPLoader: { inputs: { clip_name1: "", clip_name2: "", type: "flux", device: "default" }, outputs: ["CLIP"] },
  UnetLoaderGGUF: { inputs: { unet_name: "" }, outputs: ["MODEL"] },
  UnetLoaderGGUFAdvanced: { inputs: { unet_name: "", dequant_dtype: "default", patch_dtype: "default", patch_on_device: false }, outputs: ["MODEL"] },
  CLIPLoaderGGUF: { inputs: { clip_name: "", type: "stable_diffusion" }, outputs: ["CLIP"] },
  DualCLIPLoaderGGUF: { inputs: { clip_name1: "", clip_name2: "", type: "flux" }, outputs: ["CLIP"] },
  TripleCLIPLoaderGGUF: { inputs: { clip_name1: "", clip_name2: "", clip_name3: "" }, outputs: ["CLIP"] },
  QuadrupleCLIPLoaderGGUF: { inputs: { clip_name1: "", clip_name2: "", clip_name3: "", clip_name4: "" }, outputs: ["CLIP"] },
  VAELoader: { inputs: { vae_name: "" }, outputs: ["VAE"] },
  CLIPTextEncode: { inputs: { clip: "", text: "A paper sailboat on a still lake, watercolor illustration" }, outputs: ["CONDITIONING"] },
  EmptyLatentImage: { inputs: { width: 512, height: 512, batch_size: 1 }, outputs: ["LATENT"] },
  EmptySD3LatentImage: { inputs: { width: 512, height: 512, batch_size: 1 }, outputs: ["LATENT"] },
  KSampler: { inputs: { model: "", positive: "", negative: "", latent_image: "", seed: 42, steps: 20, cfg: 7, sampler_name: "euler", scheduler: "normal", denoise: 1 }, outputs: ["LATENT"] },
  KSamplerAdvanced: { inputs: { model: "", positive: "", negative: "", latent_image: "", add_noise: "enable", noise_seed: 42,
    steps: 20, cfg: 7, sampler_name: "euler", scheduler: "normal", start_at_step: 0, end_at_step: 20, return_with_leftover_noise: "disable" }, outputs: ["LATENT"] },
  VAEDecode: { inputs: { samples: "", vae: "" }, outputs: ["IMAGE"] },
  VAEDecodeTiled: { inputs: { samples: "", vae: "", tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 }, outputs: ["IMAGE"] },
  ModelSamplingSD3: { inputs: { model: "", shift: 5 }, outputs: ["MODEL"] },
  ModelSamplingAuraFlow: { inputs: { model: "", shift: 1.73 }, outputs: ["MODEL"] },
  ModelSamplingDiscrete: { inputs: { model: "", sampling: "eps", zsnr: false }, outputs: ["MODEL"] },
  FluxGuidance: { inputs: { conditioning: "", guidance: 3.5 }, outputs: ["CONDITIONING"] },
  LoraLoader: { inputs: { model: "", clip: "", lora_name: "", strength_model: 1, strength_clip: 1 }, outputs: ["MODEL", "CLIP"] },
  LoraLoaderModelOnly: { inputs: { model: "", lora_name: "", strength_model: 1 }, outputs: ["MODEL"] },
  WanImageToVideo: { inputs: { positive: "", negative: "", vae: "", width: 832, height: 480, length: 33, batch_size: 1 },
    optionalInputs: ["clip_vision_output", "start_image"], outputs: ["POSITIVE", "NEGATIVE", "LATENT"] },
  EmptyHunyuanLatentVideo: { inputs: { width: 848, height: 480, length: 33, batch_size: 1 }, outputs: ["LATENT"] },
  CreateVideo: { inputs: { images: "", fps: 16 }, outputs: ["VIDEO"] },
  SaveImage: { inputs: { images: "", filename_prefix: "ComfyUI" } },
  SaveVideo: { inputs: { video: "", filename_prefix: "ComfyUI", format: "mp4" } },
  ImageOnlyCheckpointLoader: { inputs: { ckpt_name: "hunyuan_3d_v2.1.safetensors" }, outputs: ["MODEL", "CLIP_VISION", "VAE"] },
  CLIPVisionEncode: { inputs: { clip_vision: "", image: "", crop: "center" }, outputs: ["CLIP_VISION_OUTPUT"] },
  EmptyLatentHunyuan3Dv2: { inputs: { resolution: 3072, batch_size: 1 }, outputs: ["LATENT"] },
  Hunyuan3Dv2Conditioning: { inputs: { clip_vision_output: "" }, outputs: ["POSITIVE", "NEGATIVE"] },
  VAEDecodeHunyuan3D: { inputs: { samples: "", vae: "", num_chunks: 8000, octree_resolution: 256 }, outputs: ["VOXEL"] },
  VoxelToMesh: { inputs: { voxel: "", algorithm: "surface net", threshold: 0.6 }, outputs: ["MESH"] },
  SaveGLB: { inputs: { mesh: "", filename_prefix: "ComfyUI" } },
};

function node(class_type: string, inputs: Node["inputs"] = {}): Node {
  return { class_type, inputs: { ...nodeSpecs[class_type]?.inputs, ...inputs } };
}

export function inputPortNames(node: Node): string[] {
  const spec = nodeSpecs[node.class_type];
  return [...new Set([...Object.keys(spec?.inputs ?? {}), ...(spec?.optionalInputs ?? []), ...Object.keys(node.inputs)])];
}

const imageVideoExamples: Record<"image" | "video", Graph> = {
  image: {
    1: node("CheckpointLoaderSimple"),
    2: node("CLIPTextEncode", { clip: ["1", 1] }),
    3: node("CLIPTextEncode", { clip: ["1", 1], text: "text, watermark, blurry" }),
    4: node("EmptyLatentImage"),
    5: node("KSampler", { model: ["1", 0], positive: ["2", 0], negative: ["3", 0], latent_image: ["4", 0] }),
    6: node("VAEDecode", { samples: ["5", 0], vae: ["1", 2] }),
    7: node("SaveImage", { images: ["6", 0] }),
  },
  video: {
    1: node("UNETLoader", { unet_name: "wan2.1_t2v_1.3B_fp16.safetensors" }),
    2: node("CLIPLoader", { clip_name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: "wan" }),
    3: node("VAELoader", { vae_name: "wan_2.1_vae.safetensors" }),
    4: node("CLIPTextEncode", { clip: ["2", 0] }),
    5: node("CLIPTextEncode", { clip: ["2", 0], text: "text, watermark, blurry" }),
    6: node("WanImageToVideo", { positive: ["4", 0], negative: ["5", 0], vae: ["3", 0] }),
    7: node("ModelSamplingSD3", { model: ["1", 0] }),
    8: node("KSampler", { model: ["7", 0], positive: ["6", 0], negative: ["6", 1], latent_image: ["6", 2], steps: 24, cfg: 6, sampler_name: "uni_pc", scheduler: "simple" }),
    9: node("VAEDecode", { samples: ["8", 0], vae: ["3", 0] }),
    10: node("CreateVideo", { images: ["9", 0] }),
    11: node("SaveVideo", { video: ["10", 0] }),
  },
};

export const fluxSchnellExample: Graph = {
  ...imageVideoExamples.image,
  1: node("CheckpointLoaderSimple", { ckpt_name: "flux1-schnell-fp8.safetensors" }),
  4: node("EmptySD3LatentImage"),
  5: node("KSampler", { model: ["1", 0], positive: ["2", 0], negative: ["3", 0], latent_image: ["4", 0], steps: 4, cfg: 1, scheduler: "simple" }),
};

const { 7: _saveImage, ...fluxImageNodes } = fluxSchnellExample;

export const comfyExamples = {
  ...imageVideoExamples,
  "3d": {
    ...fluxImageNodes,
    7: node("ImageOnlyCheckpointLoader"),
    8: node("CLIPVisionEncode", { clip_vision: ["7", 1], image: ["6", 0] }),
    9: node("Hunyuan3Dv2Conditioning", { clip_vision_output: ["8", 0] }),
    10: node("EmptyLatentHunyuan3Dv2"),
    11: node("KSampler", { model: ["7", 0], positive: ["9", 0], negative: ["9", 1], latent_image: ["10", 0], cfg: 5 }),
    12: node("VAEDecodeHunyuan3D", { samples: ["11", 0], vae: ["7", 2] }),
    13: node("VoxelToMesh", { voxel: ["12", 0] }),
    14: node("SaveGLB", { mesh: ["13", 0] }),
  } satisfies Graph,
};

export function isLink(value: unknown): value is Link {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && Number.isInteger(value[1]) && value[1] >= 0 && value[1] <= 20;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseWorkflow(source: string): Graph {
  if (new TextEncoder().encode(source).byteLength > 256 * 1024) throw new Error("Workflows must be under 256 KiB.");
  const value: unknown = JSON.parse(source);
  if (!record(value) || !Object.keys(value).length || Object.keys(value).length > 100 ||
      Object.entries(value).some(([id, item]) => !/^[\w:.-]{1,80}$/.test(id) || !record(item) ||
        typeof item.class_type !== "string" || !item.class_type || !record(item.inputs) ||
        (item._meta !== undefined && (!record(item._meta) || (item._meta.title !== undefined && typeof item._meta.title !== "string"))) ||
        Object.values(item.inputs).some((input) => !(isLink(input) && Object.hasOwn(value, input[0])) &&
          typeof input !== "string" && !(typeof input === "number" && Number.isFinite(input)) && typeof input !== "boolean"))) {
    throw new Error("Use ComfyUI’s Export (API Format) with 1–100 nodes and valid links.");
  }
  return value as Graph;
}

export function layoutGraph(graph: Graph): Record<string, Position> {
  const remaining = new Set(Object.keys(graph));
  const visited = new Set<string>();
  const result: [string, Position][] = [];
  let column = 0;
  while (remaining.size) {
    const ready = [...remaining].filter((id) => Object.values(graph[id].inputs).every((value) => !isLink(value) || visited.has(value[0])));
    (ready.length ? ready : [...remaining]).forEach((id, row) => {
      result.push([id, { x: 24 + 280 * column, y: 24 + 360 * row }]);
      remaining.delete(id);
      visited.add(id);
    });
    column++;
  }
  return Object.fromEntries(result);
}

export function addNode(graph: Graph, type: string) {
  let id = 1;
  while (Object.hasOwn(graph, id)) id++;
  return { graph: { ...graph, [id]: node(type) }, id: String(id) };
}

export function setInput(graph: Graph, id: string, key: string, value: Input): Graph {
  return { ...graph, [id]: { ...graph[id], inputs: { ...graph[id].inputs, [key]: value } } };
}

export function unlinkInput(graph: Graph, id: string, key: string): Graph {
  const node = graph[id];
  const defaults = nodeSpecs[node.class_type]?.inputs;
  if (defaults && Object.hasOwn(defaults, key)) return setInput(graph, id, key, defaults[key]);
  const inputs = { ...node.inputs };
  delete inputs[key];
  return { ...graph, [id]: { ...node, inputs } };
}

export function removeNode(graph: Graph, id: string): Graph {
  const result = { ...graph };
  delete result[id];
  for (const [nodeId, item] of Object.entries(result)) {
    for (const [key, value] of Object.entries(item.inputs)) {
      if (isLink(value) && value[0] === id) result[nodeId] = unlinkInput(result, nodeId, key)[nodeId];
    }
  }
  return result;
}

export function linkInput(graph: Graph, from: Link, target: string, input: string): Graph {
  const visited = new Set<string>();
  const pending = [from[0]];
  while (pending.length) {
    const next = pending.pop()!;
    if (next === target) throw new Error("That connection would make a cycle.");
    if (!Object.hasOwn(graph, next) || visited.has(next)) continue;
    visited.add(next);
    for (const value of Object.values(graph[next].inputs)) if (isLink(value)) pending.push(value[0]);
  }
  return setInput(graph, target, input, from);
}
