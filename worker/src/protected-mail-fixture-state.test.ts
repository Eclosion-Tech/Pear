import assert from "node:assert/strict";
import test from "node:test";
import { checkDeniedWrite, focusRestartSeed, sorted } from "../scripts/protected-mail-fixture-state.js";

test("fixture sort preserves the JSON ordering and serializes each row once", () => {
  const values = ["z", "é", "a", "A", "1", "1", "🍐"];
  let calls = 0;
  const rows = values.map(value => ({ value, toJSON: () => { calls++; return { value }; } }));
  const ordered = sorted(rows);
  assert.equal(calls, rows.length);
  assert.deepEqual(ordered, [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
});

test("a denial matrix can share the initial read but always checks fresh state", async () => {
  const initial = { retained: [1], current: [] as number[] };
  let reads = 0;
  const data = structuredClone(initial);
  const read = async () => { reads++; return structuredClone(data); };
  const unchanged = async () => {};
  const retained = { retained: [1] };
  await checkDeniedWrite(read, unchanged, retained);
  assert.equal(reads, 2);
  await checkDeniedWrite(read, unchanged, retained, initial);
  assert.equal(reads, 3);
  await assert.rejects(checkDeniedWrite(read, async () => data.current.push(2), retained, initial),
    /rejected_write_not_atomic/);
  assert.equal(reads, 4);
});

test("retained history is checked even when the denied operation changed nothing", async () => {
  const read = async () => ({ old: [{ value: "changed" }] });
  await assert.rejects(checkDeniedWrite(read, async () => {}, { old: [] }),
    /denial_changed_retained_state/);
  await assert.rejects(checkDeniedWrite(read, async () => { throw Error("unexpected_success"); }, {}),
    /unexpected_success/);
});

test("only an explicitly focused fresh seed takes the short path", t => {
  const previous = process.env.PEAR_PROTECTED_MAIL_FOCUSED_SEED;
  t.after(() => {
    if (previous === undefined) delete process.env.PEAR_PROTECTED_MAIL_FOCUSED_SEED;
    else process.env.PEAR_PROTECTED_MAIL_FOCUSED_SEED = previous;
  });
  delete process.env.PEAR_PROTECTED_MAIL_FOCUSED_SEED;
  assert.equal(focusRestartSeed("seed", undefined), false);
  process.env.PEAR_PROTECTED_MAIL_FOCUSED_SEED = "1";
  assert.equal(focusRestartSeed("seed", undefined), true);
  assert.equal(focusRestartSeed("seed", new Uint8Array()), false);
  assert.equal(focusRestartSeed("resume", undefined), false);
  assert.equal(focusRestartSeed(undefined, undefined), false);
});
