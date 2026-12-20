import { useEffect, useState, type FormEvent } from "react";
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Card, CardContent, Checkbox, CircularProgress, FormControlLabel, Stack, TextField, Typography } from "@mui/material";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import {
  brandHex, brandListLimits, brandListSize, brandPaletteSize, brandSocialIds, brandSocials, brandTextLimits,
  type BrandDNA, type BrandState,
} from "../shared/brand-dna";
import { api, message } from "./api";

const textFields = { tone: "Tone of voice", soul: "Brand soul", audience: "Target audience" } as const;
const listFields = { themes: "Key themes", phrases: "Signature phrases", dos: "Do’s", donts: "Don’ts" } as const;
const lines = (value: string) => value.split("\n").map((item) => item.trim()).filter(Boolean);

function BrandEditor({ profile, pending, save }: { profile: BrandDNA; pending: boolean; save: (value: BrandDNA) => Promise<void> }) {
  const [text, setText] = useState({ tone: profile.tone, soul: profile.soul, audience: profile.audience });
  const [lists, setLists] = useState({ themes: profile.themes.join("\n"), phrases: profile.phrases.join("\n"),
    dos: profile.dos.join("\n"), donts: profile.donts.join("\n") });
  const [palette, setPalette] = useState(profile.palette.join(", "));
  const colors = palette.split(/[\s,]+/).filter(Boolean);
  const invalidPalette = colors.length > brandPaletteSize || colors.some((color) => !brandHex.test(color));
  const invalidList = (key: keyof typeof lists) => {
    const values = lines(lists[key]);
    return values.length > brandListSize || values.some((value) => value.length > brandListLimits[key]);
  };
  const disabled = pending || invalidPalette || (Object.keys(lists) as (keyof typeof lists)[]).some(invalidList);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled) await save({ ...text, palette: colors, themes: lines(lists.themes), phrases: lines(lists.phrases), dos: lines(lists.dos), donts: lines(lists.donts) });
  }
  return <Stack component="form" onSubmit={submit} spacing={2}>
    <Typography variant="h6" component="h3">Your Brand DNA profile</Typography>
    <TextField label="Color palette" value={palette} onChange={(e) => setPalette(e.target.value)} error={invalidPalette}
      helperText={`Up to ${brandPaletteSize} #RRGGBB colors, separated by commas or spaces.`} disabled={pending} />
    {colors.some((color) => brandHex.test(color)) && <Stack direction="row" gap={1.5} flexWrap="wrap" aria-label="Brand color swatches">
      {colors.filter((color) => brandHex.test(color)).slice(0, brandPaletteSize).map((color, index) => <Stack alignItems="center" key={`${color}:${index}`}>
        <Box aria-hidden sx={{ width: 44, height: 28, borderRadius: 1, border: 1, borderColor: "divider", backgroundColor: color }} />
        <Typography variant="caption">{color}</Typography>
      </Stack>)}
    </Stack>}
    {(Object.keys(textFields) as (keyof typeof textFields)[]).map((key) => <TextField key={key} label={textFields[key]} value={text[key]}
      multiline={key !== "tone"} minRows={key === "tone" ? undefined : 2} inputProps={{ maxLength: brandTextLimits[key] }} disabled={pending}
      onChange={(e) => setText({ ...text, [key]: e.target.value })} />)}
    {(Object.keys(listFields) as (keyof typeof listFields)[]).map((key) => <TextField key={key} label={listFields[key]} value={lists[key]}
      onChange={(e) => setLists({ ...lists, [key]: e.target.value })} multiline minRows={2} error={invalidList(key)} disabled={pending}
      helperText={invalidList(key) ? `Up to ${brandListSize} lines, ${brandListLimits[key]} characters each.` : "One entry per line."} />)}
    <Box><Button type="submit" variant="contained" disabled={disabled}>Save Brand DNA</Button></Box>
  </Stack>;
}

export function BrandDNACard({ productUrl }: { productUrl: string }) {
  const [brand, setBrand] = useState<BrandState | null>();
  const [website, setWebsite] = useState<string>();
  const [socials, setSocials] = useState<BrandState["socials"]>({});
  const [samples, setSamples] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<"scan" | "save">();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    api<{ brand: BrandState | null }>("/brand-dna").then(({ brand }) => {
      if (active) { setBrand(brand); setSocials(brand?.socials ?? {}); }
    }).catch((error) => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, []);
  const url = website ?? brand?.website ?? productUrl;

  async function scan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !consent) return;
    setBusy("scan"); setError(""); setNotice("");
    try {
      const { brand } = await api<{ brand: BrandState }>("/brand-dna/scan", "POST", {
        consent, website: url.trim(), socials: Object.fromEntries(Object.entries(socials).map(([id, value]) => [id, value.trim()])), samples: samples.trim(),
      });
      setBrand(brand); setWebsite(brand.website); setSocials(brand.socials); setSamples(""); setConsent(false);
      setNotice("Brand DNA saved. Review the profile and edit anything that doesn’t sound like you.");
      setVersion((value) => value + 1);
    } catch (error) { setError(message(error)); }
    finally { setBusy(undefined); }
  }
  async function save(profile: BrandDNA) {
    setBusy("save"); setError(""); setNotice("");
    try {
      const { brand } = await api<{ brand: BrandState }>("/brand-dna", "PUT", { profile });
      setBrand(brand);
      setNotice("Brand DNA saved.");
    } catch (error) { setError(message(error)); }
    finally { setBusy(undefined); }
  }
  return <Card component="section" variant="outlined" sx={{ mt: 3 }} aria-labelledby="brand-dna-heading">
    <CardContent>
      <Stack spacing={2}>
        <div><Typography id="brand-dna-heading" variant="h5" component="h2">Brand DNA Scanner</Typography>
          <Typography color="text.secondary">Optional. Capture your brand’s colors, voice, and story from public pages. Your saved profile carries into new drafts and video themes.</Typography></div>
        {error && <Alert severity="error">{error}</Alert>}
        {notice && <Alert severity="success">{notice}</Alert>}
        {brand === undefined ? (!error && <CircularProgress size={22} aria-label="Loading Brand DNA" />) : <>
          {brand && <>
            <Typography variant="body2" color="text.secondary">Scan consent recorded {new Date(brand.consentAt * 1000).toLocaleString()}.</Typography>
            {brand.synthesis === "fallback" && <Alert severity="info">This profile was assembled from available sources without AI. Fill in or edit anything that’s missing.</Alert>}
            {brand.unavailable.length > 0 && <Alert severity="info">Couldn’t read: {brand.unavailable.map((id) => id === "website" ? "Website" : brandSocials[id]).join(", ")}. You can paste public posts or a bio and scan again.</Alert>}
            <BrandEditor key={version} profile={brand.profile} pending={!!busy} save={save} />
          </>}
          <Accordion variant="outlined" disableGutters defaultExpanded={!brand}>
            <AccordionSummary expandIcon={<ExpandMoreRounded />}><Typography component="span">{brand ? "Scan sources again" : "Choose sources to scan"}</Typography></AccordionSummary>
            <AccordionDetails>
              <Stack component="form" onSubmit={scan} spacing={2}>
                {brand && <Typography variant="body2">A new scan replaces the saved profile, including edits.</Typography>}
                <TextField label="Public website URL" type="url" value={url} onChange={(e) => setWebsite(e.target.value)} required disabled={!!busy} inputProps={{ maxLength: 2048 }} />
                <Stack direction={{ xs: "column", md: "row" }} flexWrap="wrap" gap={1.5}>
                  {brandSocialIds.map((id) => <TextField key={id} label={`${brandSocials[id]} URL or handle`} value={socials[id] ?? ""}
                    onChange={(e) => setSocials({ ...socials, [id]: e.target.value })} size="small" disabled={!!busy}
                    inputProps={{ maxLength: 2048 }} sx={{ flex: { md: "1 1 225px" } }} />)}
                </Stack>
                <TextField label="Public sample posts or bio (optional)" value={samples} onChange={(e) => setSamples(e.target.value)} multiline minRows={3}
                  inputProps={{ maxLength: 4000 }} helperText="If a page blocks scans, paste public examples here. Don’t include private or customer information." disabled={!!busy} />
                <FormControlLabel control={<Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} disabled={!!busy} />}
                  label="I own or am authorized to scan these public website and social profiles, and agree to use their content to create my Brand DNA profile." />
                <Box><Button type="submit" variant="contained" disabled={!consent || !!busy}>{busy === "scan" ? "Scanning…" : "Scan Brand DNA"}</Button></Box>
              </Stack>
            </AccordionDetails>
          </Accordion>
        </>}
      </Stack>
    </CardContent>
  </Card>;
}
