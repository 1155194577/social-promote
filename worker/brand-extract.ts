import { brandPaletteSize } from "../shared/brand-dna.ts";

export const cleanBrandText = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim();

const paletteColor = (hex: string) => hex.length === 4 ? "#" + Array.from(hex.slice(1), (char) => char.repeat(2)).join("") : hex;

export async function extractBrandPage(html: string, includeCopy: boolean) {
  const metadata: Record<string, string> = {};
  const headings: string[] = [];
  const stylesheetLinks: string[] = [];
  const styles: string[] = [];
  const paragraphs: string[] = [];
  const readText = (selector: string, output: string[], limit: number, size: number) => {
    let text = "";
    rewriter.on(selector, {
      element(element) {
        text = "";
        element.onEndTag(() => {
          const value = cleanBrandText(text);
          if (value && output.length < limit && !output.includes(value)) output.push(value);
        });
      },
      text(chunk) {
        if (output.length >= limit) return;
        text += chunk.text.slice(0, size - text.length);
      },
    });
  };
  const rewriter = new HTMLRewriter().on("meta", { element(element) {
    const key = (element.getAttribute("property") || element.getAttribute("name") || "").toLowerCase();
    const content = cleanBrandText(element.getAttribute("content") || "").slice(0, 600);
    if (content && /^(?:description|application-name|theme-color|og:(?:title|description|site_name|type)|twitter:(?:title|description))$/.test(key) &&
        !Object.hasOwn(metadata, key)) metadata[key] = content;
  } });
  const titles: string[] = [];
  readText("title", titles, 1, 180);
  if (includeCopy) {
    readText("h1,h2,h3", headings, 8, 180);
    readText("p", paragraphs, 10, 300);
    readText("style", styles, 6, 24_000);
    rewriter.on("[style]", { element(element) {
      if (styles.length < 8) styles.push((element.getAttribute("style") || "").slice(0, 2000));
    } }).on("link[rel~='stylesheet']", { element(element) {
      const href = element.getAttribute("href");
      if (href && href.length <= 2048 && stylesheetLinks.length < 8) stylesheetLinks.push(href);
    } });
  }
  await rewriter.transform(new Response(html)).arrayBuffer();
  return { title: titles[0] ?? "", metadata, headings, paragraphs, styles, stylesheetLinks };
}

export function extractBrandStyle(theme: string, styles: string[]) {
  const colors: string[] = [];
  const fonts: string[] = [];
  const addColors = (value: string) => {
    for (const color of value.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-z_-])|rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0?\.\d+|[01]))?\s*\)/gi)) {
      const rgb = color.slice(1, 4).map(Number);
      if (color[1] && rgb.some((value) => value > 255)) continue;
      const hex = color[1] ? "#" + rgb.map((value) => value.toString(16).padStart(2, "0")).join("") : paletteColor(color[0].toLowerCase());
      if (!colors.includes(hex)) colors.push(hex);
      if (colors.length >= brandPaletteSize) return;
    }
  };
  addColors(theme);
  for (const style of styles) {
    for (const [, value] of style.matchAll(/(?:^|[{;}])\s*(?:--[\w-]*(?:color|brand|primary|accent)[\w-]*|(?:[\w-]+-)?color|background(?:-color)?)\s*:\s*([^;}]{1,200})/gi)) {
      if (colors.length >= brandPaletteSize) break;
      addColors(value);
    }
    for (const [, value] of style.matchAll(/\bfont-family\s*:\s*([^,;}{]{1,100})/gi)) {
      if (fonts.length >= 6) break;
      const font = value.trim().replace(/^["']|["']$/g, "");
      if (/^[\p{L}\d -]+$/u.test(font) && !fonts.includes(font)) fonts.push(font);
    }
  }
  return { colors, fonts };
}
