import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pendingPage, recentActivity } from "../worker/queue-list.ts";

const migration = readFileSync(new URL("../migrations/0001_initial.sql", import.meta.url), "utf8");
const adminMigration = readFileSync(new URL("../migrations/0002_provision_admin.sql", import.meta.url), "utf8");
const agentMigration = readFileSync(new URL("../migrations/0005_agent_api_keys.sql", import.meta.url), "utf8");
function setup(credits = 2) {
  const db = new DatabaseSync(":memory:");
  db.exec(migration);
  db.prepare("INSERT INTO users (id, email, password, credits) VALUES ('user', 'user@example.com', 'hash', ?)").run(credits);
  const ledger = db.prepare("INSERT INTO usage (id, user_id, kind, month, quota, credit_delta) VALUES (?, 'user', ?, ?, ?, ?)");
  const credit = () => db.prepare("SELECT credits FROM users WHERE id = 'user'").get().credits;
  return { db, ledger, credit };
}

test("agent key hashes are unique and deleted with their account", () => {
  const { db } = setup();
  db.exec(agentMigration);
  const insert = db.prepare("INSERT INTO agent_api_keys (id, user_id, token_hash, name, suffix) VALUES (?, ?, ?, 'Agent', '1234')");
  insert.run("key-a", "user", "hash-a");
  assert.throws(() => insert.run("duplicate", "user", "hash-a"), /UNIQUE constraint/);
  assert.throws(() => insert.run("orphan", "missing", "hash-b"), /FOREIGN KEY constraint/);
  db.exec("DELETE FROM users WHERE id = 'user'");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agent_api_keys").get().n, 0);
  db.close();
});

test("beta defaults to 50 signup credits and a grant updates the balance", () => {
  const { db, ledger, credit } = setup(0);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'beta_credits'").get().value, 50);
  ledger.run("grant", "grant", "2025-12", null, 50);
  assert.equal(credit(), 50);
  db.close();
});

test("existing and new accounts start without a provisioned administrator role", () => {
  const { db } = setup();
  db.exec(adminMigration);
  db.exec("INSERT INTO users (id, email, password, credits) VALUES ('new', 'new@example.com', 'hash', 0)");
  assert.deepEqual(db.prepare("SELECT admin_provisioned FROM users").all().map((row) => row.admin_provisioned), [0, 0]);
  db.close();
});

test("the workspace tutorial is opt-in for existing accounts and unseen for new accounts", () => {
  const { db } = setup();
  db.exec(readFileSync(new URL("../migrations/0011_workspace_tutorial.sql", import.meta.url), "utf8"));
  db.exec("INSERT INTO users (id, email, password, credits) VALUES ('new', 'new@example.com', 'hash', 0)");
  const seen = (id) => db.prepare("SELECT tutorial_seen FROM users WHERE id = ?").get(id).tutorial_seen;
  assert.equal(seen("user"), 1);
  assert.equal(seen("new"), 0);
  assert.throws(() => db.exec("UPDATE users SET tutorial_seen = 2 WHERE id = 'new'"), /CHECK constraint/);
  db.close();
});

test("campaigns and publishes share credits but not monthly quotas", () => {
  const { db, ledger, credit } = setup();
  ledger.run("generate", "generation", "2025-12", 1, -1);
  assert.throws(() => ledger.run("again", "generation", "2025-12", 1, -1), /quota_exhausted/);
  ledger.run("publish", "publishing", "2025-12", 1, -1);
  assert.equal(credit(), 0);
  assert.throws(() => ledger.run("publish-new-month", "publishing", "2026-01", 1, -1), /credits_exhausted/);
  assert.throws(() => ledger.run("subtract", "adjustment", "2026-01", null, -1), /credits_exhausted/);
  ledger.run("paid", "generation", "2026-01", 1, 0);
  assert.equal(credit(), 0);
  db.close();
});

test("discarded generations refund the credit and free monthly quota", () => {
  const { db, ledger, credit } = setup(1);
  ledger.run("failed", "generation", "2025-12", 1, -1);
  db.prepare("DELETE FROM usage WHERE id = 'failed'").run();
  assert.equal(credit(), 1);
  ledger.run("retry", "generation", "2025-12", 1, -1);
  assert.equal(credit(), 0);
  db.close();
});

test("a campaign persistence failure rolls back its generation charge", () => {
  const { db, ledger, credit } = setup(1);
  db.exec("BEGIN");
  ledger.run("failed", "generation", "2025-12", 1, -1);
  assert.throws(() => db.exec("INSERT INTO campaigns (id, user_id, title, url, description) VALUES ('failed', 'missing-user', 'Title', 'https://example.com', '')"), /FOREIGN KEY/);
  db.exec("ROLLBACK");
  assert.equal(credit(), 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM usage").get().count, 0);
  db.close();
});

test("earliest queued posts are visible and later pending jobs remain pageable", () => {
  const { db } = setup();
  db.exec(readFileSync(new URL("../migrations/0005_traction.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0012_evergreen_reposts.sql", import.meta.url), "utf8"));
  db.exec("INSERT INTO campaigns (id,user_id,title,url,description) VALUES ('campaign','user','Product','https://example.com',''); INSERT INTO posts VALUES ('post','campaign','x','Hook','Body','[]','code'); DROP INDEX queue_pending_post;");
  const insert = db.prepare("INSERT INTO queue (id,user_id,post_id,account_id,scheduled_at,status) VALUES (?,'user','post','account',?,?)");
  for (let i = 1; i <= 105; i++) insert.run(String(i).padStart(3, "0"), i, "queued");
  insert.run("published", 150, "published");
  const first = db.prepare(pendingPage).all("user", 0, "");
  assert.equal(first[0].id, "001");
  assert.equal(first.length, 101);
  assert.equal(db.prepare(pendingPage).all("user", 100, "100").length, 5);
  assert.equal(db.prepare(recentActivity).get("user").id, "published");
  db.close();
});

test("resyncing a provider comment preserves the support ticket and its triage", () => {
  const { db } = setup();
  db.exec(readFileSync(new URL("../migrations/0005_traction.sql", import.meta.url), "utf8"));
  db.exec(`INSERT INTO campaigns (id,user_id,title,url,description) VALUES ('campaign','user','Product','https://example.com','');
    INSERT INTO posts VALUES ('post','campaign','x','Hook','Body','[]','code');
    INSERT INTO publications (id, post_id, variant) VALUES ('p', 'post', 'A');
    INSERT INTO engagement_comments (publication_id,id,author,body,source) VALUES ('p','comment','Pat','Hello','api');`);
  db.exec(readFileSync(new URL("../migrations/0013_support_desk.sql", import.meta.url), "utf8"));
  db.exec(`UPDATE support_tickets SET status = 'escalated', draft = 'A reply';
    DELETE FROM engagement_comments WHERE publication_id = 'p';
    INSERT OR REPLACE INTO engagement_comments (publication_id,id,author,body,source) VALUES ('p','comment','Pat','Hello','api');`);
  assert.deepEqual(db.prepare("SELECT status, draft FROM support_tickets").all().map((row) => ({ ...row })), [{ status: "escalated", draft: "A reply" }]);
  db.exec(`INSERT OR REPLACE INTO engagement_comments (publication_id,id,author,body,source)
    VALUES ('p','comment','Pat','Actually this is an invoice question','api');`);
  assert.deepEqual(db.prepare("SELECT status, draft, message FROM support_tickets").all().map((row) => ({ ...row })),
    [{ status: "escalated", draft: null, message: "Actually this is an invoice question" }]);
  db.close();
});

test("workspace X replies remain in engagement but do not create support tickets", () => {
  const { db } = setup();
  db.exec(readFileSync(new URL("../migrations/0005_traction.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0013_support_desk.sql", import.meta.url), "utf8"));
  db.exec(`INSERT INTO campaigns (id,user_id,title,url,description) VALUES ('campaign','user','Product','https://example.com','');
    INSERT INTO posts VALUES ('post','campaign','x','Hook','Body','[]','code');
    INSERT INTO publications (id, post_id, variant, oauth_account) VALUES ('p', 'post', 'A', '456');
    INSERT INTO connections VALUES ('user','x','789','token',0);
    INSERT INTO engagement_comments (publication_id,id,author,body,source,author_id) VALUES
      ('p','reply','Same name','Thanks for reaching out','api','456'),
      ('p','reply2','Same name','Another reply','api','789'),
      ('p','customer','Same name','Please help','api','123');`);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM engagement_comments").get().n, 3);
  assert.deepEqual(db.prepare("SELECT message FROM support_tickets").all().map((row) => row.message), ["Please help"]);
  db.close();
});
