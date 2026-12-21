import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, MenuItem, Stack, TextField, Typography } from "@mui/material";
import DownloadOutlined from "@mui/icons-material/DownloadOutlined";
import VideocamOutlined from "@mui/icons-material/VideocamOutlined";
import { assetSizeError } from "../shared/assets";
import { message, uploadAsset } from "./api";

type Source = "camera" | "screen";
type Capture = { stream?: MediaStream; recorder?: MediaRecorder };
type Phase = "requesting" | "recording" | "stopping";

const formats = [["video/webm", "webm"], ["video/mp4", "mp4"]] as const;
const previewStyle = { display: "block", width: "100%", maxHeight: 420, aspectRatio: "16 / 9", background: "#000" } as const;

function loadPreviewDuration(event: SyntheticEvent<HTMLVideoElement>) {
  const video = event.currentTarget;
  if (video.duration !== Infinity) return;
  // MediaRecorder WebM may only expose its duration after a seek to the end.
  function rewind() {
    if (!Number.isFinite(video.duration)) return;
    video.removeEventListener("durationchange", rewind);
    video.removeEventListener("timeupdate", rewind);
    video.currentTime = 0;
  }
  video.addEventListener("durationchange", rewind);
  video.addEventListener("timeupdate", rewind);
  video.currentTime = 1e10;
}

function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function release(capture?: Capture) {
  const recorder = capture?.recorder;
  if (recorder) {
    recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
    if (recorder.state !== "inactive") recorder.stop();
  }
  stopTracks(capture?.stream);
}

function captureError(error: unknown, source: Source) {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return source === "screen" ? "Screen sharing was canceled or blocked. Try again and choose what to share."
      : "Camera access was denied. Allow camera access in your browser and try again.";
  }
  return source === "screen" ? "Could not start a screen recording. Check screen-sharing permissions and try again."
    : "Could not start a camera recording. Check that your camera is connected and available.";
}

function RecorderDialog({ onClose }: { onClose: () => void }) {
  const devices = navigator.mediaDevices;
  const canUseCamera = typeof devices?.getUserMedia === "function";
  const canShareScreen = typeof devices?.getDisplayMedia === "function";
  const format = typeof MediaRecorder !== "undefined" && formats.find(([mime]) => MediaRecorder.isTypeSupported(mime));
  const [source, setSource] = useState<Source>(canUseCamera ? "camera" : "screen");
  const [microphone, setMicrophone] = useState(true);
  const [phase, setPhase] = useState<Phase>();
  const [liveStream, setLiveStream] = useState<MediaStream>();
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [progress, setProgress] = useState<number>();
  const [saved, setSaved] = useState(false);
  const active = useRef<Capture>(undefined);
  const livePreview = useRef<HTMLVideoElement>(null);
  const saving = progress !== undefined;
  const unsaved = phase === "recording" || phase === "stopping" || Boolean(file && !saved);
  const unsupported = !format ? "This browser does not support video recording."
    : !(source === "screen" ? canShareScreen : canUseCamera)
      ? `${source === "screen" ? "Screen" : "Camera"} recording is not available in this browser.` : "";
  const sizeError = file && assetSizeError(file.size);

  useEffect(() => () => {
    const capture = active.current;
    active.current = undefined;
    release(capture);
  }, []);

  useEffect(() => {
    if (livePreview.current) livePreview.current.srcObject = liveStream ?? null;
  }, [liveStream]);

  useEffect(() => {
    if (!file) { setUrl(""); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  function finish(capture: Capture) {
    active.current = undefined;
    release(capture);
    setLiveStream(undefined);
    setPhase(undefined);
  }

  function stopRecording() {
    const recorder = active.current?.recorder;
    if (recorder?.state === "recording") {
      setPhase("stopping");
      recorder.stop();
    }
  }

  async function startRecording() {
    if (active.current || unsupported || !format) return;
    const capture: Capture = {};
    active.current = capture;
    setPhase("requesting");
    setError(""); setWarning("");
    try {
      const stream = source === "screen" ? await devices.getDisplayMedia({ video: true })
        : await devices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (active.current !== capture) { stopTracks(stream); return; }
      capture.stream = stream;
      const video = stream.getVideoTracks()[0];
      if (!video || video.readyState !== "live") throw new Error();
      video.addEventListener("ended", () => {
        if (active.current !== capture) return;
        if (capture.recorder) stopRecording();
        else {
          finish(capture);
          setError("Video capture ended before recording started.");
        }
      }, { once: true });

      if (microphone && canUseCamera) {
        try {
          const audio = await devices.getUserMedia({ audio: true });
          if (active.current !== capture) { stopTracks(audio); return; }
          audio.getAudioTracks().forEach((track) => stream.addTrack(track));
        } catch {
          if (active.current !== capture) return;
          setWarning("Microphone unavailable. Recording without sound.");
        }
      }

      const [mimeType, extension] = format;
      const recorder = new MediaRecorder(stream, { mimeType });
      capture.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      recorder.onerror = () => {
        finish(capture);
        setError("Recording failed. Try recording again.");
      };
      recorder.onstop = () => {
        const name = `${source}-recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`;
        if (chunks.length) setFile(new File(chunks, name, { type: mimeType }));
        else setError("No video was captured. Try recording again.");
        finish(capture);
      };
      recorder.start(1000);
      setFile(undefined); setSaved(false);
      setLiveStream(stream);
      setPhase("recording");
    } catch (error) {
      if (active.current !== capture) return;
      finish(capture);
      setError(captureError(error, source));
    }
  }

  async function save() {
    if (!file || saving || saved) return;
    setError(""); setProgress(0);
    try {
      await uploadAsset(file, { onProgress: setProgress });
      setSaved(true);
    } catch (error) {
      setError(message(error));
    } finally {
      setProgress(undefined);
    }
  }

  function closeRecorder() {
    if (!unsaved || window.confirm("Discard this recording?")) onClose();
  }

  return <Dialog open onClose={() => { if (!saving && !unsaved) onClose(); }} fullWidth maxWidth="sm" aria-labelledby="video-recorder-title">
    <DialogTitle id="video-recorder-title">Record Video</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField select label="Video source" value={source} disabled={Boolean(phase) || saving}
          onChange={(event) => setSource(event.target.value as Source)}>
          <MenuItem value="camera">Camera</MenuItem>
          <MenuItem value="screen">Screen</MenuItem>
        </TextField>
        <FormControlLabel label="Include microphone audio" control={<Checkbox checked={microphone}
          onChange={(event) => setMicrophone(event.target.checked)} />} disabled={!canUseCamera || Boolean(phase) || saving} />
        {unsupported && <Alert severity="info">{unsupported} Try a supported browser on HTTPS or localhost.</Alert>}
        {warning && <Alert severity="warning">{warning}</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        {liveStream && <video ref={livePreview} autoPlay muted playsInline aria-label="Live recording preview" style={previewStyle} />}
        {!phase && file && url && <video controls playsInline src={url} onLoadedMetadata={loadPreviewDuration}
          aria-label="Recorded video preview" style={previewStyle} />}
        {phase && <Typography role="status">{phase === "requesting" ? "Waiting for browser permissions…"
          : phase === "recording" ? "Recording…" : "Finishing recording…"}</Typography>}
        <Stack direction="row" gap={1} flexWrap="wrap">
          {phase === "recording" ? <Button variant="contained" onClick={stopRecording}>Stop recording</Button>
            : <Button variant="contained" disabled={Boolean(phase || unsupported) || saving} onClick={() => void startRecording()}>
              {file ? "Record again" : "Start recording"}
            </Button>}
          {!phase && file && url && <>
            <Button href={url} download={file.name} startIcon={<DownloadOutlined />}>Download video</Button>
            <Button variant="outlined" disabled={saving || saved || Boolean(sizeError)} onClick={() => void save()}>Save to Asset Library</Button>
          </>}
        </Stack>
        {file && sizeError && <Alert severity="info">The Asset Library accepts videos up to 10 MB. Download this recording or record a shorter clip.</Alert>}
        {saving && <LinearProgress aria-label="Upload progress" variant={progress < 100 ? "determinate" : "indeterminate"} value={progress} />}
        {saved && <Alert severity="success">Video saved to your Asset Library.</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions><Button disabled={saving} onClick={closeRecorder}>Close</Button></DialogActions>
  </Dialog>;
}

export function RecordVideoButton() {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outlined" startIcon={<VideocamOutlined />} aria-haspopup="dialog" onClick={() => setOpen(true)}>Record Video</Button>
    {open && <RecorderDialog onClose={() => setOpen(false)} />}
  </>;
}
