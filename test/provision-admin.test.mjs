import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("admin provisioning passes the production config to Wrangler", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "social-promote-admin-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const bin = join(cwd, "node_modules", "wrangler", "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "wrangler.js"), `
    const assert = require("node:assert/strict");
    assert.deepEqual(process.argv.slice(2, 9), [
      "d1", "execute", "DB", "--remote", "--config", "wrangler.production.jsonc", "--json"
    ]);
    console.log('[{"success":true}]');
  `);
  const script = fileURLToPath(new URL("../scripts/provision-admin.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "--remote"], {
    cwd,
    env: { ADMIN_EMAIL: "admin@example.com", ADMIN_PASSWORD: "test-only-password", WRANGLER_CONFIG: "wrangler.production.jsonc" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
});
