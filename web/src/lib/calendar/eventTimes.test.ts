import { describe, expect, it } from "vitest";
import { eventTimes, shiftEventFields } from "./eventTimes";

describe("calendar event forms", () => {
  it("moves timed events across midnight and back without changing duration", () => {
    const start = "2026-12-31T23:50",
      last = "2027-01-01T00:50";
    const later = shiftEventFields(start, last, false, "quarter", 1);
    expect(later).toEqual({
      start: "2027-01-01T00:05",
      last: "2027-01-01T01:05",
    });
    if ("error" in later) throw Error(later.error);
    expect(
      shiftEventFields(later.start, later.last, false, "quarter", -1),
    ).toEqual({ start, last });
  });
  it("keeps all-day fields inclusive and converts only the saved end to exclusive", () => {
    expect(
      shiftEventFields("2028-02-28", "2028-02-29", true, "day", 1),
    ).toEqual({ start: "2028-02-29", last: "2028-03-01" });
    expect(eventTimes("2028-02-29", "2028-02-29", true)).toEqual({
      from: Date.UTC(2028, 1, 29),
      end: Date.UTC(2028, 2, 1),
    });
  });
  it("rejects empty, invalid and inverted inputs", () => {
    expect(eventTimes("", "", true)).toHaveProperty("error");
    expect(eventTimes("2026-02-29", "2026-03-03", true)).toHaveProperty(
      "error",
    );
    expect(
      eventTimes("2026-11-02T10:00", "2026-11-02T10:00", false),
    ).toHaveProperty("error");
    expect(
      shiftEventFields("2026-11-02", "2026-11-01", true, "day", -1),
    ).toHaveProperty("error");
  });
  it("preserves local hours when moving to a new day", () => {
    expect(
      shiftEventFields("2027-03-13T09:30", "2027-03-13T10:30", false, "day", 1),
    ).toEqual({ start: "2027-03-14T09:30", last: "2027-03-14T10:30" });
  });
  it.runIf(
    Intl.DateTimeFormat().resolvedOptions().timeZone === "America/New_York",
  )("does not silently normalize a nonexistent or repeated local hour", () => {
    expect(
      shiftEventFields("2027-03-13T02:15", "2027-03-13T03:15", false, "day", 1),
    ).toHaveProperty("error");
    expect(
      shiftEventFields(
        "2027-11-07T01:50",
        "2027-11-07T02:50",
        false,
        "quarter",
        1,
      ),
    ).toHaveProperty("error");
  });
});
