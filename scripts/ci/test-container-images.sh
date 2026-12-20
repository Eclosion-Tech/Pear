#!/usr/bin/env bash
# Test the packaged services without publishing ports or using workspace data.
set -euo pipefail
cd "$(dirname "$0")/../.."

network=none
case "${1:-}" in
  --embeddings) network=bridge ;; # downloads the public MiniLM model on first use
  "") ;;
  *) echo "Usage: $0 [--embeddings]" >&2; exit 2 ;;
esac

tmp=$(mktemp -d)
web=
mcp=
cleanup() {
  local status=$?
  for id in "$web" "$mcp"; do
    [[ -n "$id" ]] || continue
    if (( status != 0 )); then docker logs --tail 30 "$id" >&2 || true; fi
    docker rm -f "$id" >/dev/null 2>&1 || true
  done
  rm -f "$tmp/web" "$tmp/worker"
  rmdir "$tmp"
}
trap cleanup EXIT

for service in web worker; do
  docker build --iidfile "$tmp/$service" -f "$service/Dockerfile" .
done
web=$(docker run -d --network "$network" "$(cat "$tmp/web")")
mcp=$(docker run -d --network none "$(cat "$tmp/worker")" node --import tsx/esm src/mcp/http.ts)

for id in "$web" "$mcp"; do
  if [[ "$id" == "$web" ]]; then
    url=http://127.0.0.1:3001/workspace
  else
    url=http://127.0.0.1:3888/healthz
  fi
  docker exec -i "$id" node --input-type=module - "$url" "${1:-}" <<'JS'
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

assert.equal(process.env.NEXT_TELEMETRY_DISABLED, "1");
assert.notEqual(process.getuid(), 0);
const url = new URL(process.argv[2]);
let response;
for (let i = 0; i < 60 && !response; i++) {
  response = await fetch(url, { signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!response) await sleep(500);
}
assert.equal(response?.status, 200, url.href);
console.log("OK", url.pathname);
if (url.pathname === "/workspace" && process.argv[3] === "--embeddings") {
  const result = await fetch(new URL("/api/embed", url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "A pear grows on a tree." }),
    signal: AbortSignal.timeout(180000),
  });
  const { embedding, error } = await result.json();
  assert.equal(result.status, 200, error);
  assert.equal(embedding.length, 384);
  assert.ok(embedding.every(Number.isFinite));
  assert.ok(Math.abs(Math.hypot(...embedding) - 1) < 1e-4);
  console.log("OK /api/embed returned a normalized 384-dimensional vector");
}
JS
done
