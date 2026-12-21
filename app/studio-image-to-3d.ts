import { useEffect, useRef, useState } from "react";
import { comfyStudioJobsPath, imageTo3dLimit, imageTo3dTypes } from "../shared/image-to-3d";
import { ApiError, message } from "./api";

type Generation =
  | { name: string; status: "processing"; job?: string }
  | { name: string; status: "ready"; url: string }
  | { name: string; status: "failed"; error: string };

async function result<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const data = await response.json<{ error?: string }>().catch(() => undefined);
    throw new ApiError(response.status, data?.error || "3D generation is unavailable.");
  }
  const data = await response.json<T>();
  return data;
}

function readPending(key: string): { name: string; job: string } | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof value?.name === "string" && typeof value?.job === "string" && value.job) return value;
  } catch {}
}

export function useStudioImageTo3d(accountId: string) {
  const key = `social-promote:studio-image-to-3d:${accountId}`;
  const [generation, setGeneration] = useState<Generation | undefined>(() => {
    const pending = readPending(key);
    if (pending) return { name: pending.name, job: pending.job, status: "processing" };
  });
  const submission = useRef<AbortController>(null);

  useEffect(() => () => submission.current?.abort(), []);
  useEffect(() => {
    if (generation?.status !== "processing" || !generation.job) return;
    const { name, job } = generation;
    const controller = new AbortController();
    const url = `/api${comfyStudioJobsPath}/${encodeURIComponent(job)}`;
    let timer: ReturnType<typeof setTimeout>;
    function complete(next: Generation) {
      try {
        if (readPending(key)?.job === job) localStorage.removeItem(key);
      } catch {}
      setGeneration(next);
    }
    async function poll() {
      try {
        const state = await result<{ status: string; error?: string; outputs?: { type: string }[] }>(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (state.status === "running") {
          timer = setTimeout(poll, 3000);
        } else if (state.status === "completed") {
          complete(state.outputs?.[0]?.type === "model/gltf-binary"
            ? { name, status: "ready", url: url + "/outputs/0" }
            : { name, status: "failed", error: "Generation did not return a 3D model." });
        } else if (state.status === "failed") {
          complete({ name, status: "failed", error: state.error || "3D generation failed." });
        } else {
          throw new Error("3D generation returned an unknown job status.");
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) {
          complete({ name, status: "failed", error: message(error) });
        } else {
          setGeneration({ name, status: "failed", error: "Could not check job status. Reopen Studio to resume checking." });
        }
      }
    }
    void poll();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [generation, key]);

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
      if (!controller.signal.aborted) {
        try { localStorage.setItem(key, JSON.stringify({ name, job })); } catch {}
        setGeneration({ name, status: "processing", job });
      }
    } catch (error) {
      if (!controller.signal.aborted) setGeneration({ name, status: "failed", error: message(error) });
    }
  }

  return { generation, generate };
}
