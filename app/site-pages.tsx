import { useCallback, useEffect, useState } from "react";
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from "@mui/material";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import CampaignOutlined from "@mui/icons-material/CampaignOutlined";
import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import { canPreviewAsset, type Asset } from "../shared/assets";
import { renderSitePage, siteLimits, sitePath, sitePageSavePayload, siteTemplates, slugify, starterContent, type SiteContent, type SitePage, type SitePageUsage, type SiteStatus } from "../shared/site-pages";
import { api, message } from "./api";
import { useLanguage } from "./i18n";
import { Heading, useLoad } from "./pages";

type PageItem = Pick<SitePage, "id" | "kind" | "title" | "slug" | "status">;
type TextKey = Exclude<keyof SiteContent, "kind" | "template_id" | "sections" | "tags">;
type MediaTarget = "hero_image_url" | "og_image_url" | number | "blog";

function editableContent({ id: _id, status: _status, created_at: _created, updated_at: _updated, published_at: _published, ...content }: SitePage): SiteContent {
  return content;
}

function SitePreview({ page, origin, title, gallery = false }: { page: SiteContent; origin: string; title: string; gallery?: boolean }) {
  return <Box sx={{ overflow: "hidden", ...(gallery && { height: 240 }) }}>
    <Box component="iframe" title={title} sandbox="" referrerPolicy="no-referrer" loading={gallery ? "lazy" : "eager"}
      srcDoc={renderSitePage(page, origin, true)} sx={{ display: "block", width: gallery ? "200%" : "100%", height: gallery ? 480 : { xs: 460, md: 630 },
        border: 0, bgcolor: "background.paper", ...(gallery && { pointerEvents: "none", transform: "scale(.5)", transformOrigin: "top left" }) }} tabIndex={gallery ? -1 : undefined} />
  </Box>;
}

function MediaPicker({ onClose, onPick }: { onClose: () => void; onPick: (asset: Asset) => void }) {
  const { t } = useLanguage();
  const { data, error } = useLoad<{ assets: Asset[] }>("/assets?category=image");
  const images = data?.assets.filter((asset) => canPreviewAsset(asset.mime_type));
  return <Dialog open onClose={onClose} fullWidth maxWidth="sm">
    <DialogTitle>{t("site.chooseImage")}</DialogTitle>
    <DialogContent>
      {error ? <Alert severity="error">{error}</Alert> : !images ? <CircularProgress size={24} aria-label={t("site.loading")} /> :
        !images.length ? <Stack gap={1}><Typography>{t("site.noImages")}</Typography><Button href="/assets" target="_blank" rel="noopener noreferrer">{t("nav.assets")}</Button></Stack> :
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(125px,1fr))", gap: 1 }}>
          {images.map((asset) => <Button key={asset.id} onClick={() => onPick(asset)} sx={{ display: "block", border: "1px solid", borderColor: "divider", overflowWrap: "anywhere" }}>
            <Box component="img" src={asset.url} alt="" loading="lazy" sx={{ display: "block", width: "100%", height: 85, objectFit: "cover", mb: 1 }} />{asset.name}
          </Button>)}
        </Box>}
    </DialogContent>
    <DialogActions><Button onClick={onClose}>{t("site.cancel")}</Button></DialogActions>
  </Dialog>;
}

export function SitePages({ refresh, navigate }: { refresh: () => Promise<void>; navigate: (path: string) => void }) {
  const { t, locale } = useLanguage();
  const list = useLoad<{ pages: PageItem[]; origin: string; usage: SitePageUsage }>("/site-pages");
  const origin = list.data?.origin ?? window.location.origin;
  const usage = list.data?.usage;
  const atCap = !!usage && usage.limit !== null && usage.count >= usage.limit;
  const [content, setContent] = useState<SiteContent>();
  const [saved, setSaved] = useState<SitePage>();
  const [tags, setTags] = useState("");
  const [autoSlug, setAutoSlug] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [media, setMedia] = useState<MediaTarget>();
  const [draftOpen, setDraftOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const dirty = content && (!saved || Object.keys(content).some((key) => JSON.stringify(content[key as keyof SiteContent]) !== JSON.stringify(saved[key as keyof SiteContent])) || tags !== saved.tags.join(", "));
  const path = content && sitePath(content.kind, slugify(content.slug || content.title));
  const live = saved?.status === "published" ? origin + sitePath(saved.kind, saved.slug) : "";
  const kindLabel = (kind: SiteContent["kind"]) => t(kind === "blog" ? "site.blog" : "site.landing");
  const statusLabel = (status: SiteStatus) => t(status === "draft" ? "site.draft" : "site.published");
  const templateLabel = (id: string) => {
    switch (id) {
      case "app": return t("site.templateApp");
      case "studio": return t("site.templateStudio");
      case "newsletter": return t("site.templateNewsletter");
      case "object": return t("site.templateObject");
      case "editorial": return t("site.templateEditorial");
      default: return t("site.templateLaunch");
    }
  };

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }, []);

  function start(id: string) {
    setContent(starterContent(id)); setSaved(undefined); setAutoSlug(true); setTags(""); setPrompt(""); setNotice(""); setError("");
  }

  const open = useCallback((id: string) => {
    void run(async () => {
      const { page } = await api<{ page: SitePage }>(`/site-pages/${id}`);
      setContent(editableContent(page)); setSaved(page); setAutoSlug(false); setTags(page.tags.join(", ")); setPrompt("");
    });
  }, [run]);

  useEffect(() => {
    const id = new URLSearchParams(location.search).get("page");
    if (id) open(encodeURIComponent(id));
  }, [open]);

  function update(change: Partial<SiteContent>) {
    setContent((current) => current && ({ ...current, ...change }));
  }

  function changedSection(index: number, change: Partial<SiteContent["sections"][number]>) {
    if (content) update({ sections: content.sections.map((section, offset) => offset === index ? { ...section, ...change } : section) });
  }

  function save(status?: SiteStatus) {
    if (!content) return;
    void run(async () => {
      const data = sitePageSavePayload(content, tags, status, saved?.updated_at);
      const { page } = await api<{ page: SitePage }>(saved ? `/site-pages/${saved.id}` : "/site-pages", saved ? "PATCH" : "POST", data);
      setSaved(page);
      if (status !== "draft") {
        setContent(editableContent(page)); setTags(page.tags.join(", ")); setAutoSlug(false);
      }
      list.refresh(); setNotice(t(status === "published" ? "site.nowLive" : status === "draft" ? "site.nowDraft" : "site.saved"));
    });
  }

  function remove() {
    if (!saved) return;
    setConfirmDelete(false);
    void run(async () => {
      await api(`/site-pages/${saved.id}`, "DELETE");
      setContent(undefined); setSaved(undefined); list.refresh(); setNotice(t("site.deleted"));
    });
  }

  function generate() {
    if (!content) return;
    void run(async () => {
      const { draft, source } = await api<{ draft: SiteContent; source: "ai" | "template" }>("/site-pages/ai-draft", "POST", {
        kind: content.kind, template_id: content.template_id, prompt, locale,
      });
      const { title, summary, content_markdown, sections, seo_title, seo_description } = draft;
      update({ title, summary, content_markdown, sections, seo_title, seo_description,
        slug: autoSlug ? draft.slug : content.slug, tags: draft.tags, cta_label: draft.cta_label || content.cta_label });
      setTags(draft.tags.join(", ")); setDraftOpen(false);
      setNotice(t(source === "ai" ? "site.aiReady" : "site.templateFallback"));
      if (source === "ai") void refresh();
    });
  }

  function pick(asset: Asset) {
    const label = asset.name.replace(/[\[\]\r\n]/g, " ");
    const markdown = `![${label}](${asset.url})`;
    if (media === "blog") update({ content_markdown: [content?.content_markdown, markdown].filter(Boolean).join("\n\n") });
    else if (typeof media === "number" && content) changedSection(media, { body: [content.sections[media].body, markdown].filter(Boolean).join("\n\n") });
    else if (media) update({ [media]: asset.url });
    setMedia(undefined);
  }

  const field = (key: TextKey, label: string, maxLength: number, rows?: number) => <TextField fullWidth size="small" label={label} value={content?.[key] ?? ""}
    multiline={!!rows} minRows={rows} required={key === "title"} disabled={busy} slotProps={{ htmlInput: { maxLength } }}
    onChange={(e) => {
      const value = e.target.value;
      if (key === "slug") setAutoSlug(!value);
      update({ [key]: value, ...(key === "title" && autoSlug && { slug: slugify(value) }) });
    }} />;

  return <>
    <Heading label={t("common.workspaceLabel")} title={t("nav.pages")} actions={content && <Button disabled={busy} onClick={() => {
      if (dirty && !window.confirm(t("site.discard"))) return;
      setContent(undefined); setSaved(undefined); setNotice(""); setError("");
    }}>{t("common.back")}</Button>}>{t("site.description")}</Heading>
    {(error || list.error) && <Alert severity="error" sx={{ mb: 2 }}>{error || list.error}</Alert>}
    {notice && <Alert severity="info" onClose={() => setNotice("")} sx={{ mb: 2 }}>{notice}</Alert>}
    {!content ? <Stack gap={3}>
      <Card variant="outlined"><CardContent><Typography component="h2" variant="h6" sx={{ mb: 1 }}>{t("site.yours")}</Typography>
        {usage && <Chip sx={{ mb: 1 }} size="small" label={usage.limit === null
          ? t("site.usageUnlimited", { count: usage.count.toLocaleString(locale) })
          : t("site.usageCapped", { count: usage.count.toLocaleString(locale), limit: usage.limit.toLocaleString(locale) })} />}
        {!list.data ? !list.error && <CircularProgress size={24} aria-label={t("site.loading")} /> :
          !list.data.pages.length ? <Typography color="text.secondary">{t("site.empty")}</Typography> :
            <Stack gap={1}>{list.data.pages.map((page) => <Stack key={page.id} direction="row" flexWrap="wrap" alignItems="center" gap={1}>
              <Button onClick={() => open(page.id)} disabled={busy}>{page.title}</Button><Chip size="small" label={kindLabel(page.kind)} />
              <Chip size="small" label={statusLabel(page.status)} color={page.status === "published" ? "success" : "default"} />
            </Stack>)}</Stack>}
      </CardContent></Card>
      <Stack gap={1}>
        <Typography component="h2" variant="h6">{t("site.templates")}</Typography>
        <Typography color="text.secondary">{t("site.templateNote")}</Typography>
        {atCap && <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => navigate("/billing")}>{t("nav.viewPlans")}</Button>}>{t("site.capNotice")}</Alert>}
        {list.error && <Button onClick={list.refresh}>{t("nav.retry")}</Button>}
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,280px),1fr))", gap: 2 }}>
          {siteTemplates.map((template) => <Card key={template.id} variant="outlined">
            <SitePreview page={starterContent(template.id)} origin={origin} title={templateLabel(template.id)} gallery />
            <CardContent><Stack gap={1} alignItems="flex-start">
              <Typography component="h3" variant="subtitle1" fontWeight={800}>{templateLabel(template.id)}</Typography>
              <Typography component="a" target="_blank" rel="noopener noreferrer" href={template.source} variant="caption" color="text.secondary">{template.upstream} · {template.license}</Typography>
              <Button variant="contained" disabled={busy || !usage || atCap} onClick={() => start(template.id)}>{t("site.useTemplate")}</Button>
            </Stack></CardContent>
          </Card>)}
        </Box>
      </Stack>
    </Stack> : <Stack gap={2}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <Chip label={kindLabel(content.kind)} />
        <Chip label={statusLabel(saved?.status ?? "draft")} color={live ? "success" : "default"} />
        <Button startIcon={<AutoAwesomeOutlined />} disabled={busy} onClick={() => setDraftOpen(true)}>{t("site.aiDraft")}</Button>
        <Button variant="outlined" disabled={busy || !content.title.trim() || !dirty} onClick={() => save()}>{t("site.save")}</Button>
        <Button variant="contained" disabled={busy || (!live && !content.title.trim())} onClick={() => save(live ? "draft" : "published")}>{t(live ? "site.unpublish" : "site.publish")}</Button>
        {saved && <Button disabled={busy} color="error" onClick={() => setConfirmDelete(true)}>{t("site.delete")}</Button>}
      </Stack>
      {live && <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <Button href={live} target="_blank" rel="noopener noreferrer">{t("site.openLive")}</Button>
        <Button disabled={busy} startIcon={<ContentCopyOutlined />} onClick={() => void run(async () => {
          try { await navigator.clipboard.writeText(live); } catch { throw new Error(t("site.copyFailed")); }
          setNotice(t("site.copied"));
        })}>{t("site.copyUrl")}</Button>
        <Button disabled={busy || !!dirty} startIcon={<CampaignOutlined />} onClick={() => void run(async () => {
          const { campaign } = await api<{ campaign: { id: string } }>(`/site-pages/${saved!.id}/promote`, "POST");
          void refresh(); navigate(`/campaigns?campaign=${encodeURIComponent(campaign.id)}`);
        })}>{t("site.promote")}</Button>
        {dirty && <Typography variant="caption">{t("site.promoteSave")}</Typography>}
      </Stack>}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0,1fr)", lg: "minmax(0,1fr) minmax(0,1fr)" }, gap: 2, alignItems: "start" }}>
        <Stack gap={2}>
          <Card variant="outlined"><CardContent><Stack gap={2}>
            <Typography component="h2" variant="h6">{t("site.details")}</Typography>
            <TextField select fullWidth size="small" label={t("site.layout")} value={content.template_id} disabled={busy} onChange={(e) => update({ template_id: e.target.value })}>
              {siteTemplates.filter((template) => template.kind === content.kind).map((template) => <MenuItem value={template.id} key={template.id}>{templateLabel(template.id)}</MenuItem>)}
            </TextField>
            {field("title", t("site.title"), siteLimits.title)}
            {field("slug", t("site.slug"), siteLimits.slug)}
            {field("summary", t("site.summary"), siteLimits.summary, 2)}
            {field("hero_image_url", t("site.hero"), siteLimits.url)}
            <Button disabled={busy} onClick={() => setMedia("hero_image_url")}>{t("site.chooseImage")}</Button>
            {content.kind === "blog" ? <>
              {field("author_name", t("site.author"), siteLimits.author)}
              <TextField size="small" label={t("site.tags")} value={tags} disabled={busy} onChange={(e) => setTags(e.target.value)} />
              {field("content_markdown", t("site.markdown"), siteLimits.content, 8)}
              <Button disabled={busy} onClick={() => setMedia("blog")}>{t("site.insertImage")}</Button>
            </> : <>
              {field("cta_label", t("site.ctaLabel"), siteLimits.cta)}
              {field("cta_url", t("site.ctaUrl"), siteLimits.url)}
              <Typography component="h3" variant="subtitle1" fontWeight={800}>{t("site.sections")}</Typography>
              {content.sections.map((section, index) => <Stack component="fieldset" key={index} sx={{ minWidth: 0, m: 0, border: "1px solid", borderColor: "divider", borderRadius: 1, p: 2 }} gap={1}>
                <Typography component="legend" variant="caption">{t("site.section", { count: index + 1 })}</Typography>
                <TextField label={t("site.sectionHeading")} value={section.heading} disabled={busy} size="small" slotProps={{ htmlInput: { maxLength: siteLimits.heading } }} onChange={(e) => changedSection(index, { heading: e.target.value })} />
                <TextField label={t("site.markdown")} value={section.body} disabled={busy} size="small" multiline minRows={3} slotProps={{ htmlInput: { maxLength: siteLimits.sectionBody } }} onChange={(e) => changedSection(index, { body: e.target.value })} />
                <Stack direction="row" flexWrap="wrap" justifyContent="space-between">
                  <Button disabled={busy} onClick={() => setMedia(index)}>{t("site.insertImage")}</Button>
                  <Button disabled={busy} onClick={() => update({ sections: content.sections.filter((_, offset) => offset !== index) })}>{t("site.removeSection")}</Button>
                </Stack>
              </Stack>)}
              <Button disabled={busy || content.sections.length >= siteLimits.sections} onClick={() => update({ sections: [...content.sections, { heading: "", body: "" }] })}>{t("site.addSection")}</Button>
            </>}
          </Stack></CardContent></Card>
          <Card variant="outlined"><CardContent><Stack gap={2}>
            <Typography component="h2" variant="h6">{t("site.seo")}</Typography>
            {field("seo_title", t("site.seoTitle"), siteLimits.seoTitle)}
            {field("seo_description", t("site.seoDescription"), siteLimits.seoDescription, 2)}
            {field("og_image_url", t("site.ogImage"), siteLimits.url)}
            <Button disabled={busy} onClick={() => setMedia("og_image_url")}>{t("site.chooseImage")}</Button>
            <Box sx={{ bgcolor: "action.hover", p: 2, borderRadius: 1, overflowWrap: "anywhere" }}>
              <Typography component="h3" variant="subtitle2">{t("site.searchPreview")}</Typography>
              <Typography component="div" variant="caption" color="text.secondary">{origin}{path}</Typography>
              <Typography color="primary">{content.seo_title || content.title}</Typography>
              <Typography variant="body2">{content.seo_description || content.summary.slice(0, siteLimits.seoDescription)}</Typography>
            </Box>
          </Stack></CardContent></Card>
        </Stack>
        <Card variant="outlined" sx={{ position: { lg: "sticky" }, top: 16 }}>
          <Typography component="h2" variant="h6" sx={{ px: 2, py: 1 }}>{t("site.preview")}</Typography>
          <SitePreview page={{ ...content, slug: slugify(content.slug || content.title), tags: tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean) }} origin={origin} title={t("site.preview")} />
        </Card>
      </Box>
    </Stack>}
    {media !== undefined && <MediaPicker onClose={() => setMedia(undefined)} onPick={pick} />}
    <Dialog open={draftOpen} onClose={() => !busy && setDraftOpen(false)} fullWidth maxWidth="sm">
      <DialogTitle>{t("site.aiDraft")}</DialogTitle>
      <DialogContent><Stack gap={2}>
        <Typography variant="body2">{t("site.aiNote")}</Typography>
        {error && <Alert severity="error">{error}</Alert>}
        <TextField autoFocus label={t("site.brief")} multiline minRows={4} value={prompt} disabled={busy} slotProps={{ htmlInput: { maxLength: siteLimits.prompt } }} onChange={(e) => setPrompt(e.target.value)} />
      </Stack></DialogContent>
      <DialogActions><Button disabled={busy} onClick={() => setDraftOpen(false)}>{t("site.cancel")}</Button>
        <Button variant="contained" disabled={busy || !prompt.trim()} onClick={generate}>{t("site.generate")}</Button></DialogActions>
    </Dialog>
    <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)}>
      <DialogTitle>{t("site.delete")}</DialogTitle><DialogContent>{t("site.deleteNote")}</DialogContent>
      <DialogActions><Button onClick={() => setConfirmDelete(false)}>{t("site.cancel")}</Button>
        <Button color="error" onClick={remove}>{t("site.delete")}</Button></DialogActions>
    </Dialog>
  </>;
}
