import { useEffect, useState } from "react";
import { Alert, Button, Chip, Stack, TextField, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { timelineDuration, type VideoAgentEditPlan, type VideoAgentPlanMode, type VideoAgentUnderstandPlan, type VideoShot, type VideoTimeline } from "../shared/video";
import { api, message } from "./api";

type Backend = { configured: boolean; healthy: boolean };
type Plan = VideoAgentEditPlan | VideoAgentUnderstandPlan;
type Shots = { duration: number; total: number; scenes: VideoShot[] };
type Action = "scenes" | "plan" | "timeline";

const presets = {
  edit: ["Make a 15-second teaser from the opening.", "Keep the first two shots and add a closing call to action."],
  understand: ["Summarize the main points.", "What are the key moments to highlight in a promo?"],
};
const emptyTimeline: VideoTimeline = { clips: [], captions: [] };
const seconds = (value: number) => `${Number(value.toFixed(2))} s`;

function useObjectUrl(value: Blob | undefined) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = value ? URL.createObjectURL(value) : "";
    setUrl(next);
    return () => { if (next) URL.revokeObjectURL(next); };
  }, [value]);
  return url;
}

async function upload(action: "scenes" | "timeline", file: File, timeline?: VideoTimeline) {
  const body = new FormData();
  body.set("file", file);
  if (timeline) body.set("timeline", JSON.stringify(timeline));
  const response = await fetch(`/api/videos/${action}`, { method: "POST", body });
  if (!response.ok) {
    const detail = await response.json<{ error?: unknown }>().catch(() => null);
    throw new Error(typeof detail?.error === "string" ? detail.error : "Video processing failed. Try again.");
  }
  return response;
}

function NumberField({ label, value, min = 0, max, disabled, change }: {
  label: string; value: number; min?: number; max?: number; disabled: boolean; change: (value: number) => void;
}) {
  return <TextField label={label} type="number" size="small" fullWidth disabled={disabled}
    value={Number.isFinite(value) ? value : ""} onChange={(event) => change((event.target as HTMLInputElement).valueAsNumber)}
    slotProps={{ htmlInput: { min, max, step: "any" } }} />;
}

function TimelineEditor({ timeline, sourceDuration, disabled, update }: {
  timeline: VideoTimeline; sourceDuration: number; disabled: boolean; update: (value: VideoTimeline) => void;
}) {
  const { clips, captions } = timeline;
  const duration = timelineDuration(timeline);
  const canCaption = Number.isFinite(duration) && duration > 0;

  function changeClip(index: number, key: "start" | "end" | "speed" | "volume", value: number) {
    update({ ...timeline, clips: clips.map((item, i) => i === index ? { ...item, [key]: value } : item) });
  }

  function changeCaption(index: number, key: "start" | "end" | "text", value: number | string) {
    update({ ...timeline, captions: captions.map((item, i) => i === index ? { ...item, [key]: value } : item) });
  }

  return <Stack spacing={2}>
    <h3>Non-destructive timeline</h3>
    <p>Clips play from top to bottom. Clip times refer to the source; caption times refer to the edited output.</p>
    {!clips.length && <p>Add a detected shot, a source clip, or an edit plan to start.</p>}
    {clips.map((clip, index) => <Stack key={index} spacing={1} role="group" aria-label={`Clip ${index + 1}`}>
      <strong>Clip {index + 1}</strong>
      <Stack direction={{ xs: "column", sm: "row" }} gap={1}>
        <NumberField label="Start (s)" value={clip.start} max={sourceDuration} disabled={disabled} change={(value) => changeClip(index, "start", value)} />
        <NumberField label="End (s)" value={clip.end} max={sourceDuration} disabled={disabled} change={(value) => changeClip(index, "end", value)} />
        <NumberField label="Speed" min={0.5} max={2} value={clip.speed ?? 1} disabled={disabled} change={(value) => changeClip(index, "speed", value)} />
        <NumberField label="Volume" max={2} value={clip.volume ?? 1} disabled={disabled} change={(value) => changeClip(index, "volume", value)} />
      </Stack>
      <Stack direction="row" gap={1}>
        <Button size="small" aria-label={`Move clip ${index + 1} up`} disabled={disabled || index === 0} onClick={() => {
          const ordered = [...clips];
          [ordered[index - 1], ordered[index]] = [ordered[index], ordered[index - 1]];
          update({ ...timeline, clips: ordered });
        }}>Move up</Button>
        <Button size="small" color="error" disabled={disabled} onClick={() =>
          update({ ...timeline, clips: clips.filter((_, i) => index !== i) })}>Remove clip</Button>
      </Stack>
    </Stack>)}
    <Button sx={{ alignSelf: "flex-start" }} variant="outlined" disabled={disabled || !sourceDuration || clips.length >= 32}
      onClick={() => update({ ...timeline, clips: [...clips, { start: 0, end: sourceDuration }] })}>Add source clip</Button>
    {captions.map((caption, index) => <Stack key={index} spacing={1} role="group" aria-label={`Caption ${index + 1}`}>
      <TextField label={`Caption ${index + 1}`} size="small" value={caption.text} disabled={disabled}
        onChange={(event) => changeCaption(index, "text", event.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
      <Stack direction={{ xs: "column", sm: "row" }} gap={1}>
        <NumberField label="Caption start (s)" value={caption.start} max={canCaption ? duration : undefined}
          disabled={disabled} change={(value) => changeCaption(index, "start", value)} />
        <NumberField label="Caption end (s)" value={caption.end} max={canCaption ? duration : undefined}
          disabled={disabled} change={(value) => changeCaption(index, "end", value)} />
        <Button color="error" disabled={disabled} onClick={() =>
          update({ ...timeline, captions: captions.filter((_, i) => index !== i) })}>Remove caption</Button>
      </Stack>
    </Stack>)}
    <Button sx={{ alignSelf: "flex-start" }} variant="outlined" disabled={disabled || !canCaption || captions.length >= 50}
      onClick={() => update({ ...timeline, captions: [...captions, { text: "", start: 0, end: Math.min(3, duration) }] })}>Add caption</Button>
    <p>Total output duration: {Number.isFinite(duration) && duration >= 0 ? seconds(duration) : "Check clip timings"}</p>
  </Stack>;
}

function validateTimeline(timeline: VideoTimeline, sourceDuration: number) {
  for (const [i, { start, end, speed = 1, volume = 1 }] of timeline.clips.entries()) {
    if (!(0 <= start && start < end && end <= sourceDuration && 0.5 <= speed && speed <= 2 && 0 <= volume && volume <= 2)) {
      throw new Error(`Check the source times, speed, and volume for clip ${i + 1}.`);
    }
  }
  const duration = timelineDuration(timeline);
  for (const [i, { start, end, text }] of timeline.captions.entries()) {
    if (!text.trim() || !(0 <= start && start < end && end <= duration)) {
      throw new Error(`Check the text and output times for caption ${i + 1}.`);
    }
  }
}

export function VideoAgent() {
  const [backend, setBackend] = useState<Backend>();
  const [file, setFile] = useState<File>();
  const [mediaDuration, setMediaDuration] = useState(0);
  const [shots, setShots] = useState<Shots>();
  const [mode, setMode] = useState<VideoAgentPlanMode>("edit");
  const [prompt, setPrompt] = useState("");
  const [transcript, setTranscript] = useState("");
  const [plan, setPlan] = useState<Plan>();
  const [timeline, setTimeline] = useState<VideoTimeline>(emptyTimeline);
  const [output, setOutput] = useState<Blob>();
  const [pending, setPending] = useState<Action>();
  const [error, setError] = useState("");
  const sourceUrl = useObjectUrl(file);
  const outputUrl = useObjectUrl(output);
  const sourceDuration = shots?.duration ?? mediaDuration;
  const processingDisabled = !file || !backend?.healthy || Boolean(pending);
  const status = !backend ? "Checking backend…" : !backend.configured ? "Backend not configured" :
    backend.healthy ? "Backend connected" : "Backend offline";

  useEffect(() => {
    let mounted = true;
    api<Backend>("/videos/backend").then((value) => {
      if (mounted) setBackend(value);
    }, () => {
      if (mounted) setBackend({ configured: true, healthy: false });
    });
    return () => { mounted = false; };
  }, []);

  function updateTimeline(value: VideoTimeline) {
    setTimeline(value);
    setOutput(undefined);
  }

  async function run(action: Action) {
    setPending(action);
    setError("");
    try {
      if (action === "plan") {
        setPlan(undefined);
        setPlan(await api<Plan>("/videos/agent/plan", "POST", {
          prompt, mode, duration: sourceDuration || undefined, scenes: shots?.scenes.slice(0, 100), transcript: transcript.trim(),
        }));
      } else if (file && action === "scenes") {
        setShots(await (await upload("scenes", file)).json<Shots>());
      } else if (file && action === "timeline") {
        validateTimeline(timeline, sourceDuration);
        setOutput(await (await upload("timeline", file, timeline)).blob());
      }
    } catch (error) {
      setError(message(error));
    } finally {
      setPending(undefined);
    }
  }

  return <section className="panel" aria-labelledby="video-agent-heading" style={{ marginTop: 16 }}>
    <div className="section-head">
      <h2 id="video-agent-heading">VideoAgent Director</h2>
      <Chip label={status} color={backend?.healthy ? "success" : backend?.configured ? "warning" : "default"} />
    </div>
    <Stack spacing={2}>
      {error && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
      <label>VideoAgent source file{" "}
        <input type="file" accept="video/*" disabled={Boolean(pending)} onChange={(event) => {
          setFile(event.target.files?.[0]);
          setMediaDuration(0);
          setShots(undefined);
          setPlan(undefined);
          if (file) setTranscript("");
          updateTimeline(emptyTimeline);
          setError("");
        }} />
      </label>
      {sourceUrl && <video key={sourceUrl} src={sourceUrl} preload="metadata" hidden onLoadedMetadata={(event) => {
        const duration = event.currentTarget.duration;
        setMediaDuration(Number.isFinite(duration) && duration > 0 ? duration : 0);
      }} />}
      <Button sx={{ alignSelf: "flex-start" }} variant="outlined" disabled={processingDisabled} onClick={() => void run("scenes")}>
        {pending === "scenes" ? "Detecting shots…" : "Detect Shots (scdet)"}
      </Button>
      {shots && <Stack spacing={1}>
        <p>{shots.total} {shots.total === 1 ? "shot" : "shots"} · {seconds(shots.duration)}. Select a shot to add it to the timeline.</p>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          {shots.scenes.map((shot) => <Chip key={shot.number}
            label={`Shot ${shot.number}: ${seconds(shot.start)} – ${seconds(shot.end)}`}
            disabled={Boolean(pending) || timeline.clips.length >= 32} onClick={() => {
              updateTimeline({ ...timeline, clips: [...timeline.clips, { start: shot.start, end: shot.end }] });
              setMode("edit");
            }} />)}
        </Stack>
      </Stack>}
      <ToggleButtonGroup value={mode} exclusive size="small" aria-label="VideoAgent mode" disabled={Boolean(pending)}
        onChange={(_, next: VideoAgentPlanMode | null) => { if (next) setMode(next); }}>
        <ToggleButton value="edit">Plan Edit</ToggleButton>
        <ToggleButton value="understand">Understand &amp; Q&amp;A</ToggleButton>
      </ToggleButtonGroup>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        {presets[mode].map((preset) => <Chip key={preset} size="small" label={preset}
          disabled={Boolean(pending)} onClick={() => setPrompt(preset)} />)}
      </Stack>
      <TextField label="Director prompt" value={prompt} multiline minRows={2} onChange={(event) => setPrompt(event.target.value)}
        disabled={Boolean(pending)} slotProps={{ htmlInput: { maxLength: 2000 } }} />
      <TextField label="Transcript (optional)" value={transcript} multiline minRows={2}
        helperText="The director uses transcript text and detected shot timings. It does not see frames or hear audio."
        onChange={(event) => setTranscript(event.target.value)} disabled={Boolean(pending)}
        slotProps={{ htmlInput: { maxLength: 8000 } }} />
      <Button sx={{ alignSelf: "flex-start" }} variant="contained" disabled={Boolean(pending) || !prompt.trim()}
        onClick={() => void run("plan")}>
        {pending === "plan" ? "Asking the director…" : mode === "edit" ? "Generate edit plan" : "Ask about the video"}
      </Button>
      {plan?.mode === mode && <Stack spacing={1} aria-live="polite">
        <h3>{mode === "edit" ? "Edit plan" : "Video understanding"}</h3>
        <p>{plan.summary}</p>
        {([["Explicit intents", plan.explicitIntents], ["Implicit intents", plan.implicitIntents]] as const)
          .map(([label, values]) => values.length > 0 && <div key={label}><strong>{label}</strong>
            <ul>{values.map((item, index) => <li key={index}>{item}</li>)}</ul></div>)}
        {plan.mode === "understand" ? <>
          <h4>Answer</h4><p>{plan.answer}</p>
          <h4>Highlights</h4>
          {plan.highlights.length ? <ul>{plan.highlights.map((item, i) =>
            <li key={i}>{seconds(item.start)} – {seconds(item.end)}: {item.text}</li>)}</ul> : <p>No timed highlights were available.</p>}
        </> : plan.timeline.clips.length ? <Button sx={{ alignSelf: "flex-start" }} variant="outlined" disabled={Boolean(pending)}
          onClick={() => updateTimeline(plan.timeline)}>Apply plan to timeline</Button>
          : <p>No clips were proposed. Add a source video for timed edits.</p>}
      </Stack>}
      {mode === "edit" && <>
        <TimelineEditor timeline={timeline} sourceDuration={sourceDuration} disabled={Boolean(pending)} update={updateTimeline} />
        <Button sx={{ alignSelf: "flex-start" }} variant="contained" disabled={processingDisabled || !timeline.clips.length}
          onClick={() => void run("timeline")}>{pending === "timeline" ? "Rendering timeline…" : "Export Timeline MP4"}</Button>
        {output && outputUrl && <Stack spacing={1} alignItems="flex-start">
          <h3>Timeline export</h3>
          <video src={outputUrl} controls playsInline aria-label="Timeline export preview" style={{ maxWidth: "100%", maxHeight: 520 }} />
          <Button href={outputUrl} download="timeline.mp4">Download Timeline MP4</Button>
        </Stack>}
      </>}
    </Stack>
  </section>;
}
