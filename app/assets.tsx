import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, TextField, Typography } from "@mui/material";
import AttachFileOutlined from "@mui/icons-material/AttachFileOutlined";
import CloudUploadOutlined from "@mui/icons-material/CloudUploadOutlined";
import InsertDriveFileOutlined from "@mui/icons-material/InsertDriveFileOutlined";
import ViewInArOutlined from "@mui/icons-material/ViewInArOutlined";
import { assetCategories, assetSizeError, canPreviewAsset, type Asset, type AssetCategory } from "../shared/assets";
import { api, message, uploadAsset } from "./api";

const categoryLabels: Record<AssetCategory, string> = { video: "Videos", model3d: "3D Models", image: "Images", other: "Other" };
const formatSize = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
const pickerStyle = { "&:focus-within": { outline: "2px solid", outlineOffset: 2 } };
const fileInputStyle = { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" } as const;

export function AssetPreview({ asset }: { asset: Asset }) {
  const style = { width: "100%", height: "100%", display: "block", objectFit: "contain", aspectRatio: "16 / 9" } as const;
  return <Box sx={{ bgcolor: "background.default", borderRadius: 2, overflow: "hidden" }}>
    {asset.category === "video" && canPreviewAsset(asset.mime_type) ? <video controls preload="metadata" src={asset.url} style={style} aria-label={asset.name} />
      : asset.category === "image" && canPreviewAsset(asset.mime_type) ? <img loading="lazy" src={asset.url} alt={asset.name} style={style} />
      : <Stack alignItems="center" justifyContent="center" spacing={1} sx={{ aspectRatio: "16 / 9", color: "text.secondary" }}>
        {asset.category === "model3d" ? <ViewInArOutlined fontSize="large" /> : <InsertDriveFileOutlined fontSize="large" />}
        <Chip size="small" label={asset.file_ext.toUpperCase() || categoryLabels[asset.category]} />
      </Stack>}
  </Box>;
}

export function AssetLibrary() {
  const [assets, setAssets] = useState<Asset[]>();
  const [category, setCategory] = useState<AssetCategory | "all">("all");
  const [file, setFile] = useState<File>();
  const [name, setName] = useState("");
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [pendingDelete, setPendingDelete] = useState<Asset>();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    api<{ assets: Asset[] }>("/assets").then(({ assets }) => { if (active) setAssets(assets); })
      .catch((error) => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [attempt]);

  function choose(next?: File) {
    if (!next) return;
    const invalid = assetSizeError(next.size);
    setNotice(""); setError(invalid); setFile(invalid ? undefined : next);
  }
  async function upload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setProgress(0); setError(""); setNotice("");
    try {
      const asset = await uploadAsset(file, { name, onProgress: setProgress });
      setAssets((current) => [asset, ...(current ?? [])]); setCategory("all"); setFile(undefined); setName("");
      setNotice("Asset added to your library.");
    } catch (error) { setError(message(error)); }
    finally { setProgress(undefined); }
  }
  async function copyUrl(asset: Asset) {
    setError(""); setNotice("");
    try { await navigator.clipboard.writeText(asset.url); setNotice("Share URL copied. Anyone with the link can access this file."); }
    catch { setError("Your browser blocked clipboard access."); }
  }
  async function remove() {
    if (!pendingDelete) return;
    setDeleting(true); setError(""); setNotice("");
    try {
      await api(`/assets/${pendingDelete.id}`, "DELETE");
      setAssets((current) => current?.filter((asset) => asset.id !== pendingDelete.id)); setNotice("Asset deleted.");
    } catch (error) { setError(message(error)); }
    finally { setDeleting(false); setPendingDelete(undefined); }
  }
  const displayed = assets?.filter((asset) => category === "all" || asset.category === category);
  return <>
    <div className="page-heading"><span className="eyebrow">WORKSPACE MEDIA</span><h1>Asset Library</h1><p>Store videos, images, 3D models, and other files. Reuse them across your campaigns.</p></div>
    {error && <Alert sx={{ mb: 2 }} severity="error" onClose={() => setError("")}>{error}</Alert>}
    {notice && <Alert sx={{ mb: 2 }} severity="success" onClose={() => setNotice("")}>{notice}</Alert>}
    <form className="panel" onSubmit={upload}>
      <Stack spacing={2}>
        <div className="section-head"><h2>Upload an asset</h2><Chip size="small" label="Up to 10 MB" /></div>
        <Stack spacing={1} alignItems="center" sx={{ p: 3, textAlign: "center", border: 1, borderStyle: "dashed", borderRadius: 2, borderColor: dragging ? "primary.main" : "divider", bgcolor: "background.default" }}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); if (progress === undefined) choose(e.dataTransfer.files[0]); }}>
          <CloudUploadOutlined color="primary" />
          <Typography>{file?.name ?? "Drag a file here or choose one to upload."}</Typography>
          <Button component="label" tabIndex={-1} sx={pickerStyle} variant="outlined" disabled={progress !== undefined}>Choose file
            <input type="file" aria-label="Choose file" style={fileInputStyle} disabled={progress !== undefined}
              onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
          </Button>
        </Stack>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          <TextField fullWidth label="Display name (optional)" value={name} disabled={progress !== undefined} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
          <Button type="submit" variant="contained" disabled={!file || !assets || progress !== undefined}>{progress !== undefined ? "Uploading…" : "Upload"}</Button>
        </Stack>
        {progress !== undefined && <LinearProgress aria-label="Upload progress" variant={progress < 100 ? "determinate" : "indeterminate"} value={progress} />}
      </Stack>
    </form>
    <Stack direction="row" spacing={0} gap={1} flexWrap="wrap" sx={{ my: 2 }} aria-label="Filter assets">
      {(["all", ...assetCategories] as const).map((value) => <Chip key={value} label={value === "all" ? "All" : categoryLabels[value]}
        color={category === value ? "primary" : "default"} variant={category === value ? "filled" : "outlined"} aria-pressed={category === value} onClick={() => setCategory(value)} />)}
    </Stack>
    {!displayed ? error ? <Button onClick={() => { setError(""); setAttempt((current) => current + 1); }}>Retry loading assets</Button> : <CircularProgress size={22} aria-label="Loading assets" />
      : !displayed.length ? <Alert severity="info">{category === "all" ? "No assets yet. Upload a file to get started." : "No assets in this category."}</Alert>
      : <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 250px), 1fr))", gap: 2 }}>
        {displayed.map((asset) => <Stack component="article" className="panel" key={asset.id} spacing={1.5}>
          <AssetPreview asset={asset} />
          <div><Typography component="h3" fontWeight={700} sx={{ overflowWrap: "anywhere" }}>{asset.name}</Typography>
            <Typography variant="body2" color="text.secondary">{formatSize(asset.size_bytes)}</Typography></div>
          <Stack direction="row" gap={0.5} flexWrap="wrap">
            <Button size="small" href={`/api/assets/${asset.id}/file?download=1`}>Download</Button>
            <Button size="small" onClick={() => copyUrl(asset)}>Copy URL</Button>
            <Button size="small" color="error" onClick={() => setPendingDelete(asset)}>Delete</Button>
          </Stack>
        </Stack>)}
      </Box>}
    <Dialog open={Boolean(pendingDelete)} onClose={() => !deleting && setPendingDelete(undefined)}>
      <DialogTitle>Delete {pendingDelete?.name}?</DialogTitle>
      <DialogContent>This removes the file from drafts and disables its share URL.</DialogContent>
      <DialogActions><Button disabled={deleting} onClick={() => setPendingDelete(undefined)}>Cancel</Button>
        <Button disabled={deleting} color="error" onClick={remove}>Delete asset</Button></DialogActions>
    </Dialog>
  </>;
}

export function PostAsset({ asset, assets, assetError, campaignId, onAttach, automatic }: {
  asset?: Asset | null; assets?: Asset[]; assetError: string; campaignId: string; onAttach: (id: string | null, uploaded?: Asset) => Promise<void>; automatic: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function attach(id: string | null, file?: File) {
    setBusy(true); setError("");
    try {
      const uploaded = file ? await uploadAsset(file, { campaignId }) : undefined;
      await onAttach(uploaded?.id ?? id, uploaded);
      setOpen(false);
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void attach(null, file);
  }
  return <Stack spacing={1} alignItems="flex-start" sx={{ my: 1.5 }}>
    {asset && <>
      <Box sx={{ width: "100%", maxWidth: 320 }}><AssetPreview asset={asset} /></Box>
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>Attached: {asset.name}</Typography>
      {(!automatic || !["video", "image"].includes(asset.category)) && <Typography variant="caption" color="text.secondary">
        Download this attachment to include it manually on the social platform.
      </Typography>}
    </>}
    {!open && error && <Alert severity="error">{error}</Alert>}
    <Stack direction="row" gap={1} flexWrap="wrap">
      <Button size="small" disabled={busy} startIcon={<AttachFileOutlined />} onClick={() => { setChoice(asset?.id ?? ""); setError(""); setOpen(true); }}>{asset ? "Change attachment" : "Attach media"}</Button>
      {asset && <><Button size="small" href={`/api/assets/${asset.id}/file?download=1`}>Download attachment</Button>
        <Button size="small" disabled={busy} onClick={() => attach(null)}>Detach</Button></>}
    </Stack>
    <Dialog open={open} onClose={() => !busy && setOpen(false)} fullWidth maxWidth="xs">
      <DialogTitle>Attach media</DialogTitle>
      <DialogContent><Stack spacing={2} pt={1}>
        {assetError && <Alert severity="error">{assetError}</Alert>}
        {assets?.length ? <TextField select label="Choose from Asset Library" value={choice} onChange={(e) => setChoice(e.target.value)} disabled={busy}>
          <MenuItem value="">Select a file</MenuItem>
          {assets.map((file) => <MenuItem key={file.id} value={file.id}>{file.name} · {formatSize(file.size_bytes)}</MenuItem>)}
        </TextField> : <Typography variant="body2" color="text.secondary">{assets ? "Your Asset Library is empty." : !assetError && "Loading assets…"}</Typography>}
        <Button component="label" tabIndex={-1} sx={pickerStyle} variant="outlined" disabled={busy} startIcon={<CloudUploadOutlined />}>Upload and attach a file
          <input type="file" aria-label="Upload and attach a file" style={fileInputStyle} disabled={busy} onChange={upload} />
        </Button>
        {busy && <LinearProgress aria-label="Saving attachment" />}
        {error && <Alert severity="error">{error}</Alert>}
      </Stack></DialogContent>
      <DialogActions><Button disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
        <Button disabled={busy || !choice} variant="contained" onClick={() => attach(choice)}>Attach selected</Button></DialogActions>
    </Dialog>
  </Stack>;
}
