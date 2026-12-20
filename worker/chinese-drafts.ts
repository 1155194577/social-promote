type ChinesePlatform = "xiaohongshu" | "wechat";
type ChineseDraft = { hook: string; body: string; hashtags: string[] };

export const chineseGuidance = {
  xiaohongshu: "用地道、自然的简体中文写小红书笔记。hook 写一句有实际信息的短标题，不用夸张营销套话。body 先说具体场景，再用短段落讲清产品的实际功能/用途；适量使用 1–3 个有意义的 emoji。给出与产品功能或目标人群相关的中文话题标签，不要自称使用过产品。",
  wechat: "用地道、自然的简体中文写一段适合微信朋友圈或公众号短文开头的分享。hook 写明核心主题，body 用连贯的简短段落说明是什么、解决什么问题与如何使用；不要套用小红书口吻，不堆 emoji 或销售话术。标签作为单独字段给出。",
} satisfies Record<ChinesePlatform, string>;

export const chineseGrounding = "只使用给定的产品事实，不要编造功能、价格、使用体验或数据。正文要保留至少一项具体的产品功能或用途（如果描述提供了这些信息），并保留产品名称的原始拼写；描述为空时只写审慎的通用内容。使用简体中文，不用重复的句式、直译套话、占位符或 URL。";

export function isChinesePlatform(platform: string): platform is ChinesePlatform {
  return platform === "xiaohongshu" || platform === "wechat";
}

export function isQualityChineseDraft(platform: ChinesePlatform, draft: ChineseDraft, productName: string) {
  const text = `${draft.hook}。\n${draft.body}`;
  const han = text.match(/\p{Script=Han}/gu) ?? [];
  if (han.length < 34 || new Set(han).size < 16 || /\[(?:产品|品牌|链接)|\b(?:lorem ipsum|placeholder)\b/i.test(text)) return false;
  if (platform === "xiaohongshu" && !/\p{Extended_Pictographic}/u.test(text)) return false;
  if (!draft.hashtags.length) return false;

  const normalized = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const name = normalized(productName);
  if (name && !normalized(text).includes(name)) return false;
  const clauses = text.split(/[。！？!?;；，,、\n]/).map(normalized).filter((clause) => clause.length >= 7);
  if (new Set(clauses).size !== clauses.length) return false;
  return !/(.{5,20})\1\1/u.test(normalized(text));
}
