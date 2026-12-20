import { useEffect, useState } from "react";
import { Alert, Button, CircularProgress } from "@mui/material";
import type { StudioAsset } from "../shared/studio";
import { api, message } from "./api";
import { LanguageSwitcher, useLanguage } from "./i18n";

export function StudioShare({ code }: { code: string }) {
  const { t } = useLanguage();
  const path = `/studio/shared/${encodeURIComponent(code)}`;
  const [asset, setAsset] = useState<Pick<StudioAsset, "title" | "cta" | "aspect_ratio">>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ asset: NonNullable<typeof asset> }>(path).then(({ asset }) => { if (active) setAsset(asset); })
      .catch((e) => { if (active) setError(message(e)); });
    return () => { active = false; };
  }, [path]);
  return <main className="turntable-share panel">
    <div className="section-head"><span className="eyebrow">{t("share.brand")}</span><LanguageSwitcher /></div>
    {error ? <Alert severity="error">{error}</Alert> : !asset ? <CircularProgress aria-label={t("share.loading")} /> : <>
      <h1>{asset.title}</h1>
      <div className="turntable-video"><video aria-label={t("share.video", { title: asset.title })} src={`/api${path}/video`} controls playsInline /></div>
      {asset.cta && <p>{asset.cta}</p>}
    </>}
    <Button href="/studio">{t("common.openStudio")}</Button>
  </main>;
}
