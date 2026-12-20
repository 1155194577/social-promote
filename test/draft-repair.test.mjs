import assert from "node:assert/strict";
import test from "node:test";
import { readDraftResponse, repairDrafts } from "../worker/draft-repair.ts";

test("draft responses accept both model envelopes and reject malformed JSON", () => {
  const payload = { wechat: { hook: "标题", body: "正文" } };
  assert.deepEqual(readDraftResponse({ response: payload }), payload);
  assert.deepEqual(readDraftResponse({ choices: [{ message: { content: "\x60\x60\x60json\n" + JSON.stringify(payload) + "\n\x60\x60\x60" } }] }), payload);
  assert.deepEqual(readDraftResponse({ choices: [{ message: { content: "<think>\n\n</think>\n" + JSON.stringify(payload) } }] }), payload);
  assert.equal(readDraftResponse({ response: "{\"wechat\":" }), null);
  assert.equal(readDraftResponse({ choices: [] }), null);
});

test("repair retries only affected channels once and keeps the best usable draft", async () => {
  const make = (platform, penalty) => ({ platform, penalty });
  const good = make("x", 0);
  const first = make("xiaohongshu", 1);
  const improved = make("wechat", 2);
  const restored = make("discord", 0);
  const retry = [];
  const failures = [];
  const result = await repairDrafts(
    ["x", "reddit", "discord", "xiaohongshu", "wechat"],
    [good, first, make("wechat", 4)],
    (draft) => draft.penalty,
    async (channel) => {
      retry.push(channel);
      return { discord: restored, xiaohongshu: make(channel, 3), wechat: improved }[channel];
    },
    (...args) => failures.push(args),
  );
  assert.deepEqual(retry, ["reddit", "discord", "xiaohongshu", "wechat"]);
  assert.deepEqual(result, [good, restored, first, improved]);
  assert.deepEqual(failures, [
    ["xiaohongshu", "chinese_validation", 1], ["wechat", "chinese_validation", 1],
    ["xiaohongshu", "chinese_validation", 2], ["wechat", "chinese_validation", 2],
  ]);
});
