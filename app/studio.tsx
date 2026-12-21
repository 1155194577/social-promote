import { useEffect, useRef, useState, type DragEvent } from "react";
import { Alert, Button, Chip, CircularProgress, FormControlLabel, IconButton, MenuItem, Slider, Stack, Switch, TextField } from "@mui/material";
import FileUploadOutlined from "@mui/icons-material/FileUploadOutlined";
import FullscreenExitOutlined from "@mui/icons-material/FullscreenExitOutlined";
import FullscreenOutlined from "@mui/icons-material/FullscreenOutlined";
import PauseOutlined from "@mui/icons-material/PauseOutlined";
import PlayArrowOutlined from "@mui/icons-material/PlayArrowOutlined";
import VideoCameraBackOutlined from "@mui/icons-material/VideoCameraBackOutlined";
import { aspectRatios, lightingNames, type AspectRatio, type AssetKind, type LightingPreset, type StudioAsset } from "../shared/studio";
import { api, message, type Profile } from "./api";
import { useLanguage } from "./i18n";
import { Heading } from "./pages";
import { initialStudioSettings, loadStudioObject, StudioEngine, type StudioSettings } from "./studio-engine";
import { useStudioImageTo3d } from "./studio-image-to-3d";
import { studioMusic } from "./studio-music";
import { cameras, lighting, lightNames, palettes, pedestals, samples, type Camera, type Light, type LightName, type Pedestal, type Sample } from "./studio-presets";

const choices = <T extends string>(record: Record<T, unknown>) => Object.keys(record) as T[];
const accept = ".glb,.gltf,.stl,.usdz,.png,.jpg,.jpeg,.webp,.svg,.bin";
type MusicChoice = keyof typeof studioMusic | "upload" | "";
const maxMusicBytes = 20 * 1024 * 1024;
const lightSliders = [
  ["azimuth", "Azimuth", -180, 180, 1, "°"],
  ["elevation", "Elevation", 0, 89, 1, "°"],
  ["intensity", "Intensity", 0, 8, .05, ""],
  ["kelvin", "Temperature", 2000, 12000, 100, " K"],
] as const;

export function Studio({ user, refresh }: { user: Profile; refresh: () => Promise<void> }) {
  const { t } = useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const fullscreenButton = useRef<HTMLButtonElement>(null);
  const rotationButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const stagedGeneration = useRef("");
  const musicInput = useRef<HTMLInputElement>(null);
  const engine = useRef<StudioEngine>(null);
  const exportUrl = useRef("");
  const musicUploadUrl = useRef("");
  const soundtrackPreview = useRef<HTMLAudioElement>(null);
  const active = useRef(false);
  const [settings, setSettings] = useState(initialStudioSettings);
  const [fullscreen, setFullscreen] = useState<"native" | "fallback">();
  const [current, setCurrent] = useState<{ kind: AssetKind; name: string; sample?: Sample }>({ kind: "sample", name: samples.aeropod, sample: "aeropod" });
  const [webglError, setWebglError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [enhanced, setEnhanced] = useState(false);
  const [enhanceNote, setEnhanceNote] = useState("");
  const [busy, setBusy] = useState<"recording" | "saving">();
  const [title, setTitle] = useState("");
  const [cta, setCta] = useState("");
  const [campaignId, setCampaign] = useState(new URLSearchParams(location.search).get("campaign") ?? "");
  const [duration, setDuration] = useState(5);
  const [music, setMusic] = useState<MusicChoice>("");
  const [musicUpload, setMusicUpload] = useState<{ name: string; url: string }>();
  const [campaigns, setCampaigns] = useState<{ id: string; title: string }[]>([]);
  const [assets, setAssets] = useState<StudioAsset[]>();
  const [preview, setPreview] = useState<{ url: string; extension: string }>();
  const [openLight, setOpenLight] = useState<LightName>("Key");
  const [deleting, setDeleting] = useState("");
  const { generation, generate } = useStudioImageTo3d(user.id);

  useEffect(() => {
    active.current = true;
    try {
      engine.current = new StudioEngine(canvas.current!, () => {
        engine.current = null;
        setWebglError("The 3D graphics context was lost. Reload to reopen the preview.");
      });
    } catch {
      setWebglError("3D preview needs WebGL 2. Enable hardware acceleration or open the Studio in another browser.");
    }
    return () => {
      active.current = false; engine.current?.dispose(); engine.current = null;
      URL.revokeObjectURL(exportUrl.current); URL.revokeObjectURL(musicUploadUrl.current);
    };
  }, []);
  useEffect(() => { engine.current?.update(settings); }, [settings]);
  useEffect(() => {
    const element = stage.current;
    const sync = () => setFullscreen((mode) => document.fullscreenElement === element ? "native" : mode === "native" ? undefined : mode);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    if (!fullscreen || !stage.current) return;
    const element = stage.current;
    const measure = () => engine.current?.setFullscreenSize(element.clientWidth, element.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    fullscreenButton.current?.focus();

    const overflow = document.body.style.overflow;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setFullscreen(undefined);
      } else if (event.key === "Tab") {
        event.preventDefault();
        const exit = fullscreenButton.current;
        const rotate = rotationButton.current;
        (document.activeElement === exit && rotate && !rotate.disabled ? rotate : exit)?.focus();
      }
    };
    if (fullscreen === "fallback") {
      document.body.style.overflow = "hidden";
      document.addEventListener("keydown", handleKey);
    }
    return () => {
      observer.disconnect();
      engine.current?.setFullscreenSize();
      if (fullscreen === "fallback") {
        document.body.style.overflow = overflow;
        document.removeEventListener("keydown", handleKey);
      }
      fullscreenButton.current?.focus({ preventScroll: true });
    };
  }, [fullscreen]);
  useEffect(() => {
    let live = true;
    api<{ campaigns: { id: string; title: string }[] }>("/campaigns").then(({ campaigns }) => {
      if (!live) return;
      setCampaigns(campaigns);
      setCampaign((selected) => campaigns.some(({ id }) => id === selected) ? selected : "");
    })
      .catch((e) => { if (live) setError(message(e)); });
    api<{ assets: StudioAsset[] }>("/studio/assets").then(({ assets }) => { if (live) setAssets(assets); })
      .catch((e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [user.id]);

  const update = (next: Partial<StudioSettings>) => setSettings((previous) => ({ ...previous, ...next }));
  async function toggleFullscreen() {
    const element = stage.current;
    if (!element) return;
    if (document.fullscreenElement === element) {
      await document.exitFullscreen().catch(() => {});
    } else if (fullscreen) {
      setFullscreen(undefined);
    } else {
      try {
        await element.requestFullscreen();
      } catch {
        if (element.isConnected) setFullscreen("fallback");
      }
    }
  }
  const selectedCampaignId = campaigns.some(({ id }) => id === campaignId) ? campaignId : "";
  const updateLight = <K extends keyof Light,>(key: K, value: Light[K]) => setSettings((previous) => ({
    ...previous, rig: { ...previous.rig, [openLight]: { ...previous.rig[openLight], [key]: value } },
  }));
  function select(sample: Sample) {
    if (!engine.current) return;
    engine.current.setSample(sample);
    setEnhanced(false); setEnhanceNote("");
    setError(""); setNotice(""); setCurrent({ kind: "sample", name: samples[sample], sample });
  }
  async function upload(files: File[] | (() => Promise<File[]>)) {
    const studio = engine.current;
    if (!studio || loading || busy || enhancing || (Array.isArray(files) && !files.length)) return;
    setLoading(true); setError(""); setNotice("");
    try {
      const { object, kind, name } = await loadStudioObject(typeof files === "function" ? await files() : files);
      studio.setObject(object, kind);
      setEnhanced(false); setEnhanceNote("");
      if (engine.current === studio) setCurrent({ kind, name });
    } catch (e) { if (active.current) setError(message(e)); }
    finally { if (active.current) setLoading(false); }
  }
  function openGenerated(model: { name: string; url: string }) {
    return upload(async () => {
      const response = await fetch(model.url);
      if (!response.ok) throw new Error("Could not download the generated model.");
      return [new File([await response.blob()], generatedName(model.name), { type: "model/gltf-binary" })];
    });
  }
  useEffect(() => {
    if (generation?.status !== "ready" || stagedGeneration.current === generation.url || busy || loading || enhancing || webglError) return;
    stagedGeneration.current = generation.url;
    void openGenerated(generation);
  }, [generation, busy, loading, enhancing, webglError]);
  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault(); setDragging(false);
    void upload(Array.from(event.dataTransfer.files));
  }
  async function enhanceModel() {
    const studio = engine.current;
    if (!studio || busy || loading || enhancing) return;
    setEnhancing(true); setEnhanceNote(""); setError("");
    try {
      const { applied, ai, charged } = await studio.reduceTextureShadows((image) => api("/studio/delight", "POST", { image }));
      if (!active.current || engine.current !== studio) return;
      setEnhanced(applied);
      setEnhanceNote(!applied ? "No texture shadow correction was applied."
        : ai ? "AI-guided shadow reduction applied."
          : charged ? "Local shadow reduction applied; AI returned no usable assessment." : "Local shadow reduction applied; AI was unavailable.");
      if (charged) await refresh();
    } catch (e) { if (active.current) setError(message(e)); }
    finally { if (active.current) setEnhancing(false); }
  }
  function uploadSoundtrack(file?: File) {
    if (!file) return;
    if (!file.size || file.size > maxMusicBytes) {
      setError("Choose a non-empty audio file up to 20 MB.");
      return;
    }
    setError("");
    URL.revokeObjectURL(musicUploadUrl.current);
    musicUploadUrl.current = URL.createObjectURL(file);
    setMusicUpload({ name: file.name, url: musicUploadUrl.current });
  }
  const musicUrl = music === "upload" ? musicUpload?.url : music ? studioMusic[music].url : undefined;
  async function exportVideo() {
    if (!engine.current || busy || loading || enhancing || (music === "upload" && !musicUrl)) return;
    soundtrackPreview.current?.pause();
    setError(""); setNotice(""); setBusy("recording");
    try {
      const { blob, mimeType } = await engine.current.recordTurntableVideo(duration, title.trim(), cta.trim(), musicUrl);
      if (!active.current) return;
      URL.revokeObjectURL(exportUrl.current);
      exportUrl.current = URL.createObjectURL(blob);
      setPreview({ url: exportUrl.current, extension: mimeType === "video/mp4" ? "mp4" : "webm" });
      setBusy("saving");
      const video = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",", 2)[1]);
        reader.onerror = () => reject(new Error("Could not read the recorded video."));
        reader.readAsDataURL(blob);
      });
      if (!active.current) return;
      const { asset } = await api<{ asset: StudioAsset }>("/studio/exports", "POST", {
        title: title.trim() || current.name.slice(0, 100), cta: cta.trim(), assetKind: current.kind, aspectRatio: settings.aspect,
        lightingPreset: settings.preset, mimeType, durationMs: duration * 1000, campaignId: selectedCampaignId || undefined, video,
      });
      if (!active.current) return;
      setAssets((previous) => [asset, ...(previous ?? [])].slice(0, 40));
      setNotice(selectedCampaignId ? "Video saved and attached to your campaign." : "Video saved. Copy its share link below.");
      await refresh();
    } catch (e) { if (active.current) setError(message(e)); }
    finally { if (active.current) setBusy(undefined); }
  }
  async function remove(id: string) {
    setDeleting(id); setError(""); setNotice("");
    try {
      await api(`/studio/assets/${id}`, "DELETE");
      setAssets((previous) => previous?.filter((asset) => asset.id !== id));
      setNotice("Video deleted. Its share link is no longer active.");
    } catch (e) { setError(message(e)); }
    finally { setDeleting(""); }
  }

  const locked = Boolean(busy) || loading || enhancing || Boolean(webglError);
  const [width, height] = aspectRatios[settings.aspect];
  const currentLight = settings.rig[openLight];
  const quota = user.usage.generation;
  const exhausted = quota.used >= quota.limit || (user.plan === "beta" && user.credits === 0);
  return <>
    <Heading label={t("studio.label")} title={t("common.studioTitle")}>{t("studio.description")}</Heading>
    {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}
    {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice("")}>{notice}</Alert>}
    <div className="turntable-layout">
      <section className="panel turntable-stage" aria-label="Turntable preview">
        <div className="section-head"><div><span className="eyebrow">LIVE STAGE</span><h2>{current.name}</h2></div><Chip size="small" label={current.kind === "sample" ? "Built-in sample" : current.kind.toUpperCase()} /></div>
        <div className="turntable-frame" style={{ "--frame-ratio": `${width} / ${height}`, "--frame-width": `${Math.min(820, 430 * width / height)}px` } as React.CSSProperties}>
          <div ref={stage} className="turntable-viewport" data-fullscreen={fullscreen}
            role={fullscreen === "fallback" ? "dialog" : undefined} aria-modal={fullscreen === "fallback" || undefined}
            aria-label={fullscreen === "fallback" ? "Full screen turntable" : undefined}>
            <canvas ref={canvas} aria-label="Interactive 3D preview" hidden={Boolean(webglError)} />
            {webglError && <Alert severity="warning">{webglError}</Alert>}
            <div className="turntable-viewport-tools">
              {fullscreen && <IconButton ref={rotationButton} disabled={locked}
                title={settings.rotate ? "Pause rotation" : "Resume rotation"} aria-label={settings.rotate ? "Pause rotation" : "Resume rotation"}
                onClick={() => update({ rotate: !settings.rotate })}>{settings.rotate ? <PauseOutlined /> : <PlayArrowOutlined />}</IconButton>}
              <IconButton ref={fullscreenButton} disabled={!fullscreen && locked}
                title={fullscreen ? "Exit full screen" : "Full screen"} aria-label={fullscreen ? "Exit full screen" : "Full screen"}
                onClick={toggleFullscreen}>{fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}</IconButton>
            </div>
          </div>
        </div>
        <p className="form-note">Drag to orbit · scroll or pinch to zoom</p>
        <fieldset className="turntable-controls" disabled={locked}>
          <Stack direction="row" gap={.75} flexWrap="wrap" aria-label="Aspect ratio">
            {choices<AspectRatio>(aspectRatios).map((ratio) => <Button key={ratio} size="small" aria-pressed={settings.aspect === ratio} variant={settings.aspect === ratio ? "contained" : "outlined"} onClick={() => update({ aspect: ratio })}>{ratio}</Button>)}
          </Stack>
          <Stack direction="row" gap={.75} flexWrap="wrap" aria-label="Camera preset">
            {choices<Camera>(cameras).map((camera) => <Button key={camera} size="small" aria-pressed={settings.camera === camera} variant={settings.camera === camera ? "contained" : "outlined"} onClick={() => update({ camera })}>{cameras[camera]}</Button>)}
          </Stack>
          <div className="turntable-inline">
            <FormControlLabel control={<Switch checked={settings.rotate} onChange={(_, rotate) => update({ rotate })} />} label="Auto-rotate" />
            <div><span id="rotation-speed">Speed · {settings.speed}°/s</span><Slider aria-labelledby="rotation-speed" disabled={!settings.rotate || locked} size="small" min={5} max={100} value={settings.speed} onChange={(_, speed) => update({ speed: speed as number })} /></div>
          </div>
        </fieldset>
      </section>
      <div className="turntable-sidebar">
        <section className="panel">
          <h2>Product &amp; set</h2>
          <fieldset className="turntable-controls" disabled={locked}>
            <div className="turntable-drop" data-dragging={dragging} onDragOver={(e) => { e.preventDefault(); if (!locked) setDragging(true); }}
              onDragLeave={() => setDragging(false)} onDrop={drop}>
              <input hidden ref={fileInput} type="file" multiple accept={accept} aria-label="Upload 3D model or product image" onChange={(e) => {
                void upload(Array.from(e.target.files ?? [])); e.target.value = "";
              }} />
              <Button startIcon={loading ? <CircularProgress size={16} /> : <FileUploadOutlined />} onClick={() => fileInput.current?.click()}>{loading ? "Loading asset…" : "Upload model or image"}</Button>
              <small>Drop GLB, GLTF, STL, USDZ (including iOS LiDAR exports), or an image here. For GLTF, select any companion files together.</small>
            </div>
            <input hidden ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Image for 3D generation" onChange={(e) => {
              const [file] = e.target.files ?? [];
              if (file && e.target.files?.length === 1) void generate(file);
              e.target.value = "";
            }} />
            <Button variant="outlined" disabled={locked || generation?.status === "processing"} onClick={() => imageInput.current?.click()}>
              Generate 3D from image
            </Button>
            <small>Choose one PNG, JPEG, or WebP photo of up to 4 MiB to generate a 3D model with baked color.</small>
            {generation && <ul className="turntable-assets" aria-label="Generated 3D models" aria-live="polite">
              <li>
                <div><strong>{generation.name}</strong><small>{generation.status === "processing" ? "Processing…" : generation.status === "ready" ? "Model ready" : generation.error}</small></div>
                {generation.status === "processing" && <CircularProgress size={16} aria-label="Generating 3D model" />}
                {generation.status === "ready" && <Stack direction="row" gap={.5} flexWrap="wrap">
                  <Button size="small" onClick={() => void openGenerated(generation)}>Open in turntable</Button>
                  <Button size="small" href={generation.url} download={generatedName(generation.name)}>Download GLB</Button>
                </Stack>}
              </li>
            </ul>}
            <Stack direction="row" gap={.75} flexWrap="wrap" aria-label="Built-in product models">
              {choices<Sample>(samples).map((sample) => <Chip clickable key={sample} label={samples[sample]} aria-pressed={current.sample === sample}
                variant={current.sample === sample ? "filled" : "outlined"} color={current.sample === sample ? "primary" : "default"} disabled={locked} onClick={() => select(sample)} />)}
            </Stack>
            {current.kind !== "sample" && current.kind !== "image" && <Stack alignItems="start" gap={.5}>
              {enhanced
                ? <Button variant="outlined" disabled={locked} onClick={() => {
                  engine.current?.restoreTextures(); setEnhanced(false); setEnhanceNote("");
                }}>Restore original textures</Button>
                : <Button variant="outlined" disabled={locked || !engine.current?.hasColorMaps()}
                    startIcon={enhancing ? <CircularProgress size={16} /> : undefined} onClick={enhanceModel}>
                  {enhancing ? "Reducing baked shadows…" : "AI enhance textures"}</Button>}
              <small>{engine.current?.hasColorMaps()
                ? "Reduces baked shadows on up to four color textures. Each AI attempt sends a small preview and uses 1 generation. The source model is unchanged."
                : "Shadow reduction needs a model with an image-based color texture."}</small>
              {enhanceNote && <small role="status">{enhanceNote}</small>}
            </Stack>}
            <TextField select label="Pedestal" value={settings.pedestal} onChange={(e) => update({ pedestal: e.target.value as Pedestal })} disabled={locked}>
              {choices<Pedestal>(pedestals).map((pedestal) => <MenuItem key={pedestal} value={pedestal}>{pedestals[pedestal]}</MenuItem>)}
            </TextField>
            <div className="turntable-inline">
              <span>Brand DNA</span>
              {Object.values(palettes).map(({ label, background, accent }) => <button key={label} className="turntable-swatch" type="button" aria-label={label} title={label}
                style={{ background: accent }} aria-pressed={settings.accent === accent && settings.background === background} onClick={() => update({ background, accent })} />)}
            </div>
            <div className="turntable-inline">
              <label>Background <input type="color" value={settings.background} onChange={(e) => update({ background: e.target.value })} /></label>
              <label>Accent <input type="color" value={settings.accent} onChange={(e) => update({ accent: e.target.value })} /></label>
            </div>
          </fieldset>
        </section>
        <section className="panel" aria-label="Real-Time Light Simulation">
          <span className="eyebrow">3-POINT PBR RIG</span><h2>Real-Time Light Simulation</h2>
          <fieldset className="turntable-controls" disabled={locked}>
            <div className="turntable-presets">
              {choices<LightingPreset>(lightingNames).map((preset) => <button className="turntable-preset" type="button" key={preset} aria-pressed={settings.preset === preset}
                onClick={() => update({ preset, rig: lighting[preset].rig })}><strong>{lightingNames[preset]}</strong><small>{lighting[preset].detail}</small></button>)}
            </div>
            <Stack direction="row" gap={.75} aria-label="Choose a light">
              {lightNames.map((name) => <Button key={name} size="small" aria-pressed={openLight === name} variant={openLight === name ? "contained" : "outlined"} onClick={() => setOpenLight(name)}>{name}</Button>)}
            </Stack>
            <div className="turntable-sliders">
              {lightSliders.map(([key, label, min, max, step, unit]) => <div key={key}>
                <span id={`light-${key}`}>{label} · {currentLight[key]}{unit}</span>
                <Slider aria-labelledby={`light-${key}`} aria-label={`${openLight} ${label}`} size="small" min={min} max={max} step={step} disabled={locked}
                  value={currentLight[key]} onChange={(_, value) => updateLight(key, value as number)} />
              </div>)}
            </div>
            <label className="turntable-inline">{openLight} RGB tint <input type="color" value={currentLight.tint} onChange={(e) => updateLight("tint", e.target.value)} /></label>
          </fieldset>
        </section>
      </div>
      <section className="panel">
        <div className="section-head"><div><span className="eyebrow">PROMO VIDEO</span><h2>Export &amp; attach</h2></div>
          <Chip size="small" label={user.plan === "beta" ? "1 beta credit" : "1 generation"} /></div>
        <fieldset className="turntable-controls" disabled={locked}>
          <TextField label="Product title overlay" value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />
          <TextField label="Call to action overlay" value={cta} onChange={(e) => setCta(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField select label="Duration" value={duration} onChange={(e) => setDuration(Number(e.target.value))} disabled={locked}>
            {[3, 5, 8].map((seconds) => <MenuItem key={seconds} value={seconds}>{seconds} seconds</MenuItem>)}
          </TextField>
          <TextField select label="Soundtrack" value={music} onChange={(e) => setMusic(e.target.value as MusicChoice)} disabled={locked}>
            <MenuItem value="">No music</MenuItem>
            {choices<keyof typeof studioMusic>(studioMusic).map((track) => <MenuItem key={track} value={track}>{studioMusic[track].name}</MenuItem>)}
            <MenuItem value="upload">Upload your own</MenuItem>
          </TextField>
          {music === "upload" && <Stack alignItems="start" gap={.5}>
            <Button type="button" disabled={locked} startIcon={<FileUploadOutlined />} onClick={() => musicInput.current?.click()}>
              Choose audio file
            </Button>
            <input ref={musicInput} hidden disabled={locked} type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg" aria-label="Upload soundtrack" onChange={(e) => {
              uploadSoundtrack(e.target.files?.[0]); e.target.value = "";
            }} />
            <small>{musicUpload?.name || "Up to 20 MB. Only use music you have permission to share."}</small>
          </Stack>}
          {musicUrl && <audio className="turntable-soundtrack" ref={soundtrackPreview} controls src={musicUrl} preload="none" aria-label="Preview soundtrack" />}
          <div className="form-note">Built-in tracks are free for any use (<a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noreferrer">CC0</a>). Music starts at the beginning and loops if shorter than the video.</div>
          <TextField select label="Attach to campaign (optional)" value={selectedCampaignId} onChange={(e) => setCampaign(e.target.value)} disabled={locked}>
            <MenuItem value="">No campaign</MenuItem>{campaigns.map(({ id, title }) => <MenuItem key={id} value={id}>{title}</MenuItem>)}
          </TextField>
          <div className="form-note">Keep this tab visible during capture. Saving uses your generation allowance and creates an unlisted link that anyone with the link can open.</div>
          {exhausted && <Alert severity="warning">You have no studio exports left in your current generation allowance.</Alert>}
          <Button variant="contained" disabled={locked || exhausted || (music === "upload" && !musicUrl)} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <VideoCameraBackOutlined />} onClick={exportVideo}>
            {busy === "recording" ? "Recording…" : busy === "saving" ? "Saving video…" : "Record & Export Video"}
          </Button>
        </fieldset>
        {preview && <div className="turntable-video"><video aria-label="Recorded promo video" src={preview.url} controls playsInline /><Button href={preview.url} download={`studio-turntable.${preview.extension}`}>Download video</Button></div>}
      </section>
      <section className="panel">
        <div className="section-head"><h2>Saved Studio Assets</h2></div>
        {!assets ? <span>Saved videos will appear here.</span> : assets.length === 0 ? <p>No videos saved yet.</p> : <ul className="turntable-assets">
          {assets.map((asset) => <li key={asset.id}>
            <div><strong>{asset.title}</strong><small>{asset.aspect_ratio} · {lightingNames[asset.lighting_preset]}{asset.campaign_id ? ` · ${campaigns.find(({ id }) => id === asset.campaign_id)?.title ?? "Attached to campaign"}` : ""}</small></div>
            <Stack direction="row" gap={.5} flexWrap="wrap"><Button size="small" href={asset.shareUrl}>View</Button>
              <Button size="small" onClick={() => navigator.clipboard.writeText(asset.shareUrl).then(() => setNotice("Share link copied.")).catch(() => setError("Could not copy the link. Open View and copy the address."))}>Copy share link</Button>
              <Button size="small" color="error" disabled={Boolean(deleting)} onClick={() => remove(asset.id)}>Delete</Button></Stack>
          </li>)}
        </ul>}
      </section>
    </div>
  </>;
}

function generatedName(image: string) {
  return (image.replace(/\.[^.]+$/, "") || "product") + ".glb";
}
