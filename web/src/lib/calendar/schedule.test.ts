import { describe, expect, it } from "vitest";
import { columns, range, step, groupOccurrences } from "./schedule";
const day = 86400000;
describe("calendar navigation", () => {
  it("keeps a day within short months and weeks across a year boundary", () => {
    expect(step(Date.UTC(2026, 0, 31), "Month", 1)).toBe(Date.UTC(2026, 1, 28));
    expect(range(Date.UTC(2027, 0, 1), "Week")).toEqual({
      first: Date.UTC(2026, 11, 27),
      count: 7,
    });
    expect(step(Date.UTC(2026, 11, 31), "Day", 1)).toBe(Date.UTC(2027, 0, 1));
    expect(range(Date.UTC(2026, 1, 15), "Month").count).toBe(28);
    expect(step(Date.UTC(2026, 1, 15), "Week", -1)).toBe(
      Date.UTC(2026, 1, 15) - 7 * day,
    );
  });
  it("allocates separate columns for overlaps and releases them at the boundary", () => {
    const placed = columns([
      { top: 30, bottom: 50 },
      { top: 10, bottom: 40 },
      { top: 40, bottom: 45 },
      { top: 50, bottom: 60 },
    ]);
    expect(placed.map(({ lane, count }) => [lane, count])).toEqual([
      [0, 2],
      [1, 2],
      [0, 2],
      [0, 1],
    ]);
  });
});

it("combines the same occurrence only across visible sources with matching dates", () => {
  const one = {
    sourceId: 1n,
    occurrence: "shared-instance",
    start: 50,
    end: 75,
    allDay: false,
  };
  const two = { ...one, sourceId: 2n };
  const moved = { ...two, start: 60, end: 85 };
  const unrelated = { ...two, occurrence: "independent" };
  expect(groupOccurrences([one, two, moved, unrelated])).toEqual([
    [one, two],
    [moved],
    [unrelated],
  ]);
  expect(groupOccurrences([one, one])).toEqual([[one], [one]]);
  expect(groupOccurrences([two])).toEqual([[two]]);
  expect(groupOccurrences([two, one])).toEqual([[one, two]]);
});
