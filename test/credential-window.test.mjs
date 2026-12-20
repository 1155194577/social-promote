import assert from "node:assert/strict";
import test from "node:test";
import { needsRefresh } from "../worker/credential-window.ts";

test("a future post needs credentials valid through the queue and publishing window", () => {
  assert.equal(needsRefresh(500, 600, 100), true);
  assert.equal(needsRefresh(680, 600, 100), true);
  assert.equal(needsRefresh(701, 600, 100), false);
  assert.equal(needsRefresh(150, 100, 100), false);
});
