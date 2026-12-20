import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildServerSnapshotV2 } from "./snapshot.js";
import { snapshotConnection, verifyDatabaseOwner, writeSnapshot } from "./snapshot-export.js";

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      markdown: { type: "boolean" },
      attachments: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const usage = "pnpm snapshot --out NEW_DIRECTORY [--markdown] [--attachments]";
  if (values.help) {
    console.log(usage);
    console.log("Set SPACETIMEDB_URI, SPACETIMEDB_DB_NAME and PEAR_ADMIN_TOKEN (database owner).");
    console.log("Use --attachments only with a dedicated standalone S3 bucket. See docs/EXPORT.md.");
    return;
  }
  if (!values.out) throw new Error(usage);
  const output = resolve(process.env.INIT_CWD || process.cwd(), values.out);
  const connection = snapshotConnection(process.env);
  await verifyDatabaseOwner(connection);
  const { snapshot } = await buildServerSnapshotV2(connection);
  await writeSnapshot(snapshot, output, values);
  const count = snapshot.blobManifest.storageKeys.length;
  console.log(`Saved ${snapshot.format} to ${output}. ${count} storage keys, ${values.attachments ? "files included" : "references only"}.`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown export failure";
  const token = process.env.PEAR_ADMIN_TOKEN?.trim();
  console.error("Snapshot failed.", token ? message.replaceAll(token, "[redacted]") : message);
  process.exitCode = 1;
});
