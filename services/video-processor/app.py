import asyncio
import hmac
import json
import math
import os
import re
import shutil
import signal
import tempfile
from contextlib import asynccontextmanager
from fractions import Fraction
from importlib.util import find_spec
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
job_lock = asyncio.Lock()
media_formats = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,mp3,wav,flac,ogg,aac"
media_input = ("-protocol_whitelist", "file", "-format_whitelist", media_formats)
video_extensions = {"mov": ".mp4", "matroska": ".mkv", "avi": ".avi",
                    "mpeg": ".mpg", "mpegts": ".ts", "ogg": ".ogv"}
video_encode = ("-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                "-pix_fmt", "yuv420p", "-threads", "2", "-c:a", "aac", "-movflags", "+faststart")
max_caption_seconds = 600
upload_chunk_timeout = 30.0


class UploadTooLarge(MultiPartException):
    pass


class UploadTimedOut(MultiPartException):
    pass


class MediaCommandFailed(Exception):
    pass


class TemporaryVideoResponse(FileResponse):
    def __init__(self, path, probe, directory):
        super().__init__(path, media_type="video/mp4", filename="processed.mp4",
                         headers={"X-Video-Probe": json.dumps(probe, separators=(",", ":"))})
        self.directory = directory

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.directory.cleanup()


def require_token(request: Request):
    token = os.environ.get("VIDEO_BACKEND_TOKEN")
    if not token:
        raise HTTPException(503, "Video processing is not configured.")
    scheme, _, supplied = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(
        supplied.encode("utf-8"), token.encode("utf-8")
    ):
        raise HTTPException(401, "A valid Bearer token is required.", headers={"WWW-Authenticate": "Bearer"})


api = APIRouter(prefix="/v1", dependencies=[Depends(require_token)])


@app.get("/health")
async def health():
    return {
        "ok": True,
        "busy": job_lock.locked(),
        "tools": {
            "ffmpeg": shutil.which("ffmpeg") is not None,
            "ffprobe": shutil.which("ffprobe") is not None,
            "faster_whisper": find_spec("faster_whisper") is not None,
            "auto_editor": shutil.which("auto-editor") is not None,
        },
    }


@asynccontextmanager
async def received_media(request: Request, directory: str, allowed_fields=(), max_part_size=8192):
    max_bytes = int(os.environ.get("MAX_UPLOAD_MB", "50")) * 1024 * 1024
    max_body = max_bytes + max(64 * 1024, max_part_size + 1024)
    content_length = request.headers.get("content-length")
    if content_length is not None:
        if not content_length.isdecimal():
            raise HTTPException(400, "Invalid Content-Length.")
        if int(content_length) > max_body:
            raise HTTPException(413, "The upload is too large.")
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "multipart/form-data":
        raise HTTPException(415, "Send a multipart/form-data upload.")

    async def limited_body():
        size = 0
        stream = request.stream()
        while True:
            try:
                chunk = await asyncio.wait_for(anext(stream), timeout=upload_chunk_timeout)
            except StopAsyncIteration:
                break
            except asyncio.TimeoutError as exc:
                raise UploadTimedOut("The upload stalled. Please try again.") from exc
            size += len(chunk)
            if size > max_body:
                raise UploadTooLarge("The upload is too large.")
            yield chunk

    try:
        form = await MultiPartParser(request.headers, limited_body(), max_files=1,
                                     max_fields=len(allowed_fields), max_part_size=max_part_size).parse()
    except UploadTooLarge as exc:
        raise HTTPException(413, exc.message) from exc
    except UploadTimedOut as exc:
        raise HTTPException(408, exc.message) from exc
    except MultiPartException as exc:
        raise HTTPException(400, "Invalid multipart upload.") from exc
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile) or not upload.size:
            raise HTTPException(400, "A non-empty file is required.")
        if upload.size > max_bytes:
            raise HTTPException(413, "The upload is too large.")
        fields = {}
        for name, value in form.multi_items():
            if name == "file" and value is upload:
                continue
            if name not in allowed_fields or name in fields or not isinstance(value, str):
                raise HTTPException(400, "Unexpected or duplicate multipart field.")
            fields[name] = value
        path = Path(directory) / "upload"
        with path.open("wb") as target:
            while chunk := await upload.read(256 * 1024):
                target.write(chunk)
    finally:
        await form.close()
    yield path, fields


@asynccontextmanager
async def job():
    if job_lock.locked():
        raise HTTPException(503, "The video processor is busy.", headers={"Retry-After": "5"})
    async with job_lock:
        yield


async def run_tool(tool, *args, cwd, capture=False, timeout=600):
    env = {**os.environ, "TMPDIR": str(cwd)}
    env.pop("VIDEO_BACKEND_TOKEN", None)
    try:
        process = await asyncio.create_subprocess_exec(
            tool, *map(str, args), cwd=cwd, stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE if capture else asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL, env=env, start_new_session=True
        )
    except FileNotFoundError as exc:
        raise HTTPException(503, f"{tool} is not installed.") from exc
    try:
        stdout, _ = await asyncio.wait_for(process.communicate(), timeout)
    except asyncio.TimeoutError as exc:
        raise HTTPException(504, f"{tool} timed out.") from exc
    finally:
        if process.returncode is None:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            await process.wait()
    if process.returncode:
        raise MediaCommandFailed(tool)
    return stdout


def finite_number(value, default=0):
    try:
        number = float(Fraction(str(value)))
        return number if math.isfinite(number) else default
    except (ValueError, ZeroDivisionError, OverflowError):
        return default


def positive_number(value, default=0):
    number = finite_number(value)
    return number if number > 0 else default


async def probe_media(path, *, audio_timing=False):
    try:
        output = await run_tool("ffprobe", "-v", "quiet", "-print_format", "json",
                                "-show_format", "-show_streams", *media_input, path,
                                cwd=path.parent, capture=True, timeout=30)
        data = json.loads(output)
    except (MediaCommandFailed, ValueError):
        data = {}
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"
                  and not s.get("disposition", {}).get("attached_pic")), {})
    audio = next((s for s in streams if s.get("codec_type") == "audio"), {})
    container = data.get("format", {})
    start = finite_number(container.get("start_time"))
    return {
        "valid": bool(video or audio),
        "duration": positive_number(container.get("duration"),
                                    max(positive_number(video.get("duration")), positive_number(audio.get("duration")))),
        "width": video.get("width", 0),
        "height": video.get("height", 0),
        "fps": positive_number(video.get("avg_frame_rate"), positive_number(video.get("r_frame_rate"))),
        "videoCodec": video.get("codec_name"),
        "audioCodec": audio.get("codec_name"),
        "hasVideo": bool(video),
        "hasAudio": bool(audio),
        "sizeBytes": path.stat().st_size,
        "formatName": container.get("format_name"),
        **({
            "audioOffset": finite_number(audio.get("start_time"), start) - finite_number(video.get("start_time"), start),
            "audioDuration": positive_number(audio.get("duration"), positive_number(container.get("duration"))),
        } if audio_timing else {}),
    }


def timestamp(seconds, separator):
    minutes, milliseconds = divmod(round(seconds * 1000), 60_000)
    hours, minutes = divmod(minutes, 60)
    seconds, milliseconds = divmod(milliseconds, 1000)
    return f"{hours:02}:{minutes:02}:{seconds:02}{separator}{milliseconds:03}"


def transcribe(wav, model_name, language, offset):
    from faster_whisper import WhisperModel

    model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=2)
    segments, info = model.transcribe(str(wav), language=language or None)
    captions = []
    for segment in segments:
        start, end = max(0, segment.start + offset), segment.end + offset
        text = segment.text.strip()
        if text and end > start:
            captions.append({"start": start, "end": end, "text": text})

    def cues(separator, numbered):
        return "".join(
            (f"{index}\n" if numbered else "")
            + f'{timestamp(segment["start"], separator)} --> {timestamp(segment["end"], separator)}\n'
            + f'{segment["text"]}\n\n'
            for index, segment in enumerate(captions, 1)
        )

    return {
        "language": info.language, "duration": max(0, info.duration + offset),
        "text": " ".join(segment["text"] for segment in captions),
        "srt": cues(",", True), "vtt": "WEBVTT\n\n" + cues(".", False), "segments": captions,
    }


async def ffmpeg(path, *output_args, input_args=()):
    return await run_tool("ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
                          "-filter_threads", "1", "-threads", "2",
                          *input_args, *media_input, "-i", path, *output_args, cwd=path.parent)


async def captions_for(path, probe, model="tiny", language=""):
    if not probe["hasAudio"]:
        raise HTTPException(422, "Captions require an audio track.")
    if probe["audioDuration"] > max_caption_seconds:
        raise HTTPException(422, "Captioning supports up to 10 minutes of audio.")
    if find_spec("faster_whisper") is None:
        raise HTTPException(503, "faster-whisper is not installed.")
    wav = path.with_name("captions.wav")
    try:
        await ffmpeg(path, "-map", "0:a:0", "-af", "asetpts=PTS-STARTPTS", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
                     "-t", max_caption_seconds + 1, wav)
    except MediaCommandFailed as exc:
        raise HTTPException(422, "The audio track could not be decoded.") from exc
    if wav.stat().st_size > max_caption_seconds * 32000 + 1024:
        raise HTTPException(422, "Captioning supports up to 10 minutes of audio.")
    transcription = asyncio.create_task(asyncio.to_thread(transcribe, wav, model, language, probe["audioOffset"]))
    try:
        return await asyncio.shield(transcription)
    except asyncio.CancelledError:
        await asyncio.gather(transcription, return_exceptions=True)
        raise
    except Exception as exc:
        raise HTTPException(502, "Caption generation failed.") from exc


@api.post("/probe")
async def probe(request: Request):
    with tempfile.TemporaryDirectory(prefix="video-processor-") as directory:
        async with received_media(request, directory) as (source, _):
            async with job():
                return await probe_media(source)


@api.post("/captions")
async def captions(request: Request):
    with tempfile.TemporaryDirectory(prefix="video-processor-") as directory:
        async with received_media(request, directory, ("language", "model")) as (source, fields):
            model = fields.get("model", "tiny")
            language = fields.get("language", "").strip().lower()
            if model not in {"tiny", "tiny.en"}:
                raise HTTPException(422, "Use the tiny or tiny.en caption model.")
            if language and not re.fullmatch("[a-z]{2,3}", language):
                raise HTTPException(422, "Use a language code such as en, or omit it for auto-detection.")
            async with job():
                return await captions_for(source, await probe_media(source, audio_timing=True), model, language)


def flag(fields, name):
    value = fields.get(name, "false")
    if value not in {"true", "false"}:
        raise HTTPException(422, f"{name} must be true or false.")
    return value == "true"


def seconds(fields, name):
    if name not in fields:
        return None
    try:
        value = float(fields[name])
        if math.isfinite(value) and value >= 0:
            return value
    except ValueError:
        pass
    raise HTTPException(422, f"{name} must be a finite, non-negative number.")


async def process_video(source, fields):
    remove_silence = flag(fields, "removeSilence")
    portrait = flag(fields, "reframe916")
    burn = flag(fields, "burnCaptions")
    start = seconds(fields, "startSec")
    end = seconds(fields, "endSec")
    if end is not None and end <= (start or 0):
        raise HTTPException(422, "endSec must be greater than startSec.")
    metadata = await probe_media(source, audio_timing=burn)
    if not metadata["hasVideo"]:
        raise HTTPException(422, "A readable video track is required.")
    if start is not None or end is not None:
        trimmed = source.with_name("trimmed.mp4")
        seek = []
        if start is not None:
            seek.extend(("-ss", start))
        if end is not None:
            seek.extend(("-to", end))
        try:
            await ffmpeg(source, "-map", "0:V:0", "-map", "0:a:0?", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
                         *video_encode, trimmed, input_args=seek)
        except MediaCommandFailed as exc:
            raise HTTPException(422, "The video could not be trimmed.") from exc
        source = trimmed
        metadata = await probe_media(source, audio_timing=burn)
        if not metadata["hasVideo"]:
            raise HTTPException(422, "The clip contains no video.")
    if remove_silence:
        if not metadata["hasAudio"]:
            raise HTTPException(422, "Silence removal requires an audio track.")
        if not source.suffix:
            format_name = (metadata["formatName"] or "").partition(",")[0]
            extension = video_extensions.get(format_name)
            if not extension:
                raise HTTPException(422, "The video format does not support silence removal.")
            source = source.rename(source.with_suffix(extension))
        edited = source.with_name("edited.mp4")
        try:
            await run_tool("auto-editor", source, "--output", edited, "--no-open", cwd=source.parent)
        except MediaCommandFailed as exc:
            raise HTTPException(422, "Silence removal failed.") from exc
        if not edited.is_file():
            raise HTTPException(422, "Silence removal produced no video.")
        source = edited
        metadata = await probe_media(source, audio_timing=burn)
        if not metadata["hasVideo"]:
            raise HTTPException(422, "Silence removal produced no video.")

    filters = ["scale=trunc(iw*sar/2)*2:ih", "setsar=1", "scale=1080:1920:force_original_aspect_ratio=increase",
               "crop=1080:1920", "setsar=1"] if portrait else ["pad=ceil(iw/2)*2:ceil(ih/2)*2"]
    if burn:
        captions = await captions_for(source, metadata)
        if captions["srt"]:
            source.with_name("captions.srt").write_text(captions["srt"], encoding="utf-8")
            filters.append("subtitles=filename=captions.srt")
    output = source.with_name("processed.mp4")
    audio = ("-map", "0:a:0") if metadata["hasAudio"] else (
        "-f", "lavfi", "-i", "anullsrc=sample_rate=48000:channel_layout=stereo", "-map", "1:a:0", "-shortest"
    )
    try:
        await ffmpeg(source, *audio, "-map", "0:V:0", "-vf", ",".join(filters), *video_encode, output)
    except MediaCommandFailed as exc:
        raise HTTPException(422, "The video could not be encoded.") from exc
    result = await probe_media(output)
    if (not result["valid"] or not result["duration"] or result["videoCodec"] != "h264"
            or result["audioCodec"] != "aac" or (portrait and (result["width"], result["height"]) != (1080, 1920))):
        raise HTTPException(500, "The processed video failed verification.")
    return output, result


@api.post("/process")
async def process(request: Request):
    directory = tempfile.TemporaryDirectory(prefix="video-processor-")
    response = None
    try:
        async with received_media(
            request, directory.name, ("removeSilence", "reframe916", "burnCaptions", "startSec", "endSec")
        ) as (source, fields):
            async with job():
                output, result = await process_video(source, fields)
            response = TemporaryVideoResponse(output, result, directory)
            return response
    finally:
        if response is None:
            directory.cleanup()


@api.post("/scenes")
async def scenes(request: Request):
    with tempfile.TemporaryDirectory(prefix="video-processor-") as directory:
        async with received_media(request, directory, ("threshold", "minDuration")) as (source, fields):
            try:
                threshold = float(fields.get("threshold", 10))
                minimum = float(fields.get("minDuration", 1))
            except ValueError:
                threshold, minimum = 0, 0
            if not 0 < threshold <= 100 or not (math.isfinite(minimum) and minimum > 0):
                raise HTTPException(422, "Threshold must be greater than 0 and at most 100, and minimum duration must be positive.")
            async with job():
                probe = await probe_media(source)
                duration = probe["duration"]
                if not probe["hasVideo"] or not duration:
                    raise HTTPException(422, "A video with a known duration is required.")
                filters = (f"setpts=PTS-STARTPTS,scale='min(iw,320)':-2,scdet=threshold={threshold}:"
                           "sc_pass=1,metadata=mode=print:key=lavfi.scd.time:file=-")
                try:
                    cuts = await run_tool("ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
                                          "-filter_threads", "1", "-threads", "2", *media_input, "-i", source,
                                          "-map", "0:V:0", "-vf", filters, "-f", "null", "-",
                                          cwd=source.parent, capture=True)
                except MediaCommandFailed as exc:
                    raise HTTPException(422, "The video could not be analyzed for cuts.") from exc
    boundaries = [0]
    for match in re.finditer(rb"^lavfi\.scd\.time=(.+)$", cuts, re.MULTILINE):
        cut = finite_number(match[1].decode("ascii", errors="ignore"))
        if cut - boundaries[-1] >= minimum and duration - cut >= minimum:
            boundaries.append(cut)
    result = [{"number": i, "start": start, "end": end, "duration": end - start}
              for i, (start, end) in enumerate(zip(boundaries, boundaries[1:] + [duration]), 1)]
    return {"duration": duration, "total": len(result), "scenes": result}


def timeline_number(value):
    return finite_number(value, math.nan) if type(value) in (int, float) else math.nan


def read_timeline(value, duration):
    try:
        data = json.loads(value or "")
    except (ValueError, RecursionError) as exc:
        raise HTTPException(422, "Send a valid timeline JSON object.") from exc
    if not isinstance(data, dict):
        raise HTTPException(422, "Send a valid timeline JSON object.")
    clips, captions = data.get("clips"), data.get("captions", [])
    if not isinstance(clips, list) or not 1 <= len(clips) <= 32:
        raise HTTPException(422, "Add 1 to 32 clips to the timeline.")
    if not isinstance(captions, list) or len(captions) > 50:
        raise HTTPException(422, "Add no more than 50 captions to the timeline.")
    segments = []
    for index, clip in enumerate(clips, 1):
        clip = clip if isinstance(clip, dict) else {}
        start, end = timeline_number(clip.get("start")), timeline_number(clip.get("end"))
        speed, volume = timeline_number(clip.get("speed", 1)), timeline_number(clip.get("volume", 1))
        if not (0 <= start < end <= duration + 0.01 and 0.5 <= speed <= 2 and 0 <= volume <= 2):
            raise HTTPException(422, f"Clip {index} has an invalid time range, speed, or volume.")
        segments.append((start, end, speed, volume))
    output_duration = sum((end - start) / speed for start, end, speed, _ in segments)
    subtitles = []
    for index, caption in enumerate(captions, 1):
        caption = caption if isinstance(caption, dict) else {}
        start, end = timeline_number(caption.get("start")), timeline_number(caption.get("end"))
        text = caption.get("text")
        if (not isinstance(text, str) or not text.strip() or len(text) > 500
                or not 0 <= start < end <= output_duration + 1e-9):
            raise HTTPException(422, f"Caption {index} must have text (up to 500 characters) and a valid output time range.")
        text = " ".join(text.splitlines()).replace("\x00", "").encode("utf-8", errors="replace").decode("utf-8")
        subtitles.append(f"{index}\n{timestamp(start, ',')} --> {timestamp(end, ',')}\n{text}\n")
    return segments, subtitles


async def render_timeline(source, probe, segments, subtitles):
    filters = []
    fps = min(120, probe["fps"] or 30)
    audio_source = "audio"
    if probe["hasAudio"]:
        offset = probe["audioOffset"]
        timing = f"adelay={round(offset * 1000)}:all=1" if offset >= 0 else f"atrim=start={-offset:.9f},asetpts=PTS-STARTPTS"
        filters.append(f"[0:a:0]asetpts=PTS-STARTPTS,{timing},apad[audio]")
    else:
        filters.append("anullsrc=sample_rate=48000:channel_layout=stereo[audio]")
    inputs = []
    for i, (start, end, speed, volume) in enumerate(segments):
        duration = (end - start) / speed
        if len(segments) == 1:
            video, audio = "0:V:0", audio_source
        else:
            video, audio = f"sourcev{i}", f"sourcea{i}"
        filters.append(f"[{video}]setpts=PTS-STARTPTS,trim=start={start:.9f}:end={end:.9f},"
                       f"settb=AVTB,setpts=(PTS-STARTPTS)/{speed:.9f},fps={fps}:eof_action=pass,"
                       f"tpad=stop_mode=clone:stop_duration={duration:.9f},trim=duration={duration:.9f},"
                       f"pad=ceil(iw/2)*2:ceil(ih/2)*2[v{i}]")
        filters.append(f"[{audio}]atrim=start={start:.9f}:end={end:.9f},asetpts=PTS-STARTPTS,"
                       f"atempo={speed:.9f},volume={volume:.9f},apad,atrim=duration={duration:.9f}[a{i}]")
        inputs.append(f"[v{i}][a{i}]")
    if len(segments) > 1:
        filters.insert(1, f"[0:V:0]split={len(segments)}" + "".join(f"[sourcev{i}]" for i in range(len(segments))))
        filters.insert(2, f"[{audio_source}]asplit={len(segments)}" + "".join(f"[sourcea{i}]" for i in range(len(segments))))
    filters.append(f"{''.join(inputs)}concat=n={len(segments)}:v=1:a=1[joined][outa]")
    video_filter = f"[joined]fps={fps}:eof_action=pass"
    if subtitles:
        source.with_name("timeline.srt").write_text("\n".join(subtitles), encoding="utf-8")
        video_filter += ",subtitles=filename=timeline.srt"
    filters.append(video_filter + "[video]")
    if not probe["hasAudio"]:
        filters.append("[outa]anullsink")
    output = source.with_name("timeline.mp4")
    audio_map = ("-map", "[outa]") if probe["hasAudio"] else ()
    output_duration = sum((end - start) / speed for start, end, speed, _ in segments)
    try:
        await ffmpeg(source, "-filter_complex_threads", "1", "-filter_complex", ";".join(filters),
                     "-map", "[video]", *audio_map, "-t", f"{output_duration:.9f}", *video_encode, output)
    except MediaCommandFailed as exc:
        raise HTTPException(422, "The timeline could not be rendered.") from exc
    result = await probe_media(output)
    if not result["duration"] or result["videoCodec"] != "h264" or (probe["hasAudio"] and result["audioCodec"] != "aac"):
        raise HTTPException(500, "The rendered timeline failed verification.")
    return output, result


@api.post("/timeline")
async def timeline(request: Request):
    directory = tempfile.TemporaryDirectory(prefix="video-processor-")
    response = None
    try:
        async with received_media(request, directory.name, ("timeline",), max_part_size=320 * 1024) as (source, fields):
            async with job():
                probe = await probe_media(source, audio_timing=True)
                if not probe["hasVideo"] or not probe["duration"]:
                    raise HTTPException(422, "A video with a known duration is required.")
                segments, subtitles = read_timeline(fields.get("timeline"), probe["duration"])
                output, result = await render_timeline(source, probe, segments, subtitles)
            response = TemporaryVideoResponse(output, result, directory)
            return response
    finally:
        if response is None:
            directory.cleanup()


app.include_router(api)
