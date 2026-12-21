import assert from "node:assert/strict";

type State = Record<string, unknown[]>;

// The wrapper opts in only after a full pass on upgraded databases.
// Neither standalone fixtures nor an upgrade can take the short path.
export function focusRestartSeed(phase: string | undefined, baseline: Uint8Array | undefined): boolean {
  return phase === "seed" && baseline === undefined && process.env.PEAR_PROTECTED_MAIL_FOCUSED_SEED === "1";
}

// The same large payload can participate in many comparisons during a sort.
// Keep these keys for one sort only. No rows are cached across requests.
export function sorted<Row>(rows: Row[]): Row[] {
  if (rows.length < 2) return rows;
  return rows.map(row => ({ row, key: JSON.stringify(row) }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(entry => entry.row);
}

// A denial must leave every private row intact, including the tables that
// predate the feature under test. Compare those rows from the very same
// post-operation read instead of fetching them a second time.
export async function checkDeniedWrite(
  read: () => Promise<State>,
  expectDenial: () => Promise<unknown>,
  retained: State,
  before?: State,
): Promise<void> {
  const expected = before ?? await read();
  await expectDenial();
  const after = await read();
  assert.deepEqual(after, expected, "rejected_write_not_atomic");
  for (const table of Object.keys(retained)) {
    assert.deepEqual(after[table], retained[table], "denial_changed_retained_state");
  }
}
