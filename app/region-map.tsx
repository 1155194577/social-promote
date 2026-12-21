import { useState, type KeyboardEvent } from "react";
import { Box } from "@mui/material";
import { regionPresetIds, regionPresets, type RegionPresetId } from "../shared/regions";
import { useLanguage } from "./i18n";

const land = [
  "M0 39 30 29 62 30 85 24 112 27 121 19 143 22 159 30 170 20 184 29 201 32 208 47 228 50 235 62 248 67 251 83 230 92 212 91 204 98 190 103 181 116 173 122 165 116 163 132 176 146 190 152 195 158 187 158 169 148 154 134 145 126 133 112 120 100 110 89 102 76 84 67 73 56 55 58 39 53 24 57 8 67 0 65Z",
  "M185 155 201 149 216 152 228 160 246 167 260 185 257 199 243 213 230 222 224 239 218 243 217 255 210 266 216 279 205 277 197 261 191 242 186 230 182 210 172 194 171 180Z",
  "M245 23 273 9 302 10 319 20 317 37 302 49 294 59 281 54 275 47 261 42Z M316 42 331 38 341 42 338 47 322 49Z",
  "M343 100 348 87 358 83 367 75 380 75 387 66 391 55 403 45 417 38 437 40 447 32 463 35 479 25 511 21 527 29 552 24 578 31 599 30 631 35 647 29 672 37 698 37 720 39 720 65 707 62 693 72 674 64 658 77 644 84 627 81 622 102 613 113 600 115 589 126 578 127 570 140 560 143 561 155 572 163 564 168 550 153 544 141 538 129 529 126 517 141 508 145 507 157 499 152 488 132 473 123 457 110 449 111 447 126 456 137 443 145 429 140 420 126 410 118 400 115 390 104 385 107 377 108 373 101 365 101 359 108 345 107Z",
  "M345 108 360 104 372 107 389 109 394 116 414 117 424 136 437 150 460 148 443 173 433 184 424 204 413 227 402 239 390 232 386 216 380 204 377 187 366 176 345 175 328 162 323 147 330 133Z M452 193 458 195 453 215 443 222 444 207Z",
  "M347 73 354 66 357 58 362 56 362 70 366 76 359 81 351 78Z M341 70 348 68 349 76 341 77Z M617 100 627 92 632 81 638 82 635 94 626 102 619 106Z M598 119 601 118 602 124 599 127Z",
  "M568 163 582 170 594 177 590 181 578 176 570 169Z M580 163 594 153 604 157 601 169 592 174Z M614 144 620 147 618 154 625 159 622 165 615 156Z M617 178 631 176 650 181 661 188 648 190 637 183Z",
  "M590 217 604 204 619 202 635 190 646 198 654 184 663 196 672 207 679 225 669 237 653 247 641 238 631 238 619 241 603 238 590 233Z M657 251 666 254 661 263 654 257Z M699 237 706 232 704 243 697 252 694 247Z M695 251 691 262 681 268 684 259Z",
];

// Leader lines keep nearby markets selectable without moving their geographic anchors.
const offsets: Partial<Record<RegionPresetId, [number, number]>> = {
  uk: [-33, -19], nl_nordics: [4, -37], de: [39, -20],
  fr: [-32, 15], es: [-4, 41], it: [34, 22],
  hk: [-21, 15], tw: [26, 11], jp_kr: [12, -8], sea: [0, 11],
};

export function RegionMap({ value, onChange }: { value: RegionPresetId | ""; onChange: (id: RegionPresetId | "") => void }) {
  const { t } = useLanguage();
  const [hovered, setHovered] = useState<RegionPresetId>();
  const [focused, setFocused] = useState<RegionPresetId>();
  const visible = hovered ?? focused ?? value;
  const toggle = (id: RegionPresetId) => onChange(value === id ? "" : id);
  const keyboardToggle = (event: KeyboardEvent<SVGGElement>, id: RegionPresetId) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!event.repeat) toggle(id);
  };

  return <Box role="group" aria-label={t("regions.map")} sx={(theme) => ({
    border: 1, borderColor: "divider", borderRadius: 2, overflow: "hidden", backgroundColor: "action.hover",
    "& svg": { display: "block", width: "100%", height: "auto" },
    "& .market-land": { fill: theme.palette.action.selected, stroke: theme.palette.divider },
    "& .market-pin": { cursor: "pointer", outline: "none" },
    "& .market-line": { stroke: theme.palette.text.secondary, strokeWidth: 1.5 },
    "& .market-dot": { fill: theme.palette.text.secondary },
    "& .market-ring": { fill: theme.palette.background.paper, stroke: theme.palette.text.secondary, strokeWidth: 2 },
    "& .market-pin:is(:hover, :focus-visible, [aria-pressed='true']) .market-ring": { stroke: theme.palette.primary.main, strokeWidth: 4 },
    "& .market-pin[aria-pressed='true'] .market-dot": { fill: theme.palette.primary.main },
  })}>
    <Box sx={{ px: 1.5, pt: 1, fontWeight: 600 }}>{t("regions.map")}</Box>
    <svg viewBox="0 0 720 284" focusable="false">
      <g className="market-land" aria-hidden="true">{land.map((path) => <path key={path} d={path} />)}</g>
      {regionPresetIds.map((id) => {
        const { mapX, mapY } = regionPresets[id];
        const [dx, dy] = offsets[id] ?? [0, 0];
        return dx || dy ? <g key={id} aria-hidden="true" pointerEvents="none">
          <line className="market-line" x1={mapX} y1={mapY} x2={mapX + dx} y2={mapY + dy} />
          <circle className="market-dot" cx={mapX} cy={mapY} r="2.5" />
        </g> : null;
      })}
      {regionPresetIds.map((id) => {
        const { mapX, mapY } = regionPresets[id];
        const [dx, dy] = offsets[id] ?? [0, 0];
        const label = t(`regions.names.${id}`);
        return <g key={id} transform={`translate(${mapX + dx}, ${mapY + dy})`} className="market-pin"
          tabIndex={0} role="button" aria-label={label} aria-pressed={value === id}
          onClick={() => toggle(id)} onKeyDown={(event) => keyboardToggle(event, id)}
          onMouseEnter={() => setHovered(id)} onMouseLeave={() => setHovered(undefined)}
          onFocus={() => setFocused(id)} onBlur={() => setFocused(undefined)}>
          <title>{label}</title>
          <circle r="16" fill="transparent" />
          <circle className="market-ring" r="10" />
          <circle className="market-dot" r="4" />
        </g>;
      })}
    </svg>
    <Box sx={{ px: 1.5, pb: 1, fontSize: "0.875rem", color: "text.secondary" }}>
      {visible ? t(`regions.names.${visible}`) : t("regions.mapHelp")}
    </Box>
  </Box>;
}
