import { dayMs } from "./month";

export function canEditGoogleCalendar(
  connection: { id: bigint; enabled: boolean; readOnly: boolean } | undefined,
  sources: readonly { id: bigint; writable: boolean }[],
) {
  return (
    !!connection?.enabled &&
    !connection.readOnly &&
    sources.some((source) => source.id === connection.id && source.writable)
  );
}

export type CalendarPeriod = "Month" | "Rolling" | "Week" | "Day" | "Agenda";
export const dayKey = (stamp: number) =>
  new Date(stamp).toISOString().slice(0, 10);
export function localDay(ms: number) {
  const d = new Date(ms);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}
export function localInstant(day: number, minute: number) {
  const d = new Date(day);
  return new Date(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    0,
    minute,
  ).getTime();
}
export function minutes(ms: number) {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

export function googleEventDraftUrl(day: number, minute?: number) {
  const allDay = minute === undefined;
  const start = allDay ? day : localInstant(day, minute);
  const end = start + (allDay ? dayMs : 3_600_000);
  const stamp = (ms: number) =>
    allDay
      ? dayKey(ms).replaceAll("-", "")
      : new Date(ms).toISOString().replace(/[-:]/g, "").replace(".000", "");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    dates: stamp(start) + "/" + stamp(end),
  });
  return "https://calendar.google.com/calendar/r/eventedit?" + params;
}
export function shiftDays(ms: number, days: number, allDay: boolean) {
  if (allDay) return ms + dayMs * days;
  const date = new Date(ms);
  date.setDate(date.getDate() + days);
  return date.getTime();
}
export function range(anchor: number, period: CalendarPeriod) {
  const d = new Date(anchor);
  if (period === "Day") return { first: anchor, count: 1 };
  if (period === "Week" || period === "Rolling")
    return {
      first: anchor - d.getUTCDay() * dayMs,
      count: period === "Rolling" ? 35 : 7,
    };
  const month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const count = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const padding = new Date(month).getUTCDay();
  return period === "Agenda"
    ? { first: month, count }
    : {
        first: month - padding * dayMs,
        count: Math.ceil((padding + count) / 7) * 7,
      };
}
export function step(
  anchor: number,
  period: CalendarPeriod,
  direction: number,
) {
  if (period === "Day" || period === "Week" || period === "Rolling")
    return anchor + dayMs * direction * (period === "Day" ? 1 : 7);
  const d = new Date(anchor);
  const last = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + direction + 1, 0),
  );
  return Date.UTC(
    last.getUTCFullYear(),
    last.getUTCMonth(),
    Math.min(d.getUTCDate(), last.getUTCDate()),
  );
}

export function columns<T extends { top: number; bottom: number }>(items: T[]) {
  const sorted = [...items].sort(
    (a, b) => a.top - b.top || b.bottom - a.bottom,
  );
  const result: { item: T; lane: number; count: number }[] = [];
  let group: typeof result = [],
    ends: number[] = [];
  const flush = () => {
    for (const row of group) result.push({ ...row, count: ends.length });
    group = [];
    ends = [];
  };
  for (const item of sorted) {
    if (ends.length && ends.every((end) => end <= item.top)) flush();
    let lane = ends.findIndex((end) => end <= item.top);
    if (lane < 0) lane = ends.length;
    ends[lane] = item.bottom;
    group.push({ item, lane, count: 1 });
  }
  flush();
  return result;
}

// Legacy and shared imported rows carry dates plus a pair of calendar-local clock
// labels. The importer's en-GB formatter uses GMT offsets or UK summer time.
export function importedInterval(
  startDay: number,
  lastDay: number,
  label: string,
) {
  const parts = label.split(" – ");
  function parseClock(value: string, day: number) {
    const match =
      /^(\d{2}):(\d{2}) (GMT|UTC|BST)(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(
        value,
      );
    if (!match) return NaN;
    const offset =
      match[3] === "BST"
        ? 60
        : (match[4] === "-" ? -1 : 1) *
          (Number(match[5] ?? 0) * 60 + Number(match[6] ?? 0));
    return day + (Number(match[1]) * 60 + Number(match[2]) - offset) * 60000;
  }
  if (parts.length !== 2) return;
  const start = parseClock(parts[0], startDay);
  let end = parseClock(parts[1], lastDay);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return;
  if (parts[1].startsWith("00:00") && (end <= start || lastDay > startDay))
    end += dayMs;
  return { start, end: Math.max(start, end) };
}

// Match the provider's occurrence identity and schedule. Moved exceptions and
// independent events with the same title/time must keep their own cards.
export function groupOccurrences<
  T extends {
    occurrence?: string;
    sourceId?: bigint;
    start: number;
    end: number;
    allDay: boolean;
  },
>(entries: T[]): T[][] {
  const result: T[][] = [];
  const groups = new Map<string, T[][]>();
  for (const entry of entries) {
    if (!entry.occurrence || entry.sourceId === undefined) {
      result.push([entry]);
      continue;
    }
    const key = JSON.stringify([
      entry.occurrence,
      entry.start,
      entry.end,
      entry.allDay,
    ]);
    const options = groups.get(key) ?? [];
    const match = options.find((group) =>
      group.every((other) => other.sourceId !== entry.sourceId),
    );
    if (match) {
      match.push(entry);
      continue;
    }
    const group = [entry];
    result.push(group);
    options.push(group);
    groups.set(key, options);
  }
  // Live table updates may reinsert a row at the end of the subscription snapshot.
  // Keep the representative color and the order of copy badges stable.
  for (const group of result) {
    if (group.length > 1)
      group.sort((a, b) => Number(a.sourceId! - b.sourceId!));
  }
  return result;
}
