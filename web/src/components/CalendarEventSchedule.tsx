"use client";
import { useState } from "react";
import { useReducer, useTable } from "spacetimedb/react";
import { reducers, tables } from "@/src/module_bindings";
import { dayMs } from "../lib/calendar/month";
import { CalendarDateFields } from "./CalendarDateFields";
import { eventTimes } from "../lib/calendar/eventTimes";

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
export function CalendarEventSchedule({
  slot,
  schedule,
}: {
  slot: Slot;
  schedule: Schedule;
}) {
  const [editing, setEditing] = useState<string>(),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const { allDay, startMs, endMs } = slot.timing;
  const movable = canMove(schedule, slot);
  const pending = schedule.changes.some(
    (c) => c.pageId === slot.pageId && c.status === "Pending",
  );
  const activeEdit = editing && editing === slot.timing.etag && movable;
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
    <section data-event-schedule className="mb-3 space-y-2 text-sm">
      <p className="text-xs text-neutral-500">
        {schedule.accounts.find((c) => c.id === slot.connectionId)?.label}
      </p>
      {activeEdit ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (saving) return;
            const form = new FormData(e.currentTarget);
            const times = eventTimes(
              String(form.get("start")),
              String(form.get("end")),
              allDay,
            );
            if ("error" in times) {
              setError(times.error);
              return;
            }
            setSaving(true);
            try {
              await reschedule(schedule, slot, times.from, times.end);
              setEditing(undefined);
              setError("");
            } catch {
              setError("Could not save. Check the event and try again.");
            } finally {
              setSaving(false);
            }
          }}
        >
          <CalendarDateFields
            start={start}
            last={allDay ? end - dayMs : end}
            allDay={allDay}
            setError={setError}
          />
          <button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save to Google"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setEditing(undefined);
              setError("");
            }}
          >
            Cancel
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span>
            {date.formatRange(start, allDay ? end - dayMs : end)}
            {allDay && " · All day"}
          </span>
          {movable && (
            <button
              className="text-blue-600"
              onClick={() => {
                setError("");
                setEditing(slot.timing.etag);
              }}
            >
              Edit time
            </button>
          )}
        </div>
      )}
      {editing && editing !== slot.timing.etag && !saving && (
        <p role="status">
          This event changed. Check the new time before editing again.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!movable && !pending && schedule.ready && (
        <p className="text-neutral-600 dark:text-neutral-400">
          {slot.timing.locked || !slot.timing.etag
            ? "This event cannot be moved in Pear."
            : "This calendar is read-only here. Check editing access in Google Calendar settings."}
        </p>
      )}
      {!activeEdit && <ChangeStatus schedule={schedule} slot={slot} />}
    </section>
  );
}
