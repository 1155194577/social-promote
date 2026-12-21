# ComfyUI studio

Sign in and open **ComfyUI** in the workspace navigation. Drag node headers to move them, drag the background to pan, and use the zoom buttons to navigate. Connect an output port to an input port, and use the inspector to edit or unlink inputs. Import or export ComfyUI **API Format** JSON (not the regular canvas JSON). Use **Run workflow** to start a job; its outputs appear below the editor. The studio resumes the most recent workflow and installation jobs when you return in the same browser. GLB meshes, PLY meshes or point clouds, and 32-byte-record SPLAT point clouds can be previewed interactively and downloaded. The splat preview displays colored points, not full Gaussian rendering.

The **Models & nodes** tab lists installed weights, supported nodes, and vetted downloads. Download Flux.1 Schnell for the Flux starter; the built-in Hunyuan3D 2.1 starter also needs the Hunyuan3D checkpoint and produces a GLB. You can install the pinned ComfyUI-GGUF loaders, or download a public Hugging Face resolve URL ending in `.safetensors` or `.gguf` into a selected account model folder. Account downloads are limited to 25 GiB per file and 50 GiB per account. Civitai, TRELLIS and Gaussian splat generation packs, and the hosted MiniMax nodes are not supported by this runner.

## AI agent

Create a key in the **API keys** tab. Copy it when shown and store it as a credential in your agent. This key works only for ComfyUI. Revocation takes effect immediately and does not cancel existing jobs.

Import `/api/comfyui/openapi.json` (OpenAPI 3.1) from your deployment. Send `Authorization: Bearer $COMFYUI_API_KEY`. Submit `{ "kind": "image", "workflow": … }` to `POST /api/comfyui/jobs` (`kind` can be `image`, `video`, or `3d`). Poll `GET /api/comfyui/jobs/{job}` and download outputs from `/api/comfyui/jobs/{job}/outputs/{index}`. Jobs are account-scoped and expire after 24 hours. To install, use `GET /api/comfyui/catalog` and send `{ "id": "…" }` to `POST /api/comfyui/models/install` or `POST /api/comfyui/nodes/install`. For a Hugging Face download, send `{ "url": "…", "folder": "…" }` to the model install endpoint. Poll installs with the same job route. The account can submit three workflows per minute and two install requests per hour, shared between the studio and API.

## Operator configuration

Deploy the compatible [Tab Audio Modal ComfyUI backend](https://github.com/1155194577/tab-audio/tree/main/modal/comfyui) first. Set `COMFY_MODAL_URL` to its HTTPS service URL and `COMFY_MODAL_TOKEN` to its private service token as Worker secrets (or server-only Vercel environment variables). Use separate credentials for previews where possible. Apply D1 migrations before deploying Social Promote; on Vercel the server applies the corresponding Postgres migration. Monitor Modal GPU costs and disk usage before enabling this for public accounts.
