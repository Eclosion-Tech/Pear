import { useEffect, useState } from "react";
import { localDay, minutes, type CalendarPeriod } from "./schedule";

export const periods: Record<CalendarPeriod, string> = {
  Month: "Month",
  Rolling: "Month · This week first",
  Week: "Week",
  Day: "Day",
  Agenda: "Agenda",
};

// A date chosen with the arrows stays put. An unpinned display follows the
// local calendar, including after sleep, timezone changes and midnight.
export function useCalendarView(databaseKey?: string) {
  const storageKey = databaseKey && "pear:calendar-view:" + databaseKey;
  const [now, setNow] = useState(Date.now);
  const [selected, selectDate] = useState<number>();
  const [period, setPeriod] = useState<CalendarPeriod>("Month");
  const [jump, setJump] = useState(0);
  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved && Object.hasOwn(periods, saved))
        setPeriod(saved as CalendarPeriod);
    } catch {
      /* Device storage is optional. */
    }
  }, [storageKey]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      timer = setTimeout(tick, 60000 - (current % 60000));
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
      window.removeEventListener("focus", tick);
    };
  }, []);

  const today = localDay(now);
  return {
    now,
    today,
    period,
    jump,
    anchor: selected ?? today,
    selectDate,
    goToday() {
      setNow(Date.now());
      selectDate(undefined);
      setJump((value) => value + 1);
    },
    choosePeriod(next: CalendarPeriod) {
      setPeriod(next);
      if (next === "Rolling") selectDate(undefined);
      if (!storageKey) return;
      try {
        localStorage.setItem(storageKey, next);
      } catch {
        /* Session only. */
      }
    },
    openDay(day: number) {
      selectDate(day === today ? undefined : day);
      // Inspecting a day shouldn't overwrite the preferred startup view.
      setPeriod("Day");
      setJump((value) => value + 1);
    },
  };
}

export const hourPixels = (touch: boolean) => (touch ? 88 : 80);

export function timeScrollOffset(
  now: number,
  hourHeight: number,
  available: number,
) {
  const target = (minutes(now) * hourHeight) / 60 - available / 3;
  return Math.max(0, Math.min(target, 24 * hourHeight - available));
}

export function monthCapacity(height: number, weeks: number, touch: boolean) {
  // Match weekday strip, cell padding/border, date line and single-line previews.
  const row = Math.floor((height - 34) / weeks);
  return Math.max(
    0,
    Math.floor((row - 9 - (touch ? 30 : 24)) / (touch ? 29 : 23)),
  );
}

export function monthPreviews<T extends { allDay: boolean; end: number }>(
  entries: T[],
  limit: number,
  now?: number,
) {
  if (now === undefined || entries.length <= limit)
    return entries.slice(0, limit);
  // Keep today's ongoing and upcoming appointments ahead of completed ones.
  const upcoming = entries.filter((e) => !e.allDay && e.end > now);
  const allDay = entries.filter((e) => e.allDay);
  const past = entries.filter((e) => !e.allDay && e.end <= now);
  return [...upcoming, ...allDay, ...past.reverse()].slice(0, limit);
}
