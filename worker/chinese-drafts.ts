type ChinesePlatform = "xiaohongshu" | "wechat";
type ChineseDraft = { hook: string; body: string; hashtags: string[] };

export const chineseGuidance = {
  xiaohongshu: "写一篇小红书笔记。标题用读者日常会搜索的短句。正文分成两个短段，先给一个生活或工作场景，再说这个产品的具体用法。加 1–3 个贴切的 emoji 和相关中文话题标签。不要写测评或假装亲测。",
  wechat: "写一段适合微信朋友圈分享或公众号短文开头的文案。用普通朋友的口吻说明什么情况下用得上、它具体能做什么。先场景后功能，句子短而完整。不要堆 emoji、营销词或公众号套话。话题标签单独输出，不要插进正文。",
} satisfies Record<ChinesePlatform, string>;

export const chineseGrounding = "先读懂资料，再用中国读者日常使用的简体中文重新表达，不要逐词翻译。正文保留至少一项资料中的具体产品功能，并保留产品名称原始拼写。描述里没有提到的功能、使用方式、平台、价格或数据，一律不要添加。描述为空时只写审慎的通用内容。不要重复短句，也不要放占位符或网址。";

export function isChinesePlatform(platform: string): platform is ChinesePlatform {
  return platform === "xiaohongshu" || platform === "wechat";
}

export function formatChineseBody(platform: ChinesePlatform, body: string, hook = "") {
  body = body.replace(/浏览器\s*基于的/gu, "可在浏览器中使用的");
  if (platform !== "xiaohongshu") return body;
  if (!body.includes("\n")) body = body.replace(/([。！？])\s*(?=\S)/u, "$1\n\n");
  return /\p{Extended_Pictographic}/u.test(hook + body) ? body : `${body.trimEnd()} 📝`;
}

export function chineseDraftPenalty(platform: ChinesePlatform, draft: ChineseDraft, productName: string) {
  const text = `${draft.hook}。\n${draft.body}`;
  const han = text.match(/\p{Script=Han}/gu) ?? [];
  let penalty = 0;
  if (han.length < 34 || new Set(han).size < 16) penalty += 2;
  if (/\[(?:产品|品牌|链接)|\b(?:lorem ipsum|placeholder)\b/i.test(text)) penalty += 4;
  if (/浏览器\s*基于|基于的设计|最近发现.{0,8}(?:很实用|非常实用)/u.test(text)) penalty += 2;
  if (platform === "xiaohongshu" && !/\p{Extended_Pictographic}/u.test(text)) penalty++;
  if (!draft.hashtags.length) penalty++;
  const normalized = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const name = normalized(productName);
  if (name && !normalized(text).includes(name)) penalty += 4;
  const clauses = text.split(/[。！？!?;；，,、\n]/).map(normalized).filter((clause) => clause.length >= 7);
  if (new Set(clauses).size !== clauses.length || /(.{5,20})\1\1/u.test(normalized(text))) penalty += 3;
  return penalty;
}

export function isQualityChineseDraft(platform: ChinesePlatform, draft: ChineseDraft, productName: string) {
  return chineseDraftPenalty(platform, draft, productName) === 0;
}
