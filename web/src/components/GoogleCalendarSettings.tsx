"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useReducer, useSpacetimeDB } from "spacetimedb/react";
import {
  tables,
  reducers,
  type DbConnection,
  type EventContext,
} from "@/src/module_bindings";
import type {
  GoogleCalendarConnection,
  GoogleCalendarHost,
} from "@/src/module_bindings/types";
import { useWorkspace } from "@/src/providers/WorkspaceProvider";
import { authorize, takeGrant } from "@/src/lib/calendar/oauth";
import { encryptWorkerCredential } from "@/src/lib/api-endpoint/credential-envelope";
import {
  useCalendarAccess,
  useCalendarAccounts,
} from "@/src/hooks/useCalendarSources";
import { useScopedTable } from "@/src/hooks/useScopedTable";

const button =
  "rounded border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-neutral-700";
export function GoogleCalendarSettings({
  workspacePath,
}: {
  workspacePath: string;
}) {
  const { activeId } = useWorkspace();
  const { identity } = useSpacetimeDB();
  const principal = identity?.toHexString();
  if (!activeId || !principal) return <p>Connecting to workspace…</p>;
  return (
    <CalendarSettings
      key={activeId + principal}
      workspace={activeId}
      principal={principal}
      path={workspacePath}
    />
  );
}
function CalendarSettings({
  workspace,
  principal,
  path,
}: {
  workspace: string;
  principal: string;
  path: string;
}) {
  const { rows: hosts, ready } = useScopedTable<GoogleCalendarHost>(
    tables.google_calendar_host,
    "SELECT * FROM google_calendar_host",
    () => true,
  );
  const { rows: accounts, ready: accountsReady } = useCalendarAccounts();
  const { rows: sources } = useCalendarAccess();
  const googleReadOnly = new Set(
    sources.filter((source) => !source.writable).map((source) => source.id),
  );
  const { getConnection } = useSpacetimeDB();
  const connect = useReducer(reducers.connectGoogleCalendar);
  const select = useReducer(reducers.selectGoogleCalendars);
  const browse = useReducer(reducers.browseGoogleCalendars);
  const setEnabled = useReducer(reducers.setGoogleCalendarEnabled);
  const setReadOnly = useReducer(reducers.setGoogleCalendarReadOnly);
  const remove = useReducer(reducers.disconnectGoogleCalendar);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<bigint>();
  const [opening, setOpening] = useState<string>();
  const router = useRouter();
  const params = useSearchParams();
  const refreshId = params?.get("refreshCalendar");
  const pickerId = params?.get("calendarPicker");
  const recoveryPage = params?.get("calendarPage");
  const refreshTarget = accounts.find(
    (a) => String(a.id) === refreshId && a.pageId,
  );
  const ownsRecoveryPage = accounts.some(
    (a) => a.pageId && String(a.pageId) === recoveryPage,
  );
  const host = hosts[0];
  const canAuthorize = !!host && host.origin === location.origin && !busy;
  useEffect(() => {
    if (!opening) return;
    const source = accounts.find(
      (account) => account.calendarId === opening && account.pageId,
    );
    if (source?.pageId) {
      setOpening(undefined);
      router.push(path + "/" + source.pageId);
    }
  }, [opening, accounts, path, router]);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (cause) {
      setError(
        String(cause).includes("pending Google Calendar changes")
          ? "Wait for pending changes to sync before turning on read-only mode."
          : "Could not save the calendar connection. Check your workspace connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!host || !accountsReady) return;
    try {
      const grant = takeGrant(principal, workspace);
      if (grant)
        void act(async () => {
          const args = {
            encryptedCode: await encryptWorkerCredential(
              grant,
              host.publicKeyJwk,
              host.keyId,
            ),
          };
          if (!refreshId) return connect(args);
          const connection = getConnection() as DbConnection | null;
          if (!connection) throw new Error("Workspace disconnected");
          // Bind the refresh to the picker created by this grant. Other pending
          // imports in the same workspace remain independent.
          let created: bigint | undefined;
          const inserted = (
            ctx: EventContext,
            row: GoogleCalendarConnection,
          ) => {
            if (
              ctx.event.tag === "Reducer" &&
              ctx.event.value.reducer.args === args
            )
              created = row.id;
          };
          connection.db.google_calendar_connection.onInsert(inserted);
          try {
            await connection.reducers.connectGoogleCalendar(args);
          } finally {
            connection.db.google_calendar_connection.removeOnInsert(inserted);
          }
          if (created === undefined)
            throw new Error("Calendar picker unavailable");
          const url = new URL(location.href);
          url.searchParams.set("calendarPicker", String(created));
          router.replace(url.pathname + url.search);
        });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed.");
    }
  }, [
    host,
    accountsReady,
    principal,
    workspace,
    connect,
    refreshId,
    getConnection,
    router,
  ]);
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">Google Calendar</h2>
      <p className="text-sm text-neutral-500">
        Pear asks Google for permission to create and edit events. You can make
        each calendar read-only after importing it.
      </p>
      <p className="text-sm text-neutral-500">
        Each calendar gets a private database that you and workspace
        administrators can read. Sharing the database gives others access to the
        imported events.
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {recoveryPage && accountsReady && !ownsRecoveryPage && (
        <p className="text-sm">
          This session does not own the original connection. Connect Google
          Calendar to import your own copy, then select that database in your
          combined view’s Sources.
        </p>
      )}
      {ready && (!host || host.origin !== location.origin) ? (
        <p role="status">
          Google Calendar hasn’t been configured for this workspace address.
        </p>
      ) : (
        <button
          className={button}
          disabled={!canAuthorize}
          onClick={() =>
            void act(() => authorize(host.clientId, principal, workspace))
          }
        >
          Connect Google Calendar
        </button>
      )}
      {accounts.map((a) => (
        <div key={String(a.id)} className="space-y-2 rounded-lg border p-4">
          <h3 className="font-medium">{a.label || "Google account"}</h3>
          <p role="status" className="text-sm">
            {a.status}
            {a.lastSyncAt &&
              " · Last synced " + a.lastSyncAt.toDate().toLocaleString()}
          </p>
          {a.pageId && (
            <div className="space-y-1">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  aria-label={`Read-only for ${a.label || "Google Calendar"}`}
                  aria-describedby={`calendar-access-${a.id}`}
                  checked={a.readOnly || googleReadOnly.has(a.id)}
                  disabled={busy || !accountsReady || googleReadOnly.has(a.id)}
                  onChange={(event) => {
                    const readOnly = event.currentTarget.checked;
                    void act(() => setReadOnly({ id: a.id, readOnly }));
                  }}
                />
                Read-only
              </label>
              <p
                id={`calendar-access-${a.id}`}
                className="text-sm text-neutral-500"
              >
                {googleReadOnly.has(a.id)
                  ? "Google allows viewing only. If you have edit access, use Re-sync permissions."
                  : "Keep importing events without sending changes from Pear to Google."}
              </p>
            </div>
          )}
          {a.pageId && host && (
            <div className="flex gap-2">
              <button
                className={button}
                disabled={busy}
                onClick={() => void act(() => browse({ id: a.id }))}
              >
                Add calendars
              </button>
              <button
                className={button}
                disabled={!canAuthorize}
                onClick={() =>
                  void act(() =>
                    authorize(host.clientId, principal, workspace, a.id),
                  )
                }
              >
                Re-sync permissions
              </button>
            </div>
          )}
          {String(a.id) === pickerId && refreshId ? (
            <div className="space-y-2">
              {refreshTarget &&
              a.choices.some((c) => c.id === refreshTarget.calendarId) ? (
                <>
                  <p className="text-sm">
                    Apply Google’s current permissions to {refreshTarget.label}.
                    Its database, rows and notes stay in place.
                  </p>
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await select({
                          id: a.id,
                          calendars: [refreshTarget.calendarId],
                        });
                        setOpening(refreshTarget.calendarId);
                      })
                    }
                  >
                    Apply permissions
                  </button>
                </>
              ) : a.choices.length > 0 || !a.enabled ? (
                <p role="status" className="text-sm">
                  This sign-in could not refresh the original calendar.
                  Disconnect this pending connection and retry with the Google
                  account that can access it.
                </p>
              ) : null}
            </div>
          ) : (
            a.choices.length > 0 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const calendars = new FormData(e.currentTarget)
                    .getAll("calendar")
                    .map(String);
                  if (!calendars.length) {
                    setError("Choose a calendar to import.");
                    return;
                  }
                  void act(async () => {
                    await select({ id: a.id, calendars });
                    setOpening(calendars[0]);
                  });
                }}
              >
                <fieldset className="grid gap-1.5">
                  <legend className="mb-1 text-sm font-medium">
                    Calendars
                  </legend>
                  {a.choices.map((c) => (
                    <label
                      key={c.id}
                      className="flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        name="calendar"
                        value={c.id}
                        defaultChecked={c.primary}
                      />
                      {c.label}
                      {c.primary && " (primary)"}
                      <span className="text-xs text-neutral-500">
                        {accounts.some(
                          (existing) =>
                            existing.pageId && existing.calendarId === c.id,
                        )
                          ? "Existing database"
                          : "New database"}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <button className={button + " ml-2"} disabled={busy}>
                  Import calendar
                </button>
              </form>
            )
          )}
          <div className="flex flex-wrap items-center gap-3">
            {a.pageId && (
              <Link
                className="text-sm text-blue-600 hover:underline"
                href={path + "/" + a.pageId}
              >
                Open calendar
              </Link>
            )}
            {a.pageId && a.status !== "Reconnect to Google" && (
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  void act(() => setEnabled({ id: a.id, enabled: !a.enabled }))
                }
              >
                {a.enabled ? "Pause" : "Resume"}
              </button>
            )}
            {confirm === a.id ? (
              <>
                <span className="text-sm">
                  {a.pageId
                    ? "Remove this connection? Imported events and notes stay in Pear. Importing again creates a new database. To keep this database connected, use Re-sync permissions."
                    : "Remove this pending connection?"}
                </span>
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => void act(() => remove({ id: a.id }))}
                >
                  Disconnect calendar
                </button>
                <button
                  className={button}
                  onClick={() => setConfirm(undefined)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button className={button} onClick={() => setConfirm(a.id)}>
                Disconnect
              </button>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}
