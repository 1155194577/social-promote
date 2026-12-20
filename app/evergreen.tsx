import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Chip, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from "@mui/material";
import { platformIds, platforms, type Platform } from "../shared/catalog";
import { winnerMetrics, type EvergreenRule, type PostingWindow } from "../shared/evergreen";
import { api, message } from "./api";
import { ProductPicker } from "./product-picker";

type View = { rules: EvergreenRule[]; windows: Record<Platform, PostingWindow[]> };
const stamp = (seconds: number) => new Date(seconds * 1000).toLocaleString();

function PlatformRule({ rule, save }: { rule?: EvergreenRule; save: (values: Record<string, unknown>) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await save({ metric: data.get("metric"), minimum: Number(data.get("minimum")), intervalDays: Number(data.get("interval")), enabled: data.has("enabled") });
    } finally { setBusy(false); }
  }
  return <Stack component="form" spacing={2} onSubmit={submit} className="panel">
    <Typography component="h2" variant="h6">Evergreen winner rule</Typography>
    <TextField name="metric" label="Winner metric" select defaultValue={rule?.metric ?? "clicks"}>
      {winnerMetrics.map((metric) => <MenuItem key={metric} value={metric}>{metric === "engagement" ? "Engagement (likes, comments and shares)" : metric}</MenuItem>)}
    </TextField>
    <TextField name="minimum" label="Minimum score" type="number" required defaultValue={rule?.minimum ?? 1} slotProps={{ htmlInput: { min: 1, max: 1000000, step: 1 } }} />
    <TextField name="interval" label="Days between reposts" type="number" required defaultValue={rule?.interval_days ?? 7} slotProps={{ htmlInput: { min: 1, max: 90, step: 1 } }} />
    <FormControlLabel control={<Switch name="enabled" defaultChecked={rule ? !!rule.enabled : true} />} label="Enable automatic reposts" />
    <Button type="submit" variant="contained" disabled={busy}>{rule ? "Save rule" : "Create rule"}</Button>
  </Stack>;
}

function ProductRules({ campaign }: { campaign: string }) {
  const [view, setView] = useState<View>();
  const [platform, setPlatform] = useState<Platform>("x");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const base = `/evergreen/${campaign}`;
  const fetchView = () => api<View>(base);
  useEffect(() => {
    let active = true;
    api<View>(base).then((result) => { if (active) setView(result); }).catch((error) => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [base]);
  const rule = view?.rules.find((item) => item.platform === platform);
  async function save(values: Record<string, unknown>) {
    setSaved(false);
    setError("");
    try {
      await api(`${base}/${platform}`, "PUT", values);
      setView(await fetchView());
      setSaved(true);
    } catch (error) { setError(message(error)); }
  }
  return <Stack spacing={2}>
    {error && <Alert severity="error">{error}</Alert>}
    {saved && <Alert severity="success">Rule saved. Enabled rules are evaluated automatically.</Alert>}
    <TextField select label="Platform" value={platform} onChange={(e) => { setPlatform(e.target.value as Platform); setSaved(false); }} fullWidth>
      {platformIds.map((id) => <MenuItem key={id} value={id}>{platforms[id].name}</MenuItem>)}
    </TextField>
    {view && <>
      <Stack className="panel" spacing={1}>
        <Typography component="h2" variant="h6">Recommended posting windows</Typography>
        <Typography variant="body2">UTC hours ranked by recent clicks and conversions. Suggested defaults fill in missing history.</Typography>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {view.windows[platform].map(({ hour, basis }) => <Chip key={hour} label={`${String(hour).padStart(2, "0")}:00 UTC · ${basis === "history" ? "Recent traffic" : "Suggested"}`} />)}
        </Stack>
        {rule?.last_scheduled_at && <Typography variant="body2">Last queued slot: {stamp(rule.last_scheduled_at)}</Typography>}
        {rule?.enabled === 1 && <Typography variant="body2">Next evaluation: {stamp(rule.next_check)}</Typography>}
        {rule?.reason && <Typography variant="body2">{rule.reason}</Typography>}
        <Button onClick={async () => {
          try { setView(await fetchView()); }
          catch (error) { setError(message(error)); }
        }}>Refresh rule activity</Button>
      </Stack>
      {!["x", "linkedin", "threads"].includes(platform) ? <Alert severity="info">Automatic reposting requires a supported publishing connection. Use these recommended hours with the platform’s copy pack.</Alert>
        : <PlatformRule key={platform} rule={rule} save={save} />}
    </>}
  </Stack>;
}

export function Evergreen() {
  const [campaign, setCampaign] = useState("");
  return <Stack spacing={2}>
    <Typography variant="h4" component="h1">Smart best-time auto-reposting</Typography>
    <Typography color="text.secondary">Give published winners a fresh AI hook. An enabled rule queues at most one repost per interval for a connected publishing account. Each queued repost uses one publishing allowance or beta credit.</Typography>
    <ProductPicker value={campaign} setValue={setCampaign} />
    {campaign && <ProductRules key={campaign} campaign={campaign} />}
  </Stack>;
}
