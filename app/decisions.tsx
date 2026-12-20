import { useState, type FormEvent } from "react";
import {
  Alert, Box, Button, Chip, CircularProgress, MenuItem, Stack, Tab, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Tabs, TextField, Typography,
} from "@mui/material";
import type { Bandit, BanditsResponse, ScoredLead, TriageResponse } from "../shared/decisions";
import { api, message } from "./api";
import { Heading, useLoad } from "./pages";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const percent = (value: number) => `${number.format(value * 100)}%`;
const loading = <CircularProgress size={22} aria-label="Loading decision data" />;

function BanditTable({ title, bandit }: { title: string; bandit: Bandit }) {
  return <section className="panel">
    <h2>{title}</h2>
    {!bandit.arms.length ? <p>No eligible arms yet.</p> : <>
      {!bandit.arms.some((arm) => arm.clicks) && <p>No eligible clicks yet; all arms start with equal allocation.</p>}
      <TableContainer>
        <Table size="small" aria-label={title} sx={{ minWidth: 570 }}>
          <TableHead><TableRow>
            <TableCell>Arm</TableCell><TableCell align="right">Clicks</TableCell><TableCell align="right">Conversions</TableCell>
            <TableCell align="right">Estimated rate</TableCell><TableCell align="right">Win probability</TableCell><TableCell align="right">Allocation</TableCell>
          </TableRow></TableHead>
          <TableBody>{bandit.arms.map((arm) => <TableRow key={arm.id}>
            <TableCell component="th" scope="row">{arm.label}</TableCell><TableCell align="right">{arm.clicks}</TableCell>
            <TableCell align="right">{arm.conversions}</TableCell><TableCell align="right">{percent(arm.posteriorRate)}</TableCell>
            <TableCell align="right">{percent(arm.winProbability)}</TableCell><TableCell align="right"><strong>{percent(arm.allocation)}</strong></TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </TableContainer>
      <Stack direction="row" flexWrap="wrap" gap={1} mt={2}>
        <Chip size="small" label={`Expected regret: ${bandit.expectedRegretPer1000 === null ? "—" : `${number.format(bandit.expectedRegretPer1000)} conversions / 1,000 clicks`}`} />
        <Chip size="small" label={`Estimated lift: ${bandit.estimatedLift === null ? "—" : percent(bandit.estimatedLift)}`} />
      </Stack>
    </>}
  </section>;
}

function Bandits() {
  const [campaignId, setCampaignId] = useState("");
  const { data, error, refresh } = useLoad<BanditsResponse>(`/decisions/bandits?campaignId=${encodeURIComponent(campaignId)}`, 25000);
  return <Stack spacing={2}>
    {error && <Alert severity="error">{error}</Alert>}
    {!data ? !error && loading : !data.campaignId ? <Alert severity="info">Create a campaign to get allocation recommendations.</Alert> : <>
      <Stack direction="row" alignItems="center" spacing={1}>
        <TextField label="Campaign" select value={campaignId || data.campaignId} onChange={(e) => setCampaignId(e.target.value)} sx={{ flex: 1, maxWidth: 420 }}>
          {data.campaigns.map((campaign) => <MenuItem key={campaign.id} value={campaign.id}>{campaign.title}</MenuItem>)}
        </TextField>
        <Button onClick={refresh}>Refresh</Button>
      </Stack>
      <Alert severity="info">Recommendations do not reroute clicks or schedule posts. Lift compares the recommended mix with the observed mix; regret estimates what the observed mix loses versus always picking the best arm. Neither controls for audience or timing differences.</Alert>
      {campaignId && campaignId !== data.campaignId ? !error && loading : <>
        {!data.experiments.length && <Alert severity="info">Start an A/B test on a campaign draft to see variant recommendations.</Alert>}
        {data.experiments.map(({ postId, label, bandit }) => <BanditTable key={postId} title={`${label} A/B variants`} bandit={bandit} />)}
        <BanditTable title="Social platforms" bandit={data.platforms} />
        <BanditTable title="Posting windows (UTC)" bandit={data.windows} />
        <Typography variant="body2" color="text.secondary">
          Windows use the most recent recorded publication of that variant before each click, not the time the link was clicked.
          {data.unattributedWindowClicks > 0 && ` ${number.format(data.unattributedWindowClicks)} ${data.unattributedWindowClicks === 1 ? "click" : "clicks"} had no known publication time.`}
        </Typography>
      </>}
    </>}
  </Stack>;
}

function CRM() {
  const { data, error, refresh } = useLoad<{ leads: ScoredLead[] }>("/decisions/lead-scores");
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState("");
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    setBusy(true); setWriteError("");
    try {
      await api("/decisions/lead-scores", "POST", { ...Object.fromEntries(values), dealValue: Number(values.get("dealValue")) });
      form.reset();
      refresh();
    } catch (error) { setWriteError(message(error)); }
    finally { setBusy(false); }
  }
  return <Stack spacing={2}>
    <section className="panel"><h2>Add a lead</h2>
      <p>Link the customer’s <code>sp_click</code> token to pull first-party attribution from that campaign. Only link a browser’s activity when you have permission to do so.</p>
      <Stack component="form" spacing={2} onSubmit={create}>
        <Box className="layout-2">
          <TextField name="name" label="Name" required slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField name="email" label="Email" type="email" required slotProps={{ htmlInput: { maxLength: 254 } }} />
          <TextField name="dealValue" label="Deal value (USD)" type="number" slotProps={{ htmlInput: { min: 0, max: 100000000, step: 1 } }} />
          <TextField name="targetCountry" label="Target country" placeholder="e.g. US" slotProps={{ htmlInput: { maxLength: 2, pattern: "[A-Za-z]{2}" } }} />
        </Box>
        <TextField name="clickToken" label="Tracked click token (optional)" slotProps={{ htmlInput: { maxLength: 43 } }} />
        {writeError && <Alert severity="error">{writeError}</Alert>}
        <Button type="submit" variant="contained" disabled={busy} sx={{ alignSelf: "flex-start" }}>Add lead</Button>
      </Stack>
    </section>
    <section className="panel">
      <div className="section-head"><div><h2>Next best actions</h2><p>Leads are sorted by next action priority, then score.</p></div><Button onClick={refresh}>Refresh</Button></div>
      {error && <Alert severity="error">{error}</Alert>}
      {!data ? !error && loading : !data.leads.length ? <p>No leads yet.</p> :
        <Stack divider={<Box sx={{ borderBottom: 1, borderColor: "divider" }} />} spacing={2}>
          {data.leads.map((lead) => <Stack key={lead.id} spacing={1}>
            <Stack direction="row" flexWrap="wrap" alignItems="center" gap={1}>
              <Typography component="h3" fontWeight={700} sx={{ overflowWrap: "anywhere" }}>{lead.name}</Typography>
              <Chip size="small" variant="outlined" label={`${lead.score}/100`} />
              <Chip size="small" color={lead.priority === 0 ? "primary" : "default"} label={lead.nextAction} />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{lead.email}{lead.campaign && ` · ${lead.campaign}`}</Typography>
            <Stack direction="row" flexWrap="wrap" gap={0.7}>
              {lead.reasons.map(({ factor, label, points }) => <Chip variant="outlined" size="small" key={factor} label={`${label} +${points}`} />)}
            </Stack>
          </Stack>)}
        </Stack>}
    </section>
  </Stack>;
}

function Support() {
  const { data, error, refresh } = useLoad<TriageResponse>("/decisions/triage");
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState("");
  async function save(e: FormEvent<HTMLFormElement>, settings: boolean) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    setBusy(true); setWriteError("");
    try {
      await api("/decisions/triage", settings ? "PATCH" : "POST", settings ? { threshold: Number(values.get("threshold")) / 100 } :
        { ...Object.fromEntries(values), dealValue: Number(values.get("dealValue")) });
      if (!settings) form.reset();
      refresh();
    } catch (error) { setWriteError(message(error)); }
    finally { setBusy(false); }
  }
  return <Stack spacing={2}>
    {error && <Alert severity="error">{error}</Alert>}
    {writeError && <Alert severity="error">{writeError}</Alert>}
    {!data ? !error && loading : <>
      <section className="panel">
        <h2>Confidence gate</h2>
        <p>Matching replies are approved into this queue, not sent. Negative or frustrated messages, urgent cases, and deals worth US${number.format(data.highValue)} or more always go to a human. Changes apply to incoming tickets.</p>
        <Stack component="form" direction="row" alignItems="center" gap={1} flexWrap="wrap" onSubmit={(e) => save(e, true)}>
          <TextField key={data.threshold} name="threshold" type="number" label="FAQ confidence (%)" defaultValue={Math.round(data.threshold * 100)}
            required slotProps={{ htmlInput: { min: 50, max: 100, step: 1 } }} />
          <Button type="submit" variant="outlined" disabled={busy}>Save threshold</Button>
        </Stack>
      </section>
      <section className="panel">
        <h2>Triage an inquiry</h2>
        <Stack component="form" spacing={2} onSubmit={(e) => save(e, false)}>
          <Box className="layout-2">
            <TextField name="subject" label="Subject" required slotProps={{ htmlInput: { maxLength: 160 } }} />
            <TextField name="dealValue" label="Deal value (USD)" type="number" slotProps={{ htmlInput: { min: 0, max: 100000000, step: 1 } }} />
          </Box>
          <TextField name="message" label="Customer message" multiline minRows={3} required slotProps={{ htmlInput: { maxLength: 4000 } }} />
          <Button type="submit" variant="contained" disabled={busy} sx={{ alignSelf: "flex-start" }}>Classify inquiry</Button>
        </Stack>
      </section>
      <section className="panel">
        <div className="section-head"><div><h2>Support queue</h2><p>Latest 50 inquiries.</p></div><Button onClick={refresh}>Refresh</Button></div>
        {!data.tickets.length ? <p>No inquiries yet.</p> :
          <Stack divider={<Box sx={{ borderBottom: 1, borderColor: "divider" }} />} spacing={2}>
            {data.tickets.map((ticket) => <Stack key={ticket.id} spacing={1}>
              <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
                <Typography component="h3" fontWeight={700} sx={{ overflowWrap: "anywhere" }}>{ticket.subject}</Typography>
                <Chip size="small" color={ticket.disposition === "auto_queued" ? "success" : "warning"} label={ticket.disposition === "auto_queued" ? "Reply approved & queued" : "Human escalation"} />
              </Stack>
              <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{ticket.message}</Typography>
              <Stack direction="row" flexWrap="wrap" gap={0.7}>
                {[ticket.intent, `Sentiment: ${ticket.sentiment}`, `Urgency: ${ticket.urgency}`, `FAQ match: ${percent(ticket.confidence)}`].map((label) =>
                  <Chip key={label} size="small" variant="outlined" label={label} />)}
              </Stack>
              {ticket.faq && <Typography variant="body2" color="text.secondary">FAQ: {ticket.faq}</Typography>}
              {ticket.reasons.length > 0 && <Typography variant="body2" color="text.secondary">{ticket.reasons.join(" · ")}</Typography>}
              {ticket.reply && <Alert severity="success">{ticket.reply}</Alert>}
            </Stack>)}
          </Stack>}
      </section>
    </>}
  </Stack>;
}

export function DecisionEngine() {
  const [tab, setTab] = useState(0);
  return <>
    <Heading label="RECOMMENDATIONS" title="Decision Engine">Allocate traffic, prioritize follow-ups, and route customer inquiries.</Heading>
    <Tabs aria-label="Decision Engine views" value={tab} onChange={(_, value: number) => setTab(value)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2 }}>
      {["Bandits", "Lead scoring CRM", "Support triage"].map((label, i) => <Tab key={label} id={`decision-tab-${i}`} aria-controls={`decision-view-${i}`} label={label} />)}
    </Tabs>
    {[<Bandits />, <CRM />, <Support />].map((view, i) => <Box key={i} role="tabpanel" hidden={tab !== i} id={`decision-view-${i}`} aria-labelledby={`decision-tab-${i}`}>{tab === i && view}</Box>)}
  </>;
}
