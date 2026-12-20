export function readDraftResponse(response: unknown) {
  let raw = response;
  if (raw && typeof raw === "object") {
    if ("response" in raw) raw = raw.response;
    else if ("choices" in raw && Array.isArray(raw.choices)) raw = raw.choices[0]?.message?.content;
  }
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw.trim().replace(/^<think>[\s\S]*?<\/think>\s*/i, "").replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ""));
    } catch {
      return null;
    }
  }
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
}

export async function repairDrafts<Channel, Draft extends { platform: Channel }>(
  channels: Channel[],
  drafts: Draft[],
  qualityPenalty: (draft: Draft) => number,
  retry: (channel: Channel) => Promise<Draft | undefined>,
  report: (channel: Channel, reason: "chinese_validation", attempt: number) => void,
) {
  const initial = new Map(drafts.map((draft) => [draft.platform, draft]));
  const repaired: (Draft | undefined)[] = await Promise.all(channels.map(async (channel) => {
    const first = initial.get(channel);
    const firstPenalty = first ? qualityPenalty(first) : Infinity;
    if (firstPenalty === 0) return first;
    if (first) report(channel, "chinese_validation", 1);
    const second = await retry(channel);
    const secondPenalty = second ? qualityPenalty(second) : Infinity;
    if (second && secondPenalty > 0) report(channel, "chinese_validation", 2);
    return secondPenalty < firstPenalty ? second : first;
  }));
  return repaired.filter((draft): draft is Draft => draft !== undefined);
}
