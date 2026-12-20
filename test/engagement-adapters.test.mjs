import assert from "node:assert/strict";
import test from "node:test";
import { fetchEngagement } from "../worker/engagement-adapters.ts";

test("X conversation results omit the tracked post but retain replies", async () => {
  const result = await fetchEngagement("x", "123", "fixture", async (url) =>
    Response.json(url.includes("/search/") ? {
      data: [
        { id: "123", text: "Original post" },
        { id: "456", text: "Reply", author_id: "789", referenced_tweets: [{ type: "replied_to", id: "123" }] },
      ],
      includes: { users: [{ id: "789", username: "customer" }] },
    } : { data: { id: "123", public_metrics: { reply_count: 1 } } }));
  assert.deepEqual(result.comments.map(({ id, parentId }) => ({ id, parentId })), [{ id: "456", parentId: null }]);
  assert.equal(result.comments[0].authorId, "789");
  assert.equal(result.comments[0].author, "customer");
});

test("LinkedIn counts replies when an aggregate comment total is available", async () => {
  for (const [summary, expected] of [[{ totalFirstLevelComments: 3, aggregatedTotalComments: 8 }, 8], [{ totalFirstLevelComments: 3 }, 3]]) {
    const result = await fetchEngagement("linkedin", "urn:li:share:123", "fixture", async (url) =>
      Response.json(url.includes("/comments?") ? { elements: [] } : { commentsSummary: summary }));
    assert.equal(result.counts.comments, expected);
  }
});
