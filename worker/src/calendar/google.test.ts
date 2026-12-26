import test from "node:test";
import assert from "node:assert/strict";
import {
  calendarItem,
  coloredItem,
  eventPalette,
  eventPages,
  importWindow,
  timedItem,
} from "./google.js";

const window = importWindow(new Date("2026-03-08T12:00Z"));
test("all-day dates are zone-neutral and the end date is exclusive", () => {
  const item = calendarItem(
    { id: "trip", start: { date: "2026-03-07" }, end: { date: "2026-03-10" } },
    "Pacific/Honolulu",
    window,
  );
  assert.equal(item.start, Date.parse("2026-03-07"));
  assert.equal(item.end, Date.parse("2026-03-09"));
  assert.equal(item.time, "All day");
});
test("time and day are projected in the calendar zone across daylight saving time", () => {
  const item = calendarItem(
    {
      id: "late",
      start: { dateTime: "2026-03-08T04:30:00Z" },
      end: { dateTime: "2026-03-08T07:30:00Z" },
    },
    "America/New_York",
    window,
  );
  assert.equal(item.start, Date.parse("2026-03-07"));
  assert.equal(item.end, Date.parse("2026-03-08"));
  assert.match(item.time, /23:30.*03:30/);
});
test("midnight end and out-of-window moves do not leave a stray day", () => {
  const event = {
    id: "late",
    start: { dateTime: "2026-03-08T04:30Z" },
    end: { dateTime: "2026-03-08T05:00Z" },
  };
  const item = calendarItem(event, "America/New_York", window);
  assert.equal(item.start, item.end);
  assert(
    calendarItem(event, "UTC", importWindow(new Date("2027-12-10"))).removed,
  );
  assert(
    calendarItem({ id: "late", status: "cancelled" }, "UTC", window).removed,
  );
});

test("shared recurring invitations match between accounts with different event IDs and equivalent time offsets", () => {
  const base = {
    id: "original",
    iCalUID: "series@example.test",
    start: { dateTime: "2026-03-10T12:00:00Z" },
    end: { dateTime: "2026-03-10T13:00:00Z" },
  };
  const identity = (id: string, start: string) =>
    timedItem(
      { ...base, id, originalStartTime: { dateTime: start } },
      "UTC",
      window,
    ).occurrence_key;
  assert.equal(
    identity("one", "2026-03-10T12:00:00Z"),
    identity("two", "2026-03-10T08:00:00-04:00"),
  );
  assert.notEqual(
    identity("one", "2026-03-10T12:00:00Z"),
    identity("two", "2026-03-11T12:00:00Z"),
  );
});

test("resolves event overrides from the event palette independently of the calendar color", async (t) => {
  const base = {
    id: "one",
    start: { date: "2026-03-03" },
    end: { date: "2026-03-04" },
  };
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/colors")) {
      return Response.json({
        event: { "2": { background: "#abCDef" }, "3": { background: "red" } },
        calendar: { "2": { background: "#000000" } },
      });
    }
    assert(url.searchParams.get("fields")?.includes("colorId"));
    return Response.json({
      items: [{ ...base, colorId: "2" }],
      nextSyncToken: "next",
    });
  });
  const colors = await eventPalette("test");
  for await (const page of eventPages("test", "family", "", window, colors)) {
    assert.equal(page.items[0].color, "#abcdef");
    assert.equal(page.items[0].event.item.key, "one");
  }
  for (const colorId of ["3", "unknown", undefined]) {
    assert.equal(
      coloredItem({ ...base, colorId }, "UTC", window, colors).color,
      "",
    );
  }
  const same = coloredItem({ ...base, colorId: "2" }, "UTC", window, colors);
  assert.deepEqual(same.event, timedItem(base, "UTC", window));
});
