import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Divider, FormControlLabel, MenuItem,
  Paper, Stack, Tab, Tabs, TextField, Typography,
} from "@mui/material";
import AddOutlined from "@mui/icons-material/AddOutlined";
import PlayArrowOutlined from "@mui/icons-material/PlayArrowOutlined";
import {
  addNode, comfyExamples, fluxSchnellExample, isLink, layoutGraph, linkInput, nodeSpecs, parseWorkflow, removeNode,
  setInput, unlinkInput, workflowOutputKind, type Graph, type Link, type Position,
} from "../shared/comfy-graph";
import { api, message } from "./api";
import { ComfyCanvas } from "./comfy-canvas";

const Preview3D = lazy(() => import("./comfy-preview"));
const path = "/comfyui-studio";
const personalSpec = "/api/comfyui/openapi.json";
type Key = { id: string; name: string; masked: string };
type Entry = { id: string; name: string; kind: string; note: string; url: string; installable: boolean; installed: boolean; size?: number };
type Job = { status: "running" | "completed" | "failed"; error?: string; node_errors?: string[]; outputs?: { name: string; type: string }[] };
type Kind = keyof typeof comfyExamples;

function useJob(account: string, channel: "run" | "install") {
  const key = `social-promote:comfyui:${account}:${channel}`;
  const [job, setJob] = useState(() => {
    try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
  });
  const [state, setState] = useState<Job>();
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    if (!job) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`/api${path}/jobs/${encodeURIComponent(job)}`, { signal: controller.signal });
        const status = await response.json<Job>();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (response.status === 404) {
            try { localStorage.removeItem(key); } catch {}
          }
          throw new Error(status.error || "Could not check job status.");
        }
        if (!["running", "completed", "failed"].includes(status.status)) throw new Error("ComfyUI returned an invalid job status.");
        setState(status);
        if (status.status === "running") timer = setTimeout(poll, 4000);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(message(failure));
          setState(undefined);
        }
      }
    }
    timer = setTimeout(poll, 1500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [job, key]);
  async function submit(route: string, data: unknown) {
    setSubmitting(true);
    setError("");
    setJob("");
    setState(undefined);
    try {
      const started = await api<{ job: string }>(path + route, "POST", data);
      if (typeof started.job !== "string" || !started.job) throw new Error("ComfyUI returned an invalid job ID.");
      setState({ status: "running" });
      setJob(started.job);
      try { localStorage.setItem(key, started.job); } catch {}
    } catch (failure) {
      setError(message(failure));
    } finally {
      setSubmitting(false);
    }
  }
  return { job, state, error, busy: submitting || (!!job && !state && !error) || state?.status === "running", submit };
}

function JobStatus({ job, state, error, busy }: ReturnType<typeof useJob>) {
  return <Stack spacing={1}>
    {(error || state?.error) && <Alert severity="error">{error || state?.error}</Alert>}
    {busy && <Alert severity="info" icon={<CircularProgress size={18} />}>Job running. You can keep editing the graph.</Alert>}
    {state?.status === "completed" && <Alert severity="success">Job completed.</Alert>}
    {state?.node_errors?.map((warning, index) => <Alert severity="warning" key={index}>{warning}</Alert>)}
    {state?.outputs?.map((item, index) => {
      const url = `/api${path}/jobs/${encodeURIComponent(job)}/outputs/${index}`;
      return <Paper variant="outlined" key={index} sx={{ p: 1.5 }}>
        {item.type === "image/png" ? <Box component="img" sx={{ maxWidth: "100%", maxHeight: 420, display: "block" }} src={url} alt={item.name} />
          : item.type === "video/mp4" ? <Box component="video" controls preload="metadata" sx={{ maxWidth: "100%", maxHeight: 420, display: "block" }} src={url} />
          : <Suspense fallback={<CircularProgress size={20} />}><Preview3D url={url} type={item.type} /></Suspense>}
        <Button component="a" href={url} download={item.name}>Download {item.name}</Button>
      </Paper>;
    })}
  </Stack>;
}

function AgentKeys() {
  const [keys, setKeys] = useState<Key[]>([]);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [copy, setCopy] = useState(false);
  useEffect(() => {
    let active = true;
    api<{ keys: Key[] }>(path + "/keys").then(({ keys }) => { if (active) setKeys(keys); })
      .catch(error => { if (active) setError(message(error)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);
  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setValue("");
    setCopy(false);
    try {
      const created = await api<{ key: Key; value: string }>(path + "/keys", "POST", { name });
      setKeys(current => [created.key, ...current]);
      setValue(created.value);
      setName("");
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(path + "/keys/" + encodeURIComponent(id), "DELETE");
      setKeys(current => current.filter(key => key.id !== id));
      setValue("");
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  return <Stack spacing={2}>
    <Typography variant="h6">Connect your AI agent</Typography>
    <Typography color="text.secondary">Import the OpenAPI spec in your agent and set its Bearer credential to your ComfyUI key. The key can run workflows and download your account’s outputs. Do not put it in prompts or share it.</Typography>
    <Button component="a" href={personalSpec} target="_blank" rel="noreferrer" variant="outlined" sx={{ alignSelf: "start" }}>OpenAPI 3.1</Button>
    <Box component="pre" sx={{ overflow: "auto", m: 0, p: 2, bgcolor: "background.default", borderRadius: 1 }}>
      {`curl '${location.origin}/api/comfyui/nodes' \\\n  -H "Authorization: Bearer $COMFYUI_API_KEY"`}
    </Box>
    {error && <Alert severity="error">{error}</Alert>}
    <Box component="form" onSubmit={create}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
        <TextField label="Key name" required value={name} onChange={event => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <Button type="submit" variant="contained" disabled={busy || !name.trim()}>Create API key</Button>
      </Stack>
    </Box>
    {value && <Alert severity="warning" onClose={() => setValue("")}>Copy this key now. It will never be shown again.
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 1 }}>
        <TextField fullWidth label="New ComfyUI key" value={value} slotProps={{ input: { readOnly: true } }} />
        <Button onClick={() => { navigator.clipboard.writeText(value).then(() => setCopy(true)).catch(error => setError(message(error))); }}>{copy ? "Copied" : "Copy"}</Button>
      </Stack>
    </Alert>}
    {keys.map(key => <Stack key={key.id} direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between" }}>
      <Box><Typography>{key.name}</Typography><Typography variant="body2" color="text.secondary">{key.masked}</Typography></Box>
      <Button color="error" disabled={busy} onClick={() => void revoke(key.id)} aria-label={`Revoke ${key.name}`}>Revoke</Button>
    </Stack>)}
  </Stack>;
}

export function ComfyUI({ account }: { account: string }) {
  const [tab, setTab] = useState(0);
  const [mode, setMode] = useState<"graph" | "json">("graph");
  const [kind, setKind] = useState<Kind>("image");
  const [graph, setGraph] = useState<Graph>(comfyExamples.image);
  const [positions, setPositions] = useState(() => layoutGraph(comfyExamples.image));
  const [selection, setSelection] = useState("2");
  const [pending, setPending] = useState<Link | null>(null);
  const [source, setSource] = useState(() => JSON.stringify(comfyExamples.image, null, 2));
  const [canvasKey, setCanvasKey] = useState(0);
  const [nodeType, setNodeType] = useState("CLIPTextEncode");
  const [error, setError] = useState("");
  const [configured, setConfigured] = useState<boolean>();
  const [libraryError, setLibraryError] = useState("");
  const [nodes, setNodes] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<Entry[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [folder, setFolder] = useState("checkpoints");
  const [modelUrl, setModelUrl] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const run = useJob(account, "run");
  const install = useJob(account, "install");
  const installed = install.state?.status === "completed" ? install.job : "";

  useEffect(() => {
    let active = true;
    api<{ configured: boolean }>(path + "/backend").then(({ configured }) => {
      if (active) setConfigured(configured);
    }).catch(error => { if (active) setLibraryError(message(error)); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!configured) return;
    let active = true;
    Promise.all([
      api<{ nodes: string[] }>(path + "/nodes"),
      api<{ entries: Entry[]; model_folders?: string[] }>(path + "/catalog"),
      api<{ models: string[] }>(path + "/models"),
    ]).then(([supported, library, inventory]) => {
      if (!active) return;
      setNodes(supported.nodes); setCatalog(library.entries); setFolders(library.model_folders ?? []);
      setModels(inventory.models); setLibraryError("");
    }).catch(error => { if (active) setLibraryError(message(error)); });
    return () => { active = false; };
  }, [configured, installed]);

  function edit(updated: Graph) {
    setGraph(updated);
    setSource(JSON.stringify(updated, null, 2));
    setError("");
  }
  function load(updated: Graph) {
    edit(updated);
    const output = workflowOutputKind(updated);
    if (output) setKind(output);
    setPositions(layoutGraph(updated));
    setSelection(Object.keys(updated)[0] ?? "");
    setPending(null);
    setCanvasKey(key => key + 1);
  }
  function changeMode(next: "graph" | "json") {
    if (next === "graph" && source !== JSON.stringify(graph, null, 2)) {
      try { load(parseWorkflow(source)); }
      catch (failure) { setError(message(failure)); return; }
    }
    setError("");
    setMode(next);
  }
  function connect(id: string, key: string) {
    setSelection(id);
    if (!pending) return;
    try { edit(linkInput(graph, pending, id, key)); setPending(null); }
    catch (failure) { setError(message(failure)); }
  }
  function startRun() {
    try {
      const workflow = parseWorkflow(source);
      setError("");
      void run.submit("/jobs", { kind: workflowOutputKind(workflow) ?? kind, workflow });
    } catch (failure) { setError(message(failure)); }
  }
  const selected = Object.hasOwn(graph, selection) ? graph[selection] : null;
  const availableNodes = nodes.length ? nodes : Object.keys(nodeSpecs).filter(node => !node.includes("GGUF"));

  return <Stack spacing={2.5}>
    <Box><Typography variant="h4" component="h1" fontWeight={800}>ComfyUI</Typography>
      <Typography color="text.secondary">Build and run node-based image, video, and 3D workflows, or connect your AI agent.</Typography></Box>
    {configured === false && <Alert severity="info">The ComfyUI backend is not configured. You can still edit and export workflows and manage API keys.</Alert>}
    <Paper variant="outlined">
      <Tabs value={tab} onChange={(_event, next: number) => setTab(next)} variant="scrollable" aria-label="ComfyUI sections">
        <Tab label="Workflow" /><Tab label="Models & nodes" /><Tab label="API keys" />
      </Tabs>
      <Divider />
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
        {tab === 0 && <Stack spacing={2}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
            <TextField select label="Output type" value={kind} onChange={event => setKind(event.target.value as Kind)}>
              <MenuItem value="image">Image</MenuItem><MenuItem value="video">Video</MenuItem><MenuItem value="3d">3D</MenuItem>
            </TextField>
            <Button onClick={() => { load(comfyExamples[kind]); setMode("graph"); }}>Load starter</Button>
            <Button onClick={() => { setKind("image"); load(fluxSchnellExample); setMode("graph"); }}>Load Flux starter</Button>
            <Button component="label">Import JSON<input hidden type="file" accept=".json,application/json" onChange={async event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              try {
                if (file.size > 256 * 1024) throw new Error("Workflows must be under 256 KiB.");
                load(parseWorkflow(await file.text())); setMode("graph");
              } catch (failure) { setError(message(failure)); }
            }} /></Button>
            <Button onClick={() => {
              try {
                parseWorkflow(source);
                const url = URL.createObjectURL(new Blob([source], { type: "application/json" }));
                const a = document.createElement("a"); a.href = url; a.download = "workflow-api.json"; a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              } catch (failure) { setError(message(failure)); }
            }}>Export JSON</Button>
            <Button variant="contained" startIcon={<PlayArrowOutlined />} disabled={!configured || run.busy} onClick={startRun}>Run workflow</Button>
          </Stack>
          {kind === "3d" && <Typography variant="body2" color="text.secondary">The 3D starter requires the Flux.1 Schnell and Hunyuan3D 2.1 checkpoints from Models &amp; nodes.</Typography>}
          {error && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
          <Tabs value={mode} onChange={(_event, next: "graph" | "json") => changeMode(next)} aria-label="Workflow editor">
            <Tab label="Node graph" value="graph" /><Tab label="API JSON" value="json" />
          </Tabs>
          {mode === "json" ? <TextField label="ComfyUI API JSON" multiline minRows={16} maxRows={30} value={source}
            onChange={event => { setSource(event.target.value); setError(""); }} fullWidth sx={{ "& textarea": { fontFamily: "monospace" } }} />
            : <>
              <Stack direction="row" spacing={1}>
                <TextField select label="Node type" value={nodeType} sx={{ minWidth: 165 }} onChange={event => setNodeType(event.target.value)}>
                  {availableNodes.map(node => <MenuItem key={node} value={node}>{node}</MenuItem>)}
                </TextField>
                <Button startIcon={<AddOutlined />} disabled={Object.keys(graph).length >= 100} onClick={() => {
                  const next = addNode(graph, nodeType);
                  const current = positions[selection] ?? { x: 24, y: 24 };
                  setPositions({ ...positions, [next.id]: { x: current.x + 35, y: current.y + 35 } });
                  edit(next.graph); setSelection(next.id);
                }}>Add node</Button>
              </Stack>
              <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 1fr) 245px" } }}>
                <ComfyCanvas key={canvasKey} graph={graph} positions={positions} selection={selection} pending={pending} onSelect={setSelection}
                  onPosition={(id, point: Position) => setPositions(current => ({ ...current, [id]: point }))}
                  onAutoLayout={() => { setPositions(layoutGraph(graph)); setCanvasKey(key => key + 1); }}
                  onPending={setPending} onConnect={connect} />
                <Paper variant="outlined" sx={{ p: 1.5, overflow: "auto", maxHeight: { lg: 598 } }}>
                  <Stack spacing={1.5}>
                    <Typography variant="subtitle1" fontWeight={700}>Node inspector</Typography>
                    {!selected ? <Typography color="text.secondary" variant="body2">Select a node to edit its inputs.</Typography>
                      : <>
                        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>#{selection} · {selected.class_type}</Typography>
                        {Object.entries(selected.inputs).map(([key, value]) => isLink(value) ?
                          <Stack key={key} direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                            <Typography variant="caption">{key}: #{value[0]} · {value[1]}</Typography>
                            <Button size="small" onClick={() => edit(unlinkInput(graph, selection, key))}>Unlink</Button>
                          </Stack> : typeof value === "boolean" ? <FormControlLabel key={key} label={key}
                            control={<Checkbox checked={value} onChange={event => edit(setInput(graph, selection, key, event.target.checked))} />} />
                            : <TextField key={JSON.stringify([selection, key])} label={key} value={value} multiline={key === "text"} fullWidth
                              type={typeof value === "number" ? "number" : "text"} onChange={event => {
                                const next = event.target.value;
                                if (typeof value !== "number" || (next !== "" && Number.isFinite(Number(next))))
                                  edit(setInput(graph, selection, key, typeof value === "number" ? Number(next) : next));
                              }} />)}
                        <Button color="error" onClick={() => { edit(removeNode(graph, selection)); setSelection(""); setPending(null); }}>Delete node</Button>
                      </>}
                  </Stack>
                </Paper>
              </Box>
            </>}
          <JobStatus {...run} />
        </Stack>}
        {tab === 1 && <Stack spacing={2}>
          {libraryError && <Alert severity="error">{libraryError}</Alert>}
          <Typography variant="h6">Download catalog</Typography>
          <Typography color="text.secondary">Install verified model weights and pinned custom nodes. Integrations that require additional runtime support are listed for reference.</Typography>
          {folders.length > 0 && <Stack component="form" spacing={1} direction={{ xs: "column", md: "row" }} onSubmit={event => {
            event.preventDefault();
            void install.submit("/models/install", { url: modelUrl.trim(), folder });
          }}>
            <TextField label="Hugging Face resolve URL" type="url" fullWidth required value={modelUrl} onChange={event => setModelUrl(event.target.value)}
              helperText="Public .safetensors or .gguf; up to 25 GiB per file and 50 GiB per account." />
            <TextField select label="Model folder" sx={{ minWidth: 180 }} value={folder} onChange={event => setFolder(event.target.value)}>
              {folders.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}
            </TextField>
            <Button type="submit" variant="outlined" disabled={install.busy || !modelUrl.trim()} sx={{ alignSelf: "start" }}>Download</Button>
          </Stack>}
          {catalog.map(item => <Paper variant="outlined" key={item.id} sx={{ p: 1.5 }}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: { sm: "center" }, justifyContent: "space-between" }}>
              <Box><Typography fontWeight={700}>{item.name}</Typography><Typography variant="body2" color="text.secondary">{item.note}</Typography>
                {item.size && <Typography variant="caption">{(item.size / 1e9).toFixed(1)} GB</Typography>}</Box>
              <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                <Button component="a" href={item.url} target="_blank" rel="noreferrer">Source</Button>
                {item.installable && <Button variant="outlined" disabled={install.busy || item.installed}
                  onClick={() => void install.submit(item.kind === "node" ? "/nodes/install" : "/models/install", { id: item.id })}>
                  {item.installed ? "Installed" : item.kind === "node" ? "Install nodes" : "Download model"}</Button>}
              </Stack>
            </Stack>
          </Paper>)}
          <JobStatus {...install} />
          <Divider />
          <Typography variant="h6">Installed models</Typography>
          {!models.length ? <Typography color="text.secondary">No installed models reported.</Typography> :
            models.map(model => <Typography key={model} variant="body2" sx={{ overflowWrap: "anywhere" }}>{model}</Typography>)}
          <Typography variant="h6">Supported nodes</Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
            {availableNodes.map(node => <Chip size="small" key={node} label={node} />)}
          </Stack>
        </Stack>}
        {tab === 2 && <AgentKeys />}
      </Box>
    </Paper>
  </Stack>;
}
