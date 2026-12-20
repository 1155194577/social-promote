import { useEffect, useState } from "react";
import { Alert, Button, CircularProgress } from "@mui/material";
import type { StudioAsset } from "../shared/studio";
import { api, message } from "./api";

export function StudioShare({ code }: { code: string }) {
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
    <span className="eyebrow">SOCIAL PROMOTE · 3D STUDIO</span>
    {error ? <Alert severity="error">{error}</Alert> : !asset ? <CircularProgress aria-label="Loading shared video" /> : <>
      <h1>{asset.title}</h1>
      <div className="turntable-video"><video aria-label={`${asset.title} promo video`} src={`/api${path}/video`} controls playsInline /></div>
      {asset.cta && <p>{asset.cta}</p>}
    </>}
    <Button href="/studio">Open 3D Studio</Button>
  </main>;
}
