import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Chip, CircularProgress, FormControlLabel, MenuItem, Stack, Step, StepLabel, Stepper, TextField } from "@mui/material";
import { defaultPlatformIds, type Platform } from "../shared/catalog";
import { frequencies, goals, tones, type OnboardingState, type Preferences } from "../shared/onboarding";
import { regionPresetIds, regionPresets, type RegionPresetId } from "../shared/regions";
import { api, message } from "./api";
import { BrandDNACard } from "./brand-dna";
import { useLanguage } from "./i18n";
import { Heading } from "./pages";
import { PlatformLabel } from "./platform-icon";

const empty: Preferences = { name: "", url: "", category: "", goal: "awareness", platforms: [], audience: "", regions: "", tone: "conversational", frequency: "weekly" };
const labels = ["onboarding.product", "onboarding.audienceStep", "onboarding.posting"] as const;

export function Onboarding({ guided, done }: { guided: boolean; done: () => void }) {
  const { t } = useLanguage();
  const [loaded, setLoaded] = useState<OnboardingState>();
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<Preferences>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [validation, setValidation] = useState<"onboarding.invalidUrl" | "onboarding.choosePlatforms" | "regions.otherRequired">();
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
    setValidation(undefined);
    setSaved(false);
  };
  function toggle(platform: Platform) {
    set("platforms", values.platforms.includes(platform) ? values.platforms.filter((id) => id !== platform) : [...values.platforms, platform]);
  }
  function applyPreset(id: RegionPresetId) {
    const { name, tone, platforms } = regionPresets[id];
    setValues((previous) => ({ ...previous, regions: name, tone, platforms: [...platforms, ...previous.platforms.filter((platform) => platform === "other")] }));
    setValidation(undefined);
    setSaved(false);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setValidation(undefined);
    if (step === 0 && !/^https:\/\//i.test(values.url)) { setValidation("onboarding.invalidUrl"); return; }
    if (step === 2 && values.platforms.length === 0) { setValidation("onboarding.choosePlatforms"); return; }
    if (step === 2 && values.platforms.includes("other") && !values.customPlatform?.trim()) { setValidation("regions.otherRequired"); return; }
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
    setValidation(undefined);
    try { await api("/onboarding/skip", "POST"); done(); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }

  return <>
    <Heading label={guided ? t("onboarding.gettingStarted") : t("common.workspaceLabel")} title={guided ? t("onboarding.title") : t("onboarding.preferences")}>{t("onboarding.intro")}</Heading>
    <section className="panel setup-panel">
      {(error || validation) && <Alert sx={{ mb: 2 }} severity="error">{validation ? t(validation) : error}</Alert>}
      {!loaded ? (!error && <CircularProgress aria-label={t("onboarding.loading")} />) : <>
        {saved && <Alert sx={{ mb: 2 }} severity="success">{t("onboarding.saved")}</Alert>}
        <Stepper activeStep={step} alternativeLabel sx={{ mb: 3 }}>{labels.map((label) => <Step key={label}><StepLabel>{t(label)}</StepLabel></Step>)}</Stepper>
        <form onSubmit={submit}>
          <Stack spacing={2}>
            {step === 0 && <>
              <TextField label={t("onboarding.business")} value={values.name} onChange={(e) => set("name", e.target.value)} inputProps={{ maxLength: 100 }} required />
              <TextField label={t("common.productUrl")} type="url" value={values.url} onChange={(e) => set("url", e.target.value)} placeholder="https://example.com/product" required />
              <TextField label={t("onboarding.category")} value={values.category} onChange={(e) => set("category", e.target.value)} inputProps={{ maxLength: 600 }} minRows={3} multiline helperText={t("onboarding.categoryHelp")} required />
            </>}
            {step === 1 && <>
              <TextField label={t("onboarding.goal")} select value={values.goal} onChange={(e) => set("goal", e.target.value as Preferences["goal"])}>{(Object.keys(goals) as Preferences["goal"][]).map((key) => <MenuItem value={key} key={key}>{t(`onboarding.goals.${key}`)}</MenuItem>)}</TextField>
              <TextField label={t("onboarding.audience")} value={values.audience} onChange={(e) => set("audience", e.target.value)} inputProps={{ maxLength: 300 }} required />
              <TextField label={t("onboarding.regions")} value={values.regions} onChange={(e) => set("regions", e.target.value)} inputProps={{ maxLength: 200 }} placeholder={t("onboarding.regionsHelp")} />
              <fieldset className="setup-channels">
                <legend>{t("regions.preset")}</legend>
                <Stack direction="row" flexWrap="wrap" gap={1}>{regionPresetIds.map((id) =>
                  <Chip component="button" type="button" key={id} label={t(`regions.names.${id}`)} onClick={() => applyPreset(id)} />)}
                </Stack>
              </fieldset>
            </>}
            {step === 2 && <>
              <TextField label={t("onboarding.tone")} select value={values.tone} onChange={(e) => set("tone", e.target.value as Preferences["tone"])}>{(Object.keys(tones) as Preferences["tone"][]).map((key) => <MenuItem value={key} key={key}>{t(`onboarding.tones.${key}`)}</MenuItem>)}</TextField>
              <TextField label={t("onboarding.frequency")} select value={values.frequency} onChange={(e) => set("frequency", e.target.value as Preferences["frequency"])}>{(Object.keys(frequencies) as Preferences["frequency"][]).map((key) => <MenuItem value={key} key={key}>{t(`onboarding.frequencies.${key}`)}</MenuItem>)}</TextField>
              <fieldset className="setup-channels">
                <legend>{t("onboarding.platforms")}</legend>
                {defaultPlatformIds.map((id) => <FormControlLabel key={id} control={<Checkbox checked={values.platforms.includes(id)} onChange={() => toggle(id)} />} label={<PlatformLabel platform={id} />} />)}
                <FormControlLabel control={<Checkbox checked={values.platforms.includes("other")} onChange={() => toggle("other")} />} label={t("regions.other")} />
              </fieldset>
              {values.platforms.includes("other") && <TextField label={t("regions.other")} value={values.customPlatform ?? ""} onChange={(e) => set("customPlatform", e.target.value)}
                placeholder={t("regions.otherExample")} inputProps={{ maxLength: 60 }} required />}
            </>}
            <Stack direction="row" gap={1} flexWrap="wrap" justifyContent="space-between">
              <div>{guided && <Button onClick={skip} disabled={busy}>{t("onboarding.skip")}</Button>}</div>
              <Stack direction="row" gap={1}>
                {step > 0 && <Button onClick={() => { setStep(step - 1); setError(""); setValidation(undefined); }} disabled={busy}>{t("common.back")}</Button>}
                <Button type="submit" variant="contained" disabled={busy}>{step === 2 ? t("onboarding.save") : t("common.continue")}</Button>
              </Stack>
            </Stack>
          </Stack>
        </form>
      </>}
    </section>
    <BrandDNACard productUrl={values.url} />
  </>;
}
