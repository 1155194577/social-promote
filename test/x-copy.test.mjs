import assert from "node:assert/strict";
import test from "node:test";
import twitterText from "twitter-text";
import { fitXCopy } from "../worker/x-copy.ts";

test("X drafts fit the weighted limit without cutting their hashtags or tracked URL", () => {
  const tail = "#产品发布 #新功能\n\nhttps://example.com/r/abcdefghijk1";
  const format = (body) => [body, tail].filter(Boolean).join("\n\n");
  const body = "新品发布".repeat(50);
  assert.equal(twitterText.parseTweet(format(body)).valid, false);
  const copy = format(fitXCopy(body, format));
  assert.equal(twitterText.parseTweet(copy).valid, true);
  assert.ok(copy.endsWith(tail));
  assert.ok(copy.includes("…"));
  assert.equal(fitXCopy("Short post", format), "Short post");
});
