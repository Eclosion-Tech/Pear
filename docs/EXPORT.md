# Export a self-hosted Pear workspace

Run `pnpm snapshot` from a source checkout with Node 22 and the locked dependencies installed. The command reads an existing database. The worker service and browser can stay closed.

## Take a snapshot

Set `PEAR_ADMIN_TOKEN` in the process environment using your secret manager. Use the SpacetimeDB **database owner's** token. An ordinary workspace admin can have a limited view of the tables. The command checks the caller against the database owner before exporting.

```sh
# Run from the repository root.
pnpm install --frozen-lockfile
export SPACETIMEDB_URI=ws://127.0.0.1:3000
export SPACETIMEDB_DB_NAME=pear-dev
umask 077
mkdir -p "$HOME/pear-exports"
out="$HOME/pear-exports/$(date -u +%Y%m%dT%H%M%SZ)"
pnpm snapshot --out "$out" --markdown
```

Use the database server's WebSocket origin. Remote connections require `wss://`. The command derives the HTTP origin from it. Choose a new output directory under an existing parent for each run. A successful export appears as a single directory. Errors return a nonzero exit code. An interrupted process may leave a sibling `.partial-*` directory.

- **`snapshot.json`** contains the portable `pear-snapshot-v2` data accepted by Pear's importer. For JSON alone, omit `--markdown`. The worker checks the live schema against the [table policy](../server/spacetimedb/snapshot_tables_v2.json) and compares row counts with SQL. Pause writes during exports when consistency matters. The reads span multiple requests.
- **`markdown/`** contains an index and one file per reachable page, named by decimal page ID. A rename edits the existing file. Child pages link to their parent. The exporter skips hidden, AI memory and trashed subtrees. Other restricted pages may appear because this is an owner export.
- **`--attachments`** additionally copies the objects in `blobManifest.storageKeys` to numbered files in `attachments/`. The mapping from storage key to local path is in `attachments.json`. Without this flag the JSON contains references only.

Keep the entire export private. The JSON can contain hidden pages, conversations and workspace data from multiple people. It excludes private tables such as password records and the credentials listed in the table policy. Keep separate backups of the database, publisher configuration and object store.

### Include attachment bytes

For a standalone bucket dedicated to this workspace, supply `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` and `S3_REGION` in the command environment. Use read-only credentials scoped to that bucket. Storage keys come from workspace content. Never point this command at shared tenant storage.

```sh
pnpm snapshot --out "$HOME/pear-exports/with-files" --markdown --attachments
```

The downloader accepts standalone `pages/<page>/<filename>` keys and bare UUIDs. Missing objects, unsupported keys and failed downloads abort the export. External URLs are left alone. When restoring, put the saved files back under their original object keys separately. The JSON importer only restores database rows.

## Track Markdown changes in Git

Markdown is a reading copy. It preserves headings, lists, checkboxes and tables using Pear's document renderer. Inline formatting is flattened and some blocks appear as descriptors. Use the JSON for row properties, page history and the original editor data.

For one-way history, create a **dedicated private** local Git repository once. The following example uses a bare repository so each successful export can serve as a fresh working tree.

```sh
repo="$HOME/pear-exports/markdown-history.git"
git init --bare "$repo"
```

After a successful export, set `out` to its absolute directory as above. Stage only the Markdown tree. This also stages removals for pages that disappeared since the last export.

```sh
git -C "$out/markdown" --git-dir="$repo" --work-tree="$out/markdown" add -A -- .
git --git-dir="$repo" diff --cached
```

Review the diff for sensitive content and unexpected deletions before committing. Git retains old versions even after pages are removed from Pear.

```sh
git -C "$out/markdown" --git-dir="$repo" --work-tree="$out/markdown" commit -m "Export Pear pages"
```

The snapshot command itself never runs Git or pushes files. Changes to the Markdown files do not flow back to Pear.
