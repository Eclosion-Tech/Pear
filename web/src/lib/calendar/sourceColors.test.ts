import { describe, expect, it } from "vitest";
import { calendarSourceColors, eventStyle } from "./sourceColors";

const sources = [
  { id: 3n, color: "#2563EB" },
  { id: 1n, color: "#2563eb" },
  { id: 2n, color: "#e76f34" },
];

describe("combined calendar colors", () => {
  it("preserves distinct provider colors and resolves collisions independent of subscription order", () => {
    const colors = calendarSourceColors(sources);
    expect(colors.get(1n)).toBe("#2563eb");
    expect(colors.get(2n)).toBe("#e76f34");
    expect(new Set(colors.values()).size).toBe(3);
    expect(calendarSourceColors([...sources].reverse())).toEqual(colors);
  });

  it("reserves explicit choices before assigning automatic colors", () => {
    const colors = calendarSourceColors(sources, { "3": "#E76F34" });
    expect(colors.get(3n)).toBe("#e76f34");
    expect(new Set(colors.values()).size).toBe(3);
    expect(
      calendarSourceColors(sources, { "1": "#abcd12", "2": "#abcd12" }).get(2n),
    ).toBe("#abcd12");
    expect(calendarSourceColors(sources, { "1": "#ff00ab" }).get(3n)).toBe(
      calendarSourceColors(sources).get(3n),
    );
  });

  it("keeps assigning unique six-digit colors after exhausting the palette", () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      id: BigInt(index),
      color: "",
    }));
    const colors = calendarSourceColors(many, { "1": "invalid" });
    expect(new Set(colors.values()).size).toBe(many.length);
    for (const value of colors.values())
      expect(value).toMatch(/^#[0-9a-f]{6}$/);
  });
});

it("uses solid, readable all-day overrides and preserves the timed event accent", () => {
  const dark = { color: "#224488", customColor: true, allDay: true };
  expect(eventStyle(dark)).toMatchObject({
    backgroundColor: "#224488",
    color: "#fff",
  });
  expect(eventStyle({ ...dark, color: "#ffda57" }).color).toBe("#000");
  expect(eventStyle({ ...dark, allDay: false }).borderInlineStartColor).toBe(
    "#224488",
  );
  expect(eventStyle({ ...dark, customColor: false }).backgroundColor).toBe(
    "#22448827",
  );
});
