# Build from the repository root. Install only the web workspace and its dependencies.
FROM node:22.23.0-bookworm-slim@sha256:d9f850096136edbc402debdd8729579a288aac64574ada0ff4db26b6ae58b0b2 AS builder
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g "$(node -p 'require("./package.json").packageManager')"
COPY vendor/trellis/ vendor/trellis/
COPY packages/pulp/package.json packages/pulp/
COPY packages/snapshot-core/package.json packages/snapshot-core/
COPY packages/trellis-ui/package.json packages/trellis-ui/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile --filter @pear/web...

COPY packages/ packages/
COPY server/spacetimedb/snapshot_tables_v2.json server/spacetimedb/
# The AI user picker shares the worker's dependency-free fallback catalog.
COPY worker/src/model-catalog.ts worker/src/
# The web sources include the checked-in SpacetimeDB bindings.
COPY web/ web/
# NEXT_PUBLIC_* vars are baked into the bundle at build time.
# Override via docker compose build args if your stack differs.
ARG NEXT_PUBLIC_SPACETIMEDB_URI=ws://localhost:3000
ARG NEXT_PUBLIC_SPACETIMEDB_DB_NAME=pear-dev
ARG NEXT_PUBLIC_SPACETIMEAUTH_CLIENT_ID=""
ARG NEXT_PUBLIC_SPACETIMEAUTH_AUTHORITY=""
ARG SPACETIMEDB_PROXY_ORIGIN=""
# Optional host-delegation hooks. When set (in pear-cloud or any host that
# wraps pear), the web app routes auth/AI-user mutations through these URLs
# instead of expecting a self-hosted setup.
ARG NEXT_PUBLIC_PEAR_HOST_LOGOUT_URL=""
ARG NEXT_PUBLIC_PEAR_AI_USER_API_BASE=""

ENV NEXT_PUBLIC_SPACETIMEDB_URI=$NEXT_PUBLIC_SPACETIMEDB_URI
ENV NEXT_PUBLIC_SPACETIMEDB_DB_NAME=$NEXT_PUBLIC_SPACETIMEDB_DB_NAME
ENV NEXT_PUBLIC_SPACETIMEAUTH_CLIENT_ID=$NEXT_PUBLIC_SPACETIMEAUTH_CLIENT_ID
ENV NEXT_PUBLIC_SPACETIMEAUTH_AUTHORITY=$NEXT_PUBLIC_SPACETIMEAUTH_AUTHORITY
ENV SPACETIMEDB_PROXY_ORIGIN=$SPACETIMEDB_PROXY_ORIGIN
ENV NEXT_PUBLIC_PEAR_HOST_LOGOUT_URL=$NEXT_PUBLIC_PEAR_HOST_LOGOUT_URL
ENV NEXT_PUBLIC_PEAR_AI_USER_API_BASE=$NEXT_PUBLIC_PEAR_AI_USER_API_BASE

RUN pnpm --filter @pear/web build && test -s web/.next/standalone/web/server.js

FROM node:22.23.0-bookworm-slim@sha256:d9f850096136edbc402debdd8729579a288aac64574ada0ff4db26b6ae58b0b2 AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3001 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=builder --chown=node:node /app/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/web/.next/static ./web/.next/static
COPY --from=builder --chown=node:node /app/web/public ./web/public
USER node
WORKDIR /app/web
# Load ONNX from the actual standalone tree without downloading a model.
RUN node -e "require('/app/node_modules/.pnpm/node_modules/onnxruntime-node')"
EXPOSE 3001
CMD ["node", "server.js"]
