import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, CircularProgress, FormControlLabel, MenuItem, Stack, Step, StepLabel, Stepper, TextField } from "@mui/material";
import { platformIds, type Platform } from "../shared/catalog";
import { frequencies, goals, tones, type OnboardingState, type Preferences } from "../shared/onboarding";
import { api, message } from "./api";
import { BrandDNACard } from "./brand-dna";
import { Heading } from "./pages";
import { PlatformLabel } from "./platform-icon";

const empty: Preferences = { name: "", url: "", category: "", goal: "awareness", platforms: [], audience: "", regions: "", tone: "conversational", frequency: "weekly" };
const labels = ["Your product", "Who to reach", "How to post"];

export function Onboarding({ guided, done }: { guided: boolean; done: () => void }) {
  const [loaded, setLoaded] = useState<OnboardingState>();
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<Preferences>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    api<OnboardingState>("/onboarding").then((state) => {
      if (active) { setLoaded(state); setValues(state.preferences ?? empty); }
    }).catch((error) => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, []);
  const set = <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setSaved(false);
  };
  function toggle(platform: Platform) {
    set("platforms", values.platforms.includes(platform) ? values.platforms.filter((id) => id !== platform) : [...values.platforms, platform]);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    if (step === 0 && !/^https:\/\//i.test(values.url)) { setError("Enter a public HTTPS product URL."); return; }
    if (step === 2 && values.platforms.length === 0) { setError("Choose at least one platform."); return; }
    if (step < 2) { setStep(step + 1); return; }
    setBusy(true);
    try {
      setLoaded(await api<OnboardingState>("/onboarding", "PUT", values));
      if (guided) done();
      else setSaved(true);
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function skip() {
    setBusy(true); setError("");
    try { await api("/onboarding/skip", "POST"); done(); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }

  return <>
    <Heading label={guided ? "GETTING STARTED" : "WORKSPACE"} title={guided ? "Set up your first campaign" : "Campaign preferences"}>Tell us about your product so your campaigns start with the right audience, voice, and channels.</Heading>
    <section className="panel setup-panel">
      {error && <Alert sx={{ mb: 2 }} severity="error">{error}</Alert>}
      {!loaded ? (!error && <CircularProgress aria-label="Loading preferences" />) : <>
        {saved && <Alert sx={{ mb: 2 }} severity="success">Preferences saved.</Alert>}
        <Stepper activeStep={step} alternativeLabel sx={{ mb: 3 }}>{labels.map((label) => <Step key={label}><StepLabel>{label}</StepLabel></Step>)}</Stepper>
        <form onSubmit={submit}>
          <Stack spacing={2}>
            {step === 0 && <>
              <TextField label="Business or product name" value={values.name} onChange={(e) => set("name", e.target.value)} inputProps={{ maxLength: 100 }} required />
              <TextField label="Product URL" type="url" value={values.url} onChange={(e) => set("url", e.target.value)} placeholder="https://example.com/product" required />
              <TextField label="What do you sell?" value={values.category} onChange={(e) => set("category", e.target.value)} inputProps={{ maxLength: 600 }} minRows={3} multiline helperText="Describe your product or enter its category." required />
            </>}
            {step === 1 && <>
              <TextField label="Main goal" select value={values.goal} onChange={(e) => set("goal", e.target.value as Preferences["goal"])}>{Object.entries(goals).map(([key, label]) => <MenuItem value={key} key={key}>{label}</MenuItem>)}</TextField>
              <TextField label="Target audience" value={values.audience} onChange={(e) => set("audience", e.target.value)} inputProps={{ maxLength: 300 }} required />
              <TextField label="Target regions (optional)" value={values.regions} onChange={(e) => set("regions", e.target.value)} inputProps={{ maxLength: 200 }} placeholder="e.g. Singapore or worldwide" />
            </>}
            {step === 2 && <>
              <TextField label="Brand tone" select value={values.tone} onChange={(e) => set("tone", e.target.value as Preferences["tone"])}>{Object.entries(tones).map(([key, label]) => <MenuItem value={key} key={key}>{label}</MenuItem>)}</TextField>
              <TextField label="Posting frequency" select value={values.frequency} onChange={(e) => set("frequency", e.target.value as Preferences["frequency"])}>{Object.entries(frequencies).map(([key, label]) => <MenuItem value={key} key={key}>{label}</MenuItem>)}</TextField>
              <fieldset className="setup-channels">
                <legend>Target platforms</legend>
                {platformIds.map((id) => <FormControlLabel key={id} control={<Checkbox checked={values.platforms.includes(id)} onChange={() => toggle(id)} />} label={<PlatformLabel platform={id} />} />)}
              </fieldset>
            </>}
            <Stack direction="row" gap={1} flexWrap="wrap" justifyContent="space-between">
              <div>{guided && <Button onClick={skip} disabled={busy}>Skip for now</Button>}</div>
              <Stack direction="row" gap={1}>
                {step > 0 && <Button onClick={() => { setStep(step - 1); setError(""); }} disabled={busy}>Back</Button>}
                <Button type="submit" variant="contained" disabled={busy}>{step === 2 ? "Save preferences" : "Continue"}</Button>
              </Stack>
            </Stack>
          </Stack>
        </form>
      </>}
    </section>
    <BrandDNACard productUrl={values.url} />
  </>;
}
