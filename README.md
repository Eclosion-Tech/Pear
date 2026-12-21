# Pear

**A self-hosted, relational-first workspace where AI agents are first-class users — built on SpacetimeDB.**

[pear.pro](https://pear.pro) · [Roadmap](./ROADMAP.md) · [MCP server](./docs/MCP_SERVER.md) · [API endpoints](./docs/API_ENDPOINTS.md) · AGPL-3.0

> Primary repository: [codeberg.org/Eclosion-Tech/pear](https://codeberg.org/Eclosion-Tech/pear). The GitHub repository is a mirror.

Pages and database rows are the same entity — a page viewed in a grid is a row, a row opened fully is a page. Real-time data syncs over SpacetimeDB subscriptions; documents are typed component trees with Yjs-backed rich text, synced live through the database.

Most "AI workspace" tools are either closed SaaS with AI bolted on, or open-source apps that treat AI as an external API call. Pear treats agents as native participants in the data model: AI users hold identities, permissions, persistent memory, and audited tool access alongside human users — a workspace your agents live in, on infrastructure you own.

![A Pear database built by an AI user — Kira adds the schema via tool calls in the chat panel while the populated grid renders live](./docs/assets/pear-workspace.png)

---

## Philosophy

- **Pages are database entries.** No distinction between a "page" and a "row". Same entity, different lens.
- **Relations are first-class.** Linking two databases is a core primitive, not a power-user feature.
- **Agents are users.** AI users get identities, permissions, memory, and audit trails in the same tables as humans — not a chat sidebar.
- **Self-hostable by default.** Your data lives where you put it. No vendor lock-in.
- **The client is sovereign.** A workspace is just a server you connect to. No central registry, no platform that can enumerate or revoke your access.

---

## Stack

| Layer | Technology |
|---|---|
| Backend / sync | [SpacetimeDB](https://spacetimedb.com) (Rust module) |
| Frontend | Next.js · React 19 · Tailwind CSS 3 |
| Editor | Component-tree editor (`packages/pulp`) — typed `ComponentNode` rows in SpacetimeDB, per-block Yjs rich text via ProseMirror. [BlockNote](https://blocknotejs.org) retained as a legacy read path for unmigrated pages. |
| Worker | Node (optional) — AI conversations, Orcha task execution, tool runtime |
| Auth | Native SpacetimeDB email/password (default) · Any OIDC provider (optional) |
| Attachments | S3-compatible storage (Garage in Docker Compose by default) |
| Containerisation | Docker Compose |

---

## Features

### AI users, agents & extensions

- **AI users** — Configurable model providers; **conversations** attached to pages or anchored to individual blocks (@mention a block to start a thread), persisted in SpacetimeDB.
- **Agent edit review** — AI edits are bracketed with before/after snapshots; review and accept/reject them per page.
- **Orcha** — Job/task coordination tables and reducers embedded in the same module (or point workers at an external Orcha DB). Page-scoped jobs from the in-app panel.
- **Extensions** — Install MCP servers and config bundles; permissioned tool execution with audit logging. Built-in workspace tools extension seeded for new databases.
- **MCP server** — Let external AI models (Claude Code, Claude Desktop, Cursor, …) use Pear as a persistent memory store and notes backend over stdio or HTTP. Each client acts as a Pear AI user with its own private memory subtree. See [`docs/MCP_SERVER.md`](./docs/MCP_SERVER.md).

All AI features are optional — Pear runs fully without the worker or any model provider configured.

### Workspace & navigation

- **Sidebar** — Drag to reorder pages, collapse/expand subtrees, soft delete & restore from trash.
- **Quick switcher** — `⌘K` / `Ctrl+K` fuzzy search by title, plus **semantic search** over page embeddings when the query is long enough.
- **Breadcrumbs** — Hierarchy in the header (workspace → parent → current).
- **Page icons** — Emoji per page in the sidebar and headers.

### Documents

- **Component-tree editor** — every block is a typed `ComponentNode` row in SpacetimeDB. Slash commands, drag handles, multi-block selection, turn-into, undo/redo.
- **Rich text** — per-block Yjs documents (ProseMirror), merged through the server; inline **page links** (live title sync).
- **Blocks** — Headings, images and audio (uploads to blob storage), code, markdown, forms (inputs, buttons, selects), embedded AI conversations.
- **Audio** — Record or upload; inline playback; transcript via Web Speech API where the browser supports it.
- **History** — Snapshot timeline, preview, one-click restore; snapshots capture the full component tree.
- **Legacy pages** — pages created before the component tree still render via BlockNote and migrate in place.

### Databases

- **Grid, list & board views** — Column resize persisted per view; **frozen first column**; filters and multi-column sorts; board view grouped by a Select property.
- **Property types** — Text, Number, Date, Select (conditional options, per-option colors), Multi-select, Checkbox, URL, Relation, Person, Formula (client-evaluated expressions), Rollup, and AI columns (model-computed values).
- **Editing** — Inline cells, fill handle, keyboard navigation (arrows, Tab, Enter), multi-row selection with bulk delete.
- **Rows** — Open any row as a full page (routable URL) with properties panel.

### Files

- **Attachments** — Presigned upload/download via the web app; metadata in SpacetimeDB (`Attachment` table).

### Import & API

- **Headless export** — Save a portable JSON snapshot with optional Markdown pages and attachment files. See [Export a workspace](./docs/EXPORT.md) for the command and a private Git history workflow.

- **IMAP mail monitoring** — Connect a TLS mailbox in workspace settings; import Inbox and Sent into a private mail page with optional AI priority and commitment suggestions. Requires worker key setup; see [`docs/MAIL_MONITOR.md`](./docs/MAIL_MONITOR.md).

- **Custom API endpoints** — Expose any database as a versioned REST API (`/api/e/{slug}`) with field-level mappings, per-property type coercion, optional API-key auth, and an auto-generated OpenAPI 3.1 spec. See [`docs/API_ENDPOINTS.md`](./docs/API_ENDPOINTS.md).
- **Notion import** — The `import_notion` reducer rebuilds a Notion workspace (pages, databases, properties, content) into an empty workspace; the bundled settings panel drives it through an external OAuth + transform service.

For a finer-grained shipped vs planned list, see [`ROADMAP.md`](./ROADMAP.md).

---

## Project structure

```
Pear/
├── server/
│   ├── spacetimedb/
│   │   └── src/             # Tables, reducers, types (lib.rs + modules; source of truth for API surface)
│   ├── docker/
│   │   └── entrypoint.sh    # Starts SpacetimeDB, publishes WASM module
│   └── spacetime.json       # Module path, TS bindings output dir
├── web/                     # Next.js app (UI, API routes, embeddings, uploads)
├── worker/                  # Optional Node worker (AI / Orcha / tools)
├── crates/
│   └── pear-bridge/         # Local-shell execution daemon (device pairing, allowlisted tool_bash)
├── packages/
│   └── pulp/                # Storage-agnostic component-tree editor library
├── extensions/              # Example / built-in extension manifests
├── docs/                    # Public feature docs (e.g. API endpoints)
├── docker-compose.yml
└── pnpm-workspace.yaml
```

---

**Standalone OSS:** this repository is self-contained. Install dependencies with `pnpm` from the repo root (see [below](#development-without-docker)). It does not rely on the Pear Cloud app’s `node_modules` or any package from a parent monorepo.

---

## Getting started

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and Docker Compose
- [Rust](https://rustup.rs/) with the `wasm32-unknown-unknown` target to build the database module

### 1. Build the module and start the stack

From the repository root, build the module before the first start and after module changes. Compose mounts the resulting `server.wasm` into SpacetimeDB. The [entrypoint](./server/docker/entrypoint.sh) publishes it after the server starts.

```bash
rustup target add wasm32-unknown-unknown
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path server/spacetimedb/Cargo.toml && \
  docker compose up -d --build
```

Use an isolated development machine. The default Compose file publishes the database and storage ports on all interfaces and includes development credentials. Keep those ports off public networks.

| Service | URL |
|---|---|
| SpacetimeDB | `http://localhost:3000` |
| Web client | `http://localhost:3001` |

Compose also brings up **Garage** (or your configured S3-compatible backend) for attachment uploads — see `docker-compose.yml` and `.env.example` for variables.

The web and worker images build from the repository root using the checked-in bindings and vendored packages. Both images disable Next.js telemetry. Semantic search downloads the MiniLM model from Hugging Face on the first embedding request in a new web container.

To check the images without starting the database, run `bash scripts/ci/test-container-images.sh`. Add `--embeddings` to download the model and verify a real embedding.

### 2. Create an account

Open `http://localhost:3001` and register with any email and password. Authentication is handled natively by the SpacetimeDB module — no external auth service required.

### 3. Optional: AI worker

If you use AI users, conversations, or Orcha task execution, run the worker from the repo root:

```bash
pnpm worker
```

Copy and adjust variables from [`.env.example`](./.env.example) (and `web/.env.local` as needed).

---

## Development (without Docker)

### Prerequisites

- [Rust](https://rustup.rs/) with the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`)
- [SpacetimeDB CLI](https://spacetimedb.com/install)
- [pnpm](https://pnpm.io/installation)

### Backend

```bash
# Start a local SpacetimeDB instance
spacetime start

# Build the module and publish
cd server/spacetimedb
cargo build --release --target wasm32-unknown-unknown
cd ..
spacetime publish -s local pear-dev
spacetime call -s local --yes pear-dev run_pending_migrations
```

### Frontend

From the **repository root** (pnpm workspace — installs `web/`, `worker/`, `packages/pulp`, etc.):

```bash
pnpm install
pnpm --filter @pear/web dev   # or: cd web && pnpm dev  →  http://localhost:3001
```

Do not symlink another project’s `node_modules` into `web/`; the lockfile in this repo is the source of truth.

Set the SpacetimeDB URI in `web/.env.local` if it differs from the default:

```env
NEXT_PUBLIC_SPACETIMEDB_URI=ws://localhost:3000
NEXT_PUBLIC_SPACETIMEDB_DB_NAME=pear-dev
```

### Regenerate TypeScript bindings

Run this after any change to the module source under `server/spacetimedb/src/`:

```bash
cd server
spacetime generate
```

Output is written to `web/src/module_bindings/` (tracked in git).

---

## Authentication

### Default — native SpacetimeDB auth

Register and log in via the built-in email/password flow. No additional services required.

### Optional — OIDC

The web client enables OIDC when a client ID is present at build time. Leave the ID empty for native login. For a source checkout set both values in `web/.env.local` and restart the development server.

```env
NEXT_PUBLIC_SPACETIMEAUTH_AUTHORITY=https://your-provider.example.com
NEXT_PUBLIC_SPACETIMEAUTH_CLIENT_ID=pear
```

Compose maps `SPACETIMEAUTH_AUTHORITY` and `SPACETIMEAUTH_CLIENT_ID` from the root `.env` to those build arguments. Rebuild the web image after changing them. Register the web origin plus `/callback` as the redirect URI.

The module also requires an explicit trust policy. After publishing, use the **database publisher's** CLI identity to configure the exact HTTPS issuer and accepted audience. For the default source installation with the example client ID, run the following command.

```sh
spacetime call -s local --yes pear-dev set_oidc_trust_policy https://your-provider.example.com pear
```

The Compose entrypoint does not configure this policy. If Compose published the module, run the command in the container that holds the publisher identity. Substitute the configured database name, issuer and audience.

```sh
docker compose exec spacetimedb spacetime call --server http://localhost:3000 --yes pear-dev set_oidc_trust_policy https://your-provider.example.com pear
```

A fresh browser may encounter the [sign-in gate issue](https://codeberg.org/Eclosion-Tech/pear/issues/88).

#### IdP requirements

For the Pear module to populate the workspace `User` row and auto-promote the first authenticated user to admin, the **ID token** (not the `userinfo` endpoint) must contain at minimum one of `email`, `name`, or `preferred_username`. SpacetimeDB validates the JWT against your provider's JWKS and the `client_connected` reducer reads the profile claims directly off the JWT payload — there is no userinfo round-trip from the module.

Both placements are valid per OIDC Core §5, but many IdPs default to the minimal-ID-token configuration (claims live in `userinfo` only). If your IdP does this, configure it to also emit the claims in the ID token when the corresponding scopes are granted:

| Scope | ID-token claims |
|------|-----------------|
| `email` | `email`, `email_verified` |
| `profile` | `name`, `preferred_username` (others optional: `given_name`, `family_name`, `picture`, `updated_at`) |

Provider-specific notes:

- **Keycloak** — Client → *Client scopes* → `email`/`profile` → *Mappers* → ensure each mapper has *"Add to ID token"* enabled.
- **Authentik** — Provider → *Property mappings* → make sure `email` and `profile` scope mappings have `userinfo: true` **and** `id_token: true`.
- **Auth0** — Action triggered on Post-Login: `api.idToken.setCustomClaim('email', event.user.email)` (built-in claims are normally already in the ID token by default for `openid email profile` scopes).
- **Cognito** — User pool → App integration → App client → ensure `email` and `name` are checked under *"Allowed read attributes"* and the corresponding scopes are requested.

#### Inspecting ID token claims

To inspect the profile claims locally, read the JWT payload from an `ID_TOKEN` environment variable. Keep the token private.

```bash
node -e 'console.log(JSON.parse(Buffer.from(process.env.ID_TOKEN.split(".")[1], "base64url")))'
```

The payload should include `email`, `name`, and/or `preferred_username` alongside the standard `iss`/`sub`/`aud`/`iat`/`exp`. If only the standard claims are present, the User row will land `is_authenticated=false` and the **Members** section in workspace settings will appear empty — that's the smoke test.

#### Custom auth bridges

If you're wiring a non-standard auth provider (or building Pear into another product), pass the JWT to SpacetimeDB at connect time:

```ts
import { DbConnection } from "./module_bindings";

const conn = DbConnection.builder()
  .withUri(wsUri)
  .withDatabaseName(dbName)
  .withToken(idToken)  // your IdP's ID token (RS256 JWT, validated by your IdP's JWKS)
  .onConnect((c, identity) => { /* ... */ })
  .build();
```

The identity SpacetimeDB derives is `SHA-256(iss ‖ sub)`, so the same user from the same IdP always maps to the same `Identity` across browsers/devices. The first authenticated user on a fresh database is auto-promoted to admin; subsequent admin changes go through `set_user_admin` and are gated on the caller already being admin.

---

## Backend API surface

The SpacetimeDB module is large and evolving. Rather than duplicating every reducer here:

- **Source of truth:** `server/spacetimedb/src/` — all `#[reducer]` functions and `#[table]` definitions (entry point `lib.rs`, grouped into modules).
- **High-level groups:** authentication (`register`, `login`, …), pages & Yjs (`save_yjs_state`, `update_page_content`, …), **component tree** (`insert_component`, `update_component_props`, `move_component`, …), snapshots, attachments, embeddings (`set_page_embedding`), database schema & property values & views, **AI users & conversations** (`create_ai_user`, `send_message`, `record_compaction`, …), **Orcha** (`create_job`, `claim_task`, `submit_result`, …), **extensions** (`publish_extension`, `install_extension`, permission/audit reducers, …), **HTTP API endpoints** (endpoint CRUD reducers), and **import** (`import_notion`, …).

Client call sites use the generated bindings under `web/src/module_bindings/`.

---

## License

[AGPL-3.0](LICENSE)
