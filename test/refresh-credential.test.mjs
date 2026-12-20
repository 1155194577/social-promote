import assert from "node:assert/strict";
import test from "node:test";
import { refreshCredential } from "../worker/refresh-credential.ts";

test("parallel jobs adopt the winning refresh after a lost write or rotated refresh token", async () => {
  for (const refresh of [async () => null, async () => { throw new Error("refresh token already used"); }]) {
    let reads = 0;
    const result = await refreshCredential(refresh, async () => ++reads === 2 ? "winner-access" : null, async () => {});
    assert.equal(result, "winner-access");
    assert.equal(reads, 2);
  }
});

test("a successful refresh uses its saved token without reloading", async () => {
  assert.equal(await refreshCredential(async () => "saved-access", async () => assert.fail("already saved")), "saved-access");
});
