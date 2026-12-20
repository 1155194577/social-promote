import type { Platform } from "../shared/catalog.ts";

export const syncPlatforms = ["youtube", "reddit", "x", "linkedin", "threads", "instagram", "facebook", "tiktok", "discord"] as const satisfies readonly Platform[];
export type SyncPlatform = (typeof syncPlatforms)[number];
export const metrics = ["likes", "comments", "shares", "views"] as const;
export type Counts = Record<(typeof metrics)[number], number | null>;
export type Comment = { id: string; parentId: string | null; author: string; body: string; date: number; authorId?: string };
type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : [];
const field = (value: unknown, key: string) => row(value)[key];
const list = (value: unknown, key = "data") => rows(field(value, key));
const ident = (value: unknown) => typeof value === "string" ? value : "";
const commentId = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) ? String(value) : ident(value);
const num = (value: unknown) => {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
};
const date = (value: unknown) => {
  const n = typeof value === "number" ? value : Date.parse(ident(value)) / 1000;
  return Number.isFinite(n) ? Math.floor(n) : Math.floor(Date.now() / 1000);
};
const counts = (likes?: unknown, comments?: unknown, shares?: unknown, views?: unknown): Counts =>
  ({ likes: num(likes), comments: num(comments), shares: num(shares), views: num(views) });
const comment = (id: unknown, author: unknown, body: unknown, time: unknown, parent?: unknown): Comment => ({
  id: commentId(id).slice(0, 200), author: ident(author).slice(0, 100) || "Unknown", body: ident(body).slice(0, 2000),
  date: date(time), parentId: commentId(parent).slice(0, 200) || null,
});

export function remoteId(platform: SyncPlatform, value: string) {
  const pattern = {
    youtube: /^[A-Za-z0-9_-]{11}$/, reddit: /^(?:t3_)?[a-z0-9]{4,12}$/, x: /^\d{1,22}$/,
    linkedin: /^urn:li:(?:share|ugcPost):\d{1,24}$/, threads: /^\d{1,24}$/,
    instagram: /^\d{1,24}$/, facebook: /^\d{1,24}_\d{1,24}$/, tiktok: /^\d{1,24}$/,
    discord: /^\d{1,24}\/\d{1,24}$/,
  }[platform];
  if (!pattern.test(value)) return null;
  return platform === "reddit" ? value.replace(/^t3_/, "") : value;
}

export async function fetchEngagement(platform: SyncPlatform, externalId: string, access: string, fetcher = fetch) {
  const id = encodeURIComponent(externalId);
  async function read(url: string, init?: RequestInit) {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `${platform === "discord" ? "Bot" : "Bearer"} ${access}`);
    if (platform === "reddit") headers.set("User-Agent", "web:social-promote:v1 (engagement sync)");
    if (platform === "linkedin") {
      headers.set("LinkedIn-Version", "202601");
      headers.set("X-Restli-Protocol-Version", "2.0.0");
    }
    const response = await fetcher(url, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Provider request failed (${response.status})`);
    const body: unknown = await response.json();
    if (field(body, "error") && field(field(body, "error"), "code") !== "ok") throw new Error("Provider request failed");
    return body;
  }
  let snapshot: Counts;
  let thread: Comment[] | null = null;
  const optional = async (url: string) => read(url).catch(() => null);
  switch (platform) {
    case "youtube": {
      const video = list(await read(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${id}`), "items")[0];
      if (!video) throw new Error("Video not found");
      const stats = row(video.statistics);
      snapshot = counts(stats.likeCount, stats.commentCount, undefined, stats.viewCount);
      const comments = await optional(`https://www.googleapis.com/youtube/v3/commentThreads?part=snippet,replies&textFormat=plainText&order=time&maxResults=12&videoId=${id}`);
      const parse = (item: Row, parent?: unknown) => {
        const snippet = row(item.snippet);
        return comment(item.id, snippet.authorDisplayName, snippet.textOriginal ?? snippet.textDisplay, snippet.publishedAt, parent);
      };
      if (comments) thread = list(comments, "items").flatMap((item) => {
        const top = row(field(item.snippet, "topLevelComment"));
        return [parse(top), ...list(item.replies, "comments").map((reply) => parse(reply, top.id))];
      });
      break;
    }
    case "reddit": {
      const response = await read(`https://oauth.reddit.com/comments/${id}?limit=15&depth=2&sort=new&raw_json=1`);
      if (!Array.isArray(response)) throw new Error("Post not found");
      const children = (obj: unknown) => list(field(obj, "data"), "children").filter((item) => item.kind !== "more").map((item) => row(item.data));
      const post = children(response[0])[0];
      if (!post) throw new Error("Post not found");
      snapshot = counts(post.ups, post.num_comments);
      const parse = (item: Row, parent?: unknown) => comment(item.name, item.author, item.body, item.created_utc, parent);
      thread = children(response[1]).flatMap((item) => [parse(item), ...children(item.replies).map((reply) => parse(reply, item.name))]);
      break;
    }
    case "x": {
      const post = row(field(await read(`https://api.x.com/2/tweets/${id}?tweet.fields=public_metrics`), "data"));
      if (!post.id) throw new Error("Post not found");
      const m = row(post.public_metrics);
      const reposts = num(m.retweet_count);
      snapshot = counts(m.like_count, m.reply_count, reposts === null ? null : reposts + (num(m.quote_count) ?? 0), m.impression_count);
      const search = await optional(`https://api.x.com/2/tweets/search/recent?query=conversation_id%3A${id}&max_results=15&tweet.fields=created_at,referenced_tweets,author_id&expansions=author_id`);
      if (search) {
        const users = new Map(list(field(search, "includes"), "users").map((item) => [item.id, item.username]));
        thread = list(search).filter((item) => item.id !== post.id).map((item) => {
          const parent = rows(item.referenced_tweets).find(({ type }) => type === "replied_to")?.id;
          return {
            ...comment(item.id, users.get(item.author_id) ?? item.author_id, item.text, item.created_at, parent === externalId ? null : parent),
            authorId: ident(item.author_id) || undefined,
          };
        });
      }
      break;
    }
    case "linkedin": {
      const url = `https://api.linkedin.com/rest/socialActions/${id}`;
      const stats = row(await read(url));
      snapshot = counts(field(stats.likesSummary, "totalLikes"), num(field(stats.commentsSummary, "aggregatedTotalComments")) ?? field(stats.commentsSummary, "totalFirstLevelComments"));
      const entries = await optional(url + "/comments?count=15");
      if (entries) thread = list(entries, "elements").map((item) =>
        comment(item.id, item.actor, field(item.message, "text"), Number(field(item.created, "time")) / 1000, item.parentComment));
      break;
    }
    case "threads":
    case "instagram":
    case "facebook": {
      const threads = platform === "threads";
      const instagram = platform === "instagram";
      const url = `https://${threads ? "graph.threads.net/v1.0" : "graph.facebook.com/v24.0"}/${id}`;
      let entries: unknown;
      const values = (data: unknown) => Object.fromEntries(list(data).map((item) =>
        [ident(item.name), rows(item.values)[0]?.value ?? field(item.total_value, "value")]));
      if (threads) {
        const stats = values(await read(url + "/insights?metric=views,likes,replies,reposts,quotes"));
        const reposts = num(stats.reposts);
        snapshot = counts(stats.likes, stats.replies, reposts === null ? null : reposts + (num(stats.quotes) ?? 0), stats.views);
        entries = await optional(url + "/conversation?fields=id,text,username,timestamp,replied_to&limit=20");
      } else if (instagram) {
        const post = row(await read(url + "?fields=like_count,comments_count,media_type"));
        const insights = await optional(url + (post.media_type === "VIDEO" ? "/insights?metric=views,shares" : "/insights?metric=views"));
        const stats = values(insights);
        snapshot = counts(post.like_count, post.comments_count, stats.shares, stats.views);
        entries = await optional(url + "/comments?fields=id,text,username,timestamp,replies.limit(4){id,text,username,timestamp}&limit=15");
      } else {
        const post = row(await read(url + "?fields=reactions.limit(0).summary(true),comments.limit(0).summary(true),shares"));
        snapshot = counts(field(field(post.reactions, "summary"), "total_count"), field(field(post.comments, "summary"), "total_count"), field(post.shares, "count"));
        entries = await optional(url + "/comments?fields=id,message,from,created_time,comments.limit(4){id,message,from,created_time}&limit=15");
      }
      const parse = (item: Row, parent?: unknown) => comment(item.id, item.username ?? field(item.from, "name"),
        item.text ?? item.message, item.timestamp ?? item.created_time, parent);
      if (entries) thread = list(entries).flatMap((item) => {
        const parent = field(item.replied_to, "id");
        return [parse(item, parent === externalId ? null : parent),
          ...list(item.replies ?? item.comments).map((reply) => parse(reply, item.id))];
      });
      break;
    }
    case "tiktok": {
      const result = await read("https://open.tiktokapis.com/v2/video/query/?fields=id,like_count,comment_count,share_count,view_count", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filters: { video_ids: [externalId] } }),
      });
      const m = list(field(result, "data"), "videos")[0];
      if (!m) throw new Error("Video not found");
      snapshot = counts(m.like_count, m.comment_count, m.share_count, m.view_count);
      break;
    }
    case "discord": {
      const [channel, message] = externalId.split("/");
      const base = "https://discord.com/api/v10/channels";
      const post = row(await read(`${base}/${encodeURIComponent(channel)}/messages/${encodeURIComponent(message)}`));
      const reactions = rows(post.reactions);
      const threadId = ident(field(post.thread, "id")) || (/^\d{1,24}$/.test(message) ? message : "");
      const info = post.thread ?? (threadId ? await optional(`${base}/${encodeURIComponent(threadId)}`) : null);
      snapshot = counts(reactions.reduce((n, item) => n + (num(item.count) ?? 0), 0), field(info, "total_message_sent") ?? field(info, "message_count"));
      const messages = info && threadId ? await optional(`${base}/${encodeURIComponent(threadId)}/messages?limit=20`) : null;
      if (messages) thread = rows(messages).filter((item) => item.id !== message).map((item) =>
        comment(item.id, field(item.author, "global_name") ?? field(item.author, "username"), item.content, item.timestamp, field(item.message_reference, "message_id")));
    }
  }
  if (Object.values(snapshot).every((value) => value === null) && thread === null) throw new Error("Provider did not return engagement");
  return { counts: snapshot, comments: thread?.filter((item) => item.id && item.body).sort((a, b) => b.date - a.date).slice(0, 40) ?? null };
}
