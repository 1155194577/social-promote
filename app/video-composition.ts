import { displayUrlPart, sceneLabels, sceneSeconds, videoPresets, videoThemes, type VideoProject } from "../shared/video";

const html = (text: string) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);

export const renderCommand = "npx hyperframes render --output promo.mp4";

export function composition(project: VideoProject, preview = false) {
  const { width, height } = videoPresets[project.preset];
  const { background, panel, accent } = videoThemes[project.theme];
  const duration = project.scenes.length * sceneSeconds;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="${preview ? "width=device-width, initial-scale=1" : `width=${width}, height=${height}`}">
<title>Social Promote · HyperFrames video</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; overflow: hidden; background: ${background}; }
  #promo { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; color: white;
    font-family: Arial, sans-serif; transform-origin: top left;
    background: radial-gradient(ellipse at 90% 0%, ${panel}, transparent 70%), ${background}; }
  .clip { position: absolute; inset: 0; display: grid; align-items: center; padding: ${Math.round(height * .12)}px 10%; }
  .clip:nth-child(2) { background: linear-gradient(135deg, transparent 35%, ${panel}); }
  .rings { position: absolute; right: -250px; top: -250px; width: 720px; height: 720px;
    border: 2px solid ${accent}55; border-radius: 50%; box-shadow: 0 0 0 90px ${accent}15, 0 0 0 180px ${accent}0a; }
  .content { position: relative; overflow-wrap: anywhere; }
  .label { display: flex; align-items: center; gap: 22px; margin: 0 0 38px;
    color: ${accent}; font-size: 30px; text-transform: uppercase; letter-spacing: .16em; font-weight: 700; }
  .label::before { content: ""; width: 48px; height: 4px; background: ${accent}; }
  h1 { --title-size: ${width === 1920 ? 126 : 104}px; font-size: calc(var(--title-size) * var(--text-scale, 1));
    line-height: 1; letter-spacing: -.045em; margin: 0; }
  h1.long { --title-size: ${width === 1920 ? 92 : 70}px; }
  .copy { font-size: calc(46px * var(--text-scale, 1)); line-height: 1.22; max-width: 1040px; margin: 32px 0 0; }
  .copy a { color: inherit; }
  .progress { position: absolute; inset: auto 10% 8%; height: 6px; background: ${accent}55; }
  .progress div { height: 100%; background: ${accent}; transform-origin: left; }
</style>
</head>
<body>
<main id="promo" data-composition-id="promo" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}" data-no-timeline>
${project.scenes.map(({ title, copy, href }, index) => `  <section id="scene-${index + 1}" class="clip" data-start="${index * sceneSeconds}" data-duration="${sceneSeconds}" data-track-index="0">
    <div class="rings" data-layout-allow-overflow></div>
    <div class="content">
      <p class="label">0${index + 1} / ${sceneLabels[index]}</p>
      <h1${title.length > 36 ? ' class="long"' : ""}>${html(title)}</h1>
      ${copy ? `<p class="copy">${html(copy)}</p>` : ""}
      ${href ? `<p class="copy"><a class="destination" href="${html(href)}" target="_blank" rel="noopener noreferrer">${html(displayUrlPart(href.slice("https://".length)))}</a></p>` : ""}
    </div>
  </section>`).join("\n")}
  <div class="progress" aria-hidden="true"><div></div></div>
</main>
<script>
  const scenes = Array.from(document.querySelectorAll('.clip'), clip => ({
    clip, start: Number(clip.dataset.start), content: clip.querySelector('.content')
  }));
  const progress = document.querySelector('.progress div');
  const entranceOffset = 36;
  const minDestinationScale = 0.75;
  const fitted = new WeakSet();
  function fitDestination(content, destination, available) {
    content.style.setProperty('--text-scale', minDestinationScale);
    if (content.offsetHeight > available) {
      const characters = Array.from(destination.textContent);
      function shorten(keep) {
        return characters.slice(0, Math.ceil(keep / 2)).join('') + '…' +
          characters.slice(characters.length - Math.floor(keep / 2)).join('');
      }
      destination.textContent = shorten(2);
      if (content.offsetHeight <= available) {
        let low = 2;
        let high = characters.length;
        while (low + 1 < high) {
          const keep = Math.floor((low + high) / 2);
          destination.textContent = shorten(keep);
          if (content.offsetHeight <= available) low = keep;
          else high = keep;
        }
        destination.textContent = shorten(low);
      } else {
        destination.textContent = characters.join('');
      }
    }
    content.style.removeProperty('--text-scale');
  }
  function fitText(clip, content) {
    const { paddingTop, paddingBottom } = getComputedStyle(clip);
    const available = clip.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom) - 2 * entranceOffset;
    if (!(available > 0)) return;
    const destination = content.querySelector('.destination');
    if (destination && content.offsetHeight > available) fitDestination(content, destination, available);
    if (content.offsetHeight > available) {
      let low = 0;
      let high = 1;
      for (let i = 0; i < 8; i++) {
        const scale = (low + high) / 2;
        content.style.setProperty('--text-scale', scale);
        if (content.offsetHeight <= available) low = scale;
        else high = scale;
      }
      content.style.setProperty('--text-scale', low);
    }
    fitted.add(content);
  }
  function renderAt(time) {
    const t = Math.max(0, Math.min(${duration} - 0.001, time));
    for (const { clip, start, content } of scenes) {
      const local = t - start;
      clip.hidden = local < 0 || local >= ${sceneSeconds};
      clip.style.display = clip.hidden ? 'none' : '';
      if (clip.hidden) continue;
      if (!fitted.has(content)) fitText(clip, content);
      const entrance = 1 - Math.pow(1 - Math.max(0, Math.min(1, local / 0.55)), 3);
      content.style.opacity = 0.65 + 0.35 * entrance;
      content.style.transform = 'translateY(' + (entranceOffset * (1 - entrance)) + 'px)';
    }
    progress.style.transform = 'scaleX(' + t / ${duration} + ')';
  }
  window.addEventListener('hf-seek', event => renderAt(event.detail.time));
  renderAt(0);
${preview ? `  function fit() {
    document.getElementById('promo').style.transform = 'scale(' + Math.min(innerWidth / ${width}, innerHeight / ${height}) + ')';
  }
  window.addEventListener('resize', fit);
  window.addEventListener('message', event => {
    if (event.source === parent && event.data?.type === 'promo-seek' && Number.isFinite(event.data.time)) renderAt(event.data.time);
  });
  fit();` : ""}
</script>
</body>
</html>
`;
}
