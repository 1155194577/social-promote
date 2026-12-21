import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Chip, MenuItem, Slider, Stack, TextField, ToggleButton, ToggleButtonGroup } from "@mui/material";
import DownloadOutlined from "@mui/icons-material/DownloadOutlined";
import MicNoneOutlined from "@mui/icons-material/MicNoneOutlined";
import MovieCreationOutlined from "@mui/icons-material/MovieCreationOutlined";
import { strToU8, zipSync } from "fflate";
import { copyLimit, parseVideoUrl, sceneLabels, sceneSeconds, titleLimit, videoPresets, videoThemes, videoUrlLimit, type VideoPreset, type VideoProject, type VideoScene, type VideoTheme } from "../shared/video";
import { api, message, type Profile } from "./api";
import { useLanguage } from "./i18n";
import { Heading } from "./pages";
import { VideoAgent } from "./video-agent";
import { composition, renderCommand } from "./video-composition";
import { VideoProcessing } from "./video-processing";
import { RecordVideoButton } from "./video-recorder";
import { VideoVoiceover } from "./video-voiceover";

function downloadProject(project: VideoProject) {
  const archive = zipSync({
    "index.html": strToU8(composition(project)),
    "hyperframes.json": strToU8(JSON.stringify({ $schema: "https://hyperframes.heygen.com/schema/hyperframes.json" }, null, 2)),
    "README.txt": strToU8(`Social Promote · HyperFrames project

Unzip the project and open a terminal in the extracted folder.
With Node.js 22.19+ and FFmpeg installed, run:

  ${renderCommand}

Edit index.html to customize the project, or use npx hyperframes preview to open it in HyperFrames.
`),
  });
  const url = URL.createObjectURL(new Blob([new Uint8Array(archive)], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "hyperframes-promo.zip";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function VideoPreview({ project, scene }: { project: VideoProject; scene: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const time = useRef(scene * sceneSeconds);
  const [position, setPosition] = useState(time.current);
  const [playing, setPlaying] = useState(false);
  const source = useMemo(() => composition(project, true), [project]);
  const duration = project.scenes.length * sceneSeconds;
  const { width, height } = videoPresets[project.preset];

  function sendTime(value: number) {
    frame.current?.contentWindow?.postMessage({ type: "promo-seek", time: value }, "*");
  }

  function seek(value: number) {
    time.current = value;
    setPosition(value);
    sendTime(value);
  }

  useEffect(() => {
    setPlaying(false);
    seek(scene * sceneSeconds);
  }, [scene]);

  useEffect(() => {
    if (!playing) return;
    let handle: number;
    const started = performance.now() - time.current * 1000;
    function tick(now: number) {
      const next = Math.min(duration, (now - started) / 1000);
      seek(next);
      if (next < duration) handle = requestAnimationFrame(tick);
      else setPlaying(false);
    }
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, duration]);

  return <>
    <div className="video-preview">
      <iframe ref={frame} title="HyperFrames preview" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" srcDoc={source}
        onLoad={() => sendTime(time.current)}
        style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, ${440 * width / height}px)` }} />
    </div>
    <Stack direction="row" spacing={2} alignItems="center" sx={{ my: 1 }}>
      <Button variant="outlined" onClick={() => {
        if (!playing && time.current >= duration) seek(0);
        setPlaying(!playing);
      }}>{playing ? "Pause" : "Play"}</Button>
      <Slider aria-label="Preview position" min={0} max={duration} step={.1} value={position}
        sx={playing ? { "& .MuiSlider-thumb": { transitionProperty: "box-shadow" }, "& .MuiSlider-track": { transition: "none" } } : undefined}
        onChange={(_, value) => { setPlaying(false); seek(value); }} />
      <span className="video-time">{position.toFixed(1)} / {duration}s</span>
    </Stack>
  </>;
}

export function VideoStudio({ user, refresh }: { user: Profile; refresh: () => Promise<void> }) {
  const { t } = useLanguage();
  const [preset, setPreset] = useState<VideoPreset>("9:16");
  const [project, setProject] = useState<VideoProject>();
  const [link, setLink] = useState("");
  const [scene, setScene] = useState(0);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [error, setError] = useState("");
  const linkTooLong = link.trim().length > videoUrlLimit;
  const invalidLink = Boolean(link.trim() && !project?.scenes.at(-1)?.href);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await api<{ project: VideoProject }>("/videos", "POST", { ...Object.fromEntries(new FormData(event.currentTarget)), preset });
      setProject(result.project);
      setLink(result.project.scenes.at(-1)?.href ?? "");
      setScene(0);
      setRevision((n) => n + 1);
      await refresh();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  function editScene(update: Partial<VideoScene>) {
    setProject((current) => current && {
      ...current, scenes: current.scenes.map((item, index) => index === scene ? { ...item, ...update } : item),
    });
  }

  return <>
    <Heading label={t("video.label")} title={t("nav.video")} actions={<>
      <RecordVideoButton />
      <Button variant="contained" startIcon={<MicNoneOutlined />} aria-expanded={voiceOpen}
        aria-controls="video-voiceover" onClick={() => setVoiceOpen((open) => !open)}>Add Voice</Button>
    </>}>{t("video.description")}</Heading>
    <div hidden={!voiceOpen}><VideoVoiceover project={project} /></div>
    {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}
    <div className="layout-2 studio">
      <div className="rail">
        <form className="panel" onSubmit={generate}>
          <div className="section-head"><h2>New promo video</h2><Chip size="small" label={user.plan === "beta" ? "1 beta credit" : "1 generation"} /></div>
          <Stack spacing={2}>
            <TextField name="url" label="Product URL" placeholder="https://example.com/product" slotProps={{ htmlInput: { maxLength: videoUrlLimit } }} />
            <TextField name="name" label="Product name (optional)" slotProps={{ htmlInput: { maxLength: titleLimit } }} />
            <TextField name="pitch" label="Product pitch" multiline minRows={2} helperText="Enter a URL, a pitch, or both." slotProps={{ htmlInput: { maxLength: copyLimit } }} />
            <TextField label="Aspect ratio" select value={preset} onChange={(event) => setPreset(event.target.value as VideoPreset)}>
              {Object.entries(videoPresets).map(([key, option]) => <MenuItem key={key} value={key}>{option.label}</MenuItem>)}
            </TextField>
            <Button variant="contained" type="submit" disabled={busy} startIcon={<MovieCreationOutlined />}>{busy ? "Generating…" : "Generate video"}</Button>
          </Stack>
        </form>
        {project && <section className="panel" aria-labelledby="video-edit-heading">
          <div className="section-head"><h2 id="video-edit-heading">Edit scenes</h2></div>
          <Stack spacing={2}>
            <TextField label="Theme" select value={project.theme} onChange={(event) => {
              const theme = event.target.value as VideoTheme;
              setProject((current) => current && { ...current, theme });
            }}>{Object.entries(videoThemes).map(([key, option]) => <MenuItem key={key} value={key}>{option.label}</MenuItem>)}</TextField>
            <ToggleButtonGroup size="small" exclusive value={scene} onChange={(_, value) => { if (value !== null) setScene(value); }} aria-label="Scene">
              {sceneLabels.map((label, index) => <ToggleButton key={label} value={index}>{label}</ToggleButton>)}
            </ToggleButtonGroup>
            <TextField label="Scene title" value={project.scenes[scene].title} onChange={(event) => editScene({ title: event.target.value })}
              slotProps={{ htmlInput: { maxLength: titleLimit } }} />
            <TextField label="Scene copy" multiline minRows={2} value={project.scenes[scene].copy} onChange={(event) => editScene({ copy: event.target.value })}
              slotProps={{ htmlInput: { maxLength: copyLimit } }} />
            {scene === project.scenes.length - 1 && <TextField label="Link" type="url" value={link} error={invalidLink}
              helperText={linkTooLong ? `Use a link of at most ${videoUrlLimit.toLocaleString("en-US")} characters.` :
                invalidLink ? "Enter a public HTTPS URL." : "Optional. Leave blank to remove the link."}
              onChange={(event) => {
                const value = event.target.value;
                setLink(value);
                editScene({ href: parseVideoUrl(value)?.href });
              }} />}
          </Stack>
        </section>}
      </div>
      <section className="panel" aria-labelledby="video-preview-heading">
        <div className="section-head"><h2 id="video-preview-heading">Live preview</h2>{project && <Chip size="small" label={project.preset} />}</div>
        {project ? <>
          <VideoPreview key={revision} project={project} scene={scene} />
          <Button variant="contained" disabled={invalidLink} startIcon={<DownloadOutlined />} onClick={() => downloadProject(project)}>Download HyperFrames project</Button>
          <p>For MP4, unzip the project and run this command with Node.js and FFmpeg installed:</p>
          <code className="wrap-any">{renderCommand}</code>
        </> : <p>Your video will appear here after generation.</p>}
      </section>
    </div>
    <VideoProcessing />
    <VideoAgent />
  </>;
}
