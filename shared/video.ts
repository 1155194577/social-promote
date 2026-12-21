export const videoPresets = {
  "9:16": { width: 1080, height: 1920, label: "9:16 · Reels, TikTok, Shorts" },
  "16:9": { width: 1920, height: 1080, label: "16:9 · YouTube, LinkedIn" },
  "1:1": { width: 1080, height: 1080, label: "1:1 · Square" },
} as const;

export const videoThemes = {
  ultraviolet: { label: "Ultraviolet", background: "#15102e", panel: "#302165", accent: "#c4b5fd" },
  evergreen: { label: "Evergreen", background: "#071e1a", panel: "#124936", accent: "#a7f3d0" },
  ember: { label: "Ember", background: "#271017", panel: "#63262d", accent: "#fecaca" },
} as const;

export type VideoPreset = keyof typeof videoPresets;
export type VideoTheme = keyof typeof videoThemes;
export type VideoScene = { title: string; copy: string; href?: string };
export type VideoProject = { preset: VideoPreset; theme: VideoTheme; scenes: VideoScene[] };

export type VideoShot = { number: number; start: number; end: number; duration: number };
export type VideoTimelineClip = { start: number; end: number; speed?: number; volume?: number };
export type VideoTimelineCaption = { text: string; start: number; end: number; kind?: "add_text" | "add_subtitle" };
export type VideoTimeline = { clips: VideoTimelineClip[]; captions: VideoTimelineCaption[] };
export type VideoAgentPlanMode = "edit" | "understand";
type VideoAgentPlan = { explicitIntents: string[]; implicitIntents: string[]; summary: string };
export type VideoAgentEditPlan = VideoAgentPlan & { mode: "edit"; timeline: VideoTimeline };
export type VideoAgentUnderstandPlan = VideoAgentPlan & {
  mode: "understand"; answer: string; highlights: { start: number; end: number; text: string }[];
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function number(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function interval(item: Record<string, unknown>, duration: number) {
  if (!number(item.start) || !number(item.end)) return;
  const start = clamp(item.start, 0, duration);
  const end = clamp(item.end, 0, duration);
  if (start < end) return { start, end };
}

export function sanitizeVideoTimeline(raw: unknown, maxDuration: number): VideoTimeline {
  const { clips, captions } = record(raw);
  const timeline: VideoTimeline = { clips: [], captions: [] };
  if (!number(maxDuration) || maxDuration <= 0) return timeline;
  for (const value of Array.isArray(clips) ? clips : []) {
    if (timeline.clips.length >= 32) break;
    const item = record(value);
    const range = interval(item, maxDuration);
    if (range) timeline.clips.push({
      ...range,
      ...(number(item.speed) ? { speed: clamp(item.speed, 0.5, 2) } : {}),
      ...(number(item.volume) ? { volume: clamp(item.volume, 0, 2) } : {}),
    });
  }
  const duration = timelineDuration(timeline);
  for (const value of Array.isArray(captions) ? captions : []) {
    if (timeline.captions.length >= 50) break;
    const item = record(value);
    const range = interval(item, duration);
    const text = typeof item.text === "string" ? item.text.trim().slice(0, 500) : "";
    if (range && text) timeline.captions.push({
      ...range, text,
      ...(item.kind === "add_text" || item.kind === "add_subtitle" ? { kind: item.kind } : {}),
    });
  }
  return timeline;
}

export function timelineDuration(timeline: VideoTimeline) {
  return timeline.clips.reduce((duration, clip) => duration + (clip.end - clip.start) / (clip.speed ?? 1), 0);
}

export const sceneLabels = ["Intro", "Pitch", "Call to action"];
export const sceneSeconds = 4;
export const titleLimit = 80;
export const copyLimit = 180;
export const videoUrlLimit = 2048;

export function displayUrlPart(value: string) {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

export function parseVideoUrl(value: string) {
  const input = value.trim();
  if (input.length > videoUrlLimit) return;
  try {
    const url = new URL(input);
    if (url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".")) return url;
  } catch {
    return undefined;
  }
}
