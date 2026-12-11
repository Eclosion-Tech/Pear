"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReducer, useSpacetimeDB } from "spacetimedb/react";
import { reducers, type DbConnection } from "@/src/module_bindings";
import { createDocumentRow } from "@/src/lib/createDocumentRow";
import { dayMs } from "../lib/calendar/month";
import { googleEventDraftUrl, localInstant } from "../lib/calendar/schedule";
import { inputValue } from "./CalendarEventSchedule";

export type CalendarDestination = { pageId: bigint; label: string } & (
  | { kind: "google"; connectionId: bigint }
  | { kind: "pear"; startField: bigint; endField?: bigint }
);

export function CalendarCreateEvent({
  calendars,
  unavailable,
  openInGoogle,
  manageHref,
  day,
  minute,
  onClose,
  onSubmitted,
  onRowCreated,
}: {
  calendars: CalendarDestination[];
  unavailable: string;
  openInGoogle: boolean;
  manageHref: string;
  day: number;
  minute?: number;
  onClose: () => void;
  onSubmitted: (key: string) => void;
  onRowCreated: (rowId: bigint) => void;
}) {
  const create = useReducer(reducers.createGoogleEvent);
  const { getConnection } = useSpacetimeDB();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [requestKey] = useState(() => crypto.randomUUID().replaceAll("-", ""));
  const [targetId, setTargetId] = useState(calendars[0]?.pageId);
  const target = calendars.find((c) => c.pageId === targetId);
  const [googleAllDay, setGoogleAllDay] = useState(minute === undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const local = target?.kind === "pear";
  const allDay = local || googleAllDay;
  const start = allDay ? day : localInstant(day, minute ?? 540);
  const hasEnd =
    target?.kind === "google" || (local && target.endField !== undefined);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return createPortal(
    <dialog
      ref={dialog}
      aria-label={local ? "New row" : "New event"}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(26rem,calc(100%_-_2rem))] overflow-auto rounded-lg border border-neutral-200 bg-white p-5 text-neutral-900 shadow-xl backdrop:bg-black/45 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
      onCancel={(e) => {
        e.preventDefault();
        if (!pending.current) onClose();
      }}
    >
      {!calendars.length ? (
        <div className="grid gap-3 text-sm">
          <h2 className="text-base font-semibold">Add to calendar</h2>
          <p role="status">{unavailable}</p>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={onClose}>
              Close
            </button>
            {openInGoogle && (
              <a className="underline" href={manageHref}>
                Manage connection
              </a>
            )}
            {openInGoogle && (
              <a
                className="rounded bg-blue-600 px-3 py-1.5 text-white"
                href={googleEventDraftUrl(day, minute)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open in Google Calendar ↗
              </a>
            )}
          </div>
        </div>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (pending.current || !target) return;
            const form = new FormData(e.currentTarget);
            const title = String(form.get("title") ?? "").trim();
            const from = Date.parse(String(form.get("start")));
            const until = hasEnd ? Date.parse(String(form.get("end"))) : from;
            const end = until + (allDay ? dayMs : 0);
            if (!title || !Number.isFinite(from) || !(end > from)) {
              setError(!title ? "Enter a title." : "End must follow start.");
              return;
            }
            pending.current = true;
            setBusy(true);
            setError("");
            try {
              if (target.kind === "google") {
                await create({
                  id: target.connectionId,
                  key: requestKey,
                  title,
                  allDay,
                  startMs: BigInt(from),
                  endMs: BigInt(end),
                });
                onSubmitted(requestKey);
              } else {
                const connection = getConnection() as DbConnection | null;
                if (!connection) throw Error("Reconnect to add a row.");
                const values = [{ propertyDefinitionId: target.startField, value: { tag: "Date" as const, value: BigInt(from) } }];
                if (target.endField !== undefined && target.endField !== target.startField) {
                  values.push({ propertyDefinitionId: target.endField, value: { tag: "Date", value: BigInt(until) } });
                }
                const row = await createDocumentRow(connection, target.pageId, title, values);
                onRowCreated(row.id);
              }
              onClose();
            } catch {
              setError(
                local
                    ? "Could not create the row. Check your connection and database access."
                    : "Could not create the Google event.",
              );
            } finally {
              pending.current = false;
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm">
            <legend className="mb-3 text-base font-semibold">
              {local ? "New row" : "New event"}
            </legend>
            <input
              autoFocus
              required
              maxLength={256}
              name="title"
              placeholder={local ? "Row title" : "Event title"}
              aria-label={local ? "Row title" : "Event title"}
              className="rounded border border-neutral-300 bg-transparent px-2 py-1.5 dark:border-neutral-600"
            />
            <label className="grid gap-1">
              Calendar
              <select
                aria-label="Destination calendar"
                value={String(targetId)}
                onChange={(e) => {
                  setTargetId(BigInt(e.target.value));
                  setError("");
                }}
                className="rounded border border-neutral-300 bg-transparent px-2 py-1.5 dark:border-neutral-600"
              >
                {calendars.map((c) => (
                  <option key={String(c.pageId)} value={String(c.pageId)}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            {!local && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={googleAllDay}
                  onChange={(e) => setGoogleAllDay(e.target.checked)}
                />
                All day
              </label>
            )}
            <label className="grid gap-1">
              {hasEnd ? "Start" : "Date"}
              <input
                key={"start" + allDay}
                required
                name="start"
                type={allDay ? "date" : "datetime-local"}
                defaultValue={inputValue(start, allDay)}
              />
            </label>
            {hasEnd && (
              <label className="grid gap-1">
                End
                <input
                  key={"end" + allDay}
                  required
                  name="end"
                  type={allDay ? "date" : "datetime-local"}
                  defaultValue={inputValue(
                    allDay ? start : start + 3600000,
                    allDay,
                  )}
                />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={onClose}>
                Cancel
              </button>
              <button
                disabled={!target}
                className="rounded bg-blue-600 px-3 py-1.5 text-white"
              >
                {local ? "Create row" : "Create in Google"}
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </dialog>,
    document.body,
  );
}
