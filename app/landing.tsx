import { useEffect, useState, type ReactNode } from "react";
import { Accordion, AccordionDetails, AccordionSummary, Button, Chip, Stack } from "@mui/material";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import BarChartOutlined from "@mui/icons-material/BarChartOutlined";
import CalendarMonthOutlined from "@mui/icons-material/CalendarMonthOutlined";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import LinkOutlined from "@mui/icons-material/LinkOutlined";
import NorthEastRounded from "@mui/icons-material/NorthEastRounded";
import { defaultPlatformIds, platforms } from "../shared/catalog";
import { api } from "./api";
import { LanguageSwitcher, useLanguage } from "./i18n";
import { PlanCards } from "./pages";
import { PlatformIcon, PlatformLabel } from "./platform-icon";

const steps = [
  [LinkOutlined, "landing.paste", "landing.pasteNote"],
  [AutoAwesomeOutlined, "landing.generate", "landing.generateNote"],
  [CalendarMonthOutlined, "landing.publish", "landing.publishNote"],
  [BarChartOutlined, "landing.track", "landing.trackNote"],
] as const;

const faq = [
  ["landing.faqBeta", "landing.faqBetaNote"],
  ["landing.faqAuto", "landing.faqAutoNote"],
  ["landing.faqTracking", "landing.faqTrackingNote"],
  ["landing.faqPaid", "landing.faqPaidNote"],
] as const;

const features = [
  ["landing.hyperframes", "landing.hyperframesNote"],
  ["landing.externalMcp", "landing.externalMcpNote"],
  ["landing.campaignAnalytics", "landing.campaignAnalyticsNote"],
  ["landing.leadsCrm", "landing.leadsCrmNote"],
  ["landing.supportDesk", "landing.supportDeskNote"],
  ["landing.autoReposting", "landing.autoRepostingNote"],
  ["landing.brandDna", "landing.brandDnaNote"],
  ["landing.copyPacks", "landing.copyPacksNote"],
  ["nav.queue", "landing.queueNote"],
  ["landing.dashboard", "landing.dashboardNote"],
  ["landing.turntable", "landing.turntableNote"],
  ["nav.decisions", "landing.decisionsNote"],
] as const;

export function Landing({ brand }: { brand: ReactNode }) {
  const { locale, t } = useLanguage();
  const [credits, setCredits] = useState(50);
  useEffect(() => {
    let active = true;
    api<{ betaCredits: number }>("/beta").then((value) => { if (active) setCredits(value.betaCredits); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const cta = credits === 0 ? t("common.joinFreeBeta") : t("landing.joinWithCredits", { count: credits.toLocaleString(locale) });
  const ref = new URLSearchParams(location.search).get("ref") || new URLSearchParams(location.search).get("code");
  const signupUrl = (plan?: string) => {
    const query = new URLSearchParams();
    if (plan && plan !== "beta") query.set("plan", plan);
    if (ref) query.set("ref", ref);
    const qs = query.toString();
    return qs ? `/signup?${qs}` : "/signup";
  };
  return <div className="landing">
    <header className="landing-header"><div className="landing-wide">
      {brand}<nav aria-label={t("landing.product")}><a href="#how">{t("landing.how")}</a><a href="#features">{t("landing.featuresNav")}</a><a href="#studio">{t("nav.studio")}</a><a href="#channels">{t("landing.channels")}</a><a href="#pricing">{t("landing.pricing")}</a></nav>
      <Stack className="landing-actions" direction="row" gap={1} alignItems="center"><LanguageSwitcher /><Button href="/login">{t("common.signIn")}</Button><Button href={signupUrl()} variant="contained">{t("common.joinBeta")}</Button></Stack>
    </div></header>
    <main>
      <section className="landing-hero landing-wide">
        <div><Chip color="primary" variant="outlined" icon={<AutoAwesomeOutlined />} label={t("landing.heroTag", { count: defaultPlatformIds.length })} />
          <h1>{t("common.oneProduct")}<br /><em>{t("landing.everySocial")}</em></h1>
          <p>{t("landing.heroDescription", { count: defaultPlatformIds.length })}</p>
          <Stack direction="row" flexWrap="wrap" gap={1.25}><Button size="large" href={signupUrl()} variant="contained" endIcon={<NorthEastRounded />}>{cta}</Button><Button size="large" href="#how">{t("landing.seeHow")}</Button></Stack>
          <span className="landing-note">{t("landing.heroNote")}</span>
        </div>
        <div className="landing-viz" aria-label={t("landing.preview")}>
          <div className="landing-preview panel">
            <div className="section-head"><div><span className="eyebrow">{t("landing.example")}</span><h2>Northstar Notes</h2></div><Chip size="small" label={t("landing.draftCount", { count: defaultPlatformIds.length })} color="primary" /></div>
            <div className="landing-draft"><span className="eyebrow draft-channel"><PlatformLabel platform="linkedin" /> · {t("landing.nativeDraft")}</span><h3>{t("landing.draftTitle")}</h3><p>{t("landing.draftDescription")}</p><small>#TeamWork &nbsp; #Productivity</small></div>
            <div className="landing-link"><LinkOutlined /> {t("landing.uniqueLink")} <BarChartOutlined /></div>
            <ul className="hero-channels" aria-label={t("landing.supportedChannels")}>{defaultPlatformIds.map((id) => <li key={id} title={platforms[id].name} aria-label={platforms[id].name}><PlatformIcon platform={id} /></li>)}</ul>
          </div>
        </div>
      </section>
      <section id="studio" className="landing-section landing-wide">
        <div className="landing-studio panel">
          <div><span className="eyebrow">{t("landing.lighting")}</span><h2>{t("common.studioTitle")}</h2>
            <p>{t("landing.studioDescription")}</p>
            <Button variant="contained" href="/studio" endIcon={<NorthEastRounded />}>{t("common.openStudio")}</Button>
          </div>
          <div className="landing-studio-art" aria-hidden="true"><div /><span /><small>{t("landing.lightingArt")}</small></div>
        </div>
      </section>
      <section id="how" className="landing-section landing-wide">
        <span className="eyebrow">{t("landing.howLabel")}</span><h2>{t("landing.howTitle")}</h2>
        <div className="landing-steps">{steps.map(([Icon, title, note], i) => <article className="panel" key={title}><div className="landing-step"><Icon /><small>0{i + 1}</small></div><h3>{t(title)}</h3><p>{t(note, { count: defaultPlatformIds.length })}</p></article>)}</div>
      </section>
      <section id="channels" className="landing-section landing-wide">
        <span className="eyebrow">{t("landing.channelsLabel")}</span><h2>{t("landing.channelsTitle")}</h2><p>{t("landing.channelsNote")}</p>
        <div className="landing-platforms">{defaultPlatformIds.map((id) => <div className="panel" key={id}><PlatformLabel platform={id} /></div>)}</div>
      </section>
      <section id="features" className="landing-section landing-wide">
        <span className="eyebrow">{t("landing.features")}</span><h2>{t("landing.featuresTitle")}</h2>
        <div className="channel-grid">{features.map(([title, note]) => <article className="panel" key={title}><h3>{t(title)}</h3><p>{t(note)}</p></article>)}</div>
      </section>
      <section id="pricing" className="landing-section landing-wide">
        <span className="eyebrow">{t("landing.plans")}</span><h2>{t("landing.plansTitle")}</h2><p>{t("landing.plansNote")}</p>
        <PlanCards cta={(id) => <Button href={signupUrl(id)} variant={id === "beta" ? "contained" : "outlined"}>{id === "beta" ? t("landing.joinFree") : t("landing.choosePlan")}</Button>} />
      </section>
      <section className="landing-section landing-wide landing-faq">
        <span className="eyebrow">{t("landing.faq")}</span><h2>{t("landing.faqTitle")}</h2>
        {faq.map(([question, answer]) => <Accordion key={question} elevation={0} disableGutters><AccordionSummary expandIcon={<ExpandMoreRounded />}><strong>{t(question)}</strong></AccordionSummary><AccordionDetails>{t(answer, { count: defaultPlatformIds.length })}</AccordionDetails></Accordion>)}
      </section>
    </main>
    <footer className="landing-footer"><div className="landing-wide">{brand}<span>{t("landing.footer")}</span><a href="https://github.com/1155194577/social-promote">{t("landing.github")}</a></div></footer>
  </div>;
}
