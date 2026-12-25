import { expect, it } from "vitest";
import { dayMs, monthDocument } from "./month";
import { dayKey, range, step } from "./schedule";
import {
  hourPixels,
  monthCapacity,
  monthPreviews,
  timeScrollOffset,
} from "./viewport";

it("keeps the current Sunday first over month, year and DST boundaries", () => {
  const anchor = Date.UTC(2026, 11, 25);
  const { first, count } = range(anchor, "Rolling");
  expect(dayKey(first)).toBe("2026-12-20");
  expect(count).toBe(35);
  const doc = monthDocument("family", Date.UTC(2026, 11), first);
  expect(doc.nodes).toHaveLength(36);
  expect(doc.nodes[1].id).toBe("day:2026-12-20");
  expect(doc.nodes.at(-1)?.id).toBe("day:2027-01-23");
  expect(doc.nodes.slice(1).every((node) => node.props.inMonth)).toBe(true);
  expect(range(step(anchor, "Rolling", 1), "Rolling").first).toBe(
    first + 7 * dayMs,
  );
  expect(step(anchor, "Rolling", -1)).toBe(anchor - 7 * dayMs);
  expect(range(Date.UTC(2026, 2, 8), "Rolling").first).toBe(
    Date.UTC(2026, 2, 8),
  );
  expect(range(Date.UTC(2026, 10, 7), "Rolling").first).toBe(
    Date.UTC(2026, 10, 1),
  );
  expect(range(Date.UTC(2027, 0, 2), "Month").count).toBe(42);
});

it.each([true, false])(
  "leaves room for upcoming hours and clamps at both ends (touch = %s)",
  (touch) => {
    const height = hourPixels(touch);
    const offset = (hour: number, minute: number) =>
      timeScrollOffset(
        new Date(2026, 11, 25, hour, minute).getTime(),
        height,
        600,
      );
    expect(offset(0, 3)).toBe(0);
    expect(offset(14, 30)).toBe(14.5 * height - 200);
    expect(offset(23, 59)).toBe(24 * height - 600);
  },
);

it("fits whole preview rows and prioritizes ongoing events on busy days", () => {
  expect(monthCapacity(1020, 5, true)).toBe(5);
  expect(monthCapacity(660, 6, true)).toBe(2);
  expect(monthCapacity(660, 6, false)).toBe(3);
  expect(monthCapacity(100, 6, true)).toBe(0);
  const allDay = { allDay: true, end: 60 },
    past = { allDay: false, end: 10 },
    current = { allDay: false, end: 20 },
    next = { allDay: false, end: 30 };
  const entries = [allDay, past, current, next];
  expect(monthPreviews(entries, 2, 15)).toEqual([current, next]);
  expect(monthPreviews(entries, 2)).toEqual([allDay, past]);
  expect(monthPreviews(entries, 4, 15)).toEqual([allDay, past, current, next]);
});
