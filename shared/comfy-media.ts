export const comfy3dTypes = ["model/gltf-binary", "application/x-ply", "application/x-splat"] as const;
export const comfyMediaTypes = ["image/png", "video/mp4", ...comfy3dTypes] as const;
