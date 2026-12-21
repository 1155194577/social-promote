import { useEffect, useRef, useState } from "react";
import { comfyStudioJobsPath, imageTo3dLimit, imageTo3dTypes } from "../shared/image-to-3d";
import { message } from "./api";

type Generation =
  | { name: string; status: "processing"; job?: string }
  | { name: string; status: "ready"; url: string }
  | { name: string; status: "failed"; error: string };

async function result<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json<T & { error?: string }>();
  if (!response.ok) throw new Error(data?.error || "3D generation is unavailable.");
  return data;
}

export function useStudioImageTo3d() {
  const [generation, setGeneration] = useState<Generation>();
  const submission = useRef<AbortController>(null);

  useEffect(() => () => submission.current?.abort(), []);
  useEffect(() => {
    if (generation?.status !== "processing" || !generation.job) return;
    const { name, job } = generation;
    const controller = new AbortController();
    const url = `/api${comfyStudioJobsPath}/${encodeURIComponent(job)}`;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const state = await result<{ status: string; error?: string; outputs?: { type: string }[] }>(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (state.status === "running") {
          timer = setTimeout(poll, 3000);
        } else if (state.status === "completed" && state.outputs?.[0]?.type === "model/gltf-binary") {
          setGeneration({ name, status: "ready", url: url + "/outputs/0" });
        } else {
          throw new Error(state.error || "Generation did not return a 3D model.");
        }
      } catch (error) {
        if (!controller.signal.aborted) setGeneration({ name, status: "failed", error: message(error) });
      }
    }
    void poll();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [generation]);

  async function generate(file: File) {
    if (generation?.status === "processing") return;
    const name = file.name;
    if (!imageTo3dTypes.has(file.type) || !file.size || file.size > imageTo3dLimit) {
      setGeneration({ name, status: "failed", error: "Choose one PNG, JPEG, or WebP image of 4 MiB or less." });
      return;
    }
    const controller = new AbortController();
    submission.current = controller;
    setGeneration({ name, status: "processing" });
    try {
      const { job } = await result<{ job?: string }>(`/api${comfyStudioJobsPath}/image-to-3d`, {
        method: "POST", headers: { "Content-Type": file.type }, body: file, signal: controller.signal,
      });
      if (!job || typeof job !== "string") throw new Error("Generation did not return a job ID.");
      if (!controller.signal.aborted) setGeneration({ name, status: "processing", job });
    } catch (error) {
      if (!controller.signal.aborted) setGeneration({ name, status: "failed", error: message(error) });
    }
  }

  return { generation, generate };
}
