import type { LightingPreset } from "../shared/studio";

export const samples = { aeropod: "Aeropod", "chrono-dial": "Chrono Dial", "prism-lens": "Prism Lens", "coca-cola": "Coca-Cola" };
export const cameras = { orbit: "360 orbit", "low-angle": "Hero low-angle", "macro-sweep": "Macro sweep" };
export const pedestals = { "matte-disc": "Matte disc", "floating-glass": "Floating glass", obsidian: "Obsidian", none: "No pedestal" };
export const palettes = {
  lavender: { label: "Lavender", background: "#28213d", accent: "#c9a4ff" },
  graphite: { label: "Graphite", background: "#262d38", accent: "#a9cdf9" },
  sandstone: { label: "Sandstone", background: "#583e31", accent: "#f6bb81" },
  jade: { label: "Jade", background: "#153c37", accent: "#78e6bd" },
};
export type Sample = keyof typeof samples;
export type Camera = keyof typeof cameras;
export type Pedestal = keyof typeof pedestals;
export const lightNames = ["Key", "Fill", "Rim"] as const;
export type LightName = typeof lightNames[number];
export type Light = { azimuth: number; elevation: number; intensity: number; kelvin: number; tint: string };
export type Rig = Record<LightName, Light>;
type Motion = [light: LightName, sweep: number, rise: number, pulse: number, rate: number];
const light = (azimuth: number, elevation: number, intensity: number, kelvin: number, tint = "#ffffff"): Light =>
  ({ azimuth, elevation, intensity, kelvin, tint });
export const lighting: Record<LightingPreset, { detail: string; rig: Rig; motion: Motion }> = {
  "apple-softbox": { detail: "Clean, soft highlights", rig: { Key: light(-38, 51, 3, 6200), Fill: light(44, 26, 1.3, 7000), Rim: light(158, 41, 2.6, 6800) }, motion: ["Key", 8, 5, .14, .9] },
  "sweeping-rim": { detail: "A highlight runs the edges", rig: { Key: light(-40, 38, 1.8, 5900), Fill: light(48, 20, .55, 7000), Rim: light(154, 30, 4.3, 8500) }, motion: ["Rim", 84, 12, .4, 1.15] },
  "golden-hour": { detail: "Warm sun traces an arc", rig: { Key: light(-54, 24, 3.4, 3000), Fill: light(67, 29, .6, 7500), Rim: light(151, 36, 2.1, 4300) }, motion: ["Key", 50, 14, .38, .85] },
  "cyberpunk-neon": { detail: "Electric magenta and cyan", rig: { Key: light(-51, 40, 3.2, 6500, "#ff399d"), Fill: light(56, 18, 2.7, 7500, "#54dcff"), Rim: light(148, 42, 4.3, 8200, "#8072ff") }, motion: ["Fill", 23, 9, 1, 2.5] },
  chiaroscuro: { detail: "A narrow, dramatic sweep", rig: { Key: light(-55, 61, 3.8, 4600), Fill: light(54, 26, .05, 7700), Rim: light(159, 22, .75, 6500) }, motion: ["Key", 17, 8, .5, 1.35] },
};

export function kelvinToRgb(kelvin: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
  const cap = (channel: number) => Math.round(Math.max(0, Math.min(255, channel)));
  return [
    cap(t <= 66 ? 255 : 329.698727446 * (t - 60) ** -.1332047592),
    cap(t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -.0755148492),
    cap(t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307),
  ];
}
