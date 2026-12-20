# Shared video processor

Standalone media backend for SocialPromote and tab-audio. Call it from each
app's server, not from a browser: never send the backend Bearer token to users.
The service does not keep input or output media after the request.

| Endpoint | Request | Response |
| --- | --- | --- |
| `GET /health` | Public | `ok`, `busy`, and availability of FFmpeg, ffprobe, faster-whisper and auto-editor. Tool flags do not indicate that a Whisper model has been downloaded. |
| `POST /v1/probe` | `file` | Validity, duration in seconds, dimensions, fps, codecs, stream presence, size in bytes and format name. Unreadable media returns `valid: false`. |
| `POST /v1/captions` | `file`; optional `language` (automatic when empty) and `model` (`tiny`, the default, or `tiny.en`) | Detected language, duration in seconds, plain text, SRT, WebVTT, and timestamped segments. Requires audio, up to 10 minutes. |
| `POST /v1/process` | `file`; optional `startSec`, `endSec`, and `removeSilence`, `reframe916`, `burnCaptions` (each `true` or `false`, default `false`) | H.264/AAC MP4 attachment named `processed.mp4` and its JSON metadata in the `X-Video-Probe` header. Portrait output is center-cropped to 1080 × 1920. |

POSTs use `multipart/form-data` and require `Authorization: Bearer <token>`.
Configure `VIDEO_BACKEND_TOKEN` on the service and the caller; POSTs fail
closed if it is missing. Set `MAX_UPLOAD_MB` to override the default 50 MiB
file limit. One process runs one job at a time. If it is busy, retry after
the delay in `Retry-After`; uploads over the limit return 413. The first
caption request downloads the selected model to the Hugging Face cache.
Silence removal requires audio; other video processing adds a silent AAC
track if the source has no audio.

```sh
curl --fail-with-body https://video.47-237-92-84.sslip.io/v1/process \
  -H "Authorization: Bearer ${VIDEO_BACKEND_TOKEN}" \
  -F file=@input.mp4 -F removeSilence=true -F reframe916=true -o processed.mp4
```

## VPS deployment

Deploy from updated `main` using the approved release process. On Ubuntu, install
`ffmpeg` (with ffprobe and libass) and `python3-venv`. Copy this directory to
`/opt/video-processor`, create `.venv` there, and install `requirements.txt`.
Use a supported Python version with binary wheels for the media dependencies
(verify the install before switching over).
Run `/opt/video-processor/.venv/bin/auto-editor --version` during provisioning
to download and verify its native executable before the service's installation
directory is made read-only. Auto-editor 29.3.1's Linux binary requires
glibc 2.38 or later (for example, Ubuntu 24.04 or newer).

Create an unprivileged system account named `video-processor`. On first setup
only, generate a 32-byte token in a root shell without displaying it:

```sh
if [ ! -e /etc/video-processor.env ]; then
  (umask 077; printf 'VIDEO_BACKEND_TOKEN=%s\n' "$(openssl rand -hex 32)" > /etc/video-processor.env)
fi
chmod 600 /etc/video-processor.env
```

Install the following as `/etc/systemd/system/video-processor.service`:

```ini
[Unit]
Description=Shared video processor
After=network-online.target
Wants=network-online.target

[Service]
User=video-processor
WorkingDirectory=/opt/video-processor
EnvironmentFile=/etc/video-processor.env
Environment=PATH=/opt/video-processor/.venv/bin:/usr/local/bin:/usr/bin:/bin
Environment=HF_HOME=/var/lib/video-processor/huggingface
StateDirectory=video-processor
PrivateTmp=true
NoNewPrivileges=true
ProtectHome=true
ProtectSystem=strict
ExecStart=/opt/video-processor/.venv/bin/uvicorn app:app --host 127.0.0.1 --port 8090 --workers 1
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Run `systemctl daemon-reload` and `systemctl enable --now video-processor`.
Confirm `curl --fail http://127.0.0.1:8090/health`. Append a separate Caddy
site block without changing the existing sandbox block:

```caddyfile
video.47-237-92-84.sslip.io {
    reverse_proxy 127.0.0.1:8090
}
```

Validate with `caddy validate --config /etc/caddy/Caddyfile`, then run
`systemctl reload caddy` and check the public HTTPS health endpoint.

## Local tests

Install the requirements and `httpx` into a virtual environment, put FFmpeg
and its ffprobe on the PATH, then run `python -m unittest -v` from this
directory. Tests use a generated video and do not download Whisper models.
