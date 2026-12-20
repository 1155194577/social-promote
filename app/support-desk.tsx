import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Chip, MenuItem, Stack, TextField, Typography } from "@mui/material";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import { platformIds, platforms } from "../shared/catalog";
import { categories, statuses, urgencies, type Faq, type Ticket } from "../shared/support";
import { api, message } from "./api";
import { ProductPicker } from "./product-picker";

const label = (value: string) => value[0].toUpperCase() + value.slice(1);
const fields = (event: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(event.currentTarget));
const ticketPath = (base: string, id: string) => `${base}/tickets/${encodeURIComponent(id)}`;

function Select({ name, title, options, initial }: { name: string; title: string; options: readonly string[]; initial: string }) {
  return <TextField select name={name} label={title} defaultValue={initial} fullWidth>
    {options.map((item) => <MenuItem key={item} value={item}>{label(item)}</MenuItem>)}
  </TextField>;
}

export function SupportWidget({ campaign }: { campaign: string }) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [busy, setBusy] = useState(false);
  const endpoint = `/public/support/${encodeURIComponent(campaign)}`;
  useEffect(() => {
    let active = true;
    api<{ title: string }>(endpoint).then((data) => { if (active) setTitle(data.title); })
      .catch((error) => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [endpoint]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = fields(event);
    setError("");
    setBusy(true);
    try { setReceipt((await api<{ id: string }>(endpoint, "POST", values)).id); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <Box component="main" maxWidth={520} mx="auto" p={2}>
    <Typography variant="h5" component="h1" mb={2}>{title ? `Contact ${title} support` : "Contact support"}</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    {receipt ? <Alert severity="success">Your ticket was received. Reference: {receipt}</Alert> : title &&
      <Stack component="form" spacing={2} mt={2} onSubmit={submit}>
        <TextField name="name" label="Name" autoComplete="name" required slotProps={{ htmlInput: { maxLength: 100 } }} />
        <TextField name="email" label="Email" type="email" autoComplete="email" required slotProps={{ htmlInput: { maxLength: 254 } }} />
        <Select name="category" title="Category" options={categories} initial="support" />
        <TextField name="message" label="How can we help?" multiline minRows={4} required slotProps={{ htmlInput: { maxLength: 3000 } }} />
        <Button variant="contained" type="submit" disabled={busy}>Submit support ticket</Button>
      </Stack>}
  </Box>;
}

function TicketCard({ base, ticket, reload, refresh }: { base: string; ticket: Ticket; reload: () => Promise<void>; refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState(ticket.draft ?? "");
  const [handoff, setHandoff] = useState(ticket.handoff ?? "");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const path = ticketPath(base, ticket.id);
  const source = ticket.source === "form" ? "Support form" : `${ticket.platform ? platforms[ticket.platform].name : "Social"} ${ticket.source === "dm" ? "DM" : "comment"}`;
  const overdue = ticket.status !== "resolved" && ticket.due_at * 1000 <= Date.now();
  async function action(run: () => Promise<void>, done?: string) {
    setBusy(true);
    setError("");
    setFeedback("");
    try { await run(); if (done) setFeedback(done); }
    catch (error) { setError(message(error)); await reload().catch(() => {}); }
    finally { setBusy(false); }
  }
  const update = (values: Record<string, unknown>) => action(async () => {
    await api(path, "PATCH", values);
    await reload();
  }, "Ticket updated.");
  function triage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update(fields(event));
  }
  const email = ticket.email && `mailto:${ticket.email.split("@").map(encodeURIComponent).join("@")}?subject=${encodeURIComponent("Re: Your support ticket")}&body=${encodeURIComponent(draft)}`;
  return <Accordion disableGutters>
    <AccordionSummary expandIcon={<ExpandMoreRounded />}>
      <Stack gap={1} direction="row" alignItems="center" flexWrap="wrap">
        <strong>{ticket.author}</strong><span>{source}</span><Chip size="small" label={label(ticket.status)} />
        <Chip size="small" label={label(ticket.category)} /><Chip size="small" label={label(ticket.urgency)} />
        {overdue && <Chip size="small" color="error" label="SLA overdue" />}
      </Stack>
    </AccordionSummary>
    <AccordionDetails>
      <Stack spacing={2}>
        <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{ticket.message}</Typography>
        <Typography variant="body2" color="text.secondary">SLA due: {new Date(ticket.due_at * 1000).toLocaleString()}
          {ticket.resolved_at ? ` · Resolved: ${new Date(ticket.resolved_at * 1000).toLocaleString()}` : ""}</Typography>
        {error && <Alert severity="error">{error}</Alert>}
        {feedback && <Alert severity="success">{feedback}</Alert>}
        <Stack component="form" direction={{ xs: "column", md: "row" }} spacing={1} onSubmit={triage} key={`${ticket.category}:${ticket.urgency}:${ticket.status}`}>
          <Select name="category" title="Category" options={categories} initial={ticket.category} />
          <Select name="urgency" title="Urgency" options={urgencies} initial={ticket.urgency} />
          <Select name="status" title="Status" options={statuses} initial={ticket.status} />
          <Button type="submit" disabled={busy}>Save triage</Button>
        </Stack>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          <TextField label="Internal handoff note" value={handoff} onChange={(e) => setHandoff(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <Button disabled={busy} onClick={() => update({ status: "escalated", ...(handoff.trim() ? { handoff } : {}) })}>Hand off to a human</Button>
        </Stack>
        <TextField label="Reply draft" value={draft} onChange={(e) => setDraft(e.target.value)} multiline minRows={3} />
        {ticket.sending !== 0 && <Alert severity="warning">Delivery unconfirmed. Check the original X conversation before sending again.</Alert>}
        {ticket.sent_at && <Typography variant="body2">Reply sent {new Date(ticket.sent_at * 1000).toLocaleString()}</Typography>}
        <Stack gap={1} direction="row" flexWrap="wrap">
          <Button variant="contained" disabled={busy} onClick={() => action(async () => {
            const result = await api<{ draft: string }>(`${path}/draft`, "POST");
            setDraft(result.draft);
            await refresh();
          })}>Draft with AI · 1 generation</Button>
          <Button disabled={busy || !draft.trim()} onClick={() => action(() => navigator.clipboard.writeText(draft), "Reply copied.")}>Copy reply</Button>
          {email && <Button href={email}>Open email composer</Button>}
          {ticket.conversationUrl && <Button href={ticket.conversationUrl} target="_blank" rel="noreferrer">Open conversation</Button>}
          {ticket.canSend && <Button disabled={busy || !draft.trim() || !!ticket.sent_at || ticket.sending !== 0} onClick={() => action(async () => {
            await api(`${path}/send`, "POST", { text: draft });
            await reload();
          }, "Reply sent on X.")}>Send on X</Button>}
        </Stack>
      </Stack>
    </AccordionDetails>
  </Accordion>;
}

type Inbox = { tickets: Ticket[]; faq: Faq[]; more: boolean };

function ProductDesk({ campaign, refresh }: { campaign: string; refresh: () => Promise<void> }) {
  const base = `/support/${campaign}`;
  const [inbox, setInbox] = useState<Inbox>();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const widget = `${location.origin}/support-widget/${campaign}`;
  const embed = `<iframe src="${widget}" title="Contact product support" width="480" height="565" style="max-width:100%;border:0"></iframe>`;
  const endpoint = `${base}?page=${page}${status ? `&status=${status}` : ""}`;
  const reload = useCallback(async () => { setInbox(await api<Inbox>(endpoint)); }, [endpoint]);
  useEffect(() => {
    let active = true;
    api<Inbox>(endpoint).then((data) => { if (active) setInbox(data); }).catch((error) => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [endpoint]);
  async function submit(event: FormEvent<HTMLFormElement>, path: string) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try { await api(path, "POST", fields(event)); form.reset(); await reload(); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <Stack spacing={2}>
    {error && <Alert severity="error">{error}</Alert>}
    {feedback && <Alert severity="success">{feedback}</Alert>}
    <Stack direction="row" gap={1} flexWrap="wrap">
      <Button href={widget} target="_blank" rel="noreferrer">Open public support form</Button>
      <Button onClick={() => navigator.clipboard.writeText(embed).then(() => setFeedback("Widget embed code copied.")).catch((error) => setError(message(error)))}>Copy widget embed code</Button>
    </Stack>
    <Accordion disableGutters>
      <AccordionSummary expandIcon={<ExpandMoreRounded />}><strong>Product FAQ · {inbox?.faq.length ?? 0} snippets</strong></AccordionSummary>
      <AccordionDetails><Stack spacing={2}>
        <Stack component="form" spacing={1} onSubmit={(event) => submit(event, `${base}/faq`)}>
          <TextField name="question" label="Question" required slotProps={{ htmlInput: { maxLength: 240 } }} />
          <TextField name="answer" label="Answer" required multiline slotProps={{ htmlInput: { maxLength: 800 } }} />
          <Button type="submit" disabled={busy}>Add FAQ snippet</Button>
        </Stack>
        {inbox?.faq.map((item) => <Stack key={item.id} direction="row" justifyContent="space-between" spacing={1}>
          <div><strong>{item.question}</strong><Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.answer}</Typography></div>
          <Button onClick={async () => {
            try { await api(`${base}/faq/${item.id}`, "DELETE"); await reload(); }
            catch (error) { setError(message(error)); }
          }}>Remove</Button>
        </Stack>)}
      </Stack></AccordionDetails>
    </Accordion>
    <Accordion disableGutters>
      <AccordionSummary expandIcon={<ExpandMoreRounded />}><strong>Log a social DM</strong></AccordionSummary>
      <AccordionDetails><Stack component="form" spacing={1} onSubmit={(event) => submit(event, `${base}/dm`)}>
        <TextField select name="platform" label="Platform" defaultValue="x">
          {platformIds.map((id) => <MenuItem key={id} value={id}>{platforms[id].name}</MenuItem>)}
        </TextField>
        <TextField name="author" label="Sender" required slotProps={{ htmlInput: { maxLength: 100 } }} />
        <TextField name="message" label="Message" multiline required slotProps={{ htmlInput: { maxLength: 3000 } }} />
        <Button type="submit" disabled={busy}>Add DM to inbox</Button>
      </Stack></AccordionDetails>
    </Accordion>
    <TextField select label="Filter inbox by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); setInbox(undefined); }}>
      <MenuItem value="">All statuses</MenuItem>
      {statuses.map((item) => <MenuItem key={item} value={item}>{label(item)}</MenuItem>)}
    </TextField>
    {inbox?.tickets.length === 0 && <Alert severity="info">No tickets match this view. Synced comments, logged DMs and public form submissions appear here.</Alert>}
    {inbox?.tickets.map((ticket) => <TicketCard key={JSON.stringify([ticket.id, ticket.message])} base={base} ticket={ticket} reload={reload} refresh={refresh} />)}
    <Stack direction="row" gap={1}>
      {page > 0 && <Button onClick={() => { setPage(page - 1); setInbox(undefined); }}>Previous page</Button>}
      {inbox?.more && <Button onClick={() => { setPage(page + 1); setInbox(undefined); }}>Next page</Button>}
    </Stack>
  </Stack>;
}

export function SupportDesk({ refresh }: { refresh: () => Promise<void> }) {
  const [campaign, setCampaign] = useState("");
  return <Stack spacing={2}>
    <Typography variant="h4" component="h1">AI customer service desk</Typography>
    <Typography color="text.secondary">Triage customer support requests, synced social comments and manually logged DMs. Review FAQ-grounded AI drafts before sending them.</Typography>
    <ProductPicker value={campaign} setValue={setCampaign} />
    {campaign && <ProductDesk key={campaign} campaign={campaign} refresh={refresh} />}
  </Stack>;
}
