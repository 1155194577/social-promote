import asyncio
import json
import os
import subprocess
import tempfile
import unittest
from array import array
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

import app


class VideoProcessorTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.directory.cleanup)
        cls.path = Path(cls.directory.name) / "sample.mp4"
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=12",
            "-f", "lavfi", "-i", r"aevalsrc=if(lt(t\,1.25)\,0.4*sin(2*PI*440*t)\,0):s=48000",
            "-t", "3", "-c:v", "libx264", "-c:a", "aac", str(cls.path),
        ], check=True)
        cls.media = cls.path.read_bytes()

    def setUp(self):
        environment = patch.dict(os.environ, {"VIDEO_BACKEND_TOKEN": "test-only", "MAX_UPLOAD_MB": "50"})
        environment.start()
        self.addCleanup(environment.stop)
        self.client = TestClient(app.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.headers = {"Authorization": "Bearer test-only"}

    def upload(self, endpoint, fields=None, media=None):
        return self.client.post(
            f"/v1/{endpoint}", data=fields, headers=self.headers,
            files={"file": ("sample.mp4", self.media if media is None else media, "video/mp4")},
        )

    def test_health_and_fail_closed_authentication(self):
        health = self.client.get("/health").json()
        self.assertEqual((health["ok"], health["busy"]), (True, False))
        self.assertEqual(set(health["tools"]), {"ffmpeg", "ffprobe", "faster_whisper", "auto_editor"})
        for route in ("probe", "captions", "process", "scenes", "timeline"):
            self.assertEqual(self.client.post(f"/v1/{route}").status_code, 401)
            self.assertEqual(self.client.post(f"/v1/{route}", headers={"Authorization": "Bearer wrong"}).status_code, 401)
        with patch.dict(os.environ, {"VIDEO_BACKEND_TOKEN": ""}):
            self.assertEqual(self.upload("probe").status_code, 503)
            self.assertEqual(self.client.get("/health").status_code, 200)

    def test_lock_reports_busy_and_rejects_processing(self):
        async def busy():
            async with app.job():
                health = (await asyncio.to_thread(self.client.get, "/health")).json()
                self.assertTrue(health["busy"])
                response = await asyncio.to_thread(self.upload, "process")
                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.headers["Retry-After"], "5")

        self.client.portal.call(busy)
        self.assertFalse(self.client.get("/health").json()["busy"])

    def test_upload_does_not_hold_processing_slot(self):
        sending = Event()
        release = Event()
        original = app.Request.stream

        async def slow_upload(request):
            if request.url.path == "/v1/process":
                sending.set()
                await asyncio.to_thread(release.wait, 5)
            async for chunk in original(request):
                yield chunk

        with patch.object(app.Request, "stream", slow_upload), ThreadPoolExecutor(max_workers=1) as executor:
            result = executor.submit(self.upload, "process")
            try:
                self.assertTrue(sending.wait(5))
                self.assertFalse(self.client.get("/health").json()["busy"])
                self.assertEqual(self.upload("probe").status_code, 200)
            finally:
                release.set()
            self.assertEqual(result.result(timeout=5).status_code, 200)

    def test_stalled_upload_returns_timeout_and_keeps_processor_available(self):
        original = app.Request.stream

        async def stalled_upload(request):
            if request.url.path == "/v1/process":
                await asyncio.sleep(1)
            async for chunk in original(request):
                yield chunk

        with patch.object(app.Request, "stream", stalled_upload), patch.object(app, "upload_chunk_timeout", 0.01):
            response = self.upload("process")
        self.assertEqual(response.status_code, 408)
        self.assertEqual(response.json(), {"detail": "The upload stalled. Please try again."})
        self.assertFalse(self.client.get("/health").json()["busy"])

    def test_probe_reports_streams_and_unreadable_media(self):
        response = self.upload("probe")
        self.assertEqual(response.status_code, 200, response.text)
        observed = response.json()
        self.assertEqual(observed, {
            "valid": True, "width": 320, "height": 180, "fps": 12, "duration": 3,
            "audioCodec": "aac", "videoCodec": "h264", "hasVideo": True, "hasAudio": True,
            "sizeBytes": len(self.media), "formatName": "mov,mp4,m4a,3gp,3g2,mj2",
        })
        self.assertFalse(self.upload("probe", media=b"not media").json()["valid"])

    def test_empty_oversized_and_unsupported_uploads(self):
        self.assertEqual(self.upload("probe", media=b"").status_code, 400)
        self.assertEqual(self.client.post("/v1/probe", headers=self.headers, json={}).status_code, 415)
        with patch.dict(os.environ, {"MAX_UPLOAD_MB": "1"}):
            self.assertEqual(self.upload("probe", media=b"x" * (1024 * 1024 + 1)).status_code, 413)
            prefix = b'--test\r\nContent-Disposition: form-data; name="file"; filename="x"\r\n\r\n'
            response = self.client.post(
                "/v1/probe", content=iter((prefix, b"x" * (1100 * 1024), b"\r\n--test--")),
                headers={**self.headers, "Content-Type": "multipart/form-data; boundary=test"},
            )
            self.assertEqual(response.status_code, 413)

    def test_captions_generate_srt_vtt_and_handle_no_speech(self):
        info = SimpleNamespace(language="en", duration=3)
        segments = [SimpleNamespace(start=0.25, end=1.5, text=" Hello! ")]
        with patch("faster_whisper.WhisperModel") as model:
            model.return_value.transcribe.side_effect = [(iter(segments), info), (iter(()), info)]
            response = self.upload("captions", {"language": "en", "model": "tiny.en"})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json(), {
                "language": "en", "duration": 3, "text": "Hello!",
                "srt": "1\n00:00:00,250 --> 00:00:01,500\nHello!\n\n",
                "vtt": "WEBVTT\n\n00:00:00.250 --> 00:00:01.500\nHello!\n\n",
                "segments": [{"start": 0.25, "end": 1.5, "text": "Hello!"}],
            })
            model.assert_called_once_with("tiny.en", device="cpu", compute_type="int8", cpu_threads=2)
            self.assertEqual(model.return_value.transcribe.call_args.kwargs, {"language": "en"})
            empty = self.upload("captions").json()
            self.assertEqual((empty["text"], empty["srt"], empty["vtt"], empty["segments"]), ("", "", "WEBVTT\n\n", []))
            self.assertEqual(model.return_value.transcribe.call_args.kwargs, {"language": None})

    def test_caption_rejects_bad_media_model_and_failed_inference(self):
        self.assertEqual(self.upload("captions", {"model": "../arbitrary"}).status_code, 422)
        self.assertEqual(self.upload("captions", media=b"invalid").status_code, 422)
        with patch.object(app, "transcribe", side_effect=RuntimeError("private error")):
            response = self.upload("captions")
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("private error", response.text)

    def test_captions_preserve_delayed_audio_timestamps(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "delayed.mp4"
            subprocess.run([
                "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=12",
                "-itsoffset", "1.25", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
                "-t", "3", "-c:v", "libx264", "-c:a", "aac", str(path),
            ], check=True)
            with patch("faster_whisper.WhisperModel") as model:
                model.return_value.transcribe.return_value = (
                    iter([SimpleNamespace(start=0.25, end=0.75, text="Hello")]),
                    SimpleNamespace(language="en", duration=1.75),
                )
                response = self.upload("captions", media=path.read_bytes())
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertAlmostEqual(result["segments"][0]["start"], 1.5, delta=0.05)
        self.assertAlmostEqual(result["segments"][0]["end"], 2, delta=0.05)
        self.assertIn("00:00:01,", result["srt"])
        self.assertIn("00:00:01.", result["vtt"])

    def test_captions_accept_short_audio_in_a_long_video(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "long.mp4"
            subprocess.run([
                "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=32x32:r=1:d=601",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-c:a", "aac", str(path),
            ], check=True)
            media = path.read_bytes()
            self.assertGreater(self.upload("probe", media=media).json()["duration"], 600)
            with patch("faster_whisper.WhisperModel") as model:
                model.return_value.transcribe.return_value = (iter(()), SimpleNamespace(language="en", duration=1))
                response = self.upload("captions", media=media)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["duration"], 1)

    def test_caption_length_limit_falls_back_to_container_if_audio_duration_missing(self):
        for audio in [{"codec_type": "audio", "duration": "601"}, {"codec_type": "audio"}]:
            with self.subTest(audio=audio):
                metadata = {"streams": [audio], "format": {"duration": "601"}}
                with patch.object(app, "run_tool", AsyncMock(return_value=json.dumps(metadata))) as tool:
                    response = self.upload("captions")
                self.assertEqual(response.status_code, 422)
                self.assertIn("10 minutes", response.json()["detail"])
                tool.assert_awaited_once()

    def test_process_trims_reframes_burns_and_verifies_mp4(self):
        transcript = {"srt": "1\n00:00:00,000 --> 00:00:01,000\nHello!\n\n"}
        with patch.object(app, "captions_for", AsyncMock(return_value=transcript)) as generate:
            response = self.upload("process", {
                "startSec": "0.5", "endSec": "1.5", "reframe916": "true", "burnCaptions": "true",
            })
        self.assertEqual(response.status_code, 200, response.text[:200])
        generate.assert_awaited_once()
        output_source = generate.call_args.args[0]
        self.assertFalse(output_source.parent.exists())
        self.assertEqual(response.headers["Content-Type"], "video/mp4")
        self.assertEqual(response.headers["Content-Disposition"], 'attachment; filename="processed.mp4"')
        metadata = json.loads(response.headers["X-Video-Probe"])
        self.assertEqual((metadata["width"], metadata["height"]), (1080, 1920))
        self.assertEqual((metadata["videoCodec"], metadata["audioCodec"]), ("h264", "aac"))
        self.assertAlmostEqual(metadata["duration"], 1, delta=0.15)
        self.assertEqual(metadata["sizeBytes"], len(response.content))
        self.assertEqual(self.upload("probe", media=response.content).json(), metadata)

    def test_process_default_and_bad_arguments(self):
        response = self.upload("process")
        self.assertEqual(response.status_code, 200, response.text[:200])
        metadata = json.loads(response.headers["X-Video-Probe"])
        self.assertEqual((metadata["width"], metadata["height"]), (320, 180))
        self.assertAlmostEqual(metadata["duration"], 3, delta=0.05)
        self.assertEqual(self.upload("process", {"startSec": "nan"}).status_code, 422)
        self.assertEqual(self.upload("process", {"startSec": "1", "endSec": "0.5"}).status_code, 422)
        self.assertEqual(self.upload("process", {"removeSilence": "maybe"}).status_code, 422)
        self.assertEqual(self.upload("process", media=b"invalid").status_code, 422)

    def test_scenes_detects_hard_cut_and_respects_minimum(self):
        source = Path(self.directory.name) / "cuts.mp4"
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=black:s=320x180:r=12:d=2",
            "-f", "lavfi", "-i", "color=white:s=320x180:r=12:d=2",
            "-filter_complex", "concat=n=2:v=1:a=0", "-c:v", "libx264", str(source),
        ], check=True)
        self.cuts = source.read_bytes()
        response = self.upload("scenes", media=self.cuts)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {"duration": 4, "total": 2, "scenes": [
            {"number": 1, "start": 0, "end": 2, "duration": 2},
            {"number": 2, "start": 2, "end": 4, "duration": 2},
        ]})
        self.assertEqual(self.upload("scenes", {"minDuration": "2.5"}, media=self.cuts).json()["total"], 1)

    def test_scenes_uses_container_timestamps_when_audio_starts_before_video(self):
        source = Path(self.directory.name) / "delayed-video-cut.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-itsoffset", "1", "-f", "lavfi", "-i", "color=black:s=320x180:r=12:d=2",
            "-f", "lavfi", "-i", "sine=duration=3", "-vf", "drawbox=color=white:t=fill:enable='gte(t,2)'",
            "-vsync", "0", "-c:v", "libx264", "-c:a", "aac", str(source),
        ], check=True)
        response = self.upload("scenes", media=source.read_bytes())
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {"duration": 3, "total": 2, "scenes": [
            {"number": 1, "start": 0, "end": 2, "duration": 2},
            {"number": 2, "start": 2, "end": 3, "duration": 1},
        ]})

    def test_scenes_no_cuts_and_invalid_input(self):
        self.assertEqual(self.upload("scenes").json(), {"duration": 3, "total": 1, "scenes": [
            {"number": 1, "start": 0, "end": 3, "duration": 3},
        ]})
        for fields in ({"threshold": "0"}, {"threshold": "101"}, {"minDuration": "nan"}):
            self.assertEqual(self.upload("scenes", fields).status_code, 422)
        self.assertEqual(self.upload("scenes", media=b"invalid").status_code, 422)

    def test_timeline_renders_reordered_clips_with_speed_volume_and_captions(self):
        source = Path(self.directory.name) / "reorder-source.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-i", str(self.path),
            "-vf", "drawbox=color=gray:t=fill:enable='gte(t,2)'", "-c:v", "libx264", "-c:a", "copy", str(source),
        ], check=True)
        timeline = {"clips": [{"start": 2, "end": 3, "speed": 0.5}, {"start": 0, "end": 2, "speed": 2, "volume": 0}],
                    "captions": [{"text": "A caption", "start": 0, "end": 1, "kind": "add_text"}]}
        with patch.object(app, "run_tool", new=AsyncMock(wraps=app.run_tool)) as media_tool:
            response = self.upload("timeline", {"timeline": json.dumps(timeline)}, media=source.read_bytes())
        self.assertEqual(response.status_code, 200, response.text[:200])
        command = next(call.args for call in media_tool.await_args_list if call.args[0] == "ffmpeg")
        self.assertEqual(command[command.index("-ss") + 1], "2.000000000")
        self.assertLess(command.index("-ss"), command.index("-i"))
        self.assertEqual(command.count("-i"), 2)
        self.assertEqual(response.headers["Content-Type"], "video/mp4")
        self.assertIn("attachment", response.headers["Content-Disposition"])
        metadata = json.loads(response.headers["X-Video-Probe"])
        self.assertEqual((metadata["videoCodec"], metadata["audioCodec"]), ("h264", "aac"))
        self.assertAlmostEqual(metadata["duration"], 3, delta=0.15)
        self.assertEqual(self.upload("probe", media=response.content).json(), metadata)
        output = Path(self.directory.name) / "timeline-check.mp4"
        output.write_bytes(response.content)
        frame = subprocess.check_output([
            "ffmpeg", "-v", "error", "-ss", "0.5", "-i", str(output), "-frames:v", "1", "-pix_fmt", "gray",
            "-f", "rawvideo", "-",
        ])
        self.assertGreater(max(frame), 200)
        self.assertGreater(frame[0], 100)
        last = subprocess.check_output([
            "ffmpeg", "-v", "error", "-ss", "2.5", "-i", str(output), "-frames:v", "1", "-pix_fmt", "gray",
            "-f", "rawvideo", "-",
        ])
        self.assertLess(last[0], 60)

    def test_timeline_preserves_audio_before_the_first_video_frame(self):
        source = Path(self.directory.name) / "opening-audio.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-itsoffset", "1", "-f", "lavfi", "-i", "color=black:s=320x180:r=12:d=1",
            "-f", "lavfi", "-i", r"aevalsrc=if(lt(t\,0.35)\,0.4*sin(2*PI*440*t)\,0):s=48000:d=2",
            "-vsync", "0", "-c:v", "libx264", "-c:a", "aac", str(source),
        ], check=True)
        video_start = subprocess.check_output([
            "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=start_time",
            "-of", "csv=p=0", str(source),
        ])
        self.assertAlmostEqual(float(video_start), 1, delta=0.05)
        timeline = {"clips": [{"start": 0, "end": 2}]}
        response = self.upload("timeline", {"timeline": json.dumps(timeline)}, media=source.read_bytes())
        self.assertEqual(response.status_code, 200, response.text[:200])
        output = Path(self.directory.name) / "opening-audio-export.mp4"
        output.write_bytes(response.content)
        audio = subprocess.check_output([
            "ffmpeg", "-v", "error", "-i", str(output), "-t", "0.2", "-vn", "-f", "s16le", "-",
        ])
        self.assertGreater(max(map(abs, array("h", audio))), 1000)
        self.assertAlmostEqual(json.loads(response.headers["X-Video-Probe"])["duration"], 2, delta=0.05)

    def test_timeline_keeps_the_last_frame_of_fractional_clips(self):
        source = Path(self.directory.name) / "fractional-clips.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=320x180:r=12:d=1",
            "-vf", "drawbox=color=white:t=fill:enable='gte(t,0.5)'", "-c:v", "libx264", str(source),
        ], check=True)
        timeline = {"clips": [{"start": 0, "end": 0.17}, {"start": 0.5, "end": 0.67}]}
        response = self.upload("timeline", {"timeline": json.dumps(timeline)}, media=source.read_bytes())
        self.assertEqual(response.status_code, 200, response.text[:200])
        output = Path(self.directory.name) / "fractional-export.mp4"
        output.write_bytes(response.content)
        frames = subprocess.check_output([
            "ffmpeg", "-v", "error", "-i", str(output), "-pix_fmt", "gray", "-f", "rawvideo", "-",
        ])
        frame_size = 320 * 180
        self.assertEqual(len(frames), 6 * frame_size)
        self.assertEqual([frames[i * frame_size] for i in range(6)], [0, 0, 0, 255, 255, 255])

    def test_timeline_without_captions_or_audio(self):
        source = Path(self.directory.name) / "silent-source.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(self.path), "-c", "copy", "-an", str(source)], check=True)
        timeline = {"clips": [{"start": 0, "end": 1}, {"start": 2, "end": 3}]}
        response = self.upload("timeline", {"timeline": json.dumps(timeline)}, media=source.read_bytes())
        self.assertEqual(response.status_code, 200, response.text[:200])
        metadata = json.loads(response.headers["X-Video-Probe"])
        self.assertFalse(metadata["hasAudio"])
        self.assertAlmostEqual(metadata["duration"], 2, delta=0.15)

    def test_timeline_rejects_missing_empty_and_invalid_timeline(self):
        clip = {"start": 0, "end": 1}
        for timeline in (
            None, {"clips": []}, {"clips": [clip] * 33}, {"clips": [{**clip, "speed": 3}]},
            {"clips": [{**clip, "volume": -1}]}, {"clips": [{**clip, "end": 4}]},
            {"clips": [{"start": False, "end": 1}]},
            {"clips": [clip], "captions": [{"start": 0, "end": 2, "text": "Out of range"}]},
            {"clips": [clip], "captions": [{"start": 0, "end": 1, "text": ""}]},
        ):
            fields = {"timeline": json.dumps(timeline)} if timeline is not None else None
            with self.subTest(timeline=timeline):
                self.assertEqual(self.upload("timeline", fields).status_code, 422)

    def test_portrait_preserves_display_proportions_for_anamorphic_video(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "anamorphic.mp4"
            subprocess.run([
                "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
                "color=c=black:s=320x180:r=12,drawbox=x=152:y=74:w=16:h=32:color=white:t=fill,setsar=2/1",
                "-t", "0.5", "-c:v", "libx264", str(source),
            ], check=True)
            response = self.upload("process", {"reframe916": "true"}, media=source.read_bytes())
            self.assertEqual(response.status_code, 200, response.text[:200])
            output = Path(directory) / "portrait.mp4"
            output.write_bytes(response.content)
            frame = subprocess.check_output([
                "ffmpeg", "-nostdin", "-v", "error", "-i", str(output),
                "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1",
            ])
        self.assertEqual(len(frame), 1080 * 1920)
        row = frame[960 * 1080:961 * 1080]
        column = frame[540::1080]
        box_width = sum(value > 128 for value in row)
        box_height = sum(value > 128 for value in column)
        self.assertGreater(box_height, 300)
        self.assertAlmostEqual(box_width, box_height, delta=4)

    def test_failed_silence_removal_reports_error_and_cleans_up(self):
        original = app.run_tool
        job_paths = []

        async def media_tool(tool, *args, **kwargs):
            if tool == "auto-editor":
                source, output, edited, no_open = args
                job_paths.append(source.parent)
                self.assertEqual(source.suffix, ".mp4")
                self.assertEqual((output, edited.name, no_open), ("--output", "edited.mp4", "--no-open"))
                raise app.MediaCommandFailed(tool)
            return await original(tool, *args, **kwargs)

        with patch.object(app, "run_tool", media_tool):
            response = self.upload("process", {"removeSilence": "true"})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {"detail": "Silence removal failed."})
        self.assertEqual(len(job_paths), 1)
        self.assertFalse(job_paths[0].exists())
