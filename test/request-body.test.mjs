import assert from "node:assert/strict";
import test from "node:test";
import { readRequestText } from "../worker/request-body.ts";

test("declared oversized bodies are not read", async () => {
  const request = new Request("https://example.com", { method: "POST", headers: { "Content-Length": "9" }, body: "{}" });
  assert.equal(await readRequestText(request, 8), null);
  assert.equal(request.bodyUsed, false);
});

test("undeclared and understated body sizes are bounded by streamed bytes", async () => {
  for (const headers of [{}, { "Content-Length": "1" }]) {
    let cancelled = false;
    const chunk = new TextEncoder().encode("笔记");
    const body = new ReadableStream({
      pull(controller) { controller.enqueue(chunk); },
      cancel() { cancelled = true; },
    });
    const request = new Request("https://example.com", { method: "POST", headers, body, duplex: "half" });
    assert.equal(await readRequestText(request, 5), null);
    assert.equal(cancelled, true);
  }
});

test("valid UTF-8 split across chunks is decoded without loss", async () => {
  const bytes = new TextEncoder().encode('{"note":"笔记"}');
  const body = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  assert.equal(await readRequestText(new Request("https://example.com", { method: "POST", body, duplex: "half" }), bytes.length), '{"note":"笔记"}');
});
