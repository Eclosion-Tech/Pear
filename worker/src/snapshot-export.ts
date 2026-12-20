import { createWriteStream } from "node:fs";
import { lstat, mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import type { PearSnapshotV2 } from "../../packages/snapshot-core/src/index.js";
import { getS3Client, s3Bucket } from "./s3.js";
import type { BuildServerSnapshotV2Options } from "./snapshot.js";
import { markdownPages } from "./snapshot-markdown.js";

export function snapshotConnection(env: NodeJS.ProcessEnv): BuildServerSnapshotV2Options {
  const adminToken = env.PEAR_ADMIN_TOKEN?.trim();
  const dbName = env.SPACETIMEDB_DB_NAME?.trim();
  if (!adminToken) throw new Error("Set PEAR_ADMIN_TOKEN to the database owner's token.");
  if (!dbName || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(dbName)) {
    throw new Error("Set SPACETIMEDB_DB_NAME to a valid database name.");
  }
  const uri = env.SPACETIMEDB_URI ?? "";
  if (!URL.canParse(uri)) throw new Error("Set SPACETIMEDB_URI to the database WebSocket origin.");
  const url = new URL(uri);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      !(url.protocol === "wss:" || (url.protocol === "ws:" &&
        ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)))) {
    throw new Error("SPACETIMEDB_URI must be a wss:// origin or a loopback ws:// origin.");
  }
  return { adminToken, dbName, uri: url.origin, httpBaseUrl: url.origin.replace(/^ws/, "http") };
}

// A non-owner can get matching subscription and SQL counts for a partial view.
// Compare the server-authenticated identity with the database's actual owner.
export async function verifyDatabaseOwner({ httpBaseUrl, dbName, adminToken }: BuildServerSnapshotV2Options) {
  const response = await fetch(`${httpBaseUrl}/v1/database/${dbName}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Database identity check failed (HTTP ${response.status}).`);
  const metadata = await response.json() as { owner_identity?: { __identity__?: string } };
  const owner = metadata.owner_identity?.__identity__;
  const caller = response.headers.get("spacetime-identity");
  if (!owner || !/^0x[0-9a-f]{1,64}$/i.test(owner) || owner.slice(2).toLowerCase().padStart(64, "0") !== caller) {
    throw new Error("A database owner token is required to export the full workspace.");
  }
}

async function downloadAttachment(key: string, file: string) {
  const { Body, ContentLength } = await getS3Client().send(
    new GetObjectCommand({ Bucket: s3Bucket(), Key: key }),
  );
  if (!(Body instanceof Readable)) throw new Error("Missing response body for attachment.");
  await pipeline(Body, createWriteStream(file, { flags: "wx", mode: 0o600 }));
  if (ContentLength !== undefined && (await stat(file)).size !== ContentLength) {
    throw new Error("Incomplete attachment download.");
  }
}

export async function writeSnapshot(
  snapshot: PearSnapshotV2,
  output: string,
  options: { markdown?: boolean; attachments?: boolean },
  download = downloadAttachment,
) {
  // Keep incomplete exports out of the destination, including on S3 failures.
  if (await lstat(output).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  })) throw new Error("Output already exists. Choose a new directory.");
  const stage = await mkdtemp(output + ".partial-");
  const save = (name: string, text: string) => writeFile(join(stage, name), text, { flag: "wx", mode: 0o600 });
  try {
    await save("snapshot.json", JSON.stringify(snapshot) + "\n");
    if (options.markdown) {
      await mkdir(join(stage, "markdown"), { mode: 0o700 });
      for (const [name, text] of markdownPages(snapshot)) await save(join("markdown", name), text);
    }
    if (options.attachments) {
      await mkdir(join(stage, "attachments"), { mode: 0o700 });
      const files: { key: string; file: string }[] = [];
      for (const key of [...snapshot.blobManifest.storageKeys].sort()) {
        // Standalone storage only. Object keys are workspace content, never local paths.
        const pageKey = /^pages\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(key);
        const objectId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(key);
        if (!pageKey && !objectId) {
          throw new Error("Unsupported storage key. Attachment export requires standalone pages/ keys or bare UUIDs.");
        }
        const file = `attachments/${files.length + 1}`;
        await download(key, join(stage, file));
        files.push({ key, file });
      }
      await save("attachments.json", JSON.stringify(files, null, 2) + "\n");
    }
    await rename(stage, output);
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
}
