import { useEffect, useState } from "react";
import { Alert, Button, Checkbox, Chip, FormControlLabel, Stack, TextField } from "@mui/material";
import { api, message } from "./api";

const tools = [
  ["ffmpeg", "FFmpeg"], ["ffprobe", "ffprobe"], ["faster_whisper", "faster-whisper"], ["auto_editor", "auto-editor"],
] as const;
const options = [
  ["removeSilence", "Remove silence (auto-editor)"],
  ["reframe916", "Reframe to 9:16 vertical"],
  ["burnCaptions", "Burn captions"],
] as const;

type Backend = { configured: boolean; healthy: boolean; tools?: Partial<Record<(typeof tools)[number][0], boolean>> | null };
type Probe = {
  valid: boolean; width: number; height: number; duration: number; fps: number;
  videoCodec: string | null; audioCodec: string | null; hasVideo: boolean; hasAudio: boolean;
};
type Captions = { text: string; srt: string; vtt: string };
type Export = { blob: Blob; probe: Probe | null };
type Action = "probe" | "captions" | "process";

function ProbeDetails({ value }: { value: Probe }) {
  if (!value.valid) return <Alert severity="warning">No readable video or audio stream was found.</Alert>;
  return <Stack direction="row" flexWrap="wrap" gap={1}>
    <Chip label={value.width && value.height ? `Resolution: ${value.width} × ${value.height}` : "Resolution unavailable"} />
    <Chip label={`Duration: ${Number(value.duration.toFixed(2))} s`} />
    <Chip label={value.fps ? `${Number(value.fps.toFixed(2))} fps` : "Frame rate unavailable"} />
    <Chip label={value.hasVideo ? `Video: ${value.videoCodec ?? "present"}` : "No video stream"} />
    <Chip label={value.hasAudio ? `Audio: ${value.audioCodec ?? "present"}` : "No audio stream"} />
  </Stack>;
}

function downloadCaptions(content: string, format: "srt" | "vtt") {
  const url = URL.createObjectURL(new Blob([content], { type: format === "vtt" ? "text/vtt" : "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `captions.${format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ProcessedVideo({ output }: { output: Export }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const nextUrl = URL.createObjectURL(output.blob);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [output.blob]);
  return <Stack spacing={1} alignItems="flex-start">
    <h3>Processed video</h3>
    {url && <>
      <video src={url} controls playsInline aria-label="Processed video preview" style={{ maxWidth: "100%", maxHeight: 520 }} />
      <Button href={url} download="processed.mp4">Download MP4</Button>
    </>}
    {output.probe && <ProbeDetails value={output.probe} />}
  </Stack>;
}

export function VideoProcessing() {
  const [backend, setBackend] = useState<Backend>();
  const [file, setFile] = useState<File>();
  const [flags, setFlags] = useState({ removeSilence: false, reframe916: false, burnCaptions: false });
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [pending, setPending] = useState<Action>();
  const [error, setError] = useState("");
  const [probe, setProbe] = useState<Probe>();
  const [captions, setCaptions] = useState<Captions>();
  const [output, setOutput] = useState<Export>();
  const disabled = !file || !backend?.healthy || Boolean(pending);
  const status = !backend ? "Checking backend…" : !backend.configured ? "Backend not configured" :
    backend.healthy ? "Backend connected" : "Backend offline";

  useEffect(() => {
    let mounted = true;
    api<Backend>("/videos/backend").then((result) => {
      if (mounted) setBackend(result);
    }, () => {
      if (mounted) setBackend({ configured: true, healthy: false });
    });
    return () => { mounted = false; };
  }, []);

  async function run(action: Action) {
    if (disabled || !file) return;
    setPending(action);
    setError("");
    if (action === "probe") setProbe(undefined);
    if (action === "captions") setCaptions(undefined);
    if (action === "process") setOutput(undefined);
    try {
      const form = new FormData();
      form.set("file", file);
      if (action === "process") {
        for (const [key] of options) form.set(key, String(flags[key]));
        if (start !== "") form.set("startSec", start);
        if (end !== "") form.set("endSec", end);
      }
      const response = await fetch(`/api/videos/${action}`, { method: "POST", body: form });
      if (!response.ok) {
        const detail = await response.json<{ error?: unknown }>().catch(() => null);
        throw new Error(typeof detail?.error === "string" ? detail.error : "Video processing failed. Try again.");
      }
      if (action === "probe") setProbe(await response.json());
      if (action === "captions") setCaptions(await response.json());
      if (action === "process") {
        const header = response.headers.get("X-Video-Probe");
        setOutput({ blob: await response.blob(), probe: header ? JSON.parse(header) : null });
      }
    } catch (error) {
      setError(message(error));
    } finally {
      setPending(undefined);
    }
  }

  return <section className="panel" aria-labelledby="video-processing-heading" style={{ marginTop: 16 }}>
    <div className="section-head">
      <h2 id="video-processing-heading">Video Processing</h2>
      <Chip label={status} color={backend?.healthy ? "success" : backend?.configured ? "warning" : "default"} />
    </div>
    <Stack spacing={2}>
      {backend?.healthy && <Stack direction="row" gap={1} flexWrap="wrap">
        {tools.filter(([key]) => backend.tools?.[key]).map(([key, name]) => <Chip key={key} size="small" label={name} />)}
      </Stack>}
      {error && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
      <label>Video file{" "}
        <input type="file" accept="video/*" disabled={Boolean(pending)} onChange={(event) => {
          setFile(event.target.files?.[0]);
          setProbe(undefined);
          setCaptions(undefined);
          setOutput(undefined);
          setError("");
        }} />
      </label>
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button variant="outlined" disabled={disabled} onClick={() => void run("probe")}>
          {pending === "probe" ? "Verifying…" : "Verify (ffprobe)"}
        </Button>
        <Button variant="outlined" disabled={disabled} onClick={() => void run("captions")}>
          {pending === "captions" ? "Generating captions…" : "Generate Captions (faster-whisper)"}
        </Button>
      </Stack>
      {probe && <ProbeDetails value={probe} />}
      {captions && <Stack spacing={1}>
        <h3>Transcript</h3>
        <p>{captions.text || "No speech was detected."}</p>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button onClick={() => downloadCaptions(captions.srt, "srt")}>Download .srt</Button>
          <Button onClick={() => downloadCaptions(captions.vtt, "vtt")}>Download .vtt</Button>
        </Stack>
      </Stack>}
      <h3>Process Video</h3>
      <Stack direction="row" flexWrap="wrap">
        {options.map(([key, label]) => <FormControlLabel key={key} label={label}
          control={<Checkbox checked={flags[key]} onChange={(event) => setFlags({ ...flags, [key]: event.target.checked })} />}
          disabled={Boolean(pending)} />)}
      </Stack>
      <Stack direction={{ xs: "column", sm: "row" }} gap={1}>
        <TextField label="Start (s)" type="number" size="small" value={start} onChange={(event) => setStart(event.target.value)}
          slotProps={{ htmlInput: { min: 0, step: "any" } }} disabled={Boolean(pending)} />
        <TextField label="End (s)" type="number" size="small" value={end} onChange={(event) => setEnd(event.target.value)}
          slotProps={{ htmlInput: { min: 0, step: "any" } }} disabled={Boolean(pending)} />
      </Stack>
      <Button sx={{ alignSelf: "flex-start" }} variant="contained" disabled={disabled} onClick={() => void run("process")}>
        {pending === "process" ? "Processing…" : "Process & Export MP4"}
      </Button>
      {output && <ProcessedVideo output={output} />}
    </Stack>
  </section>;
}
