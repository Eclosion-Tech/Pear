import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { richTextBlockToYjsBytes } from "@eclosion-tech/pulp/rich-text/encode";
import { encodePearValue, parsePearSnapshotJson, type PearSnapshotV2 } from "../../packages/snapshot-core/src/index.js";
import { snapshotConnection, verifyDatabaseOwner, writeSnapshot } from "./snapshot-export.js";
import { markdownPages } from "./snapshot-markdown.js";

const env = { SPACETIMEDB_URI: "ws://127.0.0.1:3000", SPACETIMEDB_DB_NAME: "pear-dev", PEAR_ADMIN_TOKEN: "fixture" };

test("the owner token is only sent to the configured origin", () => {
  assert.equal(snapshotConnection(env).httpBaseUrl, "http://127.0.0.1:3000");
  assert.equal(snapshotConnection({ ...env, SPACETIMEDB_URI: "wss://db.test/" }).httpBaseUrl, "https://db.test");
  for (const uri of ["", "ws://db.test", "wss://token@db.test", "wss://db.test/path", "wss://db.test?token=secret"]) {
    assert.throws(() => snapshotConnection({ ...env, SPACETIMEDB_URI: uri }), /SPACETIMEDB_URI/);
  }
  assert.throws(() => snapshotConnection({ ...env, SPACETIMEDB_DB_NAME: "../other" }), /DB_NAME/);
  assert.throws(() => snapshotConnection({ ...env, PEAR_ADMIN_TOKEN: "" }), /ADMIN_TOKEN/);
});

test("reject missing, non-owner or unauthenticated database identities", async t => {
  let caller = "1".padStart(64, "0");
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "http://127.0.0.1:3000/v1/database/pear-dev");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer fixture");
    return Response.json({ owner_identity: { __identity__: "0x1" } }, {
      headers: { "spacetime-identity": caller }, status: caller === "invalid" ? 401 : 200,
    });
  });
  const options = snapshotConnection(env);
  await verifyDatabaseOwner(options);
  for (caller of ["", "2".repeat(64), "invalid"]) {
    await assert.rejects(verifyDatabaseOwner(options), /owner token|HTTP 401/);
  }
});

function fixture(): PearSnapshotV2 {
  const root = 9007199254740992n;
  const tables = encodePearValue({
    page: [
      { id: 1n, title: "../notes [one]" },
      { id: root, parentId: 1n, title: "Old page" },
      { id: root + 1n, parentId: 1n, title: "Old page" },
      { id: 2n, title: "Hidden", isHidden: true },
      { id: 3n, parentId: 2n, title: "Private" },
      { id: 4n, title: "Trash", deletedAt: 1 },
      { id: 5n, parentId: 4n, title: "Trashed child" },
      { id: 6n, title: "Memory" },
      { id: 7n, parentId: 6n, title: "Memory child" },
    ],
    ai_user_memory: [{ rootPageId: 6n }],
    component_node: [
      { id: root, surfaceId: 1n, componentType: "Container" },
      { id: root + 1n, surfaceId: 1n, parentId: root, componentType: "Heading", props: '{"level":2}', order: 1 },
      { id: 42n, surfaceId: 1n, parentId: root + 1n, componentType: "ChecklistItem", props: '{"checked":true}', order: 1 },
      { id: 43n, surfaceId: 1n, parentId: root, componentType: "Heading", deletedAt: 1 },
    ],
    component_yjs_state: [
      { componentNodeId: root + 1n, data: richTextBlockToYjsBytes("Heading") },
      { componentNodeId: 42n, data: richTextBlockToYjsBytes("Done") },
      { componentNodeId: 43n, data: richTextBlockToYjsBytes("Deleted") },
    ],
    page_content: [
      { pageId: root, content: JSON.stringify([{ id: "legacy", type: "bulletListItem", content: [{ type: "text", text: "Item" }] }]) },
    ],
  }) as PearSnapshotV2["tables"];
  return {
    format: "pear-snapshot-v2", workspace: { wsUri: env.SPACETIMEDB_URI, dbName: env.SPACETIMEDB_DB_NAME },
    exportedAt: new Date().toISOString(), tables,
    counts: Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length])),
    blobManifest: { storageKeys: ["pages/1/report.pdf"] },
  };
}

test("Markdown uses stable IDs, preserves nested Yjs and legacy content and skips entire private subtrees", () => {
  const snapshot = fixture();
  const pages = new Map(markdownPages(snapshot));
  assert.deepEqual([...pages.keys()].sort(), ["1.md", "9007199254740992.md", "9007199254740993.md", "index.md"]);
  assert.equal(pages.get("1.md"), "# ../notes \\[one\\]\n\n## Heading\n\n- [x] Done\n");
  assert.equal(pages.get("9007199254740992.md"), "# Old page\n\n[Parent page](1.md)\n\n- Item\n");
  snapshot.tables.page.reverse();
  assert.deepEqual(new Map(markdownPages(snapshot)), pages);
});

test("write a private, parseable export with an optional file map, never overwrite an existing export", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pear-export-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const snapshot = fixture();
  const dest = join(dir, "export");
  await writeSnapshot(snapshot, dest, { markdown: true, attachments: true }, async (key, file) => {
    assert.equal(key, "pages/1/report.pdf");
    await writeFile(file, "fixture");
  });
  assert.equal((await stat(dest)).mode & 0o077, 0);
  assert.equal((await stat(join(dest, "snapshot.json"))).mode & 0o077, 0);
  assert.deepEqual(parsePearSnapshotJson(await readFile(join(dest, "snapshot.json"), "utf8")).snapshot, snapshot);
  assert.deepEqual(JSON.parse(await readFile(join(dest, "attachments.json"), "utf8")), [
    { key: "pages/1/report.pdf", file: "attachments/1" },
  ]);
  assert.equal(await readFile(join(dest, "attachments/1"), "utf8"), "fixture");
  await assert.rejects(writeSnapshot(snapshot, dest, {}), /already exists/);
  await writeSnapshot(snapshot, join(dir, "default"), {});
  assert.deepEqual(await readdir(join(dir, "default")), ["snapshot.json"]);
});

test("missing blobs or unsafe keys leave no partial export", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pear-export-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const snapshot = fixture();
  const run = () => writeSnapshot(snapshot, join(dir, "export"), { attachments: true }, async () => {
    throw new Error("missing object");
  });
  await assert.rejects(run(), /missing object/);
  for (const key of ["pages/../secret", "workspaces/other/file", "pages/1/%2fsecret"]) {
    snapshot.blobManifest.storageKeys = [key];
    await assert.rejects(run(), /Unsupported storage key/);
  }
  assert.deepEqual(await readdir(dir), []);
});
