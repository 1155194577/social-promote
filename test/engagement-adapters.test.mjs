import assert from "node:assert/strict";
import test from "node:test";
import { fetchEngagement } from "../worker/engagement-adapters.ts";

test("X conversation results omit the tracked post but retain replies", async () => {
  const result = await fetchEngagement("x", "123", "fixture", async (url) =>
    Response.json(url.includes("/search/") ? {
      data: [
        { id: "123", text: "Original post" },
        { id: "456", text: "Reply", referenced_tweets: [{ type: "replied_to", id: "123" }] },
      ],
    } : { data: { id: "123", public_metrics: { reply_count: 1 } } }));
  assert.deepEqual(result.comments.map(({ id, parentId }) => ({ id, parentId })), [{ id: "456", parentId: null }]);
});
