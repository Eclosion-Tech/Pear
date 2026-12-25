"use client";

import { useMemo } from "react";
import { tables } from "@/src/module_bindings";
import type {
  CalendarReadOnly,
  CalendarSource,
  GoogleCalendarConnection,
  Page,
} from "@/src/module_bindings/types";
import { useScopedTable } from "./useScopedTable";

export function useCalendarAccess() {
  return useScopedTable<CalendarSource>(
    tables.calendar_source,
    "SELECT * FROM calendar_source",
    () => true,
  );
}

export function useCalendarAccounts() {
  const { rows: accounts, ready: accountsReady } =
    useScopedTable<GoogleCalendarConnection>(
      tables.google_calendar_connection,
      "SELECT * FROM google_calendar_connection",
      () => true,
    );
  const { rows: preferences, ready: preferencesReady } =
    useScopedTable<CalendarReadOnly>(
      tables.calendar_read_only,
      "SELECT * FROM calendar_read_only",
      () => true,
    );
  const rows = useMemo(() => {
    const readOnly = new Set(preferences.map((row) => row.id));
    return accounts.map((account) => ({
      ...account,
      readOnly: !preferencesReady || readOnly.has(account.id),
    }));
  }, [accounts, preferences, preferencesReady]);
  return { rows, ready: accountsReady && preferencesReady };
}

export function useCalendarPages() {
  return useScopedTable<Page>(
    tables.page,
    "SELECT * FROM page",
    (page) => page.deletedAt == null,
  );
}
