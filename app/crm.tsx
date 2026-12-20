import { useEffect, useState, type FormEvent } from "react";
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper,
  Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography,
} from "@mui/material";
import { api, message, type CrmItem, type CrmMoney, type CrmPipeline, type CrmStage } from "./api";
import { LeadScores } from "./decisions";
import { useLanguage } from "./i18n";

const stages: { id: CrmStage; label: string }[] = [
  { id: "new", label: "New" }, { id: "contacted", label: "Contacted" }, { id: "qualified", label: "Qualified" },
  { id: "won", label: "Won" }, { id: "lost", label: "Lost" },
];
const dimensions = [
  { key: "byPlatform", label: "Platform" }, { key: "byPost", label: "Post / variant" }, { key: "byCountry", label: "Country" },
] as const;
const currencyAmount = (cents: number, currency: string) => new Intl.NumberFormat(undefined, {
  style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(cents / 100);
const amountList = (totals: CrmMoney[], key: "openPipelineCents" | "wonRevenueCents") =>
  totals.map((total) => currencyAmount(total[key], total.currency)).join(" · ") || "—";

function StagePicker({ item, disabled, change }: { item: CrmItem; disabled: boolean; change: (stage: CrmStage) => void }) {
  return <TextField select label="Stage" value={item.stage} disabled={disabled} onChange={(event) => change(event.target.value as CrmStage)}
    sx={{ minWidth: 120 }}>
    {stages.map(({ id, label }) => <MenuItem key={id} value={id}>{label}</MenuItem>)}
  </TextField>;
}

function DealValue({ item, disabled, save }: { item: CrmItem; disabled: boolean; save: (value: string, currency: string) => void }) {
  const savedValue = (item.value_cents / 100).toFixed(2);
  const [value, setValue] = useState(savedValue);
  const [currency, setCurrency] = useState(item.currency);
  return <Stack component="form" direction="row" spacing={0.75} alignItems="center"
    onSubmit={(event: FormEvent) => { event.preventDefault(); save(value, currency); }}>
    <TextField label="Value" value={value} onChange={(event) => setValue(event.target.value)} required disabled={disabled}
      slotProps={{ htmlInput: { inputMode: "decimal", pattern: "\\d+(?:[.]\\d{1,2})?", maxLength: 17 } }} sx={{ minWidth: 85, flex: 1 }} />
    <TextField label="Currency" value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} required disabled={disabled}
      slotProps={{ htmlInput: { pattern: "[A-Z]{3}", maxLength: 3 } }} sx={{ width: 76, flexShrink: 0 }} />
    <Button type="submit" size="small" disabled={disabled || value === savedValue && currency === item.currency}>Save</Button>
  </Stack>;
}

function Attribution({ item }: { item: CrmItem }) {
  return <Stack direction="row" useFlexGap flexWrap="wrap" gap={0.5}>
    {[item.platform, item.variant && `Variant ${item.variant}`, item.country, item.source].map((label, index) =>
      label && <Chip key={index} size="small" label={label} />)}
    {item.post_hook && <Typography variant="caption" color="text.secondary" sx={{ width: "100%", overflowWrap: "anywhere" }}>
      {item.campaign_title && `${item.campaign_title} · `}{item.post_hook}
    </Typography>}
  </Stack>;
}

function LeadIdentity({ item }: { item: CrmItem }) {
  return <Box sx={{ overflowWrap: "anywhere" }}>
    <Typography fontWeight={700}>{item.name}</Typography>
    <Typography variant="body2" color="text.secondary">{item.email}{item.company && ` · ${item.company}`}</Typography>
    {item.lead_notes && <Typography variant="caption" color="text.secondary">{item.lead_notes}</Typography>}
  </Box>;
}

function AddLead({ campaigns, busy, error, close, add }: {
  campaigns: CrmPipeline["campaigns"]; busy: boolean; error: string; close: () => void; add: (fields: Record<string, string>) => void;
}) {
  const [campaign, setCampaign] = useState("");
  return <Dialog open onClose={busy ? undefined : close} fullWidth maxWidth="sm">
    <form onSubmit={(event) => {
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
      if (!fields.value) delete fields.value;
      add(fields);
    }}>
      <DialogTitle>Add lead</DialogTitle>
      <DialogContent><Stack spacing={2} sx={{ pt: 1 }}>
        {error && <Alert severity="error">{error}</Alert>}
        <TextField name="name" label="Name" required slotProps={{ htmlInput: { maxLength: 120 } }} />
        <TextField name="email" label="Email" type="email" required slotProps={{ htmlInput: { maxLength: 254 } }} />
        <TextField name="company" label="Company" slotProps={{ htmlInput: { maxLength: 160 } }} />
        <TextField name="campaignId" select label="Campaign" value={campaign} onChange={(event) => setCampaign(event.target.value)}>
          <MenuItem value="">No campaign</MenuItem>
          {campaigns.map(({ id, title }) => <MenuItem key={id} value={id}>{title}</MenuItem>)}
        </TextField>
        {campaign && <TextField name="clickToken" label="Tracked click token (optional)"
          helperText="Only link the customer’s sp_click token with their permission." slotProps={{ htmlInput: { maxLength: 43 } }} />}
        <TextField name="targetCountry" label="Target country (optional)" placeholder="e.g. US"
          slotProps={{ htmlInput: { maxLength: 2, pattern: "[A-Za-z]{2}" } }} />
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
          <TextField name="value" label="Initial deal value" fullWidth
            slotProps={{ htmlInput: { inputMode: "decimal", pattern: "\\d+(?:[.]\\d{1,2})?", maxLength: 17 } }} />
          <TextField name="currency" label="Currency" defaultValue="USD" required
            slotProps={{ htmlInput: { pattern: "[A-Za-z]{3}", maxLength: 3 } }} />
        </Stack>
        <TextField name="notes" label="Lead notes" multiline minRows={2} slotProps={{ htmlInput: { maxLength: 3000 } }} />
      </Stack></DialogContent>
      <DialogActions><Button onClick={close} disabled={busy}>Cancel</Button><Button type="submit" variant="contained" disabled={busy}>Add lead</Button></DialogActions>
    </form>
  </Dialog>;
}

function CaptureSetup({ campaigns, close }: { campaigns: CrmPipeline["campaigns"]; close: () => void }) {
  const [campaign, setCampaign] = useState(campaigns[0]?.id ?? "");
  const endpoint = `${location.origin}/api/public/leads/${encodeURIComponent(campaign)}`;
  const embed = `<iframe title="Get in touch" width="100%" height="490" style="border:0"></iframe>
<script>
(() => {
  const frame = document.currentScript.previousElementSibling;
  const url = new URL(${JSON.stringify(`${endpoint}/form`)});
  const source = new URLSearchParams(location.search);
  for (const key of ['utm_source', 'utm_content', 'sp_click', 'variant']) {
    if (source.has(key)) url.searchParams.set(key, source.get(key));
  }
  frame.src = url.href;
})();
</script>`;
  const webhook = `curl -X POST '${endpoint}' \\
  -H 'Content-Type: application/json' \\
  -d '{"name":"Alex Lee","email":"alex@example.com","sp_click":"<token from landing page>"}'`;
  const snippetStyle = { p: 2, m: 0, overflow: "auto", bgcolor: "action.hover", borderRadius: 1 };
  return <Dialog open onClose={close} fullWidth maxWidth="md">
    <DialogTitle>Embed / Webhook</DialogTitle>
    <DialogContent><Stack spacing={2} sx={{ pt: 1 }}>
      {!campaign ? <Alert severity="info">Create a campaign before setting up public lead capture.</Alert> : <>
        <TextField select label="Campaign" value={campaign} onChange={(event) => setCampaign(event.target.value)}>
          {campaigns.map(({ id, title }) => <MenuItem key={id} value={id}>{title}</MenuItem>)}
        </TextField>
        <Typography variant="h6">Embed on your campaign landing page</Typography>
        <Typography variant="body2">Paste this snippet where the form should appear. It passes the tracked link’s attribution from the landing page to the form.</Typography>
        <Box component="pre" aria-label="Form embed snippet" sx={snippetStyle}>{embed}</Box>
        <Typography variant="h6">JSON webhook</Typography>
        <Typography variant="body2">Send the visitor’s short-link token with the lead for click attribution. If no token is available, send <code>utm_source</code> and <code>utm_content</code>.</Typography>
        <Box component="pre" aria-label="Webhook example" sx={snippetStyle}>{webhook}</Box>
      </>}
    </Stack></DialogContent>
    <DialogActions><Button onClick={close}>Close</Button></DialogActions>
  </Dialog>;
}

export function Crm() {
  const { t } = useLanguage();
  const [pipeline, setPipeline] = useState<CrmPipeline>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"board" | "table" | "scores">("board");
  const [dimension, setDimension] = useState<typeof dimensions[number]["key"]>("byPlatform");
  const [dialog, setDialog] = useState<"add" | "capture" | null>(null);
  const [deleting, setDeleting] = useState<CrmItem | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api<CrmPipeline>("/crm/pipeline").then((data) => { if (active) setPipeline(data); })
      .catch((failure: unknown) => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, [loadAttempt]);

  const change = async (path: string, method: string, data?: unknown, close?: () => void) => {
    setBusy(true);
    setError("");
    setDialogError("");
    try {
      await api(path, method, data);
      close?.();
    } catch (failure) {
      (close ? setDialogError : setError)(message(failure));
      setBusy(false);
      return;
    }
    try {
      setPipeline(await api<CrmPipeline>("/crm/pipeline"));
    } catch (failure) {
      setError(message(failure));
    } finally { setBusy(false); }
  };
  const patchDeal = (item: CrmItem, changes: { stage: CrmStage } | { value: string; currency: string }) =>
    void change(`/crm/deals/${item.id}`, "PATCH", changes);
  const controls = (item: CrmItem) => ({
    stage: <StagePicker item={item} disabled={busy} change={(stage) => patchDeal(item, { stage })} />,
    value: <DealValue key={`${item.value_cents}:${item.currency}`} item={item} disabled={busy}
      save={(value, currency) => patchDeal(item, { value, currency })} />,
  });
  const summary = pipeline?.summary;
  return <Stack spacing={3}>
    <div className="page-heading"><span className="eyebrow">{t("crm.label")}</span><h1>{t("nav.crm")}</h1>
      <p>{t("crm.description")}</p></div>
    {error && <Alert severity="error" action={<Button color="inherit" onClick={() => { setError(""); setLoadAttempt((attempt) => attempt + 1); }}>Reload</Button>}>{error}</Alert>}
    {!summary || !pipeline ? (!error && <CircularProgress aria-label="Loading pipeline" />) : <>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
        <Button variant="contained" onClick={() => { setDialogError(""); setDialog("add"); }}>Add Lead</Button>
        <Button variant="outlined" onClick={() => setDialog("capture")}>Embed / Webhook</Button>
      </Stack>
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", lg: "repeat(4, minmax(0, 1fr))" } }}>
        {[
          ["Total Leads", summary.totalLeads], ["Open Pipeline", amountList(summary.byCurrency, "openPipelineCents")],
          ["Closed-Won Revenue", amountList(summary.byCurrency, "wonRevenueCents")],
          ["Win Rate", new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(summary.winRate)],
        ].map(([label, value]) => <Paper key={label} variant="outlined" sx={{ p: 2 }}>
          <Typography variant="body2" color="text.secondary">{label}</Typography>
          <Typography variant="h6" sx={{ overflowWrap: "anywhere" }}>{value}</Typography>
        </Paper>)}
      </Box>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="h6" component="h2">Revenue attribution</Typography>
        <Tabs value={dimension} onChange={(_, value) => setDimension(value)} aria-label="Attribution dimension" variant="scrollable" scrollButtons="auto">
          {dimensions.map(({ key, label }) => <Tab key={key} value={key} label={label} />)}
        </Tabs>
        {!summary[dimension].length ? <Typography color="text.secondary" sx={{ py: 2 }}>No attribution data yet.</Typography> :
          <TableContainer><Table size="small" aria-label="Revenue attribution">
            <TableHead><TableRow><TableCell>{dimensions.find(({ key }) => key === dimension)?.label}</TableCell>
              <TableCell align="right">Leads</TableCell><TableCell align="right">Open pipeline</TableCell><TableCell align="right">Won revenue</TableCell>
            </TableRow></TableHead>
            <TableBody>{summary[dimension].map((entry) => <TableRow key={entry.key}>
              <TableCell component="th" scope="row" sx={{ overflowWrap: "anywhere" }}>{entry.label}</TableCell><TableCell align="right">{entry.leads}</TableCell>
              <TableCell align="right">{amountList(entry.byCurrency, "openPipelineCents")}</TableCell>
              <TableCell align="right">{amountList(entry.byCurrency, "wonRevenueCents")}</TableCell>
            </TableRow>)}</TableBody>
          </Table></TableContainer>}
      </Paper>
      <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" spacing={1}>
        <Typography variant="h6" component="h2">Deals ({summary.totalDeals})</Typography>
        <Tabs value={view} onChange={(_, value) => setView(value)} aria-label="Deal view" variant="scrollable" scrollButtons="auto" sx={{ maxWidth: "100%" }}>
          <Tab value="board" label="Pipeline Board" /><Tab value="table" label="Table View" /><Tab value="scores" label="Next best actions" />
        </Tabs>
      </Stack>
      {view === "scores" ? <LeadScores /> : view === "board" ? <Box sx={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(290px, 1fr))", gap: 1.5, overflowX: "auto", pb: 1 }}>
        {stages.map(({ id, label }) => <Paper key={id} variant="outlined" sx={{ p: 1.5, bgcolor: "background.default" }}>
          <Typography fontWeight={700} sx={{ mb: 1 }}>{label} ({summary.byStage[id]})</Typography>
          <Stack spacing={1}>{pipeline.items.filter((item) => item.stage === id).map((item) => {
            const edit = controls(item);
            return <Paper key={item.id} variant="outlined" sx={{ p: 1.25 }}><Stack spacing={1.25}>
              <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{item.title}</Typography>
              <LeadIdentity item={item} /><Attribution item={item} />{edit.stage}{edit.value}
            </Stack></Paper>;
          })}
          {summary.byStage[id] === 0 && <Typography variant="body2" color="text.secondary">No deals</Typography>}</Stack>
        </Paper>)}
      </Box> : <TableContainer component={Paper} variant="outlined"><Table size="small" aria-label="Deals">
        <TableHead><TableRow>{["Lead", "Deal", "Attribution", "Stage", "Deal value", "Actions"].map((label) =>
          <TableCell key={label}>{label}</TableCell>)}</TableRow></TableHead>
        <TableBody>{pipeline.items.map((item) => {
          const edit = controls(item);
          return <TableRow key={item.id}>
            <TableCell sx={{ minWidth: 140 }}><LeadIdentity item={item} /></TableCell>
            <TableCell sx={{ minWidth: 110, overflowWrap: "anywhere" }}>{item.title}</TableCell>
            <TableCell sx={{ minWidth: 145 }}><Attribution item={item} /></TableCell><TableCell>{edit.stage}</TableCell>
            <TableCell sx={{ minWidth: 270 }}>{edit.value}</TableCell>
            <TableCell><Button color="error" size="small" disabled={busy} onClick={() => { setDialogError(""); setDeleting(item); }}>Delete</Button></TableCell>
          </TableRow>;
        })}
        {!pipeline.items.length && <TableRow><TableCell colSpan={6}>No deals yet. Add a lead or embed the public form to get started.</TableCell></TableRow>}</TableBody>
      </Table></TableContainer>}
      {dialog === "add" && <AddLead campaigns={pipeline.campaigns} busy={busy} error={dialogError}
        close={() => setDialog(null)} add={(data) => void change("/crm/leads", "POST", data, () => setDialog(null))} />}
      {dialog === "capture" && <CaptureSetup campaigns={pipeline.campaigns} close={() => setDialog(null)} />}
      {deleting && <Dialog open onClose={busy ? undefined : () => setDeleting(null)}>
        <DialogTitle>Delete lead?</DialogTitle>
        <DialogContent>
          {dialogError && <Alert severity="error">{dialogError}</Alert>}
          <Typography>Delete {deleting.name} and their deal? This cannot be undone.</Typography>
        </DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setDeleting(null)}>Cancel</Button>
          <Button disabled={busy} color="error" variant="contained"
            onClick={() => void change(`/crm/leads/${deleting.lead_id}`, "DELETE", undefined, () => setDeleting(null))}>Delete lead</Button>
        </DialogActions>
      </Dialog>}
    </>}
  </Stack>;
}
