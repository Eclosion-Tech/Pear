import { expect, test } from "vitest";
import { validateDocument } from "@eclosion-tech/trellis";
import { monthCatalog, monthDocument } from "./month";
test("the Trellis grid covers complete weeks, including leap day and adjacent months", () => {
  for (const [month, count, start, end] of [
    [Date.UTC(2026, 1, 1), 28, "2026-02-01", "2026-02-28"],
    [Date.UTC(2025, 2, 1), 42, "2025-02-23", "2025-04-05"],
    [Date.UTC(2024, 1, 1), 35, "2024-01-28", "2024-03-02"],
  ] as const) {
    const doc = validateDocument(monthDocument("42", month), monthCatalog);
    const days = doc.nodes
      .filter((n) => n.type === "CalendarDay")
      .sort((a, b) => a.order - b.order);
    expect(days.length).toBe(count);
    expect(days[0].props.date).toBe(start);
    expect(days[count - 1].props.date).toBe(end);
    if (month === Date.UTC(2024, 1, 1))
      expect(
        days.some((d) => d.props.date === "2024-02-29" && d.props.inMonth),
      ).toBe(true);
  }
});
