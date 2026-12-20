import { useEffect, useState, type ReactNode } from "react";
import { Accordion, AccordionDetails, AccordionSummary, Button, Chip, Stack } from "@mui/material";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import BarChartOutlined from "@mui/icons-material/BarChartOutlined";
import CalendarMonthOutlined from "@mui/icons-material/CalendarMonthOutlined";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import LinkOutlined from "@mui/icons-material/LinkOutlined";
import NorthEastRounded from "@mui/icons-material/NorthEastRounded";
import { platformIds, platforms } from "../shared/catalog";
import { api } from "./api";
import { PlanCards } from "./pages";
import { PlatformIcon, PlatformLabel } from "./platform-icon";

const steps = [
  [LinkOutlined, "Paste your product", "Give us a product URL. Add a description to say what it does and who it’s for."],
  [AutoAwesomeOutlined, "Generate native posts", "Get a channel-specific hook, draft, hashtags, and tracked link for each of 12 platforms."],
  [CalendarMonthOutlined, "Publish or schedule", "Post from an enabled account, or copy a ready-to-share draft for manual publishing."],
  [BarChartOutlined, "Track traction", "See the clicks a post brings in, where visitors came from, and which channels are working."],
] as const;

const suite = [
  ["HyperFrames promo videos", "Preview and edit a three-scene promo in Video Studio, then download a HyperFrames project to render as an MP4."],
  ["External AI agent MCP", "Connect Claude Code, Cursor, Codex, or OpenCode to create campaigns, draft content, schedule posts, or pull metrics."],
  ["Country & platform analytics", "See where clicks and conversions come from, track published engagement and comments, and compare two drafts with A/B testing."],
  ["Built-in Leads / CRM", "Capture leads and follow them from campaign interest through a revenue pipeline without leaving the workspace."],
  ["Unified AI comment & customer service desk", "Triage synced comments, logged DMs, and embeddable support tickets. Draft FAQ-grounded replies and hand off to a human."],
  ["Smart best-time auto-reposting", "Give proven winners a fresh AI hook. Repost based on clicks, engagement, or conversions during recommended windows for connected accounts."],
  ["Brand DNA Scanner", "Opt in to turn your public site, social profiles, or sample posts into an editable brand voice and palette for new drafts and video themes."],
  ["Decision Engine", "See where to allocate traffic, why leads rank higher, and which support inquiries need a human."],
];

const faq = [
  ["What do I get in the free beta?", "You get starter credits when you sign up, with no card required. One beta credit pays for a campaign with all 12 drafts, a studio video export, a support reply draft, or a post added to the publishing queue."],
  ["Does it post automatically on every channel?", "No. Automatic text publishing works with connected X, LinkedIn, and Threads accounts when the portal operator has enabled those integrations. Every channel has a copy pack you can review and publish yourself."],
  ["How does link tracking work?", "Each draft gets a unique short link. A visit counts as a click and redirects to your product with UTM tags. Add conversion tracking on your product site to see what those clicks lead to."],
  ["How do paid plans work?", "Paid plans have higher monthly generation and publishing limits and are managed through Stripe when billing is enabled. If billing is in demo mode, checkout does not take a payment."],
] as const;

export function Landing({ brand }: { brand: ReactNode }) {
  const [credits, setCredits] = useState(50);
  useEffect(() => {
    let active = true;
    api<{ betaCredits: number }>("/beta").then((value) => { if (active) setCredits(value.betaCredits); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const cta = credits === 0 ? "Join the free beta" : `Join the free beta — ${credits} credits`;
  return <div className="landing">
    <header className="landing-header"><div className="landing-wide">
      {brand}<nav aria-label="Product"><a href="#how">How it works</a><a href="#features">Features</a><a href="#studio">3D Studio</a><a href="#channels">Channels</a><a href="#pricing">Pricing</a></nav>
      <Stack direction="row" gap={1}><Button href="/login">Sign in</Button><Button href="/signup" variant="contained">Join the beta</Button></Stack>
    </div></header>
    <main>
      <section className="landing-hero landing-wide">
        <div><Chip color="primary" variant="outlined" icon={<AutoAwesomeOutlined />} label="OPEN BETA · 12 CHANNELS" />
          <h1>One product.<br /><em>Every social channel.</em></h1>
          <p>Launch across 12 social platforms, track what works, and turn campaign conversations into customer relationships.</p>
          <Stack direction="row" flexWrap="wrap" gap={1.25}><Button size="large" href="/signup" variant="contained" endIcon={<NorthEastRounded />}>{cta}</Button><Button size="large" href="#how">See how it works</Button></Stack>
          <span className="landing-note">No credit card required. Review every draft before you share it.</span>
        </div>
        <div className="landing-viz" aria-label="Example campaign preview">
          <div className="landing-preview panel">
            <div className="section-head"><div><span className="eyebrow">EXAMPLE CAMPAIGN</span><h2>Northstar Notes</h2></div><Chip size="small" label="12 drafts" color="primary" /></div>
            <div className="landing-draft"><span className="eyebrow draft-channel"><PlatformLabel platform="linkedin" /> · Native draft</span><h3>Good ideas deserve a place to land.</h3><p>Northstar Notes gives small teams one spot to turn quick thoughts into actual next steps.</p><small>#TeamWork &nbsp; #Productivity</small></div>
            <div className="landing-link"><LinkOutlined /> A unique short link in every draft <BarChartOutlined /></div>
            <ul className="hero-channels" aria-label="Supported channels">{platformIds.map((id) => <li key={id} title={platforms[id].name} aria-label={platforms[id].name}><PlatformIcon platform={id} /></li>)}</ul>
          </div>
        </div>
      </section>
      <section id="studio" className="landing-section landing-wide">
        <div className="landing-studio panel">
          <div><span className="eyebrow">PRODUCT CREATIVE · LIVE LIGHTING</span><h2>3D Product Turntable Studio</h2>
            <p>Upload a GLB, GLTF, STL, USDZ scan, or product image and stage it on a turntable. Dial in real-time three-point PBR lighting, then export a shareable promo video in one click.</p>
            <Button variant="contained" href="/studio" endIcon={<NorthEastRounded />}>Open 3D Studio</Button>
          </div>
          <div className="landing-studio-art" aria-hidden="true"><div /><span /><small>360° / STUDIO LIGHTING</small></div>
        </div>
      </section>
      <section id="how" className="landing-section landing-wide">
        <span className="eyebrow">HOW IT WORKS</span><h2>From product to post in four steps.</h2>
        <div className="landing-steps">{steps.map(([Icon, title, note], i) => <article className="panel" key={title}><div className="landing-step"><Icon /><small>0{i + 1}</small></div><h3>{title}</h3><p>{note}</p></article>)}</div>
      </section>
      <section id="channels" className="landing-section landing-wide">
        <span className="eyebrow">SUPPORTED CHANNELS</span><h2>Write for the feed you’re in.</h2><p>X, LinkedIn, and Threads can publish through enabled integrations. Every listed channel includes a one-tap copy pack.</p>
        <div className="landing-platforms">{platformIds.map((id) => <div className="panel" key={id}><PlatformLabel platform={id} /></div>)}</div>
      </section>
      <section id="features" className="landing-section landing-wide">
        <span className="eyebrow">THE SOCIALPROMOTE SUITE</span><h2>Launch, measure, and follow up in one workspace.</h2>
        <div className="channel-grid">{suite.map(([title, note]) => <article className="panel" key={title}><h3>{title}</h3><p>{note}</p></article>)}</div>
      </section>
      <section id="pricing" className="landing-section landing-wide">
        <span className="eyebrow">PLANS</span><h2>Start free. Upgrade when you need more.</h2><p>Pick a plan by how often you generate campaigns and publish posts.</p>
        <PlanCards cta={(id) => <Button href={id === "beta" ? "/signup" : `/signup?plan=${id}`} variant={id === "beta" ? "contained" : "outlined"}>{id === "beta" ? "Join free" : "Choose plan"}</Button>} />
      </section>
      <section className="landing-section landing-wide landing-faq">
        <span className="eyebrow">FAQ</span><h2>Questions, answered.</h2>
        {faq.map(([question, answer]) => <Accordion key={question} elevation={0} disableGutters><AccordionSummary expandIcon={<ExpandMoreRounded />}><strong>{question}</strong></AccordionSummary><AccordionDetails>{answer}</AccordionDetails></Accordion>)}
      </section>
    </main>
    <footer className="landing-footer"><div className="landing-wide">{brand}<span>Built for product launches.</span><a href="https://github.com/1155194577/social-promote">View on GitHub</a></div></footer>
  </div>;
}
