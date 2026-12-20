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
export type VideoScene = { title: string; copy: string; href?: string; linkRange?: [start: number, end: number] };
export type VideoProject = { preset: VideoPreset; theme: VideoTheme; scenes: VideoScene[] };

export const sceneLabels = ["Intro", "Pitch", "Call to action"];
export const sceneSeconds = 4;
export const titleLimit = 80;
export const copyLimit = 180;
