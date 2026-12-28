/**
 * Disposable local database test. Set CALENDAR_TEST_UPGRADE_FROM_WASM to
 * seed events on a previous color-capable module before upgrading in place.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { HttpStdbTransport } from "../../web/src/lib/api-endpoint/http-transport.js";
import { CalendarRunner } from "../src/calendar/runner.js";
import { encryptWorkerCredential } from "../../web/src/lib/api-endpoint/credential-envelope.js";
import { generateKeyPairSync } from "node:crypto";
const base = process.argv[2] || "http://127.0.0.1:3487";
assert(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Localhost only",
);
const name = `pear-calendar-e2e-${Date.now()}`;
const url = `${base}/v1/database/${name}`;
// Deleting even a disposable database can crash the entire SpacetimeDB 2.0.3 host.
const preview = await fetch(
  `${base}/v1/database/pear-calendar-preview/identity`,
);
assert.equal(
  preview.status,
  404,
  "Run calendar-e2e on a dedicated test server. The preview must be absent before this test starts.",
);
const sockets: WebSocket[] = [];
async function identity() {
  return (await (
    await fetch(`${base}/v1/identity`, { method: "POST" })
  ).json()) as { identity: string; token: string };
}
const publisherIdentity = await identity();
const publisher = new HttpStdbTransport({
  baseUrl: base,
  dbName: name,
  token: publisherIdentity.token,
});
async function actor() {
  const a = await identity();
  const socket = new WebSocket(
    `${url.replace("http:", "ws:")}/subscribe?token=${encodeURIComponent(a.token)}`,
    "v1.json.spacetimedb",
  );
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Connect timeout")), 10_000);
    socket.addEventListener("message", (e) => {
      if (JSON.parse(String(e.data)).IdentityToken) {
        clearTimeout(timer);
        resolve();
      }
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(Error("Connect failed"));
    });
  });
  return new HttpStdbTransport({ baseUrl: base, dbName: name, token: a.token });
}
let runner: CalendarRunner | undefined;
const realFetch = globalThis.fetch;
try {
  const wasm = await readFile(
    process.env.CALENDAR_TEST_WASM ||
      new URL(
        "../../server/spacetimedb/target/wasm32-unknown-unknown/release/server.wasm",
        import.meta.url,
      ),
  );
  const baseline = process.env.CALENDAR_TEST_UPGRADE_FROM_WASM;
  const result = await fetch(url, {
    method: "PUT",
    headers: { Authorization: `Bearer ${publisherIdentity.token}` },
    body: baseline ? await readFile(baseline) : wasm,
  });
  assert(result.ok, await result.text());
  const owner = await actor(),
    other = await actor();
  await owner.call("register", [
    "calendar-owner@example.test",
    "Owner",
    "fixture-password",
  ]);
  await owner.call("create_local_user", [
    "calendar-other@example.test",
    "Other",
    "fixture-password",
  ]);
  await other.call("login", [
    "calendar-other@example.test",
    "fixture-password",
  ]);
  const pair = generateKeyPairSync("rsa", { modulusLength: 3072 });
  Object.assign(process.env, {
    PEAR_GOOGLE_CALENDAR_PRIVATE_KEY_B64: Buffer.from(
      pair.privateKey.export({ type: "pkcs8", format: "pem" }),
    ).toString("base64"),
    PEAR_GOOGLE_CLIENT_ID: "fixture-client",
    PEAR_GOOGLE_CLIENT_SECRET: "fixture-secret",
    PEAR_GOOGLE_CALENDAR_ORIGIN: "http://localhost:3001",
  });
  const month = new Date().toISOString().slice(0, 7);
  let phase = "initial";
  const entry = (id: string, day: number) => ({
    id,
    summary: "Team meeting",
    colorId: phase === "delta" ? undefined : day === 11 ? "4" : "6",
    start: { date: month + "-" + day },
    end: { date: month + "-" + (day + 1) },
    htmlLink: "https://calendar.google.com/",
  });
  const scope =
    "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly";
  type MockEvent = {
    id: string;
    etag: string;
    summary: string;
    start: { dateTime: string };
    end: { dateTime: string };
  };
  let testEvent: MockEvent | undefined;
  let patches = 0;
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input));
    if (u.origin === base) return realFetch(input, init);
    if (u.hostname === "oauth2.googleapis.com") {
      const form = init?.body as URLSearchParams;
      if (form.has("code")) {
        assert.equal(form.get("code_verifier"), "fixture-verifier");
        return Response.json({
          access_token: "access",
          refresh_token: "refresh",
          scope,
        });
      }
      assert.equal(form.get("refresh_token"), "refresh");
      return Response.json({ access_token: "access", scope });
    }
    assert.equal(u.hostname, "www.googleapis.com");
    if (u.pathname.endsWith("/colors"))
      return Response.json({
        calendar: { "4": { background: "#111111" } },
        event: {
          "4": { background: "#AA4455" },
          "6": { background: "#eeb201" },
        },
      });
    if (u.pathname.endsWith("/calendarList"))
      return Response.json({
        items: [
          { id: "personal", summary: "Private calendar", primary: true },
          { id: "test", summary: "Test calendar" },
        ],
      });
    if (u.pathname.includes("/users/me/calendarList/"))
      return Response.json({
        accessRole: u.pathname.endsWith("/test") ? "owner" : "reader",
        timeZone: "UTC",
        backgroundColor: "#445566",
      });
    if (u.pathname.endsWith("/calendars/test/events")) {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        testEvent = { ...body, etag: '"v1"' };
        return Response.json(testEvent);
      }
      return Response.json({
        items: testEvent ? [testEvent] : [],
        nextSyncToken: "test-cursor",
      });
    }
    if (
      testEvent &&
      u.pathname.endsWith("/calendars/test/events/" + testEvent.id)
    ) {
      if (init?.method === "PATCH") {
        assert.equal(new Headers(init.headers).get("If-Match"), testEvent.etag);
        const update = JSON.parse(String(init.body));
        assert(!("colorId" in update));
        patches += 1;
        testEvent = {
          ...testEvent,
          ...update,
          etag: '"v' + (patches + 1) + '"',
        };
      }
      return Response.json(testEvent);
    }
    assert(u.pathname.endsWith("/calendars/personal/events"));
    assert(u.searchParams.get("fields")?.includes("colorId"));
    if (phase === "expired") return new Response(null, { status: 410 });
    if (phase === "delta") {
      assert.equal(u.searchParams.get("syncToken"), "first");
      assert(!u.searchParams.has("timeMin"));
      return Response.json({
        items: [
          entry("occurrence-a", 12),
          { id: "occurrence-b", status: "cancelled" },
        ],
        nextSyncToken: "second",
      });
    }
    assert(u.searchParams.has("timeMax"));
    if (!u.searchParams.has("pageToken"))
      return Response.json({
        items: [entry("occurrence-a", phase === "initial" ? 11 : 12)],
        nextPageToken: "page2",
      });
    return Response.json({
      items: phase === "initial" ? [entry("occurrence-b", 18)] : [],
      nextSyncToken: phase === "initial" ? "first" : "fresh",
    });
  };
  function start() {
    runner?.stop();
    runner = new CalendarRunner({
      uri: base.replace("http:", "ws:"),
      dbName: name,
      token: publisherIdentity.token,
    });
    runner.start();
  }
  async function until<T>(
    probe: () => Promise<T>,
    label: string,
  ): Promise<NonNullable<T>> {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      const v = await probe();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw Error("Timed out: " + label);
  }
  start();
  const host = await until(
    async () =>
      (
        await owner.sql<{ public_key_jwk: string; key_id: string }>(
          "SELECT * FROM google_calendar_host",
        )
      )[0],
    "host key",
  );
  await owner.call("connect_google_calendar", [
    await encryptWorkerCredential(
      JSON.stringify({ code: "test", verifier: "fixture-verifier" }),
      host.public_key_jwk,
      host.key_id,
    ),
  ]);
  const c = await until(
    async () =>
      (
        await owner.sql<{ id: number; status: string }>(
          "SELECT * FROM google_calendar_connection",
        )
      ).find((a) => a.status === "Choose a calendar"),
    "Google picker",
  );
  assert.equal(
    (await other.sql("SELECT * FROM google_calendar_connection")).length,
    0,
  );
  await assert.rejects(
    other.call("select_google_calendar", [c.id, "personal"]),
  );
  if (!baseline) {
    await assert.rejects(
      owner.call("set_google_calendar_read_only", [c.id, true]),
      /Select a calendar first/,
    );
  }
  await assert.rejects(owner.sql("SELECT * FROM google_calendar_secret"));
  await owner.call("select_google_calendars", [c.id, ["personal", "test"]]);
  await until(
    async () =>
      (
        await publisher.sql<{ cursor: string }>(
          "SELECT * FROM google_calendar_secret WHERE id = ?",
          [c.id],
        )
      )[0].cursor === "first",
    "first sync",
  );
  const sourceViews = await owner.sql<{
    id: number;
    page_id: number;
    config: string;
  }>("SELECT id, page_id, config FROM database_view WHERE name = 'Calendar'");
  const sources = sourceViews.map((view) => view.page_id).sort((a, b) => a - b);
  assert.equal(sources.length, 2);
  const requestKey = crypto.randomUUID();
  await assert.rejects(
    other.call("create_combined_calendar_view", [
      "Private sources",
      sources,
      requestKey,
    ]),
  );
  await owner.call("create_combined_calendar_view", [
    "Weekly overview",
    sources,
    requestKey,
  ]);
  const [overview] = await owner.sql<{ id: number }>(
    "SELECT id FROM page WHERE title = 'Weekly overview'",
  );
  assert(overview);
  assert.equal(
    (await other.sql("SELECT id FROM page WHERE id = ?", [overview.id])).length,
    0,
  );
  const readOverview = async () => {
    const [view] = await owner.sql<{
      id: number;
      config: string;
      is_default: boolean;
    }>("SELECT id, config, is_default FROM database_view WHERE page_id = ?", [
      overview.id,
    ]);
    assert(view.is_default);
    return { id: view.id, config: JSON.parse(view.config) };
  };
  const saved = await readOverview();
  assert.deepEqual(saved.config.calendarSources, sources.map(String));
  assert.equal(saved.config.calendarCreation, requestKey);
  const changed = { ...saved.config, calendarSources: [String(sources[1])] };
  await assert.rejects(
    other.call("update_view_config", [saved.id, JSON.stringify(changed)]),
  );
  await owner.call("update_view_config", [saved.id, JSON.stringify(changed)]);
  assert.deepEqual(
    (await readOverview()).config.calendarSources,
    changed.calendarSources,
  );
  assert.equal(
    (await owner.sql("SELECT id FROM page WHERE parent_pk = ?", [overview.id]))
      .length,
    0,
  );
  assert.equal(
    (await owner.sql("SELECT id FROM google_calendar_connection")).length,
    2,
  );
  for (const source of sourceViews) {
    const [unchanged] = await owner.sql<{ config: string }>(
      "SELECT config FROM database_view WHERE id = ?",
      [source.id],
    );
    assert.equal(unchanged.config, source.config);
  }
  const [a, b] = await publisher
    .sql<{ page_id: number; id: string }>("SELECT * FROM google_calendar_event")
    .then((r) => r.sort((a, b) => a.id.localeCompare(b.id)));
  assert(a && b);
  const colors = () =>
    owner.sql<{ page_id: number; color: string }>(
      "SELECT page_id, color FROM calendar_event_color",
    );
  const initialColors = new Map(
    (await colors()).map((row) => [row.page_id, row.color]),
  );
  assert.equal(initialColors.get(a.page_id), "#aa4455");
  assert.equal(initialColors.get(b.page_id), "#eeb201");
  assert.deepEqual(await other.sql("SELECT * FROM calendar_event_color"), []);
  assert.equal(
    (await other.sql("SELECT * FROM page WHERE id = ?", [a.page_id])).length,
    0,
  );
  assert.equal(
    (
      await other.sql("SELECT * FROM page_property_value WHERE page_id = ?", [
        a.page_id,
      ])
    ).length,
    0,
  );
  const [note] = await owner.sql<{ id: number }>(
    "SELECT * FROM component_node WHERE surface_id = ? AND component_type = 'RichText'",
    [a.page_id],
  );
  await owner.call("update_component_props", [
    note.id,
    JSON.stringify({ fixtureNote: "Bring the agenda" }),
  ]);
  // A hosted workspace may already have a read-only preference. Older
  // self-hosted workspaces gain the table during this upgrade.
  if (baseline) {
    runner?.stop();
    const headers = { Authorization: `Bearer ${publisherIdentity.token}` };
    const oldSchema = await realFetch(url + "/schema?version=9", { headers });
    assert(oldSchema.ok, "missing baseline schema");
    const hadPreference = (await oldSchema.text()).includes("calendar_read_only");
    if (hadPreference) {
      await owner.call("set_google_calendar_read_only", [c.id, true]);
    }
    const preview = await realFetch(url + "/pre_publish", {
      method: "POST",
      headers,
      body: wasm,
    });
    assert(preview.ok, "upgrade preview failed");
    const { AutoMigrate: plan } = (await preview.json()) as {
      AutoMigrate?: { break_clients: boolean; token?: string };
    };
    assert(plan, "upgrade must support automatic migration");
    // Mirror Cloud's two-step publish for automatic migrations on this
    // disposable local DB. Even a visibility filter can flag a reconnect.
    let suffix = "";
    if (plan.break_clients) {
      assert(plan.token, "missing migration token");
      suffix = `?policy=BreakClients&token=${encodeURIComponent(plan.token)}`;
    }
    const update = await realFetch(url + suffix, {
      method: "PUT",
      headers,
      body: wasm,
    });
    assert(update.ok, await update.text());
    assert.deepEqual(
      await owner.sql("SELECT id FROM calendar_read_only"),
      hadPreference ? [{ id: c.id }] : [],
    );
    assert.deepEqual(
      new Map((await colors()).map((row) => [row.page_id, row.color])),
      initialColors,
    );
    assert.deepEqual(await readOverview(), { id: saved.id, config: changed });
    console.log("PASS calendar upgrade", { hadPreference });
  }
  // Read-only is a local write restriction. Google updates still arrive.
  await owner.call("set_google_calendar_read_only", [c.id, true]);
  phase = "delta";
  start();
  await until(
    async () =>
      (
        await publisher.sql<{ cursor: string }>(
          "SELECT * FROM google_calendar_secret WHERE id = ?",
          [c.id],
        )
      )[0].cursor === "second",
    "delta",
  );
  // A went back to the calendar default. B was cancelled.
  assert.deepEqual(await colors(), []);
  const cells = await owner.sql(
    "SELECT * FROM page_property_value WHERE page_id = ?",
    [a.page_id],
  );
  assert(JSON.stringify(cells).includes(String(Date.parse(month + "-12"))));
  assert(
    !JSON.stringify(
      await owner.sql("SELECT * FROM page_property_value WHERE page_id = ?", [
        b.page_id,
      ]),
    ).includes(String(Date.parse(month + "-18"))),
  );
  assert(
    JSON.stringify(
      await owner.sql("SELECT * FROM component_node WHERE id = ?", [note.id]),
    ).includes("Bring the agenda"),
  );
  phase = "expired";
  start();
  await until(
    async () =>
      (
        await publisher.sql<{ cursor: string }>(
          "SELECT * FROM google_calendar_secret WHERE id = ?",
          [c.id],
        )
      )[0].cursor === "",
    "expired cursor",
  );
  phase = "full";
  start();
  await until(
    async () =>
      (
        await publisher.sql<{ cursor: string }>(
          "SELECT * FROM google_calendar_secret WHERE id = ?",
          [c.id],
        )
      )[0].cursor === "fresh",
    "full reconciliation",
  );
  assert.deepEqual(await colors(), [{ page_id: a.page_id, color: "#eeb201" }]);
  assert.equal(
    (await publisher.sql("SELECT * FROM google_calendar_event")).length,
    2,
  );
  const [testCal] = await owner.sql<{ id: number }>(
    "SELECT id FROM google_calendar_connection WHERE calendar_id = 'test'",
  );
  assert.deepEqual(
    await owner.sql("SELECT id FROM calendar_read_only"),
    [{ id: c.id }],
    "sync preserves read-only on the selected calendar only",
  );
  assert.equal((await other.sql("SELECT * FROM calendar_read_only")).length, 0);
  await owner.call("set_google_calendar_read_only", [c.id, false]);
  await assert.rejects(
    other.call("set_google_calendar_read_only", [testCal.id, true]),
  );
  const key = "0123456789abcdef0123456789abcdef",
    from = Date.parse(month + "-14T13:00:00Z"),
    to = from + 3600000;
  await assert.rejects(
    other.call("create_google_event", [
      testCal.id,
      key,
      "Wrong owner",
      from,
      to,
      false,
    ]),
  );
  await assert.rejects(
    owner.call("create_google_event", [
      c.id,
      key,
      "Read only",
      from,
      to,
      false,
    ]),
  );
  await owner.call("set_google_calendar_read_only", [testCal.id, true]);
  await assert.rejects(
    owner.call("create_google_event", [
      testCal.id,
      key,
      "Blocked",
      from,
      to,
      false,
    ]),
  );
  await owner.call("set_google_calendar_read_only", [testCal.id, false]);
  await owner.call("create_google_event", [
    testCal.id,
    key,
    "Pear schedule test",
    from,
    to,
    false,
  ]);
  const slot = await until(
    async () =>
      (
        await owner.sql<{ page_id: number }>(
          "SELECT page_id FROM calendar_slot WHERE event_key = ?",
          [key],
        )
      )[0],
    "created",
  );
  assert.equal((await other.sql("SELECT * FROM calendar_slot")).length, 0);
  const move = [slot.page_id, '"v1"', from + 1800000, to + 1800000];
  await assert.rejects(other.call("reschedule_google_event", move));
  await owner.call("set_google_calendar_read_only", [testCal.id, true]);
  await assert.rejects(owner.call("reschedule_google_event", move));
  await owner.call("set_google_calendar_read_only", [testCal.id, false]);
  runner?.stop();
  await owner.call("reschedule_google_event", move);
  await assert.rejects(
    owner.call("set_google_calendar_read_only", [testCal.id, true]),
    /pending Google Calendar changes/,
  );
  start();
  await until(
    async () =>
      (
        await owner.sql<{ status: string }>(
          "SELECT status FROM calendar_change WHERE page_id = ?",
          [slot.page_id],
        )
      )[0]?.status === "Saved",
    "saved move",
  );
  assert.equal(Date.parse(testEvent!.start.dateTime), from + 1800000);
  await assert.rejects(owner.call("reschedule_google_event", move));
  const [receipt] = await owner.sql<{
    saved_etag: string;
    original_start: number;
    original_end: number;
  }>("SELECT * FROM calendar_change WHERE page_id = ?", [slot.page_id]);
  await owner.call("reschedule_google_event", [
    slot.page_id,
    receipt.saved_etag,
    receipt.original_start,
    receipt.original_end,
  ]);
  await until(
    async () =>
      patches === 2 &&
      (
        await owner.sql<{ status: string }>(
          "SELECT status FROM calendar_change WHERE page_id = ?",
          [slot.page_id],
        )
      )[0]?.status === "Saved",
    "saved undo",
  );
  assert.equal(Date.parse(testEvent!.start.dateTime), from);
  await owner.call("set_google_calendar_read_only", [testCal.id, true]);
  await owner.call("disconnect_google_calendar", [testCal.id]);
  assert.equal((await owner.sql("SELECT * FROM calendar_read_only")).length, 0);
  await owner.call("set_google_calendar_enabled", [c.id, false]);
  await assert.rejects(
    publisher.call("claim_google_calendar", [c.id, "paused"]),
  );
  await owner.call("set_google_calendar_enabled", [c.id, true]);
  await publisher.call("claim_google_calendar", [c.id, "resumed"]);
  await owner.call("disconnect_google_calendar", [c.id]);
  assert.deepEqual(await colors(), []);
  await assert.rejects(
    publisher.call("finish_google_calendar", [
      c.id,
      "resumed",
      "late",
      "stale",
      true,
    ]),
  );
  assert.equal(
    (await publisher.sql("SELECT * FROM google_calendar_secret")).length,
    0,
  );
  assert.equal(
    (await owner.sql("SELECT * FROM page WHERE id = ?", [a.page_id])).length,
    1,
  );
  console.log(
    "PASS: encrypted OAuth handoff, owner-only picker, private pages, paginated import, owner-only event colors and reset, move, cancellation, note preservation, expired cursor, multi-select, read-only guard, Google creation, edit, stale version rejection, undo and disconnect",
  );
} finally {
  runner?.stop();
  globalThis.fetch = realFetch;
  for (const socket of sockets) socket.close();
  await realFetch(url, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + publisherIdentity.token },
  });
}
