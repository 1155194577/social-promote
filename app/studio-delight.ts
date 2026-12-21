const grid = 64;

function neighbors(values: Float32Array, radius: number, mode: "blur" | "max" | "min", skipZero: boolean) {
  for (const horizontal of [true, false]) {
    const next = new Float32Array(values.length);
    for (let y = 0; y < grid; y++) {
      for (let x = 0; x < grid; x++) {
        const coord = horizontal ? x : y;
        let value = mode === "min" ? 255 : 0, count = 0;
        for (let i = Math.max(0, coord - radius); i <= Math.min(grid - 1, coord + radius); i++) {
          const sample = values[horizontal ? y * grid + i : i * grid + x];
          if (skipZero && sample === 0) continue;
          value = mode === "max" ? Math.max(value, sample) : mode === "min" ? Math.min(value, sample) : value + sample;
          count++;
        }
        next[y * grid + x] = count ? (mode === "blur" ? value / count : value) : 0;
      }
    }
    values = next;
  }
  return values;
}

export function textureShadowLift(pixels: Uint8ClampedArray) {
  const light = Float32Array.from({ length: grid * grid }, (_, i) => {
    const j = i * 4;
    return pixels[j + 3] < 128 ? 0 : 1 + .2126 * pixels[j] + .7152 * pixels[j + 1] + .0722 * pixels[j + 2];
  });
  const smooth = neighbors(light, 3, "blur", true);
  const reference = neighbors(neighbors(smooth, 10, "max", true), 10, "min", true);
  return neighbors(smooth.map((value, i) => value > 0
    ? Math.min(.7, Math.max(0, (reference[i] - value - 6) / Math.max(26, value))) : 0), 2, "blur", false);
}

export function liftTextureShadows(source: HTMLImageElement | HTMLCanvasElement | ImageBitmap, strength: number) {
  const low = document.createElement("canvas");
  low.width = low.height = grid;
  const lowCtx = low.getContext("2d", { willReadFrequently: true })!;
  lowCtx.drawImage(source, 0, 0, grid, grid);
  const lift = textureShadowLift(lowCtx.getImageData(0, 0, grid, grid).data);
  if (!lift.some((value) => value > 0)) return;
  const canvas = document.createElement("canvas");
  const { width, height } = source;
  const scale = Math.min(1, 2048 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let changed = false;
  for (let y = 0; y < canvas.height; y++) {
    const py = y / Math.max(1, canvas.height - 1) * (grid - 1), iy = Math.floor(py);
    const a = iy * grid, b = Math.min(iy + 1, grid - 1) * grid;
    for (let x = 0; x < canvas.width; x++) {
      const px = x / Math.max(1, canvas.width - 1) * (grid - 1), ix = Math.floor(px), jx = Math.min(ix + 1, grid - 1);
      const top = lift[a + ix] + (lift[a + jx] - lift[a + ix]) * (px - ix);
      const bottom = lift[b + ix] + (lift[b + jx] - lift[b + ix]) * (px - ix);
      const gain = 1 + strength * (top + (bottom - top) * (py - iy));
      const i = (y * canvas.width + x) * 4;
      const peak = Math.max(image.data[i], image.data[i + 1], image.data[i + 2]);
      const cappedGain = peak ? Math.min(gain, 255 / peak) : gain;
      if (cappedGain <= 1 || !image.data[i + 3]) continue;
      for (let channel = 0; channel < 3; channel++) {
        const original = image.data[i + channel];
        image.data[i + channel] = original * cappedGain;
        changed ||= image.data[i + channel] !== original;
      }
    }
  }
  if (changed) {
    ctx.putImageData(image, 0, 0);
    return canvas;
  }
}
