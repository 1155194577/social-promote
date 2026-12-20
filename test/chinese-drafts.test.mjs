import assert from "node:assert/strict";
import test from "node:test";
import { formatChineseBody, isQualityChineseDraft } from "../worker/chinese-drafts.ts";

const draft = {
  hook: "把零碎想法连起来的笔记方法",
  body: "用 Obsidian 把课堂记录和读书心得存在本地，每篇笔记都是 Markdown 文件。\n遇到相关概念时加上双向链接，下次复习就能快速找回前因后果。📝",
  hashtags: ["#笔记整理"],
};

test("Chinese draft check accepts a concrete native draft and flags repetitive, misplaced, or unnamed copy", () => {
  assert.equal(isQualityChineseDraft("xiaohongshu", draft, "Obsidian"), true);
  assert.equal(isQualityChineseDraft("xiaohongshu", { ...draft, body: draft.body.replace("📝", "") }, "Obsidian"), false);
  assert.equal(isQualityChineseDraft("wechat", { ...draft, body: draft.body.replace("📝", "") }, "Obsidian"), true);
  assert.equal(isQualityChineseDraft("wechat", { ...draft, body: draft.body.repeat(3) }, "Obsidian"), false);
  assert.equal(isQualityChineseDraft("wechat", { ...draft, body: draft.body + " 浏览器基于的" }, "Obsidian"), false);
  assert.equal(isQualityChineseDraft("wechat", draft, "Figma"), false);
});

test("Xiaohongshu divides a plain paragraph at a sentence boundary without rewriting facts", () => {
  assert.equal(formatChineseBody("xiaohongshu", "用 Obsidian 写笔记。内容保存在本地。", "整理笔记 📝"), "用 Obsidian 写笔记。\n\n内容保存在本地。");
  assert.equal(formatChineseBody("wechat", "用 Obsidian 写笔记。内容保存在本地。"), "用 Obsidian 写笔记。内容保存在本地。");
  assert.equal(formatChineseBody("wechat", "浏览器基于的设计工具"), "可在浏览器中使用的设计工具");
});

test("Xiaohongshu adds a neutral emoji when the model omits one", () => {
  assert.equal(formatChineseBody("xiaohongshu", "用 Obsidian 写笔记。内容保存在本地。"), "用 Obsidian 写笔记。\n\n内容保存在本地。 📝");
});
