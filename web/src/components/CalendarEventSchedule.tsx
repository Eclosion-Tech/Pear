"use client";
import { useState } from "react";
import { useReducer, useTable } from "spacetimedb/react";
import { reducers, tables } from "@/src/module_bindings";
import { dayMs } from "../lib/calendar/month";
import { dayKey, localDay, minutes } from "../lib/calendar/schedule";

import { useCalendarAccounts } from "@/src/hooks/useCalendarSources";
import { useScopedTable } from "@/src/hooks/useScopedTable";
import type { CalendarSlot, CalendarSource } from "@/src/module_bindings/types";

export function useCalendarSchedule() {
  const { rows: slots, ready: slotsReady } = useScopedTable<CalendarSlot>(
    tables.calendar_slot,
    "SELECT * FROM calendar_slot",
    () => true,
  );
  const { rows: sources, ready: sourcesReady } = useScopedTable<CalendarSource>(
    tables.calendar_source,
    "SELECT * FROM calendar_source",
    () => true,
  );
  const { rows: accounts, ready: accountsReady } = useCalendarAccounts();
  const [changes] = useTable(tables.calendar_change);
  const send = useReducer(reducers.rescheduleGoogleEvent);
  return {
    slots,
    sources,
    accounts,
    changes,
    send,
    ready: slotsReady && sourcesReady && accountsReady,
  };
}
export type Schedule = ReturnType<typeof useCalendarSchedule>;
export type Slot = Schedule["slots"][number];
export function canMove(schedule: Schedule, slot: Slot) {
  return (
    !!slot.timing.etag &&
    !slot.timing.locked &&
    schedule.sources.some((s) => s.id === slot.connectionId && s.writable) &&
    schedule.accounts.some((a) => a.id === slot.connectionId && a.enabled) &&
    !schedule.changes.some(
      (c) => c.pageId === slot.pageId && c.status === "Pending",
    )
  );
}
export function reschedule(
  schedule: Schedule,
  slot: Slot,
  start: number,
  end: number,
) {
  return schedule.send({
    pageId: slot.pageId,
    expected: slot.timing.etag,
    startMs: BigInt(start),
    endMs: BigInt(end),
  });
}
export function ChangeStatus({
  schedule,
  slot,
}: {
  schedule: Schedule;
  slot: Slot;
}) {
  const [error, setError] = useState("");
  const change = schedule.changes.find((c) => c.pageId === slot.pageId);
  if (!change) return null;
  const undo =
    change.status === "Saved" &&
    change.savedEtag === slot.timing.etag &&
    canMove(schedule, slot);
  return (
    <span role="status" className="inline-flex items-center gap-2 text-xs">
      {error ||
        (change.status === "Pending"
          ? "Saving to Google…"
          : change.status === "Saved"
            ? "Saved to Google"
            : change.status)}
      {undo && (
        <button
          className="underline"
          onClick={() =>
            void reschedule(
              schedule,
              slot,
              Number(change.originalStart),
              Number(change.originalEnd),
            ).catch(() =>
              setError("Could not undo. Reopen the event to retry."),
            )
          }
        >
          Undo
        </button>
      )}
    </span>
  );
}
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
export function CalendarEventSchedule({
  slot,
  schedule,
}: {
  slot: Slot;
  schedule: Schedule;
}) {
  const [editing, setEditing] = useState(false),
    [error, setError] = useState("");
  const { allDay, startMs, endMs } = slot.timing;
  const start = Number(startMs),
    end = Number(endMs);
  const date = new Intl.DateTimeFormat(
    undefined,
    allDay
      ? { dateStyle: "medium", timeZone: "UTC" }
      : {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZoneName: "short",
        },
  );
  return (
    <section className="mb-3 space-y-2 text-sm">
      <p className="text-xs text-neutral-500">
        {schedule.accounts.find((c) => c.id === slot.connectionId)?.label}
      </p>
      {editing ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const from = Date.parse(String(form.get("from"))),
              to = Date.parse(String(form.get("to"))) + (allDay ? dayMs : 0);
            if (!(to > from)) {
              setError("End must follow start.");
              return;
            }
            try {
              await reschedule(schedule, slot, from, to);
              setEditing(false);
              setError("");
            } catch {
              setError("Could not save. Check the event and try again.");
            }
          }}
        >
          <input
            aria-label="Start"
            required
            type={allDay ? "date" : "datetime-local"}
            name="from"
            defaultValue={inputValue(start, allDay)}
          />
          <input
            aria-label="End"
            required
            type={allDay ? "date" : "datetime-local"}
            name="to"
            defaultValue={inputValue(allDay ? end - dayMs : end, allDay)}
          />
          <button>Save to Google</button>
          <button type="button" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span>
            {date.formatRange(start, allDay ? end - dayMs : end)}
            {allDay && " · All day"}
          </span>
          {canMove(schedule, slot) && (
            <button className="text-blue-600" onClick={() => setEditing(true)}>
              Edit time
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <ChangeStatus schedule={schedule} slot={slot} />
    </section>
  );
}
