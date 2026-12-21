import { lazy, StrictMode, Suspense, useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Alert, Avatar, Box, Button, Chip, CircularProgress, CssBaseline, Divider, IconButton, Stack, TextField, ThemeProvider, createTheme } from "@mui/material";
import NorthEastRounded from "@mui/icons-material/NorthEastRounded";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import BarChartOutlined from "@mui/icons-material/BarChartOutlined";
import BoltRounded from "@mui/icons-material/BoltRounded";
import CalendarMonthOutlined from "@mui/icons-material/CalendarMonthOutlined";
import CampaignOutlined from "@mui/icons-material/CampaignOutlined";
import ArticleOutlined from "@mui/icons-material/ArticleOutlined";
import ContactsOutlined from "@mui/icons-material/ContactsOutlined";
import CreditCardOutlined from "@mui/icons-material/CreditCardOutlined";
import HeadsetMicOutlined from "@mui/icons-material/HeadsetMicOutlined";
import HelpOutlineRounded from "@mui/icons-material/HelpOutlineRounded";
import HubOutlined from "@mui/icons-material/HubOutlined";
import InsightsOutlined from "@mui/icons-material/InsightsOutlined";
import PermMediaOutlined from "@mui/icons-material/PermMediaOutlined";
import LogoutOutlined from "@mui/icons-material/LogoutOutlined";
import MenuRounded from "@mui/icons-material/MenuRounded";
import MovieCreationOutlined from "@mui/icons-material/MovieCreationOutlined";
import RepeatOutlined from "@mui/icons-material/RepeatOutlined";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import SettingsOutlined from "@mui/icons-material/SettingsOutlined";
import ShieldOutlined from "@mui/icons-material/ShieldOutlined";
import SpaceDashboardOutlined from "@mui/icons-material/SpaceDashboardOutlined";
import ViewInArOutlined from "@mui/icons-material/ViewInArOutlined";
import { defaultPlatformIds, plans } from "../shared/catalog";
import { api, ApiError, message, type Profile } from "./api";
import { AssetLibrary } from "./assets";
import { ConnectAgent } from "./connect-agent";
import { DecisionEngine } from "./decisions";
import { Evergreen } from "./evergreen";
import { LanguageProvider, LanguageSwitcher, useLanguage } from "./i18n";
import { Landing } from "./landing";
import { Onboarding } from "./onboarding";
import { Admin, Billing, Campaigns, Connections, Queue, Traction } from "./pages";
import { SitePages } from "./site-pages";
import { PlatformLabel } from "./platform-icon";
import { StudioShare } from "./studio-share";
import { SupportDesk, SupportWidget } from "./support-desk";
import { VideoStudio } from "./video-studio";
import { tutorialSteps, WorkspaceTutorial } from "./workspace-tutorial";
import "./style.css";

const Studio = lazy(() => import("./studio").then(({ Studio }) => ({ default: Studio })));
const ComfyUI = lazy(() => import("./comfyui").then(({ ComfyUI }) => ({ default: ComfyUI })));
const Crm = lazy(() => import("./crm").then(({ Crm }) => ({ default: Crm })));

const theme = createTheme({
  palette: {
    primary: { main: "#5940d2", contrastText: "#fff" },
    background: { default: "#f7f8fc", paper: "#ffffff" },
    text: { primary: "#172039", secondary: "#59647b" },
  },
  typography: {
    fontFamily: '"Inter", "Segoe UI", system-ui, sans-serif',
    button: { textTransform: "none", fontWeight: 700 },
  },
  shape: { borderRadius: 12 },
  components: {
    MuiButton: { defaultProps: { disableElevation: true }, styleOverrides: { root: { minHeight: 38 } } },
    MuiTextField: { defaultProps: { size: "small" } },
    MuiChip: { styleOverrides: { label: { fontWeight: 700 } } },
  },
});

const sections = [
  { path: "/", label: "nav.overview", icon: SpaceDashboardOutlined },
  { path: "/campaigns", label: "nav.campaigns", icon: CampaignOutlined },
  { path: "/pages", label: "nav.pages", icon: ArticleOutlined },
  { path: "/assets", label: "nav.assets", icon: PermMediaOutlined },
  { path: "/videos", label: "nav.video", icon: MovieCreationOutlined },
  { path: "/studio", label: "nav.studio", icon: ViewInArOutlined },
  { path: "/comfyui", label: "nav.comfyui", icon: HubOutlined },
  { path: "/traction", label: "nav.traction", icon: BarChartOutlined },
  { path: "/support", label: "nav.support", icon: HeadsetMicOutlined },
  { path: "/evergreen", label: "nav.evergreen", icon: RepeatOutlined },
  { path: "/crm", label: "nav.crm", icon: ContactsOutlined },
  { path: "/decisions", label: "nav.decisions", icon: InsightsOutlined },
  { path: "/connections", label: "nav.connections", icon: HubOutlined },
  { path: "/connect-agent", label: "nav.agent", icon: SmartToyOutlined },
  { path: "/queue", label: "nav.queue", icon: CalendarMonthOutlined },
  { path: "/billing", label: "nav.billing", icon: CreditCardOutlined },
  { path: "/settings", label: "nav.settings", icon: SettingsOutlined },
  { path: "/admin", label: "nav.admin", icon: ShieldOutlined },
] as const;

function navigate(path: string, event?: MouseEvent) {
  if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) return;
  event?.preventDefault();
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo(0, 0);
}

function Brand() {
  return <a href="/" className="brand" onClick={(e) => navigate("/", e)}><span className="brand-icon"><BoltRounded /></span><span>Social<span className="brand-accent">Promote</span></span></a>;
}

function LinkButton({ href, children, variant = "outlined" }: { href: string; children: ReactNode; variant?: "contained" | "outlined" }) {
  return <Button component="a" href={href} onClick={(e) => navigate(href, e)} variant={variant} endIcon={<NorthEastRounded />}>{children}</Button>;
}

function useGoogleEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    api<{ enabled: boolean }>("/auth/google/status").then((status) => { if (active) setEnabled(status.enabled); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return enabled;
}

function GoogleButton({ href, children, disabled }: { href: string; children: ReactNode; disabled?: boolean }) {
  return <Button href={href} variant="outlined" color="inherit" disabled={disabled} startIcon={
    <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 48 48">
      <path fill="#4285F4" d="M43.61 24.46c0-1.36-.12-2.66-.34-3.92H24v7.42h11.02c-.48 2.47-1.88 4.57-4 5.98v4.86h6.64c3.88-3.58 5.95-8.85 5.95-14.34z" />
      <path fill="#34A853" d="M24 44c5.51 0 10.13-1.82 13.66-5.2l-6.64-4.86c-1.84 1.23-4.2 1.95-7.02 1.95-5.33 0-9.85-3.61-11.47-8.46H5.68v5.02C9.18 39.31 16.04 44 24 44z" />
      <path fill="#FBBC05" d="M12.53 27.43a12 12 0 0 1 0-6.86v-5.02H5.68a20 20 0 0 0 0 16.9l6.85-5.02z" />
      <path fill="#EA4335" d="M24 12.11c3 0 5.69 1.03 7.81 3.05l5.86-5.86C34.12 5.99 29.5 4 24 4 16.04 4 9.18 8.69 5.68 15.55l6.85 5.02c1.62-4.85 6.14-8.46 11.47-8.46z" />
    </svg>
  }>{children}</Button>;
}

function Auth({ onLogin, initialSignup }: { onLogin: (user: Profile, signingUp: boolean) => void; initialSignup: boolean }) {
  const { t } = useLanguage();
  const [signingUp, setSigningUp] = useState(initialSignup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [googleResult, setGoogleResult] = useState(() => new URLSearchParams(location.search).get("google"));
  const [promoCode, setPromoCode] = useState(() => new URLSearchParams(location.search).get("ref") || new URLSearchParams(location.search).get("code") || "");
  const googleEnabled = useGoogleEnabled();
  const googleQuery = new URLSearchParams({ screen: signingUp ? "signup" : "login" });
  if (location.pathname !== "/login" && location.pathname !== "/signup") {
    googleQuery.set("returnTo", location.pathname + location.search + location.hash);
  }
  const plan = new URLSearchParams(location.search).get("plan");
  if (plan) googleQuery.set("plan", plan);
  if (signingUp && promoCode.trim()) googleQuery.set("ref", promoCode.trim());
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    setGoogleResult(null);
    try {
      const { user } = await api<{ user: Profile }>(`/auth/${signingUp ? "signup" : "login"}`, "POST", Object.fromEntries(data));
      onLogin(user, signingUp);
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <main className="auth-page">
    <section className="auth-story">
      <Brand />
      <div className="auth-pitch">
        <span className="kicker"><AutoAwesomeOutlined fontSize="small" /> {t("auth.openBeta")}</span>
        <h1>{t("common.oneProduct")}<br />{t("auth.everyChannel")}</h1>
        <p>{t("auth.pitch")}</p>
        <div className="auth-platforms">{defaultPlatformIds.map((id) => <PlatformLabel key={id} platform={id} />)}</div>
      </div>
      <small>{t("auth.footer")}</small>
    </section>
    <section className="auth-form-wrap">
      <form className="auth-form" onSubmit={submit}>
        <div className="auth-language"><LanguageSwitcher /></div>
        <span className="eyebrow">{signingUp ? t("auth.getStarted") : t("auth.welcome")}</span>
        <h2>{signingUp ? t("common.joinFreeBeta") : t("auth.signInTitle")}</h2>
        <p>{signingUp ? t("auth.signupNote") : t("auth.loginNote")}</p>
        <Stack spacing={2}>
          {googleResult === "link_required" && <Alert severity="info">{t("auth.googleLinkRequired")}</Alert>}
          {googleResult === "failed" && <Alert severity="error">{t("auth.googleSignInFailed")}</Alert>}
          {googleEnabled && <>
            <GoogleButton href={`/api/auth/google?${googleQuery}`} disabled={busy}>{t("auth.googleContinue")}</GoogleButton>
            <Divider>{t("auth.or")}</Divider>
          </>}
          <TextField label={t("auth.email")} name="email" type="email" autoComplete="email" required />
          <TextField label={t("auth.password")} name="password" type="password" autoComplete={signingUp ? "new-password" : "current-password"} helperText={signingUp ? t("auth.passwordLength") : undefined} slotProps={{ htmlInput: { minLength: 12, maxLength: 128 } }} required />
          {signingUp && <TextField label={t("auth.promoCode")} name="code" value={promoCode} onChange={(e) => setPromoCode(e.target.value)} helperText={t("auth.promoHint")} slotProps={{ htmlInput: { maxLength: 32 } }} />}
          {error && <Alert severity="error">{error}</Alert>}
          <Button disabled={busy} variant="contained" type="submit" endIcon={<NorthEastRounded />}>{busy ? t("auth.wait") : signingUp ? t("auth.create") : t("common.signIn")}</Button>
        </Stack>
        <div className="auth-toggle">{signingUp ? t("auth.existing") : t("auth.new")} <Button size="small" onClick={() => { setSigningUp(!signingUp); setError(""); setGoogleResult(null); }}>{signingUp ? t("common.signIn") : t("common.joinBeta")}</Button></div>
      </form>
    </section>
  </main>;
}

function GoogleLink() {
  const { t } = useLanguage();
  const enabled = useGoogleEnabled();
  const result = new URLSearchParams(location.search).get("google");
  if (!enabled) return null;
  return <Stack className="panel setup-panel" spacing={2} alignItems="flex-start" sx={{ mt: 2 }}>
    {result === "linked" && <Alert severity="success">{t("auth.googleLinked")}</Alert>}
    {result === "failed" && <Alert severity="error">{t("auth.googleLinkFailed")}</Alert>}
    <GoogleButton href="/api/auth/google?link=1">{t("auth.linkGoogle")}</GoogleButton>
  </Stack>;
}

function Overview({ user }: { user: Profile }) {
  const { t } = useLanguage();
  return <>
    <div className="page-heading"><span className="eyebrow">{t("common.workspaceLabel")}</span><h1>{t("nav.overview")}</h1><p>{t("overview.description")}</p></div>
    <section className="launch-card">
      <div><span className="kicker"><AutoAwesomeOutlined fontSize="small" /> {t("overview.studio")}</span><h2>{t("overview.launch")}</h2><p>{t("overview.launchNote", { count: defaultPlatformIds.length })}</p><LinkButton href="/campaigns" variant="contained">{t("overview.createCampaign")}</LinkButton></div>
      <div className="launch-orbit" aria-hidden="true"><CampaignOutlined sx={{ fontSize: 84 }} /></div>
    </section>
    <section className="panel overview-tract"><div><h2>{t("common.studioTitle")}</h2><p>{t("overview.turntable")}</p></div><LinkButton href="/studio">{t("common.openStudio")}</LinkButton></section>
    <div className="stats-grid">
      <div className="tile"><BoltRounded className="stat-icon" /><div className="stat-label">{t("overview.betaCredits")}</div><strong>{user.credits}</strong><small>{user.plan === "beta" ? t("overview.betaUsage") : t("overview.paidUsage")}</small></div>
      {(["generation", "publishing"] as const).map((kind) => <div className="tile" key={kind}><BarChartOutlined className="stat-icon" /><div className="stat-label">{kind === "generation" ? t("overview.generationsUsed") : t("overview.postsQueued")}</div><strong>{user.usage[kind].used} <small>/ {user.usage[kind].limit}</small></strong><small>{t("overview.reset")}</small></div>)}
    </div>
    <section className="panel overview-tract"><div><h2>{t("overview.linksTitle")}</h2><p>{t("overview.linksNote")}</p></div><LinkButton href="/traction">{t("overview.seeTraction")}</LinkButton></section>
  </>;
}

function App() {
  const { locale, t } = useLanguage();
  const [path, setPath] = useState(location.pathname);
  const [user, setUser] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(false);
  const [authVersion, setAuthVersion] = useState(0);
  const [tour, setTour] = useState<{ userId: string; step: number | null }>();
  const overview = path === "/" || path === "/signup" || path === "/login";
  const userId = user?.id;
  async function refresh() {
    const result = await api<{ user: Profile }>("/auth/me");
    setUser(result.user);
  }
  useEffect(() => {
    const route = () => { setPath(location.pathname); setMenu(false); };
    window.addEventListener("popstate", route);
    return () => window.removeEventListener("popstate", route);
  }, []);
  useEffect(() => {
    let active = true;
    api<{ user: Profile }>("/auth/me").then((data) => { if (active) setUser(data.user); }).catch((error) => {
      if (active && (!(error instanceof ApiError) || error.status !== 401)) setError(message(error));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authVersion]);
  useEffect(() => {
    if (!overview || !userId) return;
    let request = 0;
    const refreshUsage = () => {
      const current = ++request;
      api<{ user: Profile }>("/auth/me").then(({ user: fresh }) => {
        if (current === request) setUser((previous) => previous?.id === fresh.id ? fresh : previous);
      }).catch(() => {});
    };
    refreshUsage();
    window.addEventListener("focus", refreshUsage);
    return () => { request++; window.removeEventListener("focus", refreshUsage); };
  }, [overview, userId]);
  async function logout() {
    try { await api("/auth/logout", "POST"); setUser(null); setTour(undefined); navigate("/"); }
    catch (error) { setError(message(error)); }
  }
  const shareCode = path === "/studio" && new URLSearchParams(location.search).get("asset");
  if (shareCode) return <StudioShare key={shareCode} code={shareCode} />;
  if (loading) return <div className="full-spinner"><CircularProgress aria-label={t("nav.checkingSession")} /></div>;
  if (!user && error) return <div className="full-spinner"><Alert severity="error" action={<Button onClick={() => { setError(""); setLoading(true); setAuthVersion((n) => n + 1); }}>{t("nav.retry")}</Button>}>{error}</Alert></div>;
  if (!user && path === "/") return <Landing brand={<Brand />} />;
  if (!user) return <Auth initialSignup={path === "/signup"} onLogin={(profile, signingUp) => {
    setUser(profile);
    const plan = new URLSearchParams(location.search).get("plan");
    const paid = plan && plan !== "beta" && Object.hasOwn(plans, plan) ? `?plan=${plan}` : "";
    if (signingUp) navigate(`/onboarding${paid}`);
    else if (path === "/signup" || path === "/login") navigate(paid ? `/billing${paid}` : "/");
  }} />;
  const section = sections.find((item) => item.path === path);
  const tutorialStep = tour?.userId === user.id ? tour.step : user.tutorialSeen ? null : 0;
  const tutorialPath = tutorialStep === null ? null : tutorialSteps[tutorialStep].path;
  const tutorialSection = sections.find((item) => item.path === tutorialPath);
  const showTutorialStep = (step: number | null) => setTour({ userId: user.id, step });
  const dismissTutorial = () => {
    showTutorialStep(null);
    if (user.tutorialSeen) return;
    const id = user.id;
    api("/auth/me/tutorial", "PUT").then(() => {
      setUser((current) => current?.id === id ? { ...current, tutorialSeen: true } : current);
    }).catch(() => setError(t("tutorial.saveError")));
  };
  function finishSetup() {
    const plan = new URLSearchParams(location.search).get("plan");
    navigate(plan && plan !== "beta" && Object.hasOwn(plans, plan) ? `/billing?plan=${plan}` : "/");
  }
  return <div className="workspace">
    {menu && <button className="nav-scrim" aria-label={t("nav.close")} onClick={() => setMenu(false)} />}
    <aside className={`sidebar ${menu ? "open" : ""}`}>
      <Brand />
      <div className="sidebar-mid"><span className="eyebrow">{t("common.workspaceLabel")}</span>
        <nav aria-label={t("common.workspace")}>{sections.filter((item) => item.path !== "/admin" || user.admin).map((item) => <a key={item.path} href={item.path} className={item.path === tutorialPath ? "tutorial-target" : undefined} aria-current={path === item.path ? "page" : undefined} onClick={(e) => navigate(item.path, e)}><item.icon fontSize="small" />{t(item.label)}</a>)}</nav>
      </div>
      <div className="side-credit"><span><BoltRounded fontSize="small" /> {plans[user.plan].name}</span><strong>{t("nav.credits", { count: user.credits.toLocaleString(locale) })}</strong><a href="/billing" onClick={(e) => navigate("/billing", e)}>{t("nav.viewPlans")} <NorthEastRounded fontSize="inherit" /></a></div>
    </aside>
    <div className="main-wrap">
      <header className="topbar">
        <div className="crumb"><IconButton className="nav-toggle" aria-label={t("nav.open")} onClick={() => setMenu(true)}><MenuRounded /></IconButton><span>{t("common.workspace")}</span><span>/</span><strong>{t(section?.label ?? (path === "/onboarding" ? "nav.gettingStarted" : "nav.notFound"))}</strong></div>
        <div className="account">
          <LanguageSwitcher />
          <Button className="tutorial-trigger" size="small" aria-label={t("tutorial.trigger")} startIcon={<HelpOutlineRounded />} onClick={() => showTutorialStep(0)}><span>{t("tutorial.trigger")}</span></Button>
          <Chip size="small" label={plans[user.plan].name} /><Avatar sx={{ width: 30, height: 30, bgcolor: "#eae5ff", color: "#5940d2", fontSize: 14 }}>{user.email[0].toUpperCase()}</Avatar><IconButton aria-label={t("nav.signOut")} onClick={logout} size="small"><LogoutOutlined fontSize="small" /></IconButton>
        </div>
      </header>
      <Box component="main" className="content">
        {error && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
        {overview ? <Overview user={user} /> : path === "/campaigns" ? <Campaigns user={user} refresh={refresh} navigate={navigate} /> :
          path === "/pages" ? <SitePages refresh={refresh} navigate={navigate} /> :
          path === "/assets" ? <AssetLibrary /> :
          path === "/videos" ? <VideoStudio user={user} refresh={refresh} /> :
          path === "/studio" ? <Suspense fallback={<CircularProgress aria-label={t("nav.loadingStudio")} />}><Studio key={user.id} user={user} refresh={refresh} /></Suspense> :
          path === "/comfyui" ? <Suspense fallback={<CircularProgress aria-label={t("nav.comfyui")} />}><ComfyUI key={user.id} account={user.id} /></Suspense> :
          path === "/support" ? <SupportDesk refresh={refresh} /> : path === "/evergreen" ? <Evergreen /> :
          path === "/crm" ? <Suspense fallback={<CircularProgress aria-label={t("nav.loadingCrm")} />}><Crm /></Suspense> :
          path === "/traction" ? <Traction /> : path === "/decisions" ? <DecisionEngine /> : path === "/connections" ? <Connections /> : path === "/connect-agent" ? <ConnectAgent /> : path === "/queue" ? <Queue /> :
          path === "/billing" ? <Billing user={user} refresh={refresh} /> : path === "/settings" || path === "/onboarding" ? <><Onboarding key={path} guided={path === "/onboarding"} done={finishSetup} />{path === "/settings" && !user.admin && <GoogleLink />}</> :
          path === "/admin" ? (user.admin ? <Admin /> : <Alert severity="warning">{t("nav.adminOnly")}</Alert>) :
          <Alert severity="info">{t("nav.notFoundNote")} <a href="/" onClick={(e) => navigate("/", e)}>{t("nav.backOverview")}</a></Alert>}
      </Box>
    </div>
    {tutorialStep !== null && <WorkspaceTutorial step={tutorialStep} navigationLabel={tutorialSection && t(tutorialSection.label)} onStep={showTutorialStep} onDismiss={dismissTutorial} />}
  </div>;
}

const widgetCampaign = location.pathname.match(/^\/support-widget\/([0-9a-f-]{36})\/?$/)?.[1];
createRoot(document.getElementById("root")!).render(<StrictMode><ThemeProvider theme={theme}><CssBaseline />
  <LanguageProvider>{widgetCampaign ? <SupportWidget campaign={widgetCampaign} /> : <App />}</LanguageProvider>
</ThemeProvider></StrictMode>);
