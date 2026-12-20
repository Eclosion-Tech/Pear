# The worker and MCP hosts run the same TypeScript sources as local development.
FROM node:22.23.0-bookworm-slim@sha256:d9f850096136edbc402debdd8729579a288aac64574ada0ff4db26b6ae58b0b2
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g "$(node -p 'require("./package.json").packageManager')"
COPY vendor/trellis/ vendor/trellis/
COPY packages/pulp/package.json packages/pulp/
COPY packages/trellis-ui/package.json packages/trellis-ui/
COPY worker/package.json worker/
RUN pnpm install --frozen-lockfile --filter @pear/worker...

COPY packages/trellis-ui/ packages/trellis-ui/
RUN pnpm --filter @pear/trellis-ui build
COPY packages/pulp/src/ packages/pulp/src/
COPY packages/sentinel/ packages/sentinel/
COPY packages/snapshot-core/ packages/snapshot-core/
COPY server/spacetimedb/snapshot_tables_v2.json server/spacetimedb/
COPY worker/src/ worker/src/
COPY worker/tsconfig.json worker/
# Shared web modules resolve bare imports relative to their own source tree.
COPY web/src/lib/mcp/ web/src/lib/mcp/
COPY web/src/lib/scribe/ web/src/lib/scribe/
COPY web/src/lib/mcp-oauth/ web/src/lib/mcp-oauth/
COPY web/src/lib/api-endpoint/ web/src/lib/api-endpoint/
RUN ln -s /app/worker/node_modules /app/web/node_modules

WORKDIR /app/worker
USER node
RUN node --import tsx/esm --input-type=module -e "import './src/database-worker.ts'; import '../web/src/lib/mcp/index.ts'"
CMD ["node", "--import", "tsx/esm", "src/index.ts"]
