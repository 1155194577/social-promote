# ComfyUI studio

Sign in and open **ComfyUI** in the workspace navigation. Drag node headers to move them, drag the background to pan, and use the zoom buttons to navigate. Connect an output port to an input port, and use the inspector to edit or unlink inputs. Import or export ComfyUI **API Format** JSON (not the regular canvas JSON). Use **Run workflow** to start a job; its images or videos appear below the editor. If you leave the page, the job continues on the server.

The Models & nodes tab lists the installed weights, supported node types and vetted downloads. Flux.1 Schnell and Dev are available for installation; the Flux Schnell starter expects the Schnell checkpoint. The deployed runtime only accepts an allowlist of built-in image/video nodes and does not execute custom node repositories or hosted provider nodes. Hunyuan3D, TRELLIS, Gaussian splatting and MiniMax are listed as integrations that need additional runtime support, not offered as runnable workflows.

## AI agent

Create a key in the **API keys** tab. Copy it when shown and store it as a credential in your agent. This key works only for ComfyUI. Revocation takes effect immediately and does not cancel existing jobs.

Import `/api/comfyui/openapi.json` (OpenAPI 3.1) from your deployment. Send `Authorization: Bearer $COMFYUI_API_KEY`. Submit `{ "kind": "image", "workflow": … }` to `POST /api/comfyui/jobs` and poll `GET /api/comfyui/jobs/{job}`, then download the listed outputs from `/api/comfyui/jobs/{job}/outputs/{index}`. Jobs are account-scoped and expire after 24 hours. Catalog downloads use the same polling route. The account can submit three workflows per minute and two model installations per hour, shared between the studio and API.

## Operator configuration

Deploy the compatible [Tab Audio Modal ComfyUI backend](https://github.com/1155194577/tab-audio/tree/main/modal/comfyui) first. Set `COMFY_MODAL_URL` to its HTTPS service URL and `COMFY_MODAL_TOKEN` to its private service token as Worker secrets (or server-only Vercel environment variables). Use separate credentials for previews where possible. Apply D1 migrations before deploying Social Promote; on Vercel the server applies the corresponding Postgres migration. Monitor Modal GPU costs and disk usage before enabling this for public accounts.
