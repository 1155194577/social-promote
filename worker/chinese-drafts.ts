type ChinesePlatform = "xiaohongshu" | "wechat";
type ChineseDraft = { hook: string; body: string; hashtags: string[] };

export const chineseGuidance = {
  xiaohongshu: "写一篇小红书笔记。标题要像读者会主动搜索的话，例如「讨论了半天，怎么把修改意见留在图上？」（仅示例，不要套用）。正文分成两个短段，先给一个生活或工作场景，再说这个产品的具体用法。加 1–3 个贴切的 emoji 和相关中文话题标签。不要写「最近发现一款很实用的软件」或假装亲测。",
  wechat: "写一段适合微信朋友圈分享或公众号短文开头的文案。用普通朋友的口吻说明什么情况下用得上、它具体能做什么。先场景后功能，句子短而完整。不要堆 emoji、营销词或公众号套话。话题标签单独输出，不要插进正文。",
} satisfies Record<ChinesePlatform, string>;

export const chineseGrounding = "先读懂资料，再用自然的简体中文重新表达，不要逐词翻译。比如，不要写「一个浏览器基于的工具」，要写「在浏览器里就能用」；不要写「在笔记之间建立链接，非常方便」，要结合资料说清怎么关联、什么时候用得上。正文保留至少一项资料中的具体产品功能和产品名称的原始拼写。不要编造功能、价格、体验或数据；描述为空时只写审慎的通用内容。不要重复短句，也不要放占位符或网址。";

export function isChinesePlatform(platform: string): platform is ChinesePlatform {
  return platform === "xiaohongshu" || platform === "wechat";
}

export function formatChineseBody(platform: ChinesePlatform, body: string) {
  if (platform !== "xiaohongshu" || body.includes("\n")) return body;
  return body.replace(/([。！？])\s*(?=\S)/u, "$1\n\n");
}

export function isQualityChineseDraft(platform: ChinesePlatform, draft: ChineseDraft, productName: string) {
  const text = `${draft.hook}。\n${draft.body}`;
  const han = text.match(/\p{Script=Han}/gu) ?? [];
  if (han.length < 34 || new Set(han).size < 16 || /\[(?:产品|品牌|链接)|\b(?:lorem ipsum|placeholder)\b/i.test(text)) return false;
  if (/浏览器\s*基于|基于的设计|最近发现.{0,8}(?:很实用|非常实用)/u.test(text)) return false;
  if (platform === "xiaohongshu" && !/\p{Extended_Pictographic}/u.test(text)) return false;
  if (!draft.hashtags.length) return false;

  const normalized = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const name = normalized(productName);
  if (name && !normalized(text).includes(name)) return false;
  const clauses = text.split(/[。！？!?;；，,、\n]/).map(normalized).filter((clause) => clause.length >= 7);
  if (new Set(clauses).size !== clauses.length) return false;
  return !/(.{5,20})\1\1/u.test(normalized(text));
}
