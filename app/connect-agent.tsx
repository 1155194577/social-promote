import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Tab, Tabs, TextField, Typography } from "@mui/material";
import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import { api, message } from "./api";
import { useLanguage } from "./i18n";

type ApiKey = { id: string; name: string; masked: string; createdAt: string };

function setup(origin: string) {
  const url = origin + "/mcp";
  const auth = "Authorization: Bearer ${SOCIAL_PROMOTE_API_KEY}";
  return [
    { name: "Claude Code", hint: "Run this in your project directory. Claude Code saves the resolved authorization header in its local configuration; don't commit it.", text: `claude mcp add --transport http social-promote ${url} --header "${auth}"` },
    { name: "Cursor", hint: "Merge this into ~/.cursor/mcp.json (or your project's .cursor/mcp.json), then start Cursor with the environment variable set.", text: JSON.stringify({ mcpServers: { "social-promote": { url, headers: { Authorization: "Bearer ${env:SOCIAL_PROMOTE_API_KEY}" } } } }, null, 2) },
    { name: "Codex", hint: "Run this once, then start Codex with the environment variable set.", text: `codex mcp add social-promote --url ${url} --bearer-token-env-var SOCIAL_PROMOTE_API_KEY` },
    { name: "OpenCode", hint: "Merge this into your opencode.json and start OpenCode with the environment variable set.", text: JSON.stringify({ mcp: { "social-promote": { type: "remote", url, oauth: false, headers: { Authorization: "Bearer {env:SOCIAL_PROMOTE_API_KEY}" } } } }, null, 2) },
    { name: "Raw MCP / curl", hint: "This lists the tools. A full MCP client also sends initialize and notifications/initialized.", text: [
      `curl --request POST '${url}'`,
      `  --header "${auth}"`,
      "  --header 'Content-Type: application/json'",
      "  --header 'Accept: application/json, text/event-stream'",
      "  --data '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}'",
    ].join(" \\" + "\n") },
  ];
}

export function ConnectAgent() {
  const { t } = useLanguage();
  const [keys, setKeys] = useState<ApiKey[]>();
  const [name, setName] = useState("");
  const [secret, setSecret] = useState<string>();
  const [revoke, setRevoke] = useState<ApiKey>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState(0);
  const clients = setup(location.origin);
  const current = clients[tab];

  useEffect(() => {
    let active = true;
    api<{ keys: ApiKey[] }>("/api-keys").then(({ keys }) => { if (active) setKeys(keys); })
      .catch((err) => { if (active) setError(message(err)); });
    return () => { active = false; };
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<{ key: ApiKey; value: string }>("/api-keys", "POST", { name });
      setKeys((previous) => [result.key, ...(previous ?? [])]);
      setSecret(result.value);
      setName("");
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  async function remove(key: ApiKey) {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api-keys/${key.id}`, "DELETE");
      setKeys((previous) => previous?.filter(({ id }) => id !== key.id));
      setNotice("API key revoked.");
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); setRevoke(undefined); }
  }

  async function copy(text: string, label: string) {
    setError(""); setNotice("");
    try { await navigator.clipboard.writeText(text); setNotice(label); }
    catch { setError("Clipboard access was blocked. Select the text to copy it manually."); }
  }

  return <>
    <div className="page-heading"><span className="eyebrow">{t("agent.label")}</span><h1>{t("nav.agent")}</h1><p>{t("agent.description")}</p></div>
    <Stack spacing={2}>
      {error && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
      {notice && <Alert severity="success" onClose={() => setNotice("")}>{notice}</Alert>}
      <section className="panel">
        <h2>Personal API keys</h2>
        <p>Anyone with a key can act as you through the agent API, schedule posts to connected accounts, and use your quota or beta credits. Use a different key for each client and revoke keys you no longer need.</p>
        <Stack component="form" direction={{ xs: "column", sm: "row" }} spacing={1} onSubmit={create}>
          <TextField label="Key name" placeholder="e.g. Claude Code" value={name} onChange={(event) => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} required />
          <Button type="submit" variant="contained" disabled={!keys || busy || !name.trim() || !!secret}>Create API key</Button>
        </Stack>
        {secret && <Alert severity="warning" sx={{ mt: 2 }} onClose={() => setSecret(undefined)}>
          Copy this key now. You won't be able to see it again after dismissing this message or leaving the tab.
          <div className="copy-preview"><code>{secret}</code></div>
          <Button startIcon={<ContentCopyOutlined />} onClick={() => copy(secret, "API key copied.")}>Copy API key</Button>
        </Alert>}
        {keys?.length ? <Stack component="ul" spacing={1} sx={{ listStyle: "none", px: 0, mb: 0 }}>
          {keys.map((key) => <Stack component="li" key={key.id} direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ borderTop: "1px solid #e6e8f1", pt: 1 }}>
            <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
              <Typography fontWeight={700}>{key.name}</Typography>
              <Typography variant="body2" color="text.secondary"><code>{key.masked}</code> · {new Date(key.createdAt).toLocaleDateString()}</Typography>
            </div>
            <Button color="error" disabled={busy} aria-label={`Revoke ${key.name}`} onClick={() => setRevoke(key)}>Revoke</Button>
          </Stack>)}
        </Stack> : <p>{keys ? "No personal API keys yet." : error ? "Key list unavailable. Reload this page to try again." : "Loading keys…"}</p>}
      </section>
      <section className="panel">
        <h2>Set up your client</h2>
        <p>Set <code>SOCIAL_PROMOTE_API_KEY</code> to your new key in your client's environment. Copy the setup below; the snippet never includes your secret.</p>
        <Tabs value={tab} onChange={(_event, index: number) => setTab(index)} variant="scrollable" scrollButtons="auto" aria-label="Agent clients">
          {clients.map(({ name }, index) => <Tab key={name} label={name} id={`agent-client-${index}`} aria-controls="agent-client-setup" />)}
        </Tabs>
        <div role="tabpanel" id="agent-client-setup" aria-labelledby={`agent-client-${tab}`}>
          <p>{current.hint}</p>
          <pre className="copy-preview"><code>{current.text}</code></pre>
          <Button variant="outlined" startIcon={<ContentCopyOutlined />} onClick={() => copy(current.text, "Setup snippet copied.")}>Copy setup</Button>
        </div>
        <p>Building your own integration? Use the <a href="/openapi.json">REST API specification</a>.</p>
      </section>
    </Stack>
    <Dialog open={!!revoke} onClose={() => { if (!busy) setRevoke(undefined); }}>
      <DialogTitle>Revoke API key?</DialogTitle>
      <DialogContent>Clients using “{revoke?.name}” will lose access immediately.</DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setRevoke(undefined)}>Cancel</Button>
        <Button disabled={busy} color="error" onClick={() => { if (revoke) void remove(revoke); }}>Revoke key</Button>
      </DialogActions>
    </Dialog>
  </>;
}
