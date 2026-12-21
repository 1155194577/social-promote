import LinkedIn from "@mui/icons-material/LinkedIn";
import { platforms, type Platform } from "../shared/catalog";
import { platformBrands } from "./platform-brands";

export function PlatformIcon({ platform }: { platform: Platform }) {
  const brand = platformBrands[platform];
  const color = "#" + brand.hex;
  if ("monogram" in brand) {
    return <svg data-platform={platform} className="platform-logo" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill={color}>
      <text x="12" y="17" textAnchor="middle" fontSize="13" fontWeight="700">{brand.monogram}</text>
    </svg>;
  }
  if (!("path" in brand)) {
    return <LinkedIn data-platform={platform} className="platform-logo" aria-hidden="true" style={{ color }} />;
  }
  return <svg data-platform={platform} className="platform-logo" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill={color}>
    <path d={brand.path} />
  </svg>;
}

export function PlatformLabel({ platform, name }: { platform: Platform; name?: string }) {
  return <span className="platform-label"><PlatformIcon platform={platform} />{name || platforms[platform].name}</span>;
}
