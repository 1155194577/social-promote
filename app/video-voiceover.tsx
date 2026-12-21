import { useEffect, useRef, useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup } from "@mui/material";
import DownloadOutlined from "@mui/icons-material/DownloadOutlined";
import MicNoneOutlined from "@mui/icons-material/MicNoneOutlined";
import { copyLimit, titleLimit, type VideoProject } from "../shared/video";
import { api, message } from "./api";

const languages = { en: "English", zh: "Chinese", es: "Spanish", fr: "French", jp: "Japanese", kr: "Korean" };
const formats = [["audio/webm;codecs=opus", "webm"], ["audio/mp4", "m4a"], ["audio/ogg;codecs=opus", "ogg"]] as const;
const textLimit = 2000;
type Mode = "record" | "ai";
type Recording = "requesting" | "recording" | "stopping";
type Captions = { text: string; srt: string; vtt: string };
type Voice = { voice_id: string; name: string };

function AudioPreview({ blob, name }: { blob: Blob; name: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const nextUrl = URL.createObjectURL(blob);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [blob]);

  return url && <Stack spacing={1} alignItems="flex-start">
    <audio src={url} controls style={{ maxWidth: "100%" }} />
    <Button href={url} download={name} startIcon={<DownloadOutlined />}>Download .{name.split(".").at(-1)}</Button>
  </Stack>;
}

function downloadCaption(content: string, format: "srt" | "vtt") {
  const url = URL.createObjectURL(new Blob([content], { type: format === "vtt" ? "text/vtt" : "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `voiceover.${format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function requestVoice(action: "captions" | "tts", body: FormData | { text: string; lang: string; voice_id?: string }) {
  const response = await fetch(`/api/videos/${action}`, {
    method: "POST",
    ...(body instanceof FormData ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const detail = await response.json<{ error?: unknown }>().catch(() => null);
    throw new Error(typeof detail?.error === "string" ? detail.error : "Voiceover request failed. Try again.");
  }
  return response;
}

export function VideoVoiceover({ project }: { project?: VideoProject }) {
  const [mode, setMode] = useState<Mode>("record");
  const [recording, setRecording] = useState<Recording>();
  const [startedAt, setStartedAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [file, setFile] = useState<File>();
  const [captions, setCaptions] = useState<Captions>();
  const [transcript, setTranscript] = useState("");
  const [topic, setTopic] = useState<string>();
  const [lang, setLang] = useState<keyof typeof languages>("en");
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voiceId, setVoiceId] = useState("");
  const [script, setScript] = useState("");
  const [voice, setVoice] = useState<Blob>();
  const [pending, setPending] = useState<"captions" | "script" | "tts">();
  const [error, setError] = useState("");
  const recorder = useRef<MediaRecorder>(null);
  const mounted = useRef(false);
  const productName = project?.scenes[0]?.title.trim().slice(0, titleLimit) ?? "";
  const pitch = project?.scenes[1]?.copy.trim().slice(0, copyLimit) ?? "";
  const prompt = topic ?? [productName, pitch].filter(Boolean).join(": ");
  const busy = Boolean(recording || pending);
  const timer = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const active = recorder.current;
      recorder.current = null;
      active?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (recording !== "recording") return;
    const interval = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 250);
    return () => window.clearInterval(interval);
  }, [recording, startedAt]);

  useEffect(() => {
    if (mode !== "ai") return;
    let active = true;
    void api<{ voices: Voice[] }>("/videos/voices").then(({ voices }) => {
      if (!active) return;
      setVoices(voices);
      setVoiceId((current) => voices.some(({ voice_id }) => voice_id === current) ? current : "");
    }).catch(() => {
      if (active) {
        setVoices([]);
        setVoiceId("");
      }
    });
    return () => { active = false; };
  }, [mode]);

  function selectFile(next?: File) {
    setFile(next);
    setCaptions(undefined);
    setTranscript("");
    setError("");
  }

  async function startRecording() {
    setError("");
    const format = typeof MediaRecorder !== "undefined" && formats.find(([mime]) => MediaRecorder.isTypeSupported(mime));
    if (!navigator.mediaDevices?.getUserMedia || !format) {
      setError("Microphone recording is not supported here. Upload an audio file instead.");
      return;
    }
    setRecording("requesting");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const [mime, extension] = format;
      const active = new MediaRecorder(stream, { mimeType: mime });
      recorder.current = active;
      const chunks: Blob[] = [];
      active.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      active.onerror = () => {
        if (recorder.current !== active) return;
        recorder.current = null;
        active.stream.getTracks().forEach((track) => track.stop());
        setRecording(undefined);
        setError("The recording failed. Try again or upload an audio file.");
      };
      active.onstop = () => {
        active.stream.getTracks().forEach((track) => track.stop());
        if (recorder.current !== active) return;
        recorder.current = null;
        setRecording(undefined);
        if (chunks.length) selectFile(new File(chunks, `recording.${extension}`, { type: active.mimeType || mime }));
        else setError("No audio was recorded. Try again or upload an audio file.");
      };
      active.start();
      setSeconds(0);
      setStartedAt(Date.now());
      setRecording("recording");
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      if (!mounted.current) return;
      setRecording(undefined);
      setError("Could not start the microphone. Check your permissions or upload an audio file.");
    }
  }

  function stopRecording() {
    const active = recorder.current;
    if (!active || active.state === "inactive") return;
    setRecording("stopping");
    active.stop();
  }

  async function run(action: NonNullable<typeof pending>) {
    setPending(action);
    setError("");
    try {
      if (action === "captions" && file) {
        const form = new FormData();
        form.set("file", file);
        const result = await (await requestVoice("captions", form)).json<Captions>();
        if (typeof result?.text !== "string" || typeof result.srt !== "string" || typeof result.vtt !== "string") {
          throw new Error("The video backend did not return valid captions.");
        }
        setCaptions(result);
        setTranscript(result.text);
      }
      if (action === "script") {
        const result = await api<{ script: string }>("/videos/script", "POST", { prompt: prompt.trim(), productName, pitch, language: lang });
        setScript(result.script);
        setVoice(undefined);
      }
      if (action === "tts") {
        const response = await requestVoice("tts", { text: script.trim(), lang, voice_id: voiceId || undefined });
        const audio = await response.blob();
        if (!audio.size) throw new Error("No voiceover audio was returned. Try again.");
        setVoice(audio);
      }
    } catch (error) {
      setError(message(error));
    } finally {
      setPending(undefined);
    }
  }

  return <section id="video-voiceover" className="panel" aria-labelledby="video-voiceover-heading" style={{ marginBottom: 16 }}>
    <div className="section-head"><h2 id="video-voiceover-heading">Voiceover</h2></div>
    <Stack spacing={2}>
      <ToggleButtonGroup exclusive value={mode} disabled={busy} aria-label="Voiceover mode" sx={{ alignSelf: "flex-start" }}
        onChange={(_, next: Mode | null) => { if (next) { setMode(next); setError(""); } }}>
        <ToggleButton value="record">Record &amp; ASR</ToggleButton>
        <ToggleButton value="ai">AI Script &amp; TTS</ToggleButton>
      </ToggleButtonGroup>
      {error && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
      {mode === "record" ? <>
        <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
          {recording === "recording" ?
            <Button variant="contained" onClick={stopRecording}>Stop recording</Button> :
            <Button variant="contained" disabled={busy} startIcon={<MicNoneOutlined />} onClick={() => void startRecording()}>
              {recording === "requesting" ? "Waiting for microphone…" : recording === "stopping" ? "Finishing recording…" : "Start recording"}
            </Button>}
          {recording === "recording" && <span role="timer" aria-label="Recording duration">{timer}</span>}
        </Stack>
        <label>Or upload an audio file{" "}
          <input type="file" accept="audio/*" disabled={busy} onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) selectFile(selected);
            event.target.value = "";
          }} />
        </label>
        {file && <AudioPreview blob={file} name={file.name} />}
        <Button sx={{ alignSelf: "flex-start" }} variant="outlined" disabled={busy || !file} onClick={() => void run("captions")}>
          {pending === "captions" ? "Transcribing…" : "Transcribe (ASR)"}
        </Button>
        {captions && <>
          <TextField label="Transcript" multiline minRows={3} value={transcript} onChange={(event) => setTranscript(event.target.value)}
            helperText={captions.text ? "Caption downloads use the original timed transcription." : "No speech was detected."} />
          <Stack direction="row" gap={1} flexWrap="wrap">
            <Button onClick={() => downloadCaption(captions.srt, "srt")}>Download .srt</Button>
            <Button onClick={() => downloadCaption(captions.vtt, "vtt")}>Download .vtt</Button>
          </Stack>
        </>}
      </> : <>
        <TextField label="Topic or prompt" multiline minRows={2} value={prompt} disabled={busy} onChange={(event) => setTopic(event.target.value)}
          slotProps={{ htmlInput: { maxLength: textLimit } }} />
        <TextField label="Voice language" select value={lang} disabled={busy} onChange={(event) => {
          setLang(event.target.value as keyof typeof languages);
          setVoice(undefined);
        }}>
          {Object.entries(languages).map(([code, label]) => <MenuItem key={code} value={code}>{label}</MenuItem>)}
        </TextField>
        {voices.length > 0 && <TextField label="Voice" select value={voiceId} disabled={busy} onChange={(event) => {
          setVoiceId(event.target.value);
          setVoice(undefined);
        }}>
          <MenuItem value="">Use configured default</MenuItem>
          {voices.map(({ voice_id, name }) => <MenuItem key={voice_id} value={voice_id}>{name}</MenuItem>)}
        </TextField>}
        <Button sx={{ alignSelf: "flex-start" }} variant="outlined" disabled={busy || !(prompt.trim() || productName || pitch)} onClick={() => void run("script")}>
          {pending === "script" ? "Writing script…" : "Generate Script (AI)"}
        </Button>
        <TextField label="Script" multiline minRows={3} value={script} disabled={busy} onChange={(event) => {
          setScript(event.target.value);
          setVoice(undefined);
        }} slotProps={{ htmlInput: { maxLength: textLimit } }} />
        <Button sx={{ alignSelf: "flex-start" }} variant="contained" disabled={busy || !script.trim()} onClick={() => void run("tts")}>
          {pending === "tts" ? "Generating voice…" : "Generate Voice (TTS)"}
        </Button>
        {voice && <AudioPreview blob={voice} name="voiceover.mp3" />}
      </>}
    </Stack>
  </section>;
}
