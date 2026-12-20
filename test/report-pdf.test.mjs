import assert from "node:assert/strict";
import test from "node:test";
import { renderTractionReportPdf } from "../worker/report-pdf.ts";

function assertValidPdfStructure(bytes) {
  const text = Buffer.from(bytes).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4\n"), "starts with PDF 1.4 header");
  assert.ok(text.trimEnd().endsWith("%%EOF"), "ends with %%EOF");

  const startXrefMatch = text.match(/startxref\n(\d+)\n%%EOF/);
  assert.ok(startXrefMatch, "has startxref offset");
  const xrefPos = Number(startXrefMatch[1]);
  assert.equal(text.slice(xrefPos, xrefPos + 5), "xref\n", "startxref points to xref table");

  const xrefSection = text.slice(xrefPos).split("trailer")[0];
  const lines = xrefSection.trim().split("\n");
  const count = Number(lines[1].split(" ")[1]);
  assert.ok(count >= 7, "has catalog, pages, fonts, page, and content stream objects");
  for (let id = 1; id < count; id++) {
    const entry = lines[2 + id];
    const offset = Number(entry.slice(0, 10));
    assert.ok(
      text.slice(offset, offset + `${id} 0 obj\n`.length) === `${id} 0 obj\n`,
      `xref offset ${offset} points to object ${id}`,
    );
  }
  return text;
}

test("renderTractionReportPdf produces a valid multi-section PDF with accurate xref offsets", () => {
  const bytes = renderTractionReportPdf({
    accountEmail: "owner@example.com",
    generatedAt: "2026-12-20T16:30:00.000Z",
    campaigns: 2,
    clicks: 42,
    visitors: 30,
    repeats: 12,
    conversions: 5,
    timeline: [{ date: "2026-12-20", clicks: 15 }, { date: "2026-12-19", clicks: 27 }],
    platforms: [{ platform: "x", clicks: 25 }, { platform: "linkedin", clicks: 17 }],
    countries: [{ label: "JP", clicks: 22 }, { label: "US", clicks: 20 }],
    devices: [{ label: "Mobile", clicks: 30 }, { label: "Desktop", clicks: 12 }],
    systems: [{ label: "iOS", clicks: 20 }, { label: "macOS", clicks: 22 }],
    browsers: [{ label: "Safari", clicks: 22 }, { label: "Chrome", clicks: 20 }],
    referrers: [{ referrer: "t.co", clicks: 25 }, { referrer: "Direct / unknown", clicks: 17 }],
    posts: [
      { title: "Launch (v2)", hook: "Fast \\ clean\nnew release — café", platform: "x", variant: "A", clicks: 25 },
      { title: "Launch (v2)", hook: "Alternate hook", platform: "linkedin", variant: "B", clicks: 17 },
    ],
    engagement: { likes: 120, comments: 14, shares: 9, views: 3400, publications: 3 },
  });

  const text = assertValidPdfStructure(bytes);
  assert.match(text, /SocialPromote -- Traction Report/);
  assert.match(text, /owner@example\.com/);
  assert.match(text, /Japan/);
  assert.match(text, /United States/);
  assert.match(text, /LinkedIn/);
  assert.match(text, /3,400/);
  // Escaped parentheses and backslash in PDF literal strings
  assert.match(text, /Launch \\\(v2\\\)/);
  assert.match(text, /Fast \\\\ clean/);
});

test("renderTractionReportPdf handles empty data and paginates long post tables", () => {
  const empty = renderTractionReportPdf({
    accountEmail: "empty@example.com",
    generatedAt: "2026-12-20T00:00:00.000Z",
    campaigns: 0,
    clicks: 0,
    visitors: 0,
    repeats: 0,
    conversions: 0,
    timeline: [],
    platforms: [],
    countries: [],
    devices: [],
    systems: [],
    browsers: [],
    referrers: [],
    posts: [],
    engagement: { likes: null, comments: null, shares: null, views: null, publications: 0 },
  });
  const emptyText = assertValidPdfStructure(empty);
  assert.match(emptyText, /No tracked post clicks recorded yet\./);
  assert.match(emptyText, /Page 1 of 1/);

  const manyPosts = Array.from({ length: 30 }, (_, i) => ({
    title: `Campaign ${i + 1}`,
    hook: `Hook number ${i + 1}`,
    platform: "x",
    variant: i % 2 === 0 ? "A" : "B",
    clicks: 100 - i,
  }));
  const multi = renderTractionReportPdf({
    accountEmail: "heavy@example.com",
    generatedAt: "2026-12-20T00:00:00.000Z",
    campaigns: 10,
    clicks: 2500,
    visitors: 1900,
    repeats: 600,
    conversions: 125,
    timeline: [{ date: "2026-12-20", clicks: 2500 }],
    platforms: [{ platform: "x", clicks: 2500 }],
    countries: [{ label: "HK", clicks: 2500 }],
    devices: [{ label: "Desktop", clicks: 2500 }],
    systems: [{ label: "macOS", clicks: 2500 }],
    browsers: [{ label: "Chrome", clicks: 2500 }],
    referrers: [{ referrer: "t.co", clicks: 2500 }],
    posts: manyPosts,
    engagement: { likes: 50, comments: 10, shares: 5, views: 500, publications: 4 },
  });
  const multiText = assertValidPdfStructure(multi);
  assert.match(multiText, /Page 2 of 2/);
});

test("renderTractionReportPdf preserves Chinese titles and hooks using CJK Type0 font", () => {
  const bytes = renderTractionReportPdf({
    accountEmail: "owner@example.com",
    generatedAt: "2026-12-20T16:30:00.000Z",
    campaigns: 1,
    clicks: 18,
    visitors: 15,
    repeats: 3,
    conversions: 2,
    timeline: [{ date: "2026-12-20", clicks: 18 }],
    platforms: [{ platform: "xiaohongshu", clicks: 18 }],
    countries: [{ label: "HK", clicks: 18 }],
    devices: [{ label: "Mobile", clicks: 18 }],
    systems: [{ label: "iOS", clicks: 18 }],
    browsers: [{ label: "Safari", clicks: 18 }],
    referrers: [{ referrer: "xiaohongshu.com", clicks: 18 }],
    posts: [
      { title: "新品发布", hook: "限时体验优惠活动", platform: "xiaohongshu", variant: "A", clicks: 18 },
    ],
    engagement: { likes: 12, comments: 3, shares: 1, views: 200, publications: 1 },
  });

  const text = assertValidPdfStructure(bytes);
  assert.match(text, /\/Encoding \/UniGB-UCS2-H/);
  assert.match(text, /\/DW 1000 \/W \[1 95 500\]/);
  // UTF-16BE hex for "新品发布" = 65B0 54C1 53D1 5E03
  assert.match(text, /\/F3 8\.5 Tf .* <65B054C153D15E03003A0020965065F64F539A8C4F1860E06D3B52A8> Tj/);
  assert.doesNotMatch(text, /\?\?\?\?/);
});
