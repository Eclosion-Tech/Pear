#!/usr/bin/env bash
# Disposable localhost-only SpacetimeDB conformance gate. No deployment keys,
# mailbox credentials, real message data, or model endpoints are used.
set -euo pipefail
cd "$(dirname "$0")/../.."

protected_mail_tmp=""
protected_mail_container=""
protected_mail_phase=prepare
cleanup_protected_mail() {
  protected_mail_status=$?
  trap - EXIT
  if [[ "$protected_mail_status" != 0 ]]; then
    printf 'FAIL protected_mail_ci phase=%s exit_code=%s\n' "$protected_mail_phase" "$protected_mail_status" >&2
    if [[ -n "$protected_mail_container" ]]; then
      protected_mail_state=$(docker inspect "$protected_mail_container" --format '{{.State.Status}}' 2>/dev/null || true)
      case "$protected_mail_state" in
        created|restarting|running|removing|paused|exited|dead) ;;
        *) protected_mail_state=unknown ;;
      esac
      protected_mail_container_exit=$(docker inspect "$protected_mail_container" --format '{{.State.ExitCode}}' 2>/dev/null || true)
      if [[ ! "$protected_mail_container_exit" =~ ^[0-9]+$ ]]; then
        protected_mail_container_exit=unknown
      fi
      docker inspect "$protected_mail_container" --format 'FAIL protected_mail_ci_oom killed={{.State.OOMKilled}}' >&2 || true
      # Never print container logs: once conformance starts they may contain
      # fixture identifiers or bearer-bearing transport diagnostics.
      printf 'FAIL protected_mail_ci_container state=%s exit_code=%s\n' "$protected_mail_state" "$protected_mail_container_exit" >&2
      # Resource metadata only; never emit server logs or private fixture rows.
      docker stats --no-stream --format 'FAIL protected_mail_ci_memory usage={{.MemUsage}}' "$protected_mail_container" 2>/dev/null >&2 || true
      docker exec "$protected_mail_container" df -Pk /tmp/protected-mail 2>/dev/null >&2 || true
    fi
  fi
  if [[ -n "$protected_mail_container" ]]; then
    if ! docker rm --force --volumes "$protected_mail_container" >/dev/null 2>&1; then
      printf 'FAIL protected_mail_ci_container_cleanup\n' >&2
      if [[ "$protected_mail_status" == 0 ]]; then protected_mail_status=1; fi
    fi
  fi
  if [[ -n "$protected_mail_tmp" ]]; then
    if ! rm -rf -- "$protected_mail_tmp"; then
      printf 'FAIL protected_mail_ci_temp_cleanup\n' >&2
      if [[ "$protected_mail_status" == 0 ]]; then protected_mail_status=1; fi
    fi
  fi
  exit "$protected_mail_status"
}
trap cleanup_protected_mail EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
protected_mail_set_phase() {
  protected_mail_phase=$1
  printf 'RUN protected_mail_ci phase=%s\n' "$protected_mail_phase"
}
protected_mail_wait_database() {
  local protected_mail_attempt
  for protected_mail_attempt in $(seq 1 60); do
    if curl --proto '=http' --max-time 2 -fsS "$protected_mail_base/v1/ping" >/dev/null 2>&1; then
      return 0
    fi
    if [[ "$(docker inspect "$protected_mail_container" --format '{{.State.Running}}' 2>/dev/null)" != true ]]; then
      break
    fi
    sleep 1
  done
  return 1
}
protected_mail_launch_database() {
  # Each owned group uses the same loopback port; only the restart group has
  # checkpoints, and its container/keys/storage survive the controlled restart.
  protected_mail_container=$(docker run --detach --label "$protected_mail_database_label" --network bridge \
    --publish "127.0.0.1:$protected_mail_requested_port:3000" \
    clockworklabs/spacetime:v2.0.3 start \
      --listen-addr 0.0.0.0:3000 --data-dir /tmp/protected-mail \
      --page_pool_max_size 268435456 --non-interactive)
  protected_mail_port=$(docker port "$protected_mail_container" 3000/tcp 2>/dev/null)
  [[ "$protected_mail_port" == "127.0.0.1:$protected_mail_requested_port" ]]
}
protected_mail_assert_database_alive() {
  # docker restart can revive an exited container. Require a healthy process
  # before the intentional restart and reject native panics across its logs.
  if [[ "$(docker inspect "$protected_mail_container" --format '{{.State.Running}}' 2>/dev/null)" != true ]] \
    || ! curl --proto '=http' --max-time 2 -fsS "$protected_mail_base/v1/ping" >/dev/null 2>&1; then
    printf 'FAIL protected_mail_ci_unexpected_database_exit\n' >&2
    return 1
  fi
  if ! docker logs "$protected_mail_container" >"$protected_mail_tmp/database-lifecycle.log" 2>&1; then
    printf 'FAIL protected_mail_ci_database_log_check\n' >&2
    return 1
  fi
  node --input-type=module - "$protected_mail_tmp/database-lifecycle.log" <<'JS'
import { readFileSync } from 'node:fs';
try {
  const log = readFileSync(process.argv[2], 'utf8');
  if (/durability actor vanished|panicked at|fatal runtime error/.test(log)) {
    process.stderr.write('FAIL protected_mail_ci_database_panic\n');
    process.exitCode = 1;
  }
  if (/(?:INFERENCE|RESULT|CONNECTOR|READ|EXECUTOR|INGESTION|DISCOVERY|SPARSE_CHECKPOINT|SPARSE_READ|SPARSE_EXECUTOR|COMPOSITION)_PRIVATE_SYNTHETIC_/.test(log)) {
    process.stderr.write('FAIL protected_mail_ci_database_private_body_log\n');
    process.exitCode = 1;
  }
} catch {
  process.stderr.write('FAIL protected_mail_ci_database_log_check\n');
  process.exitCode = 1;
}
JS
}
# Release batches of module hosts before the next group. Individual DELETEs
# race pending disconnects on 2.0.3. Check each server before discarding it.
# All ten restart checkpoints still share a single disk-backed server.
protected_mail_next_database() {
  protected_mail_set_phase "$1"
  protected_mail_assert_database_alive
  docker rm --force --volumes "$protected_mail_container" >/dev/null
  protected_mail_container=""
  protected_mail_launch_database
  protected_mail_wait_database
}

if [[ $# -gt 0 && ( $# -ne 1 || "$1" != --prepare-baselines ) ]]; then
  echo "Usage: $0 [--prepare-baselines]" >&2
  exit 2
fi
protected_mail_set_phase remove_stale_databases
# A cancelled run is killed before the trap above can remove its database,
# which then holds memory on the host. Free it before building anything. A
# live run's database is never as old as the ones removed here.
protected_mail_database_label=$(node scripts/ci/protected-mail-stale-databases.mjs --label)
node scripts/ci/protected-mail-stale-databases.mjs
protected_mail_set_phase prepare
protected_mail_tmp=$(mktemp -d)
# This wrapper owns the whole server and destroys its storage in the trap.
# Pinned 2.0.3 can race database DELETE with late disconnect transactions on
# disk-backed servers. Retain only these synthetic DBs until server removal.
export PEAR_PROTECTED_MAIL_RETAIN_UNTIL_SERVER_CLEANUP=1
# Restart phases/checkpoints belong exclusively to this wrapper's owned server
# and temp directory. An inherited phase must not replace an ordinary fixture
# run or cause a caller's checkpoint to be read, overwritten or removed.
unset PEAR_PROTECTED_MAIL_FOCUSED_SEED PEAR_COMPOSITION_BASELINE_WASM PEAR_AUTHORITY_RESTART_PHASE PEAR_AUTHORITY_RESTART_STATE_FILE \
  PEAR_ADMISSION_RESTART_PHASE PEAR_ADMISSION_RESTART_STATE_FILE \
  PEAR_INFERENCE_RESTART_PHASE PEAR_INFERENCE_RESTART_STATE_FILE \
  PEAR_RESULT_RESTART_PHASE PEAR_RESULT_RESTART_STATE_FILE \
  PEAR_CONNECTOR_RESTART_PHASE PEAR_CONNECTOR_RESTART_STATE_FILE \
  PEAR_READ_RESTART_PHASE PEAR_READ_RESTART_STATE_FILE \
  PEAR_INGESTION_RESTART_PHASE PEAR_INGESTION_RESTART_STATE_FILE \
  PEAR_DISCOVERY_RESTART_PHASE PEAR_DISCOVERY_RESTART_STATE_FILE \
  PEAR_SPARSE_CHECKPOINT_RESTART_PHASE PEAR_SPARSE_CHECKPOINT_RESTART_STATE_FILE \
  PEAR_SPARSE_READ_RESTART_PHASE PEAR_SPARSE_READ_RESTART_STATE_FILE

# One pin per populated upgrade. The optional warm-up only populates the
# historical cache. Normal runs revalidate each receipt and copy its bytes
# into this run's private directory, even after a successful cache restore.
while read -r phase variable revision; do
  [[ "$phase" =~ ^[a-z_]+$ && "$variable" =~ ^PEAR_[A-Z_]+_WASM$ && "$revision" =~ ^[0-9a-f]{40}$ ]]
  if [[ "${1:-}" == --prepare-baselines || -z "${!variable:-}" ]]; then
    protected_mail_set_phase "build_$phase"
    node scripts/ci/build-protected-mail-baseline.mjs "$revision" "$protected_mail_tmp/$phase.wasm" </dev/null
    export "$variable=$protected_mail_tmp/$phase.wasm"
  fi
done < scripts/ci/protected-mail-baselines.txt

# Keep this list independent of the manifest. A missing pin must never turn
# a populated upgrade into a second fresh-install test.
if [[ ! -s "$PEAR_UPGRADE_FROM_WASM" || ! -s "$PEAR_SOURCE_STATE_BASELINE_WASM" \
  || ! -s "$PEAR_INSTRUCTION_BASELINE_WASM" || ! -s "$PEAR_AUTHORITY_BASELINE_WASM" \
  || ! -s "$PEAR_INSTRUCTION_INPUT_BASELINE_WASM" || ! -s "$PEAR_ADMISSION_BASELINE_WASM" \
  || ! -s "$PEAR_INFERENCE_BASELINE_WASM" || ! -s "$PEAR_RESULT_BASELINE_WASM" \
  || ! -s "$PEAR_CONNECTOR_BASELINE_WASM" || ! -s "$PEAR_READ_BASELINE_WASM" || ! -s "$PEAR_INGESTION_BASELINE_WASM" \
  || ! -s "$PEAR_DISCOVERY_BASELINE_WASM" || ! -s "$PEAR_SPARSE_CHECKPOINT_BASELINE_WASM" || ! -s "$PEAR_SPARSE_READ_BASELINE_WASM" ]]; then
  echo "FAIL protected_mail_ci_incomplete_baselines" >&2
  exit 1
fi

if [[ "${1:-}" == --prepare-baselines ]]; then
  protected_mail_set_phase baselines_ready
  exit 0
fi

# The access fixture imports web MCP tools, including the shared page-panel
# package. Direct fixture execution does not run the web/worker test prebuild.
protected_mail_set_phase build_fixture_dependencies
pnpm --filter @pear/trellis-ui build

if [[ -z "${PEAR_PROTECTED_MAIL_WASM:-}" ]]; then
  protected_mail_set_phase build_current
  # Cargo can reuse a path package's older artifact across these source
  # trees when they share a target directory. Keep independent provenance.
  CARGO_TARGET_DIR="$protected_mail_tmp/current-target" cargo build --locked --release --target wasm32-unknown-unknown \
    --manifest-path server/spacetimedb/Cargo.toml
  cp "$protected_mail_tmp/current-target/wasm32-unknown-unknown/release/server.wasm" "$protected_mail_tmp/current.wasm"
  export PEAR_PROTECTED_MAIL_WASM="$protected_mail_tmp/current.wasm"
fi
protected_mail_set_phase verify_artifacts
[[ -s "$PEAR_PROTECTED_MAIL_WASM" ]]
while read -r phase variable revision; do
  if cmp -s "${!variable}" "$PEAR_PROTECTED_MAIL_WASM"; then
    printf 'FAIL protected_mail_ci_artifacts_identical phase=%s\n' "$phase" >&2
    exit 1
  else
    [[ "$?" == 1 ]] # cmp errors must fail the gate too
  fi
done < scripts/ci/protected-mail-baselines.txt

protected_mail_set_phase start_database
# Use an explicit loopback port so a restart retains the checkpoint's exact
# origin. A competing bind fails startup before any fixture is loaded.
protected_mail_requested_port=$(node --input-type=module <<'JS'
import { createServer } from 'node:net';
const listener = createServer();
try {
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('invalid_address');
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  process.stdout.write(String(address.port));
} catch {
  try { listener.close(); } catch {}
  process.stderr.write('FAIL protected_mail_port_selection\n');
  process.exitCode = 1;
}
JS
)
if [[ ! "$protected_mail_requested_port" =~ ^[0-9]+$ ]]; then
  exit 1
fi
# The image's CLI entrypoint initializes disposable JWT keys. Invoking the
# standalone binary directly skips that setup and requires explicit key paths.
# Keep the container until our trap runs so failed startup retains exit state.
protected_mail_launch_database
protected_mail_base="http://127.0.0.1:$protected_mail_requested_port"
protected_mail_set_phase wait_database
protected_mail_wait_database
protected_mail_set_phase verify_view_dispatch
node scripts/ci/check-view-dispatch.mjs "$protected_mail_base" "$PEAR_PROTECTED_MAIL_WASM"
protected_mail_set_phase run_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_source_state_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-state-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_instruction_conformance
PEAR_INSTRUCTION_INPUT_BASELINE_WASM="" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-instructions-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_instruction_input_upgrade
PEAR_INSTRUCTION_BASELINE_WASM="" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-instructions-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_authority_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-authority-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_admission_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-admission-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_inference_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-inference-e2e.ts "$protected_mail_base"
protected_mail_next_database start_result_group_database
protected_mail_set_phase run_result_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-result-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_connector_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-connector-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_read_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-read-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_executor_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-executor-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_ingestion_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-ingestion-e2e.ts "$protected_mail_base"
protected_mail_next_database start_discovery_group_database
protected_mail_set_phase run_discovery_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-discovery-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_sparse_checkpoint_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-sparse-checkpoint-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_sparse_read_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-sparse-read-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_sparse_executor_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-sparse-executor-e2e.ts "$protected_mail_base"
protected_mail_set_phase run_composition_conformance
pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-composition-e2e.ts "$protected_mail_base"
protected_mail_next_database start_restart_group_database
# Only focus fresh seeds after *all* upgrade and conformance checks passed.
# Manual dispatches and standalone runs retain the exhaustive second pass.
if [[ "${GITHUB_EVENT_NAME:-}" == push ]]; then
  export PEAR_PROTECTED_MAIL_FOCUSED_SEED=1
fi
protected_mail_set_phase seed_authority_restart
PEAR_AUTHORITY_BASELINE_WASM="" PEAR_AUTHORITY_RESTART_PHASE=seed \
  PEAR_AUTHORITY_RESTART_STATE_FILE="$protected_mail_tmp/restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-authority-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_admission_restart
PEAR_ADMISSION_BASELINE_WASM="" PEAR_ADMISSION_RESTART_PHASE=seed \
  PEAR_ADMISSION_RESTART_STATE_FILE="$protected_mail_tmp/admission-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-admission-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_inference_restart
PEAR_INFERENCE_BASELINE_WASM="" PEAR_INFERENCE_RESTART_PHASE=seed \
  PEAR_INFERENCE_RESTART_STATE_FILE="$protected_mail_tmp/inference-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-inference-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_result_restart
PEAR_RESULT_BASELINE_WASM="" PEAR_RESULT_RESTART_PHASE=seed \
  PEAR_RESULT_RESTART_STATE_FILE="$protected_mail_tmp/result-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-result-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_connector_restart
PEAR_CONNECTOR_BASELINE_WASM="" PEAR_CONNECTOR_RESTART_PHASE=seed \
  PEAR_CONNECTOR_RESTART_STATE_FILE="$protected_mail_tmp/connector-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-connector-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_read_restart
PEAR_READ_BASELINE_WASM="" PEAR_READ_RESTART_PHASE=seed \
  PEAR_READ_RESTART_STATE_FILE="$protected_mail_tmp/read-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-read-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_ingestion_restart
PEAR_INGESTION_BASELINE_WASM="" PEAR_INGESTION_RESTART_PHASE=seed \
  PEAR_INGESTION_RESTART_STATE_FILE="$protected_mail_tmp/ingestion-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-ingestion-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_discovery_restart
PEAR_DISCOVERY_BASELINE_WASM="" PEAR_DISCOVERY_RESTART_PHASE=seed \
  PEAR_DISCOVERY_RESTART_STATE_FILE="$protected_mail_tmp/discovery-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-discovery-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_sparse_checkpoint_restart
PEAR_SPARSE_CHECKPOINT_BASELINE_WASM="" PEAR_SPARSE_CHECKPOINT_RESTART_PHASE=seed \
  PEAR_SPARSE_CHECKPOINT_RESTART_STATE_FILE="$protected_mail_tmp/sparse-checkpoint-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-sparse-checkpoint-e2e.ts "$protected_mail_base"
protected_mail_set_phase seed_sparse_read_restart
PEAR_SPARSE_READ_BASELINE_WASM="" PEAR_SPARSE_READ_RESTART_PHASE=seed \
  PEAR_SPARSE_READ_RESTART_STATE_FILE="$protected_mail_tmp/sparse-read-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-sparse-read-e2e.ts "$protected_mail_base"
protected_mail_set_phase restart_database
protected_mail_assert_database_alive
docker restart -t 20 "$protected_mail_container" >/dev/null
protected_mail_restarted_port=$(docker port "$protected_mail_container" 3000/tcp 2>/dev/null)
if [[ "$protected_mail_restarted_port" != "127.0.0.1:$protected_mail_requested_port" ]]; then
  exit 1
fi
protected_mail_wait_database
protected_mail_set_phase verify_authority_restart
PEAR_AUTHORITY_RESTART_PHASE=resume PEAR_AUTHORITY_RESTART_STATE_FILE="$protected_mail_tmp/restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-authority-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_admission_restart
PEAR_ADMISSION_RESTART_PHASE=resume PEAR_ADMISSION_RESTART_STATE_FILE="$protected_mail_tmp/admission-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-admission-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_inference_restart
PEAR_INFERENCE_RESTART_PHASE=resume PEAR_INFERENCE_RESTART_STATE_FILE="$protected_mail_tmp/inference-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-inference-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_result_restart
PEAR_RESULT_RESTART_PHASE=resume PEAR_RESULT_RESTART_STATE_FILE="$protected_mail_tmp/result-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-result-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_connector_restart
PEAR_CONNECTOR_RESTART_PHASE=resume PEAR_CONNECTOR_RESTART_STATE_FILE="$protected_mail_tmp/connector-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-connector-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_read_restart
PEAR_READ_RESTART_PHASE=resume PEAR_READ_RESTART_STATE_FILE="$protected_mail_tmp/read-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-read-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_ingestion_restart
PEAR_INGESTION_RESTART_PHASE=resume PEAR_INGESTION_RESTART_STATE_FILE="$protected_mail_tmp/ingestion-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-ingestion-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_discovery_restart
PEAR_DISCOVERY_RESTART_PHASE=resume PEAR_DISCOVERY_RESTART_STATE_FILE="$protected_mail_tmp/discovery-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-discovery-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_sparse_checkpoint_restart
PEAR_SPARSE_CHECKPOINT_RESTART_PHASE=resume PEAR_SPARSE_CHECKPOINT_RESTART_STATE_FILE="$protected_mail_tmp/sparse-checkpoint-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-sparse-checkpoint-e2e.ts "$protected_mail_base"
protected_mail_set_phase verify_sparse_read_restart
PEAR_SPARSE_READ_RESTART_PHASE=resume PEAR_SPARSE_READ_RESTART_STATE_FILE="$protected_mail_tmp/sparse-read-restart-state.json" \
  pnpm --filter @pear/worker exec node --import tsx/esm scripts/protected-mail-sparse-read-e2e.ts "$protected_mail_base"
protected_mail_assert_database_alive
protected_mail_set_phase complete
