import { platforms, type Platform } from "../shared/catalog.ts";

export interface TractionReportData {
  accountEmail: string;
  generatedAt: string;
  campaigns: number;
  clicks: number;
  visitors: number;
  repeats: number;
  conversions: number;
  timeline: { date: string; clicks: number }[];
  platforms: { platform: string; clicks: number }[];
  countries: { label: string; clicks: number }[];
  devices: { label: string; clicks: number }[];
  systems: { label: string; clicks: number }[];
  browsers: { label: string; clicks: number }[];
  referrers: { referrer: string; clicks: number }[];
  posts: { title: string; hook: string; platform: string; variant: string; clicks: number }[];
  engagement: {
    likes: number | null;
    comments: number | null;
    shares: number | null;
    views: number | null;
    publications: number;
  };
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 44;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM_Y = 54;

const nfmt = new Intl.NumberFormat("en-US");
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

function formatCountry(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

function formatPlatform(id: string) {
  return id in platforms ? platforms[id as Platform].name : id;
}

function cleanText(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeAsciiPunctuation(s: string): string {
  return s
    .replace(/\u2014/g, "--")
    .replace(/\u2013/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[\u00b7\u2022]/g, "|");
}

function isWinAnsi(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (!((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff))) return false;
  }
  return true;
}

function isWideCodePoint(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff01 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  );
}

function stripNonBmp(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x20 && cp <= 0xffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
      out += ch;
    }
  }
  return out;
}

function fitText(raw: unknown, maxUnits: number): string {
  const s = stripNonBmp(cleanText(raw));
  let units = 0;
  let cut = 0;
  for (let i = 0; i < s.length; i++) {
    const w = isWideCodePoint(s.charCodeAt(i)) ? 2 : 1;
    if (units + w > maxUnits) break;
    units += w;
    cut = i + 1;
  }
  if (cut === s.length) return s;
  let trimmed = s.slice(0, cut).trimEnd();
  while (trimmed.length > 0 && visualUnits(trimmed) > Math.max(0, maxUnits - 3)) {
    trimmed = trimmed.slice(0, -1).trimEnd();
  }
  return maxUnits > 3 ? trimmed + "..." : s.slice(0, cut);
}

function visualUnits(s: string): number {
  let units = 0;
  for (let i = 0; i < s.length; i++) {
    units += isWideCodePoint(s.charCodeAt(i)) ? 2 : 1;
  }
  return units;
}

function pdfHexUtf16Be(s: string): string {
  let out = "<";
  for (let i = 0; i < s.length; i++) {
    out += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return out + ">";
}

function pdfLiteral(raw: string): string {
  let out = "(";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (raw[i] === "\\" || raw[i] === "(" || raw[i] === ")") {
      out += "\\" + raw[i];
    } else if (code >= 0x20 && code <= 0x7e) {
      out += raw[i];
    } else if (code >= 0xa0 && code <= 0xff) {
      out += "\\" + code.toString(8).padStart(3, "0");
    }
  }
  return out + ")";
}

function rgb(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
}

const f = (n: number) => Number(n.toFixed(2)).toString();

class PdfDoc {
  pages: string[][] = [];
  cmds: string[] = [];
  y = PAGE_H - MARGIN;

  constructor() {
    this.newPage();
  }

  newPage() {
    this.cmds = [];
    this.pages.push(this.cmds);
    this.y = PAGE_H - MARGIN;
  }

  ensureSpace(height: number) {
    if (this.y - height < BOTTOM_Y) this.newPage();
  }

  fillRect(x: number, y: number, w: number, h: number, color: string) {
    this.cmds.push(`${rgb(color)} rg ${f(x)} ${f(y)} ${f(w)} ${f(h)} re f`);
  }

  strokeRect(x: number, y: number, w: number, h: number, color: string, lineWidth = 0.75) {
    this.cmds.push(`${f(lineWidth)} w ${rgb(color)} RG ${f(x)} ${f(y)} ${f(w)} ${f(h)} re S`);
  }

  line(x1: number, y1: number, x2: number, y2: number, color: string, lineWidth = 0.75) {
    this.cmds.push(`${f(lineWidth)} w ${rgb(color)} RG ${f(x1)} ${f(y1)} m ${f(x2)} ${f(y2)} l S`);
  }

  text(
    str: string,
    x: number,
    y: number,
    opts: { size?: number; bold?: boolean; color?: string; align?: "left" | "right" | "center" } = {},
  ) {
    const size = opts.size ?? 10;
    const color = opts.color ?? "#172039";
    const cleaned = stripNonBmp(cleanText(str));
    const asciiNorm = normalizeAsciiPunctuation(cleaned);
    const useCjk = !isWinAnsi(asciiNorm);
    const font = useCjk ? "F3" : opts.bold ? "F2" : "F1";
    const encoded = useCjk ? pdfHexUtf16Be(cleaned) : pdfLiteral(asciiNorm);
    let drawX = x;
    if (opts.align === "right" || opts.align === "center") {
      const units = useCjk ? visualUnits(cleaned) : asciiNorm.length;
      const estWidth = units * size * (useCjk ? 0.5 : opts.bold ? 0.55 : 0.51);
      drawX = opts.align === "right" ? x - estWidth : x - estWidth / 2;
    }
    this.cmds.push(`BT /${font} ${f(size)} Tf ${rgb(color)} rg 1 0 0 1 ${f(drawX)} ${f(y)} Tm ${encoded} Tj ET`);
  }

  sectionTitle(title: string, subtitle?: string) {
    this.ensureSpace(subtitle ? 34 : 22);
    this.text(title, MARGIN, this.y, { size: 13, bold: true, color: "#172039" });
    this.y -= 14;
    if (subtitle) {
      this.text(subtitle, MARGIN, this.y, { size: 8.5, color: "#59647b" });
      this.y -= 12;
    }
    this.line(MARGIN, this.y + 4, MARGIN + CONTENT_W, this.y + 4, "#e6e8f1", 0.75);
    this.y -= 8;
  }

  serialize(): Uint8Array<ArrayBuffer> {
    const total = this.pages.length;
    for (let i = 0; i < total; i++) {
      const page = this.pages[i];
      page.push(`0.75 w ${rgb("#e6e8f1")} RG ${f(MARGIN)} 38 m ${f(MARGIN + CONTENT_W)} 38 l S`);
      page.push(`BT /F1 8 Tf ${rgb("#59647b")} rg 1 0 0 1 ${f(MARGIN)} 25 Tm ${pdfLiteral("SocialPromote Analytics Report")} Tj ET`);
      const label = `Page ${i + 1} of ${total}`;
      const estW = label.length * 8 * 0.51;
      page.push(`BT /F1 8 Tf ${rgb("#59647b")} rg 1 0 0 1 ${f(MARGIN + CONTENT_W - estW)} 25 Tm ${pdfLiteral(label)} Tj ET`);
    }

    const encoder = new TextEncoder();
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [0]; // 1-indexed object offsets; index 0 is free head
    let byteLen = 0;

    const push = (str: string) => {
      const bytes = encoder.encode(str);
      chunks.push(bytes);
      byteLen += bytes.length;
    };

    const pushBytes = (bytes: Uint8Array) => {
      chunks.push(bytes);
      byteLen += bytes.length;
    };

    // PDF header with binary comment marker
    push("%PDF-1.4\n");
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    // Object numbering:
    // 1: Catalog
    // 2: Pages
    // 3: Font F1 (Helvetica)
    // 4: Font F2 (Helvetica-Bold)
    // 5: Font F3 (Type0 CJK CIDFont, UniGB-UCS2-H)
    // 6..5+N: Page objects
    // 6+N..5+2N: Content stream objects
    const pageObjStart = 6;
    const streamObjStart = 6 + total;

    const addObj = (id: number, body: string) => {
      offsets[id] = byteLen;
      push(`${id} 0 obj\n${body}\nendobj\n`);
    };

    const kids = Array.from({ length: total }, (_, i) => `${pageObjStart + i} 0 R`).join(" ");
    addObj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
    addObj(2, `<< /Type /Pages /Kids [${kids}] /Count ${total} >>`);
    addObj(3, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
    addObj(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);
    addObj(
      5,
      `<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 /W [1 95 500] /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-250 -143 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >> >>] >>`,
    );

    for (let i = 0; i < total; i++) {
      addObj(
        pageObjStart + i,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${streamObjStart + i} 0 R >>`,
      );
    }

    for (let i = 0; i < total; i++) {
      const streamText = this.pages[i].join("\n") + "\n";
      const streamBytes = encoder.encode(streamText);
      offsets[streamObjStart + i] = byteLen;
      push(`${streamObjStart + i} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
      pushBytes(streamBytes);
      push(`endstream\nendobj\n`);
    }

    const xrefOffset = byteLen;
    const objCount = 6 + total * 2;
    push(`xref\n0 ${objCount}\n`);
    push(`0000000000 65535 f \n`);
    for (let id = 1; id < objCount; id++) {
      push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
    }
    push(`trailer\n<< /Size ${objCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const output = new Uint8Array(new ArrayBuffer(byteLen));
    let cursor = 0;
    for (const chunk of chunks) {
      output.set(chunk, cursor);
      cursor += chunk.length;
    }
    return output;
  }
}

function drawBreakdownBox(
  doc: PdfDoc,
  x: number,
  topY: number,
  w: number,
  title: string,
  rows: { label: string; clicks: number }[],
): number {
  const maxRows = 7;
  const shown = rows.slice(0, maxRows);
  const rowH = 18;
  const headerH = 22;
  const bodyH = shown.length ? shown.length * rowH + 8 : 26;
  const boxH = headerH + bodyH;
  const boxY = topY - boxH;

  doc.fillRect(x, boxY, w, boxH, "#ffffff");
  doc.strokeRect(x, boxY, w, boxH, "#e6e8f1", 0.75);
  doc.fillRect(x, topY - headerH, w, headerH, "#f7f8fc");
  doc.line(x, topY - headerH, x + w, topY - headerH, "#e6e8f1", 0.75);
  doc.text(title, x + 10, topY - 14.5, { size: 9.5, bold: true, color: "#172039" });

  if (!shown.length) {
    doc.text("No clicks recorded yet.", x + 10, topY - headerH - 16, { size: 8.5, color: "#59647b" });
    return boxH;
  }

  const maxClicks = Math.max(1, ...shown.map((r) => r.clicks));
  const barMaxW = w - 20;
  shown.forEach((row, idx) => {
    const rowTop = topY - headerH - 12 - idx * rowH;
    doc.text(fitText(row.label, 30), x + 10, rowTop, { size: 8.5, color: "#172039" });
    doc.text(nfmt.format(row.clicks), x + w - 10, rowTop, { size: 8.5, bold: true, color: "#172039", align: "right" });
    // Progress track & fill
    const trackY = rowTop - 5;
    doc.fillRect(x + 10, trackY, barMaxW, 3, "#eef0f5");
    const fillW = Math.max(2, (row.clicks / maxClicks) * barMaxW);
    doc.fillRect(x + 10, trackY, fillW, 3, "#7258e6");
  });

  return boxH;
}

export function renderTractionReportPdf(data: TractionReportData): Uint8Array<ArrayBuffer> {
  const doc = new PdfDoc();

  // Header Banner
  const bannerH = 62;
  const bannerY = doc.y - bannerH;
  doc.fillRect(MARGIN, bannerY, CONTENT_W, bannerH, "#5940d2");
  doc.text("SocialPromote -- Traction Report", MARGIN + 16, doc.y - 25, { size: 17, bold: true, color: "#ffffff" });
  const generatedLabel = data.generatedAt.replace("T", " ").slice(0, 16) + " UTC";
  doc.text(
    fitText(`Generated ${generatedLabel}  |  ${data.accountEmail}  |  ${nfmt.format(data.campaigns)} campaigns`, 92),
    MARGIN + 16,
    doc.y - 45,
    { size: 9, color: "#eee8ff" },
  );
  doc.y = bannerY - 18;

  // KPI Summary Cards (4 across)
  const kpiH = 58;
  const kpiGap = 10;
  const kpiW = (CONTENT_W - kpiGap * 3) / 4;
  const convRate = data.clicks > 0 ? `${((data.conversions / data.clicks) * 100).toFixed(1)}% of clicks` : "No clicks yet";
  const kpis = [
    { label: "TRACKED CLICKS", value: nfmt.format(data.clicks), sub: "All-time link visits" },
    { label: "UNIQUE BROWSERS", value: nfmt.format(data.visitors), sub: `${nfmt.format(data.repeats)} repeat clicks` },
    { label: "CONVERSIONS", value: nfmt.format(data.conversions), sub: convRate },
    { label: "CAMPAIGNS", value: nfmt.format(data.campaigns), sub: "Tracked campaigns" },
  ];
  kpis.forEach((item, i) => {
    const x = MARGIN + i * (kpiW + kpiGap);
    const y = doc.y - kpiH;
    doc.fillRect(x, y, kpiW, kpiH, "#f7f8fc");
    doc.strokeRect(x, y, kpiW, kpiH, "#e6e8f1", 0.75);
    doc.text(item.label, x + 10, doc.y - 14, { size: 7.5, bold: true, color: "#59647b" });
    doc.text(item.value, x + 10, doc.y - 34, { size: 17, bold: true, color: "#172039" });
    doc.text(fitText(item.sub, 22), x + 10, doc.y - 49, { size: 7.5, color: "#59647b" });
  });
  doc.y -= kpiH + 16;

  // Social Engagement Row (if any published posts or metrics exist)
  const eng = data.engagement;
  const hasEngagement = eng.publications > 0 || eng.likes !== null || eng.comments !== null || eng.shares !== null || eng.views !== null;
  if (hasEngagement) {
    doc.sectionTitle("Social Engagement", `Aggregated across ${nfmt.format(eng.publications)} tracked published posts`);
    const engH = 42;
    const engItems = [
      { label: "LIKES", value: eng.likes === null ? "--" : nfmt.format(eng.likes) },
      { label: "COMMENTS", value: eng.comments === null ? "--" : nfmt.format(eng.comments) },
      { label: "SHARES", value: eng.shares === null ? "--" : nfmt.format(eng.shares) },
      { label: "VIEWS", value: eng.views === null ? "--" : nfmt.format(eng.views) },
    ];
    engItems.forEach((item, i) => {
      const x = MARGIN + i * (kpiW + kpiGap);
      const y = doc.y - engH;
      doc.fillRect(x, y, kpiW, engH, "#ffffff");
      doc.strokeRect(x, y, kpiW, engH, "#e6e8f1", 0.75);
      doc.text(item.label, x + 10, doc.y - 13, { size: 7.5, bold: true, color: "#59647b" });
      doc.text(item.value, x + 10, doc.y - 31, { size: 14, bold: true, color: "#172039" });
    });
    doc.y -= engH + 16;
  }

  // 14-Day Clicks Over Time Chart
  doc.sectionTitle("Clicks Over Time (Last 14 Days, UTC)", "Daily tracked link clicks");
  const chartH = 112;
  doc.ensureSpace(chartH + 14);
  const chartBottom = doc.y - chartH + 18;
  const plotH = chartH - 34;
  const generatedDate = new Date(data.generatedAt);
  const baseMs = Number.isNaN(generatedDate.getTime()) ? Date.now() : generatedDate.getTime();
  const days = Array.from({ length: 14 }, (_, i) => new Date(baseMs - (13 - i) * 86400000).toISOString().slice(0, 10));
  const byDate = new Map(data.timeline.map((t) => [t.date, Number(t.clicks)]));
  const series = days.map((date) => ({ date, clicks: byDate.get(date) ?? 0 }));
  const maxDayClicks = Math.max(1, ...series.map((s) => s.clicks));

  // Chart frame & gridlines
  doc.fillRect(MARGIN, doc.y - chartH, CONTENT_W, chartH, "#ffffff");
  doc.strokeRect(MARGIN, doc.y - chartH, CONTENT_W, chartH, "#e6e8f1", 0.75);
  for (let g = 0; g <= 3; g++) {
    const gy = chartBottom + (plotH * g) / 3;
    doc.line(MARGIN + 10, gy, MARGIN + CONTENT_W - 10, gy, g === 0 ? "#cbd2e1" : "#eef0f5", 0.6);
  }
  const innerW = CONTENT_W - 28;
  const slotW = innerW / 14;
  const barW = slotW * 0.64;
  series.forEach((pt, idx) => {
    const bx = MARGIN + 14 + idx * slotW + (slotW - barW) / 2;
    const bh = pt.clicks > 0 ? Math.max(3, (pt.clicks / maxDayClicks) * plotH) : 1.5;
    doc.fillRect(bx, chartBottom, barW, bh, idx === 13 ? "#4a32bc" : "#7258e6");
    if (pt.clicks > 0) {
      doc.text(nfmt.format(pt.clicks), bx + barW / 2, chartBottom + bh + 3, { size: 7, color: "#59647b", align: "center" });
    }
    doc.text(pt.date.slice(5), bx + barW / 2, chartBottom - 11, { size: 7, color: "#59647b", align: "center" });
  });
  doc.y -= chartH + 18;

  // Audience & Channel Breakdowns (2-column pairs)
  doc.sectionTitle("Audience & Channel Breakdowns", "Top segments by tracked clicks");
  const colGap = 12;
  const colW = (CONTENT_W - colGap) / 2;
  const pairs: [
    { title: string; rows: { label: string; clicks: number }[] },
    { title: string; rows: { label: string; clicks: number }[] },
  ][] = [
    [
      { title: "Top Social Platforms", rows: data.platforms.map((p) => ({ label: formatPlatform(p.platform), clicks: Number(p.clicks) })) },
      { title: "Top Countries", rows: data.countries.map((c) => ({ label: formatCountry(c.label), clicks: Number(c.clicks) })) },
    ],
    [
      { title: "Devices", rows: data.devices.map((d) => ({ label: d.label, clicks: Number(d.clicks) })) },
      { title: "Operating Systems", rows: data.systems.map((s) => ({ label: s.label, clicks: Number(s.clicks) })) },
    ],
    [
      { title: "Browsers", rows: data.browsers.map((b) => ({ label: b.label, clicks: Number(b.clicks) })) },
      { title: "Top Referrers", rows: data.referrers.map((r) => ({ label: r.referrer, clicks: Number(r.clicks) })) },
    ],
  ];

  for (const [left, right] of pairs) {
    const estH = 22 + Math.max(26, Math.min(7, Math.max(left.rows.length, right.rows.length)) * 18 + 8);
    doc.ensureSpace(estH + 10);
    const hLeft = drawBreakdownBox(doc, MARGIN, doc.y, colW, left.title, left.rows);
    const hRight = drawBreakdownBox(doc, MARGIN + colW + colGap, doc.y, colW, right.title, right.rows);
    doc.y -= Math.max(hLeft, hRight) + 12;
  }

  // Top Posts Table
  doc.sectionTitle("Top Posts", "Highest-performing campaign drafts by tracked clicks");
  if (!data.posts.length) {
    doc.ensureSpace(24);
    doc.text("No tracked post clicks recorded yet.", MARGIN, doc.y - 6, { size: 9, color: "#59647b" });
    doc.y -= 24;
  } else {
    const drawTableHeader = () => {
      const h = 22;
      doc.fillRect(MARGIN, doc.y - h, CONTENT_W, h, "#f7f8fc");
      doc.strokeRect(MARGIN, doc.y - h, CONTENT_W, h, "#e6e8f1", 0.75);
      doc.text("Campaign & Hook", MARGIN + 8, doc.y - 14.5, { size: 8.5, bold: true, color: "#59647b" });
      doc.text("Platform", MARGIN + 340, doc.y - 14.5, { size: 8.5, bold: true, color: "#59647b" });
      doc.text("Variant", MARGIN + 425, doc.y - 14.5, { size: 8.5, bold: true, color: "#59647b" });
      doc.text("Clicks", MARGIN + CONTENT_W - 8, doc.y - 14.5, { size: 8.5, bold: true, color: "#59647b", align: "right" });
      doc.y -= h;
    };

    doc.ensureSpace(46);
    drawTableHeader();

    data.posts.forEach((post, idx) => {
      const rowH = 22;
      if (doc.y - rowH < BOTTOM_Y) {
        doc.newPage();
        drawTableHeader();
      }
      if (idx % 2 === 1) {
        doc.fillRect(MARGIN, doc.y - rowH, CONTENT_W, rowH, "#fafbfe");
      }
      doc.line(MARGIN, doc.y - rowH, MARGIN + CONTENT_W, doc.y - rowH, "#eef0f5", 0.5);
      const label = fitText(`${post.title}: ${post.hook}`, 58);
      doc.text(label, MARGIN + 8, doc.y - 14.5, { size: 8.5, color: "#172039" });
      doc.text(fitText(formatPlatform(post.platform), 14), MARGIN + 340, doc.y - 14.5, { size: 8.5, color: "#47556d" });
      doc.text(post.variant === "B" ? "Variant B" : "Variant A", MARGIN + 425, doc.y - 14.5, { size: 8.5, color: "#47556d" });
      doc.text(nfmt.format(Number(post.clicks)), MARGIN + CONTENT_W - 8, doc.y - 14.5, { size: 8.5, bold: true, color: "#172039", align: "right" });
      doc.y -= rowH;
    });
  }

  return doc.serialize();
}
