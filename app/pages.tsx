import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, FormGroup, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Tooltip } from "@mui/material";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import DownloadOutlined from "@mui/icons-material/DownloadOutlined";
import LinkOutlined from "@mui/icons-material/LinkOutlined";
import PictureAsPdfOutlined from "@mui/icons-material/PictureAsPdfOutlined";
import RefreshRounded from "@mui/icons-material/RefreshRounded";
import SendOutlined from "@mui/icons-material/SendOutlined";
import { canPreviewAsset, type Asset } from "../shared/assets";
import { campaignCustomPlatform, campaignPlatformIds, platforms, plans, type Campaign, type Draft, type Plan } from "../shared/catalog";
import { connectorEvents, connectorIds, posthogHost, type ConnectorConfig, type ConnectorId, type ConnectorStatus } from "../shared/connectors";
import type { OnboardingState } from "../shared/onboarding";
import type { PromoCodeItem, RedeemResult, RewardsSummary } from "../shared/promos";
import { getRegionPreset, matchRegionPreset, regionPresetIds, type RegionPresetId } from "../shared/regions";
import type { StudioAsset } from "../shared/studio";
import { api, message, type Account, type Analytics, type AnalyticsAccounts, type Breakdown, type Counts, type Engagement, type Experiment, type Job, type Profile, type Publication, type Variant } from "./api";
import { PostAsset } from "./assets";
import { useLanguage } from "./i18n";
import { PlatformLabel } from "./platform-icon";
import { RegionMap } from "./region-map";

export function Heading({ label, title, children, actions }: { label: string; title: string; children: ReactNode; actions?: ReactNode }) {
  return <div className="page-heading">
    <div className="page-heading-row">
      <div><span className="eyebrow">{label}</span><h1>{title}</h1><p>{children}</p></div>
      {actions && <Stack direction="row" flexWrap="wrap" gap={1} className="page-heading-actions">{actions}</Stack>}
    </div>
  </div>;
}

export function useLoad<T>(path: string, interval?: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    const get = () => api<T>(path).then((data) => { if (active) { setData(data); setError(""); } }).catch((error) => { if (active) setError(message(error)); });
    void get();
    const timer = interval ? setInterval(get, interval) : undefined;
    return () => { active = false; clearInterval(timer); };
  }, [path, version, interval]);
  return { data, setData, error, refresh: () => setVersion((n) => n + 1) };
}

function CampaignVideos({ id }: { id: string }) {
  const { data, error } = useLoad<{ assets: StudioAsset[] }>(`/studio/assets?campaignId=${encodeURIComponent(id)}`);
  return <section className="turntable-campaign">
    <div className="section-head"><h3>Studio videos</h3><Button href={`/studio?campaign=${encodeURIComponent(id)}`} size="small">Open 3D Studio</Button></div>
    {error ? <Alert severity="error">{error}</Alert> : !data ? loading : !data.assets.length ? <p>No studio videos attached to this campaign.</p> :
      <ul className="turntable-assets">{data.assets.map((asset) => <li key={asset.id}><strong>{asset.title}</strong><Button href={asset.shareUrl} size="small">View video</Button></li>)}</ul>}
  </section>;
}
const loading = <CircularProgress size={22} aria-label="Loading" />;
const nfmt = (n: number) => n.toLocaleString();
const time = (value: number) => new Date(value * 1000).toLocaleString();

export function Campaigns({ user, refresh, navigate }: { user: Profile; refresh: () => Promise<void>; navigate: (path: string) => void }) {
  const { t } = useLanguage();
  const list = useLoad<{ campaigns: Campaign[] }>("/campaigns");
  const library = useLoad<{ assets: Asset[] }>("/assets");
  const accounts = useLoad<{ platforms: Account[] }>("/social");
  const onboarding = useLoad<OnboardingState>("/onboarding");
  const preferences = onboarding.data?.preferences;
  const [title, setTitle] = useState<string>();
  const [url, setUrl] = useState<string>();
  const [description, setDescription] = useState<string>();
  const [regionChoice, setRegionId] = useState<RegionPresetId | "">();
  const [otherOpen, setOtherOpen] = useState<boolean>();
  const [customPlatform, setCustomPlatform] = useState<string>();
  const [targets, setTargets] = useState<Record<string, { regionId: RegionPresetId | ""; customPlatform: string }>>({});
  const regionId = regionChoice ?? matchRegionPreset(preferences?.regions) ?? "";
  const preset = getRegionPreset(regionId);
  const showOther = otherOpen ?? Boolean(preferences?.customPlatform);
  const customName = customPlatform ?? preferences?.customPlatform ?? "";
  const channelIds = campaignPlatformIds(preset?.platforms, preferences?.platforms);
  const effectiveCustomPlatform = campaignCustomPlatform(channelIds, showOther ? customName : "");
  const draftCount = channelIds.length + Number(Boolean(effectiveCustomPlatform));
  const [recent, setRecent] = useState<Campaign>();
  const [selection, setSelection] = useState(() => new URLSearchParams(location.search).get("campaign") ?? "");
  const [channelChoice, setChannel] = useState<Draft["platform"]>();
  const [publish, setPublish] = useState<{ post: Draft; variant: Variant; regionId?: RegionPresetId | "" }>();
  const [track, setTrack] = useState<{ post: Draft; variant: Variant }>();
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [githubBusy, setGitHubBusy] = useState(false);
  const [landingPageId, setLandingPageId] = useState<string>();
  const campaigns = [...(recent && !list.data?.campaigns.some((c) => c.id === recent.id) ? [recent] : []), ...(list.data?.campaigns ?? [])];
  const current = campaigns.find((c) => c.id === selection) ?? campaigns[0];
  const target = current && targets[current.id];
  const preferredChannel = channelChoice ?? getRegionPreset(target?.regionId)?.platforms[0] ?? preferences?.platforms[0] ?? "x";
  const post = current?.posts.find((p) => p.platform === preferredChannel) ?? current?.posts[0];
  const channel = post?.platform ?? false;
  const account = accounts.data?.platforms.find((a) => a.platform === channel);
  async function generate(e: FormEvent<HTMLFormElement>, fromGitHub = false) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    (fromGitHub ? setGitHubBusy : setBusy)(true);
    setError(""); setNotice(""); setLandingPageId(undefined);
    try {
      const { campaign, pageId } = await api<{ campaign: Campaign; pageId?: string }>(fromGitHub ? "/campaigns/github-import" : "/campaigns", "POST", { ...fields, regionPreset: regionId, customPlatform: effectiveCustomPlatform });
      setTargets((previous) => ({ ...previous, [campaign.id]: { regionId, customPlatform: effectiveCustomPlatform } }));
      setRecent(campaign); setSelection(campaign.id); setChannel(undefined); list.refresh();
      setLandingPageId(pageId);
      setNotice(campaign.posts.length === draftCount
        ? (pageId ? t("campaigns.githubReady") : "Campaign ready. Review each draft before sharing.")
        : (pageId ? t("campaigns.githubPartial") : "Some channels did not return a draft. Review the available drafts before sharing."));
      await refresh();
    } catch (error) { setError(message(error)); }
    finally { (fromGitHub ? setGitHubBusy : setBusy)(false); }
  }
  async function copy(text: string, label: string) {
    try { await navigator.clipboard.writeText(text); setNotice(label); setError(""); }
    catch { setError("Your browser blocked clipboard access. Select and copy the draft instead."); }
  }
  async function queue(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!publish) return;
    setBusy(true);
    try {
      await api("/social/queue", "POST", { postId: publish.post.id, variant: publish.variant, assetId: publish.post.assetId, ...(date ? { scheduledAt: new Date(date).toISOString() } : {}) });
      setNotice("Added to the publishing queue."); setError(""); setPublish(undefined); setDate("");
      await refresh();
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function attach(postId: string, assetId: string | null, uploaded?: Asset) {
    if (uploaded) {
      library.setData((previous) => previous && { assets: [uploaded, ...previous.assets] });
      library.refresh();
    }
    const { post } = await api<{ post: Draft }>(`/campaigns/posts/${postId}/asset`, "PATCH", { assetId });
    const media = { asset: post.asset, assetId: post.assetId };
    const update = (campaign: Campaign) => ({ ...campaign, posts: campaign.posts.map((draft) => draft.id === postId
      ? { ...draft, ...media, ...(draft.alternate && { alternate: { ...draft.alternate, ...media } }) } : draft) });
    setRecent((previous) => previous && update(previous));
    list.setData((previous) => previous && { campaigns: previous.campaigns.map(update) });
    list.refresh();
  }
  function publishDraft(post: Draft, variant: Variant) { setError(""); setDate(""); setPublish({ post, variant, regionId: target?.regionId }); }
  const tracked = (draft: Draft, variant: Variant) => <Stack direction="row" gap={1} flexWrap="wrap">
    <Button variant="contained" startIcon={<ContentCopyOutlined />} onClick={() => copy(draft.copy, "Copy pack copied.")}>Copy pack</Button>
    <Button variant="outlined" startIcon={<LinkOutlined />} onClick={() => copy(draft.trackedUrl, "Tracked link copied.")}>Copy link</Button>
    {account?.supported && account.connected && <Button variant="outlined" startIcon={<SendOutlined />} onClick={() => publishDraft(draft, variant)}>Publish / schedule</Button>}
    <Button onClick={() => setTrack({ post: draft, variant })}>Track published post</Button>
  </Stack>;
  const publishingMedia = publish?.post.asset;
  const publishingRegion = publish?.regionId;
  const publishingPreset = getRegionPreset(publishingRegion);
  return <>
    <Heading label={t("overview.studio")} title={t("nav.campaigns")}>{t("campaigns.description")}</Heading>
    {(error || list.error || accounts.error || onboarding.error) && <Alert sx={{ mb: 2 }} severity="error">{error || list.error || accounts.error || onboarding.error}</Alert>}
    {notice && <Alert sx={{ mb: 2 }} onClose={() => { setNotice(""); setLandingPageId(undefined); }} severity="success">
      {notice}
      {landingPageId && <Button size="small" onClick={() => navigate(`/pages?page=${encodeURIComponent(landingPageId)}`)}>{t("campaigns.githubOpenPage")}</Button>}
    </Alert>}
    <div className="layout-2 studio">
      <Stack spacing={2}>
      <form className="panel" onSubmit={(e) => generate(e, true)}>
        <div className="section-head"><h2>{t("campaigns.githubImport")}</h2><Chip size="small" label={user.plan === "beta" ? "1 beta credit" : "1 generation"} /></div>
        <Stack spacing={2}>
          <TextField label={t("campaigns.githubRepo")} name="repo" placeholder="https://github.com/owner/repo" required
            helperText={t("campaigns.githubHelp")} slotProps={{ htmlInput: { maxLength: 2048 } }} />
          <Button type="submit" variant="contained" disabled={githubBusy || busy || showOther && !customName.trim()}
            startIcon={githubBusy ? <CircularProgress size={17} color="inherit" /> : <AutoAwesomeOutlined />}>
            {t(githubBusy ? "campaigns.githubWorking" : "campaigns.githubGenerate")}
          </Button>
        </Stack>
      </form>
      <form className="panel" onSubmit={(e) => generate(e)}>
        <div className="section-head"><h2>New campaign</h2><Chip size="small" label={user.plan === "beta" ? "1 beta credit" : "1 generation"} /></div>
        <Stack spacing={2}>
          <TextField label="Product name" name="title" value={title ?? preferences?.name ?? ""} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Northstar Notes" slotProps={{ htmlInput: { maxLength: 100 } }} />
          <TextField label="Product URL" name="url" value={url ?? preferences?.url ?? ""} onChange={(e) => setUrl(e.target.value)} type="url" placeholder="https://example.com/product" required slotProps={{ htmlInput: { maxLength: 2048 } }} />
          <TextField label="Product description" name="description" value={description ?? preferences?.category ?? ""} onChange={(e) => setDescription(e.target.value)} multiline minRows={4} placeholder="Who is it for? What problem does it solve?" slotProps={{ htmlInput: { maxLength: 2400 } }} />
          <div className="form-note">The URL is the destination for your tracked links. Add a description for more specific copy.</div>
          <RegionMap value={regionId} onChange={setRegionId} />
          <TextField label={t("regions.preset")} name="regionPreset" select value={regionId} onChange={(e) => setRegionId(e.target.value as RegionPresetId | "")} slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}>
            <MenuItem value="">{t("regions.global")}</MenuItem>
            {regionPresetIds.map((id) => <MenuItem value={id} key={id}>{t(`regions.names.${id}`)}</MenuItem>)}
          </TextField>
          {preset && <Stack spacing={0.75} sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 1.5 }} aria-live="polite">
            <strong>{t("regions.channels")}</strong>
            <Stack direction="row" flexWrap="wrap" gap={1}>{preset.platforms.map((id) => <PlatformLabel key={id} platform={id} />)}</Stack>
            <div><strong>{t("regions.language")}</strong> {preset.language} · {t(`onboarding.tones.${preset.tone}`)}</div>
            <div><strong>{t("regions.windows")}</strong> {preset.postingWindows.join(" · ")} ({preset.timezone})</div>
            <div><strong>{t("regions.guidance")}</strong> {preset.guidance}</div>
          </Stack>}
          <Button type="button" onClick={() => setOtherOpen(!showOther)} aria-expanded={showOther} sx={{ alignSelf: "flex-start" }}>
            {showOther ? t("regions.removeOther") : t("regions.addOther")}
          </Button>
          {showOther && <TextField label={t("regions.other")} name="customPlatform" value={customName} onChange={(e) => setCustomPlatform(e.target.value)}
            placeholder={t("regions.otherExample")} slotProps={{ htmlInput: { maxLength: 60 } }} required />}
          <Button type="submit" variant="contained" disabled={busy || githubBusy} startIcon={busy ? <CircularProgress size={17} color="inherit" /> : <AutoAwesomeOutlined />}>{busy ? "Working…" : t("regions.generate", { count: draftCount })}</Button>
        </Stack>
      </form>
      </Stack>
      <section className="panel" aria-label="Campaign drafts">
        <div className="section-head"><h2>Drafts</h2>{current && <Chip size="small" label={`${current.posts.length} channels`} />}</div>
        {!current ? (list.data ? <p>Your drafts will appear here after you generate a campaign.</p> : loading) :
          <Stack spacing={1.5}>
            <TextField label="Campaign" select value={current.id} onChange={(e) => { setSelection(e.target.value); setChannel(undefined); }}>{campaigns.map((c) => <MenuItem value={c.id} key={c.id}>{c.title}</MenuItem>)}</TextField>
            <Tabs aria-label="Draft channels" value={channel} onChange={(_, value: Draft["platform"]) => setChannel(value)} variant="scrollable" allowScrollButtonsMobile className="draft-tabs">
              {current.posts.map((post) => <Tab key={post.id} id={`channel-${post.platform}`} aria-controls={`draft-${post.platform}`} value={post.platform} label={<PlatformLabel platform={post.platform} name={post.platform === "other" ? target?.customPlatform : undefined} />} />)}
            </Tabs>
            {post && <div role="tabpanel" id={`draft-${channel}`} aria-labelledby={`channel-${channel}`} tabIndex={0}>
              <PostAsset key={post.id} asset={post.asset} assets={library.data?.assets} assetError={library.error} campaignId={current.id}
                automatic={Boolean(account?.supported && account.connected) && Boolean(post.asset && canPreviewAsset(post.asset.mime_type))}
                onAttach={(id, uploaded) => attach(post.id, id, uploaded)} />
              {post.alternate && <h3>Variant A · Original</h3>}
              <div className="copy-preview">{post.copy}</div>
              {tracked(post, "A")}
              {(!account?.supported || !account.connected) && <div className="form-note">{account?.supported ? "Connect your account to publish or schedule from this workspace." : "Copy pack available · publish manually on this channel."}</div>}
              {post.alternate ? <>
                <h3>Variant B · Challenger</h3><div className="copy-preview">{post.alternate.copy}</div>
                {tracked(post.alternate, "B")}
                <Comparison key={post.id} postId={post.id} />
              </> : <CreateExperiment key={post.id} post={post} onSave={list.refresh} />}
            </div>}
            <CampaignVideos key={`videos-${current.id}`} id={current.id} />
            <ConversionKey key={`conversion-${current.id}`} campaignId={current.id} />
          </Stack>}
      </section>
    </div>
    <Dialog open={Boolean(publish)} onClose={() => !busy && setPublish(undefined)} fullWidth maxWidth="xs">
      <form onSubmit={queue}>
        <DialogTitle>Publish {publish?.variant} to {publish && <PlatformLabel platform={publish.post.platform} />}</DialogTitle>
        <DialogContent><Stack pt={1} spacing={2}>
          {publishingMedia && (canPreviewAsset(publishingMedia.mime_type)
            ? <div className="form-note">Attached media: {publishingMedia.name}. The draft’s attachment at publish time is used.</div>
            : <Alert severity="warning">{["image", "video"].includes(publishingMedia.category)
              ? "Replace or detach this file before publishing automatically. You can download it to publish manually."
              : "This attachment will not be included automatically. Download it and publish manually to include it."}</Alert>)}
          {publishingMedia && publish?.post.platform === "x" && canPreviewAsset(publishingMedia.mime_type) && <div className="form-note">If you connected X before media uploads were available, reconnect X to grant upload permission.</div>}
          <TextField label="Schedule for (local time)" type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} helperText="Leave empty to publish now." />
          {publishingRegion && publishingPreset && <div className="form-note">{t("regions.scheduleHint", {
            region: t(`regions.names.${publishingRegion}`), windows: publishingPreset.postingWindows.join(" · "), timezone: publishingPreset.timezone,
          })}</div>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack></DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setPublish(undefined)}>Cancel</Button><Button disabled={busy} type="submit" variant="contained">{date ? "Schedule post" : "Publish now"}</Button></DialogActions>
      </form>
    </Dialog>
    {track && <LogEngagement draft={track.post} variant={track.variant} onClose={() => setTrack(undefined)}
      onSave={() => { setTrack(undefined); setNotice("Published post tracked. Find its metrics and comments in Traction."); }} />}
  </>;
}

const metricNames = { likes: "Likes", comments: "Comments", shares: "Shares / reposts", views: "Views" } as const;
const metricKeys = Object.keys(metricNames) as (keyof Counts)[];
const number = (value: number | null) => value === null ? "—" : nfmt(value);
const percent = (value: number | null, scale = 1) => value === null ? "—" : `${(value * scale).toFixed(1)}%`;

function CreateExperiment({ post, onSave }: { post: Draft; onSave: () => void }) {
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      await api(`/campaigns/${post.id}/experiment`, "POST", Object.fromEntries(new FormData(e.currentTarget)));
      setShow(false); onSave();
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <>
    <Button sx={{ mt: 1 }} onClick={() => setShow(true)}>Start A/B test</Button>
    <Dialog open={show} onClose={() => !busy && setShow(false)} fullWidth maxWidth="sm">
      <form onSubmit={save}>
        <DialogTitle>Create Variant B · {platforms[post.platform].name}</DialogTitle>
        <DialogContent><Stack pt={1} spacing={2}>
          <div>Variant A keeps its current copy and link. Change the hook, copy, or call to action for B and publish it using its own link.</div>
          <TextField label="Variant B hook" name="hook" defaultValue={post.hook} required slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField label="Variant B body / CTA" name="body" defaultValue={post.body} required multiline minRows={3} slotProps={{ htmlInput: { maxLength: platforms[post.platform].max } }} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack></DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setShow(false)}>Cancel</Button><Button disabled={busy} type="submit" variant="contained">Create variant</Button></DialogActions>
      </form>
    </Dialog>
  </>;
}

function Comparison({ postId }: { postId: string }) {
  const { data, error } = useLoad<Experiment>(`/experiments/${postId}`, 12000);
  return <Box component="section" sx={{ mt: 2 }} aria-label="A/B variant comparison">
    <h3>A/B results</h3>
    {error && <Alert severity="error">{error}</Alert>}
    {!data ? (!error && loading) : <>
      <div className="layout-2">{(["a", "b"] as const).map((key) => {
        const sample = data[key];
        const variant = key.toUpperCase();
        return <section className="tile" key={key}>
          <h4>Variant {variant} {data.result.winner === variant && <Chip size="small" color="success" label="Winner" />}</h4>
          <div>{nfmt(sample.clicks)} clicks · {nfmt(sample.visitors)} unique</div>
          <div>{nfmt(sample.converted)} converted · {percent(key === "a" ? data.result.rateA : data.result.rateB, 100)} conversion rate</div>
          <Stack mt={1}>{metricKeys.map((name) => <small key={name}>{metricNames[name]}: {number(sample.metrics[name])}</small>)}</Stack>
        </section>;
      })}</div>
      <p>B vs A lift: {percent(data.result.lift)} · Confidence: {percent(data.result.confidence)}</p>
      <div className="form-note">{data.overlap ? "No winner declared: at least one visitor clicked both variants." : data.result.confidence === null ?
        "Confidence needs at least five converted and five non-converted unique visitors per variant." : !data.result.winner ? "No winner at 95% confidence yet." : "Winner at 95% confidence."}
        {" "}Use separate, randomly assigned audiences when possible. Links do not split traffic automatically.</div>
    </>}
  </Box>;
}

function ConversionKey({ campaignId }: { campaignId: string }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function generate() {
    setBusy(true); setError("");
    try { setKey((await api<{ key: string }>("/traction/conversion-key", "POST", { campaignId })).key); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <Box component="details" sx={{ mt: 1 }}>
    <summary>Conversion tracking setup</summary>
    <p>Keep the <code>sp_click</code> query value through checkout. On your success page, send it to <code>/r/conversion.gif?click=…</code> on this portal, or use the authenticated <code>POST /r/conversion</code> webhook with JSON <code>{'{"click":"…"}'}</code>.</p>
    <Button disabled={busy} onClick={generate}>Generate / rotate webhook key</Button>
    <div className="form-note">Rotating invalidates the previous key. Keep it on your server; it is shown only once.</div>
    {key && <TextField label="Campaign webhook bearer key" fullWidth margin="dense" value={key} slotProps={{ input: { readOnly: true } }} />}
    {error && <Alert severity="error">{error}</Alert>}
  </Box>;
}

const remoteHints: Partial<Record<Draft["platform"], string>> = {
  youtube: "YouTube video ID", reddit: "Reddit post ID", x: "X post ID", linkedin: "LinkedIn urn:li:share:… or urn:li:ugcPost:…",
  threads: "Threads numeric post ID", instagram: "Instagram numeric media ID", facebook: "Facebook pageId_postId",
  tiktok: "TikTok video ID", discord: "Discord channelId/messageId",
};
function LogEngagement({ draft, variant, publication, onClose, onSave }: {
  draft?: Draft; variant?: Variant; publication?: Publication; onClose: () => void; onSave: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hint = draft && remoteHints[draft.platform];
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("");
    const form = new FormData(e.currentTarget);
    const values = Object.fromEntries(metricKeys.flatMap((metric) => {
      const value = form.get(metric);
      return typeof value === "string" && value !== "" ? [[metric, Number(value)]] : [];
    }));
    const published = form.get("publishedAt");
    const publishedAt = typeof published === "string" && published ? Date.parse(`${published}Z`) / 1000 : null;
    const data = { ...values, author: form.get("author"), comment: form.get("comment"),
      ...(publishedAt !== null || publication?.published_at != null ? { publishedAt } : {}) };
    try {
      if (publishedAt !== null && !Number.isFinite(publishedAt)) throw new Error("Enter a valid UTC publication time.");
      if (publication) await api(`/engagement/${publication.id}`, "PATCH", data);
      else await api("/engagement", "POST", { ...data, postId: draft?.id, variant, externalId: form.get("externalId") ?? "" });
      onSave();
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <Dialog open onClose={() => !busy && onClose()} fullWidth maxWidth="sm">
    <form onSubmit={save}>
      <DialogTitle>{publication ? "Log engagement" : "Track published post"}</DialogTitle>
      <DialogContent><Stack pt={1} spacing={2}>
        {hint && <TextField label="Platform post ID" name="externalId" helperText={`${hint}. Leave blank for manual tracking.`} />}
        <TextField label="Published at (UTC)" name="publishedAt" type="datetime-local"
          defaultValue={publication?.published_at ? new Date(publication.published_at * 1000).toISOString().slice(0, 19) : ""}
          helperText="Optional. Used for posting-window recommendations." slotProps={{ inputLabel: { shrink: true }, htmlInput: { step: 1 } }} />
        <div className="form-note">Enter the current totals, not increments. Leave unknown metrics blank.</div>
        <div className="layout-2">{metricKeys.map((metric) => <TextField key={metric} type="number" label={metricNames[metric]} name={metric}
          placeholder={publication?.[metric]?.toString()} slotProps={{ htmlInput: { min: 0, step: 1 } }} />)}</div>
        <TextField label="Comment author" name="author" />
        <TextField label="Recent comment" name="comment" multiline minRows={2} />
        {error && <Alert severity="error">{error}</Alert>}
      </Stack></DialogContent>
      <DialogActions><Button disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy} type="submit" variant="contained">Save</Button></DialogActions>
    </form>
  </Dialog>;
}

const syncLabel: Record<string, string> = {
  not_synced: "Not synced", recent: "Just checked. Try again shortly.", manual: "Manual tracking", needs_connection: "Connect an analytics account to sync",
  unavailable: "Provider unavailable, expired token, or missing permissions", synced: "Synced metrics and comments", metrics_only: "Synced available metrics; comments unavailable",
};
type RecordedComment = Engagement["feed"][number];
function ReplyDraft({ comment, close }: { comment: RecordedComment; close: () => void }) {
  const [reply, setReply] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  async function generateReply() {
    setBusy(true); setError(""); setCopied(false);
    try {
      const result = await api<{ reply: string }>("/engagement/reply-draft", "POST", {
        publicationId: comment.publication_id, commentId: comment.id, source: comment.source,
      });
      setReply(result.reply);
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function copyReply() {
    if (!reply?.trim()) return;
    try { await navigator.clipboard.writeText(reply); setCopied(true); }
    catch { setError("Your browser blocked clipboard access. Select and copy the draft instead."); }
  }
  return <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="reply-draft-title">
    <DialogTitle id="reply-draft-title">Customer-service reply draft</DialogTitle>
    <DialogContent><Stack spacing={2}>
      <p>{comment.body}</p>
      <Alert severity="info">Uses your saved Brand DNA when available. Review the draft before posting it yourself.</Alert>
      {error && <Alert severity="error">{error}</Alert>}
      {copied && <Alert severity="success">Reply copied.</Alert>}
      {reply !== undefined && <TextField label="Reply draft" value={reply} onChange={(e) => { setReply(e.target.value); setCopied(false); }} minRows={3} multiline />}
    </Stack></DialogContent>
    <DialogActions><Button onClick={close}>Close</Button><Button disabled={busy} onClick={generateReply}>{busy ? "Drafting…" : reply !== undefined ? "Draft again" : "Generate reply"}</Button>
      {reply !== undefined && <Button variant="contained" disabled={busy || !reply.trim()} onClick={copyReply}>Copy reply</Button>}</DialogActions>
  </Dialog>;
}

function EngagementDashboard() {
  const [pages, setPages] = useState<string[]>([]);
  const after = pages.at(-1);
  const { data, error, refresh } = useLoad<Engagement>(after ? `/engagement?after=${encodeURIComponent(after)}` : "/engagement", 25000);
  const [editing, setEditing] = useState<Publication>();
  const [replyTo, setReplyTo] = useState<RecordedComment>();
  const [selected, setSelected] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState("");
  const feed = useLoad<Engagement>(selected ? `/engagement?publicationId=${encodeURIComponent(selected)}` : "/engagement", 25000);
  async function sync(id: string) {
    setBusy(id); setStatus("");
    try { setStatus(syncLabel[(await api<{ status: string }>(`/engagement/${id}/sync`, "POST")).status]); refresh(); feed.refresh(); }
    catch (error) { setStatus(message(error)); }
    finally { setBusy(""); }
  }
  return <section className="panel">
    <div className="section-head"><div><h2>Social engagement</h2><p>Provider snapshots and manually logged totals</p></div></div>
    {error && <Alert severity="error">{error}</Alert>}
    {status && <Alert severity="info" sx={{ mb: 2 }}>{status}</Alert>}
    {!data ? (!error && loading) : <>
      <div className="stats-grid">{metricKeys.map((name) => <div className="tile" key={name}><div className="stat-label">{metricNames[name]}</div><strong>{number(data.totals[name])}</strong></div>)}</div>
      <h3>Published posts</h3>
      {!data.publications.length && <p>Publish through the queue, or select “Track published post” on a campaign draft.</p>}
      <ul className="plain-list">{data.publications.map((post) => <li key={post.id}>
        <div className="wrap-any"><strong>{post.title}: {post.hook}</strong>
          <div className="list-secondary"><PlatformLabel platform={post.platform} /> · Variant {post.variant} · {post.external_id ? syncLabel[post.sync_status] : "Manual tracking"}</div>
          <div className="list-secondary">{metricKeys.map((key) => `${metricNames[key]}: ${number(post[key])}`).join(" · ")}</div>
        </div>
        <Stack alignItems="flex-end" sx={{ flexShrink: 0 }}>
          <Button size="small" onClick={() => setEditing(post)}>Log</Button>
          {post.external_id && <Button size="small" disabled={Boolean(busy)} onClick={() => sync(post.id)}>Sync</Button>}
        </Stack>
      </li>)}</ul>
      {(after || data.next) && <Stack direction="row" mt={1} gap={1} aria-label="Published posts pagination">
        {after && <Button onClick={() => { setSelected(""); setPages((current) => current.slice(0, -1)); }}>Newer posts</Button>}
        {data.next && <Button disabled={pages.includes(data.next)} onClick={() => { setSelected(""); setPages((current) => [...current, data.next!]); }}>Older posts</Button>}
      </Stack>}
      <div className="section-head"><h3>Recent comments</h3></div>
      {data.publications.length > 0 && <TextField label="Comments for" select size="small" value={selected} onChange={(e) => setSelected(e.target.value)} sx={{ minWidth: 180 }}>
        <MenuItem value="">All published posts</MenuItem>
        {data.publications.map((post) => <MenuItem key={post.id} value={post.id}>{post.title} · {platforms[post.platform].name} · {post.variant} · {post.external_id ?? post.id.slice(0, 8)}</MenuItem>)}
      </TextField>}
      {feed.error && <Alert severity="error">{feed.error}</Alert>}
      {!feed.data?.feed.length && <p>No comments recorded yet.</p>}
      <ul className="plain-list">{feed.data?.feed.map((item) => <li key={`${item.publication_id}:${item.source}:${item.id}`}>
        <div className="wrap-any"><strong>{item.author}</strong> · {item.parent_id ? "Reply · " : ""}{item.body}
          <div className="list-secondary"><PlatformLabel platform={item.platform} /> · {item.title} · Variant {item.variant} · {time(item.created_at)}</div></div>
        <Button size="small" sx={{ flexShrink: 0 }} onClick={() => setReplyTo(item)}>Draft reply</Button>
      </li>)}</ul>
    </>}
    {editing && <LogEngagement publication={editing} onClose={() => setEditing(undefined)} onSave={() => { setEditing(undefined); refresh(); feed.refresh(); }} />}
    {replyTo && <ReplyDraft comment={replyTo} close={() => setReplyTo(undefined)} />}
  </section>;
}

function BreakdownList({ title, items, name }: { title: string; items: Breakdown[]; name?: (label: string) => ReactNode }) {
  const max = Math.max(1, ...items.map(({ clicks }) => clicks));
  return <List title={title} empty="No clicks yet." items={items.map(({ label, clicks }) => [
    label, <Stack spacing={0.6}>{name ? name(label) : label}<LinearProgress aria-label={`${label}: ${clicks} clicks`} variant="determinate" value={clicks / max * 100} /></Stack>, nfmt(clicks),
  ])} />;
}
const countryName = new Intl.DisplayNames(["en"], { type: "region" });

export function Traction() {
  const { t } = useLanguage();
  const { data, error, refresh } = useLoad<Analytics>("/traction", 12000);
  const [hourly, setHourly] = useState(false);
  const dates = Array.from({ length: hourly ? 24 : 14 }, (_, i) => {
    const value = new Date(Date.now() - (hourly ? 23 - i : 13 - i) * (hourly ? 3600000 : 86400000)).toISOString();
    return hourly ? value.slice(0, 13) + ":00:00Z" : value.slice(0, 10);
  });
  const buckets = hourly ? data?.hourly : data?.timeline;
  const counts = dates.map((day) => buckets?.find(({ date }) => date === day)?.clicks ?? 0);
  const max = Math.max(...counts, 1);
  return <>
    <Heading
      label={t("traction.analytics")}
      title={t("nav.traction")}
      actions={<>
        <Button onClick={refresh} startIcon={<RefreshRounded />} variant="outlined">{t("traction.refresh")}</Button>
        <Button href="/api/traction/export.csv" download="traction.csv" startIcon={<DownloadOutlined />} variant="outlined">{t("traction.exportCsv")}</Button>
        <Button href="/api/traction/export.pdf" download="traction-report.pdf" startIcon={<PictureAsPdfOutlined />} variant="contained">{t("traction.exportPdf")}</Button>
      </>}
    >{t("traction.description")}</Heading>
    {error && <Alert severity="error">{error}</Alert>}
    {!data ? (!error && loading) : <>
      <div className="stats-grid">
        <div className="tile"><div className="stat-label">Tracked clicks</div><strong>{nfmt(data.clicks)}</strong><small>All-time link visits</small></div>
        <div className="tile"><div className="stat-label">Unique browsers</div><strong>{nfmt(data.visitors)}</strong><small>{nfmt(data.repeats)} repeat clicks · cookie-based estimate</small></div>
        <div className="tile"><div className="stat-label">Conversions</div><strong>{nfmt(data.conversions)}</strong><small>Pixel or webhook events</small></div>
      </div>
      <div className="rail">
        <section className="panel"><div className="section-head"><div><h2>Clicks over time</h2><p>{hourly ? "Last 24 hours" : "Last 14 days"} · UTC · refreshes automatically</p></div></div>
          <Tabs aria-label="Traction interval" value={hourly ? 1 : 0} onChange={(_, value) => setHourly(value === 1)}><Tab label="Daily" /><Tab label="Hourly" /></Tabs>
          <Box className="trend" sx={hourly ? { gridTemplateColumns: "repeat(24, minmax(0, 1fr))", gap: { xs: "2px", sm: "4px" } } : undefined} role="img" aria-label={dates.map((day, i) => `${day}: ${counts[i]} clicks`).join("; ")}>{dates.map((day, i) =>
            <Tooltip key={day} title={`${day}: ${counts[i]} clicks`}><Box className="trend-cell"><Box className="trend-bar" sx={{ height: Math.max(2, counts[i] / max * 132) }} /><small>{hourly ? i % 3 === 0 ? day.slice(11, 13) : "\u00a0" : day.slice(8)}</small></Box></Tooltip>
          )}</Box>
        </section>
        <div className="layout-2">
          <BreakdownList title="Top social platforms" items={data.platforms.map(({ platform, clicks }) => ({ label: platform, clicks }))} name={(label) => <PlatformLabel platform={label as Draft["platform"]} />} />
          <BreakdownList title="Top countries" items={data.countries} name={(label) => /^[A-Z]{2}$/.test(label) ? countryName.of(label) ?? label : label} />
          <BreakdownList title="Devices" items={data.devices} />
          <BreakdownList title="Operating systems" items={data.systems} />
          <BreakdownList title="Browsers" items={data.browsers} />
          <List title="Referrers" empty="Referrers will appear after your links get clicks." items={data.referrers.map((row) => [row.referrer, row.referrer, row.clicks])} />
        </div>
        <List title="Top posts" empty="Share a tracked link from your first campaign to see results here." items={data.posts.map((row) => [`${row.id}:${row.variant}`, <><span>{row.title}: {row.hook}</span><div className="list-secondary"><PlatformLabel platform={row.platform} />{row.variant === "B" && " · Variant B"}</div></>, row.clicks])} />
      </div>
    </>}
    <Box sx={{ mt: 3 }}><EngagementDashboard /></Box>
  </>;
}

function List({ title, empty, items }: { title: string; empty: string; items: [string, ReactNode, ReactNode][] }) {
  return <section className="panel"><div className="section-head"><h2>{title}</h2></div>{items.length ? <ul className="plain-list">{items.map(([key, left, right]) => <li key={key}><span className="list-primary wrap-any">{left}</span><strong>{right}</strong></li>)}</ul> : <p>{empty}</p>}</section>;
}

const connectorNames: Record<ConnectorId, string> = {
  ga4: "Google Analytics (GA4)", posthog: "PostHog", substack: "Substack", gsc: "Google Search Console",
  meta_pixel: "Meta Pixel", tiktok_pixel: "TikTok Pixel", resend: "Resend", webhook: "Webhooks / Zapier",
};
type Field = { name: keyof Omit<ConnectorConfig, "events"> | "apiSecret" | "apiKey" | "accessToken" | "signingSecret";
  type?: "url" | "email" | "password"; optional?: boolean; placeholder?: string };
const connectorFields: Record<ConnectorId, Field[]> = {
  ga4: [{ name: "measurementId", placeholder: "G-…" }, { name: "apiSecret", type: "password", optional: true }],
  posthog: [{ name: "apiKey", type: "password", placeholder: "phc_…" }, { name: "host", type: "url", optional: true, placeholder: posthogHost }],
  substack: [{ name: "publicationUrl", type: "url", placeholder: "https://newsletter.substack.com" }],
  gsc: [{ name: "verificationToken" }, { name: "siteUrl", type: "url", optional: true }],
  meta_pixel: [{ name: "pixelId" }, { name: "accessToken", type: "password", optional: true }],
  tiktok_pixel: [{ name: "pixelId" }, { name: "accessToken", type: "password", optional: true }],
  resend: [{ name: "fromEmail", type: "email" }, { name: "apiKey", type: "password", placeholder: "re_…" },
    { name: "audienceId", optional: true }, { name: "notifyEmail", type: "email", optional: true }],
  webhook: [{ name: "url", type: "url" }, { name: "signingSecret", type: "password", optional: true }],
};

type ConnectorTest = { ok: boolean; status?: number; messages?: string[]; title?: string; itemCount?: number;
  configurationOnly?: boolean; payloadOnly?: boolean; truncated?: boolean };

function WebConnectorCard({ id, status, onChange }: { id: ConnectorId; status: ConnectorStatus; onChange: (status: ConnectorStatus) => void }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>();
  const path = `/connectors/${id}`;

  async function run(work: () => Promise<{ ok: boolean; text: string }>) {
    setBusy(true); setFeedback(undefined);
    try { setFeedback(await work()); }
    catch (error) { setFeedback({ ok: false, text: message(error) }); }
    finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = { ...Object.fromEntries(values), ...(id === "webhook" ? { events: values.getAll("events") } : {}) };
    void run(async () => {
      const saved = await api<ConnectorStatus>(path, "PUT", data);
      form.reset();
      onChange(saved);
      return { ok: true, text: t("connectors.saved") };
    });
  }

  function testConnection() {
    void run(async () => {
      const result = await api<ConnectorTest>(`${path}/test`, "POST");
      const label = result.payloadOnly ? [t("connectors.ga4PayloadOnly"), ...(result.messages ?? [])].join(" · ") : result.itemCount !== undefined
        ? t(result.truncated ? "connectors.feedTruncated" : "connectors.feedResult", { title: result.title || connectorNames[id], count: result.itemCount })
        : result.status ? t(result.ok ? "connectors.testStatus" : "connectors.testErrorStatus", { status: result.status })
          : t(result.configurationOnly ? "connectors.configurationOnly" : result.ok ? "connectors.testPassed" : "connectors.testFailed");
      return { ok: result.ok, text: label };
    });
  }

  function disconnect() {
    void run(async () => {
      await api(path, "DELETE");
      onChange({ connected: false, config: {}, hasSecret: false, updatedAt: null });
      return { ok: true, text: t("connectors.disconnected") };
    });
  }

  return <section className="panel">
    <div className="section-head"><h3>{id === "substack" ? t("connectors.substack") : connectorNames[id]}</h3>
      <Chip size="small" label={t(status.connected ? "connectors.connected" : "connectors.notConnected")} color={status.connected ? "success" : "default"} />
    </div>
    <Stack key={`${status.connected}:${JSON.stringify(status.config)}`} component="form" spacing={1.5} onSubmit={save}>
      {connectorFields[id].map(({ name, type, optional, placeholder }) => {
        const savedSecret = type === "password" && status.hasSecret;
        return <TextField key={name} name={name} type={type} label={t(`connectors.field.${name}`)} placeholder={placeholder}
          defaultValue={type === "password" ? "" : status.config[name as keyof ConnectorConfig] ?? ""}
          required={!optional && !savedSecret} disabled={busy} autoComplete={type === "password" ? "new-password" : undefined}
          helperText={savedSecret ? t("connectors.keepSecret") : undefined} size="small" />;
      })}
      {id === "webhook" && <FormGroup row aria-label={t("connectors.events")}>
        {connectorEvents.map((event) => <FormControlLabel key={event} label={t(`connectors.event.${event}`)}
          control={<Checkbox name="events" value={event} defaultChecked={(status.config.events ?? connectorEvents).includes(event)} disabled={busy} />} />)}
      </FormGroup>}
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button type="submit" variant="outlined" disabled={busy}>{t(status.connected ? "connectors.update" : "connectors.save")}</Button>
        {status.connected && <>
          <Button onClick={testConnection} disabled={busy}>{t("connectors.test")}</Button>
          <Button onClick={disconnect} disabled={busy} color="error">{t("connectors.disconnect")}</Button>
        </>}
      </Stack>
      {feedback && <Alert severity={feedback.ok ? "success" : "error"}>{feedback.text}</Alert>}
    </Stack>
  </section>;
}

export function Connections() {
  const { t } = useLanguage();
  const result = useLoad<{ platforms: Account[] }>("/social");
  const analytics = useLoad<AnalyticsAccounts>("/engagement/accounts");
  const web = useLoad<{ connectors: Record<ConnectorId, ConnectorStatus> }>("/connectors");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<Draft["platform"]>("youtube");
  const outcome = new URLSearchParams(location.search).get("oauth");
  async function change(account: Account, remove = false) {
    setBusy(account.platform); setError("");
    try {
      if (remove) { await api(`/social/${account.platform}/connection`, "DELETE"); result.refresh(); }
      else window.location.assign((await api<{ url: string }>(`/social/${account.platform}/connect`, "POST")).url);
    } catch (error) { setError(message(error)); }
    finally { setBusy(""); }
  }
  async function saveAnalytics(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(provider); setError("");
    try {
      await api(`/engagement/accounts/${provider}`, "PUT", Object.fromEntries(new FormData(form)));
      form.reset(); analytics.refresh();
    } catch (error) { setError(message(error)); }
    finally { setBusy(""); }
  }
  async function removeAnalytics() {
    setBusy(provider); setError("");
    try { await api(`/engagement/accounts/${provider}`, "DELETE"); analytics.refresh(); }
    catch (error) { setError(message(error)); }
    finally { setBusy(""); }
  }
  return <>
    <Heading label={t("publishing.label")} title={t("nav.connections")}>{t("connections.description")}</Heading>
    {(error || result.error || analytics.error) && <Alert sx={{ mb: 2 }} severity="error">{error || result.error || analytics.error}</Alert>}
    {outcome === "connected" && <Alert sx={{ mb: 2 }} severity="success">Account connected.</Alert>}
    {outcome === "failed" && <Alert sx={{ mb: 2 }} severity="error">Connection could not be completed. Try again from this page.</Alert>}
    {!result.data ? (!result.error && loading) : <div className="channel-grid">{result.data.platforms.map((account) => <section className="panel" key={account.platform}>
      <div className="section-head"><h3><PlatformLabel platform={account.platform} /></h3><Chip size="small" label={!account.supported ? "Copy pack" : account.connected ? "Connected" : "Available"} color={account.supported && account.connected ? "success" : "default"} /></div>
      {account.supported ? <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button disabled={Boolean(busy)} onClick={() => change(account)} variant="outlined">{account.connected ? "Reconnect" : "Connect account"}</Button>
        {account.connected && <Button disabled={Boolean(busy)} color="error" onClick={() => change(account, true)}>Disconnect</Button>}
      </Stack> : <p>Copy a ready-to-share draft from Campaigns.</p>}
    </section>)}</div>}
    {analytics.data && <Box component="section" className="panel" sx={{ mt: 3 }}>
      <h2>Analytics accounts</h2>
      <p>Sync engagement on published posts. Existing X, LinkedIn or Threads connections can also be used if they have read permissions.</p>
      {!analytics.data.enabled ? <Alert severity="info">Token storage is not configured. You can still log engagement manually.</Alert> :
        <Stack component="form" onSubmit={saveAnalytics} spacing={2}>
          <TextField select label="Analytics platform" value={provider} onChange={(e) => setProvider(e.target.value as Draft["platform"])}>
            {analytics.data.platforms.map((platform) => <MenuItem key={platform} value={platform}>{platforms[platform].name}{analytics.data?.connected.includes(platform) ? " · Token saved" : ""}</MenuItem>)}
          </TextField>
          <TextField key={provider} label="Provider access token" name="accessToken" type="password" autoComplete="off" required
            helperText={provider === "discord" ? "Use a bot token with channel and message history permissions." : "Use a read-scoped token for the account that published the post. Replace it after expiration."} />
          <Stack direction="row" gap={1}>
            <Button type="submit" variant="outlined" disabled={Boolean(busy)}>Save analytics token</Button>
            {analytics.data.connected.includes(provider) && <Button color="error" disabled={Boolean(busy)} onClick={removeAnalytics}>Remove token</Button>}
          </Stack>
        </Stack>}
    </Box>}
    <Box component="section" sx={{ mt: 3 }}>
      <h2>{t("connectors.title")}</h2>
      <p>{t("connectors.description")}</p>
      {web.error && <Alert severity="error">{web.error}</Alert>}
      {!web.data ? (!web.error && loading) : <div className="channel-grid">
        {connectorIds.map((id) => <WebConnectorCard key={id} id={id} status={web.data!.connectors[id]}
          onChange={(status) => web.setData((data) => data && ({ connectors: { ...data.connectors, [id]: status } }))} />)}
      </div>}
    </Box>
  </>;
}

export function Queue() {
  const { t } = useLanguage();
  const [after, setAfter] = useState("");
  const result = useLoad<{ queue: Job[]; next: string | null }>(after ? `/social/queue?after=${encodeURIComponent(after)}` : "/social/queue", 12000);
  const [error, setError] = useState("");
  async function cancel(id: string) {
    try { await api(`/social/queue/${id}`, "DELETE"); setError(""); result.refresh(); }
    catch (error) { setError(message(error)); }
  }
  return <>
    <Heading label={t("publishing.label")} title={t("nav.queue")}>{t("queue.description")}</Heading>
    {(error || result.error) && <Alert sx={{ mb: 2 }} severity="error">{error || result.error}</Alert>}
    {!result.data ? (!result.error && loading) : <List title="Publishing activity" empty="No posts queued. Open a campaign draft for a connected channel to publish or schedule it." items={result.data.queue.map((job) => [job.id, <>
      <div>{job.title}: {job.hook}</div><div className="list-secondary"><PlatformLabel platform={job.platform} /> · Variant {job.variant} · {time(job.scheduled_at)}</div>{job.error && <div className="list-secondary">{job.error}</div>}
    </>, <Stack direction="row" alignItems="center" gap={1}><Chip size="small" label={job.status} />{job.status === "queued" && <Button size="small" onClick={() => cancel(job.id)}>Cancel</Button>}</Stack>])} />}
    {(after || result.data?.next) && <Stack direction="row" mt={1} gap={1} aria-label="Queued posts pagination">
      {after && <Button onClick={() => setAfter("")}>First queued page</Button>}
      {result.data?.next && <Button onClick={() => setAfter(result.data!.next!)}>More queued posts</Button>}
    </Stack>}
  </>;
}

export function PlanCards({ cta, current }: { cta: (plan: Plan) => ReactNode; current?: Plan }) {
  const { locale, t } = useLanguage();
  return <div className="plans">{(Object.entries(plans) as [Plan, (typeof plans)[Plan]][]).map(([id, plan]) => <section className={`panel ${current === id ? "plan-active" : ""}`} key={id}>
    <Stack spacing={1.25}><h3>{plan.name}</h3><p>{t(id === "beta" ? "plans.free" : "plans.monthly")}</p><ul className="plain-list"><li><span>{t("plans.generation", { count: plan.generation.toLocaleString(locale) })}</span></li><li><span>{t("plans.publishing", { count: plan.publishing.toLocaleString(locale) })}</span></li></ul>{cta(id)}</Stack>
  </section>)}</div>;
}

function RewardsPanel({ refresh }: { refresh: () => Promise<void> }) {
  const { locale, t } = useLanguage();
  const rewards = useLoad<RewardsSummary>("/billing/rewards");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function copy(text: string, label: string) {
    try { await navigator.clipboard.writeText(text); setNotice(label); setError(""); }
    catch { setError(t("rewards.copyFailed")); }
  }
  async function redeem(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<RedeemResult>("/billing/redeem", "POST", { code });
      setCode("");
      setNotice(result.kind === "promo"
        ? t("rewards.redeemedPromo", { code: result.code, count: result.creditsAdded.toLocaleString(locale) })
        : t("rewards.redeemedReferral", { code: result.code, count: result.creditsAdded.toLocaleString(locale) }));
      rewards.refresh();
      await refresh();
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  const data = rewards.data;
  return <Box sx={{ mt: 3 }}>
    <div className="section-head" style={{ marginBottom: 12 }}><h2>{t("rewards.title")}</h2></div>
    {(error || rewards.error) && <Alert sx={{ mb: 2 }} severity="error">{error || rewards.error}</Alert>}
    {notice && <Alert sx={{ mb: 2 }} onClose={() => setNotice("")} severity="success">{notice}</Alert>}
    <div className="layout-2">
      <section className="panel">
        <div className="section-head"><h3>{t("rewards.inviteTitle")}</h3>{data?.referredBy && <Chip size="small" color="success" label={t("rewards.referredBadge", { code: data.referredBy.code, count: data.referredBy.credits.toLocaleString(locale) })} />}</div>
        {!data ? (!rewards.error && loading) : <Stack spacing={2}>
          <p>{t("rewards.inviteNote", { count: data.referralCredits.toLocaleString(locale) })}</p>
          <TextField label={t("rewards.yourCode")} value={data.referralCode} slotProps={{ input: { readOnly: true } }} fullWidth />
          <Stack direction="row" flexWrap="wrap" gap={1}>
            <Button variant="contained" startIcon={<ContentCopyOutlined />} onClick={() => copy(data.referralCode, t("rewards.codeCopied"))}>{t("rewards.copyCode")}</Button>
            <Button variant="outlined" startIcon={<LinkOutlined />} onClick={() => copy(data.referralUrl, t("rewards.linkCopied"))}>{t("rewards.copyLink")}</Button>
          </Stack>
          <div className="stats-grid">
            <div className="tile"><span className="stat-label">{t("rewards.friendsInvited")}</span><strong>{data.referralCount.toLocaleString(locale)}</strong></div>
            <div className="tile"><span className="stat-label">{t("rewards.creditsEarned")}</span><strong>+{data.referralCreditsEarned.toLocaleString(locale)}</strong></div>
          </div>
        </Stack>}
      </section>
      <section className="panel">
        <div className="section-head"><h3>{t("rewards.redeemTitle")}</h3></div>
        <Stack component="form" onSubmit={redeem} spacing={1.5}>
          <TextField label={t("rewards.redeemLabel")} value={code} onChange={(e) => setCode(e.target.value)} placeholder={t("rewards.redeemPlaceholder")} slotProps={{ htmlInput: { maxLength: 32 } }} fullWidth required />
          <div><Button type="submit" variant="contained" disabled={busy || !code.trim()}>{t("rewards.redeemButton")}</Button></div>
        </Stack>
        <Box sx={{ mt: 2.5 }}>
          <div className="section-head"><h4>{t("rewards.historyTitle")}</h4></div>
          {!data ? null : data.redemptions.length ? <ul className="plain-list">{data.redemptions.map((item) => <li key={`${item.code}-${item.createdAt}`}><span className="list-primary">{item.code}</span><strong>+{item.credits.toLocaleString(locale)}</strong></li>)}</ul> : <p>{t("rewards.historyEmpty")}</p>}
        </Box>
      </section>
    </div>
  </Box>;
}

export function Billing({ user, refresh }: { user: Profile; refresh: () => Promise<void> }) {
  const { t } = useLanguage();
  const result = useLoad<{ mode: string; available: Plan[] }>("/billing");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  async function start(plan?: Plan) {
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await api<{ url?: string; message?: string }>(`/billing/${plan ? "checkout" : "portal"}`, "POST", plan ? { plan } : undefined);
      if (data.url) window.location.assign(data.url);
      else setNotice(data.message ?? t("billing.stripeUnavailable"));
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  const returned = new URLSearchParams(location.search).get("checkout") === "complete";
  const selected = new URLSearchParams(location.search).get("plan");
  return <>
    <Heading label={t("billing.account")} title={t("nav.billing")}>{t("billing.description")}</Heading>
    <Stack mb={2} spacing={1}>
      {returned && <Alert severity="info">{t("billing.checkoutComplete")}</Alert>}
      {result.data?.mode === "demo" && <Alert severity="info">{t("billing.demo")}</Alert>}
      {(result.error || error) && <Alert severity="error">{result.error || error}</Alert>}
      {notice && <Alert severity="info">{notice}</Alert>}
      <div><Button variant="outlined" disabled={busy} onClick={() => start()}>{t("billing.portal")}</Button></div>
    </Stack>
    <PlanCards current={user.plan} cta={(plan) => plan === user.plan ? <Chip label={t("billing.current")} size="small" /> : plan === "beta" ? <p>{t("billing.betaBalance")}</p> :
      <Button variant={selected && selected !== plan ? "outlined" : "contained"} disabled={busy} onClick={() => start(plan)}>{t(result.data?.available.includes(plan) ? "billing.stripe" : "billing.tryCheckout")}</Button>} />
    <RewardsPanel refresh={refresh} />
  </>;
}

type AdminRow = { id: string; email: string; plan: Plan; plan_override: Plan | null; credits: number; generation_limit: number | null; publishing_limit: number | null; created_at: string; onboarding_status: OnboardingState["status"] };
type AdminStats = Analytics & { users: number; usage: { kind: string; count: number; creditDelta: number }[]; queue: { status: string; count: number }[] };

export function Admin() {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<number>();
  const [editing, setEditing] = useState<AdminRow>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const people = useLoad<{ users: AdminRow[]; next: number | null }>(`/admin/users?${new URLSearchParams({ q: query, before: cursor?.toString() ?? "" })}`);
  const settings = useLoad<{ betaCredits: number; referralCredits: number }>("/admin/settings");
  const promos = useLoad<{ promos: PromoCodeItem[]; referralCredits: number }>("/admin/promos");
  const stats = useLoad<AdminStats>("/admin/stats", 15000);
  const billing = useLoad<{ mode: string }>("/billing");
  async function save(e: FormEvent<HTMLFormElement>, kind: "user" | "settings" | "demo" | "promo") {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const limit = (name: string) => form.get(name) === "" ? null : Number(form.get(name));
    setError(""); setNotice(""); setBusy(true);
    try {
      if (kind === "user" && editing) {
        await api(`/admin/users/${editing.id}`, "PATCH", {
          creditDelta: Number(form.get("creditDelta")), planOverride: form.get("planOverride") || null,
          generation_limit: limit("generation_limit"), publishing_limit: limit("publishing_limit"),
        });
        setEditing(undefined); people.refresh();
      } else if (kind === "settings") {
        await api("/admin/settings", "PATCH", {
          betaCredits: Number(form.get("betaCredits")),
          referralCredits: Number(form.get("referralCredits")),
        });
        settings.refresh();
      } else if (kind === "promo") {
        const maxRedemptions = form.get("maxRedemptions");
        const expiresAt = form.get("expiresAt");
        await api("/admin/promos", "POST", {
          code: String(form.get("code") ?? ""),
          credits: Number(form.get("credits")),
          maxRedemptions: maxRedemptions === "" ? null : Number(maxRedemptions),
          expiresAt: expiresAt === "" ? null : String(expiresAt),
          note: String(form.get("note") ?? ""),
        });
        formEl.reset();
        promos.refresh();
      } else if (kind === "demo") {
        await api("/admin/demo-plan", "POST", Object.fromEntries(form)); people.refresh();
      }
      setNotice("Changes saved."); stats.refresh();
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function togglePromo(promo: PromoCodeItem) {
    setError(""); setNotice(""); setBusy(true);
    try {
      await api(`/admin/promos/${promo.id}`, "PATCH", { active: promo.active !== 1 });
      promos.refresh();
      setNotice("Promo code updated.");
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function deletePromo(promo: PromoCodeItem) {
    setError(""); setNotice(""); setBusy(true);
    try {
      await api(`/admin/promos/${promo.id}`, "DELETE");
      promos.refresh();
      setNotice("Promo code deleted.");
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  const overview = stats.data;
  return <>
    <Heading label={t("admin.label")} title={t("nav.admin")}>{t("admin.description")}</Heading>
    {notice && <Alert sx={{ mb: 2 }} severity="success">{notice}</Alert>}
    {(error || people.error || settings.error || promos.error || stats.error) && <Alert sx={{ mb: 2 }} severity="error">{error || people.error || settings.error || promos.error || stats.error}</Alert>}
    {overview && <div className="stats-grid">{[["Registered users", overview.users], ["Campaigns generated", overview.campaigns], ["Tracked clicks", overview.clicks]].map(([label, value]) => <div className="tile" key={label}><span className="stat-label">{label}</span><strong>{value.toLocaleString()}</strong></div>)}</div>}
    <div className="layout-2">
      <div className="rail">
        <section className="panel">
          <div className="section-head"><h2>Users</h2></div>
          <Stack component="form" direction="row" gap={1} mb={1.5} onSubmit={(e) => { e.preventDefault(); setCursor(undefined); setQuery(search); }}>
            <TextField label="Find by email" value={search} fullWidth onChange={(e) => setSearch(e.target.value)} /><Button type="submit">Search</Button>
          </Stack>
          {!people.data ? (!people.error && loading) : <ul className="plain-list">{people.data.users.map((row) => <li key={row.id}><div className="wrap-any"><div className="list-primary">{row.email}</div><div className="list-secondary">{plans[row.plan_override ?? row.plan].name} · {row.credits} credits</div></div><Button onClick={() => { setError(""); setEditing(row); }} size="small" variant="outlined">Edit</Button></li>)}</ul>}
          {people.data?.users.length === 0 && <p>No matching users.</p>}
          {cursor && <Button onClick={() => setCursor(undefined)}>First page</Button>}
          {people.data?.next != null && <Button onClick={() => setCursor(people.data!.next!)}>Next page</Button>}
        </section>
        {overview && <List title="Publishing activity" empty="No posts queued." items={overview.queue.map((row) => [row.status, row.status, row.count])} />}
      </div>
      <div className="rail">
        <section className="panel"><div className="section-head"><h2>Beta & referral settings</h2></div>
          {settings.data && <Stack key={`${settings.data.betaCredits}-${settings.data.referralCredits}`} component="form" spacing={1.5} onSubmit={(e) => save(e, "settings")}>
            <TextField type="number" label="Credits on signup" name="betaCredits" defaultValue={settings.data.betaCredits} fullWidth required slotProps={{ htmlInput: { min: 0, max: 100000 } }} />
            <TextField type="number" label="Referral bonus credits (each)" name="referralCredits" defaultValue={settings.data.referralCredits} fullWidth required slotProps={{ htmlInput: { min: 0, max: 100000 } }} helperText="Awarded to both the inviter and the invited user." />
            <div><Button disabled={busy} type="submit" variant="contained">Save</Button></div>
          </Stack>}
          <p style={{ marginTop: 10 }}>Changes apply to new signups and future redemptions.</p>
        </section>
        <section className="panel"><div className="section-head"><h2>Promo codes</h2></div>
          <Stack component="form" spacing={1.5} mb={2} onSubmit={(e) => save(e, "promo")}>
            <Stack direction="row" gap={1}>
              <TextField label="Code" name="code" placeholder="LAUNCH25" fullWidth required slotProps={{ htmlInput: { maxLength: 32 } }} />
              <TextField type="number" label="Bonus credits" name="credits" defaultValue={20} required slotProps={{ htmlInput: { min: 1, max: 100000 } }} sx={{ width: 150 }} />
            </Stack>
            <Stack direction="row" gap={1}>
              <TextField type="number" label="Max redemptions" name="maxRedemptions" placeholder="Unlimited" fullWidth slotProps={{ htmlInput: { min: 1, max: 1000000 } }} />
              <TextField type="date" label="Expires (UTC)" name="expiresAt" fullWidth slotProps={{ inputLabel: { shrink: true } }} />
            </Stack>
            <TextField label="Note (optional)" name="note" placeholder="Campaign or partner note" fullWidth slotProps={{ htmlInput: { maxLength: 200 } }} />
            <div><Button disabled={busy} type="submit" variant="contained">Create promo code</Button></div>
          </Stack>
          {!promos.data ? (!promos.error && loading) : promos.data.promos.length ? <ul className="plain-list">{promos.data.promos.map((promo) => <li key={promo.id}>
            <div className="wrap-any">
              <div className="list-primary">{promo.code} · +{promo.credits} credits</div>
              <div className="list-secondary">
                {promo.redemptions_count}{promo.max_redemptions ? ` / ${promo.max_redemptions}` : ""} redeemed
                {promo.expires_at ? ` · expires ${new Date(promo.expires_at * 1000).toISOString().slice(0, 10)}` : ""}
                {promo.note ? ` · ${promo.note}` : ""}
              </div>
            </div>
            <Stack direction="row" alignItems="center" gap={0.75}>
              <Chip size="small" color={promo.active === 1 ? "success" : "default"} label={promo.active === 1 ? "Active" : "Paused"} />
              <Button size="small" variant="outlined" disabled={busy} onClick={() => togglePromo(promo)}>{promo.active === 1 ? "Pause" : "Activate"}</Button>
              <Button size="small" color="error" disabled={busy || promo.redemptions_count > 0} onClick={() => deletePromo(promo)}>Delete</Button>
            </Stack>
          </li>)}</ul> : <p>No promo codes created yet.</p>}
        </section>
        {billing.data?.mode === "demo" && <section className="panel"><div className="section-head"><h2>Simulate billing plan</h2></div>
          <Stack component="form" spacing={1.5} onSubmit={(e) => save(e, "demo")}>
            <TextField label="User email" name="email" type="email" required />
            <TextField label="Demo plan" name="plan" select defaultValue="starter">{Object.entries(plans).map(([id, plan]) => <MenuItem key={id} value={id}>{plan.name}</MenuItem>)}</TextField>
            <Button disabled={busy} type="submit" variant="outlined">Simulate plan change</Button>
          </Stack>
        </section>}
        {overview && <>
          <List title="Usage this month" empty="No usage yet." items={overview.usage.map((row) => [row.kind, row.kind, row.count])} />
          <List title="Platform-wide clicks" empty="No tracked clicks yet." items={overview.platforms.map((row) => [row.platform, <PlatformLabel platform={row.platform} />, row.clicks])} />
        </>}
      </div>
    </div>
    <Dialog fullWidth maxWidth="xs" open={Boolean(editing)} onClose={() => !busy && setEditing(undefined)}>
      {editing && <form key={editing.id} onSubmit={(e) => save(e, "user")}>
        <DialogTitle>Edit user</DialogTitle>
        <DialogContent><Stack pt={1} spacing={2}>
          <p className="wrap-any">{editing.email}</p>
          <div><Chip size="small" label={`Onboarding: ${editing.onboarding_status}`} /></div>
          <TextField type="number" label="Add or subtract credits" name="creditDelta" defaultValue={0} required />
          <TextField label="Plan override" name="planOverride" defaultValue={editing.plan_override ?? ""} select><MenuItem value="">Use billing plan</MenuItem>{Object.entries(plans).map(([id, plan]) => <MenuItem value={id} key={id}>{plan.name}</MenuItem>)}</TextField>
          <TextField label="Generation quota" name="generation_limit" type="number" defaultValue={editing.generation_limit ?? ""} helperText="Blank uses plan default" slotProps={{ htmlInput: { min: 0, max: 100000 } }} />
          <TextField label="Publishing quota" name="publishing_limit" type="number" defaultValue={editing.publishing_limit ?? ""} helperText="Blank uses plan default" slotProps={{ htmlInput: { min: 0, max: 100000 } }} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack></DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setEditing(undefined)}>Cancel</Button><Button disabled={busy} type="submit" variant="contained">Save</Button></DialogActions>
      </form>}
    </Dialog>
  </>;
}
