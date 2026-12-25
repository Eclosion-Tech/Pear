import { dayMs } from "./month";
import { dayKey, localDay, minutes } from "./schedule";

export function inputValue(ms: number, allDay: boolean) {
  if (allDay) return dayKey(ms);
  const min = minutes(ms);
  return (
    dayKey(localDay(ms)) +
    "T" +
    String(Math.floor(min / 60)).padStart(2, "0") +
    ":" +
    String(min % 60).padStart(2, "0")
  );
}

// Date fields are inclusive UTC calendar dates. Timed fields are local wall
// times. Reject nonexistent times instead of silently saving a different hour.
export function eventTimes(
  start: string,
  last: string,
  allDay: boolean,
): { from: number; end: number } | { error: string } {
  const from = Date.parse(start);
  const until = Date.parse(last);
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(until) ||
    inputValue(from, allDay) !== start ||
    inputValue(until, allDay) !== last
  )
    return { error: "Choose valid dates and times in your local time zone." };
  const end = until + (allDay ? dayMs : 0);
  if (end <= from) return { error: "End must follow start." };
  return { from, end };
}

export type TimeStep = "day" | "quarter";

export function shiftEventFields(
  start: string,
  last: string,
  allDay: boolean,
  unit: TimeStep,
  direction: -1 | 1,
): { start: string; last: string } | { error: string } {
  const current = eventTimes(start, last, allDay);
  if ("error" in current) return current;
  // Move by a calendar day, not 24 elapsed hours, across DST changes.
  function move(value: string) {
    if (unit === "day") {
      return (
        dayKey(Date.parse(value.slice(0, 10)) + direction * dayMs) +
        value.slice(10)
      );
    }
    return inputValue(Date.parse(value) + direction * 15 * 60_000, false);
  }
  const nextStart = move(start);
  const nextLast = move(last);
  const next = eventTimes(nextStart, nextLast, allDay);
  if ("error" in next) return next;
  if (
    unit === "quarter" &&
    (next.from - current.from !== direction * 900_000 ||
      next.end - current.end !== direction * 900_000)
  ) {
    return {
      error:
        "That time repeats when the clocks change. Choose a different time.",
    };
  }
  return { start: nextStart, last: nextLast };
}
