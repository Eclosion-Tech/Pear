"use client";

import { tables } from "@/src/module_bindings";
import type {
  GoogleCalendarConnection,
  Page,
} from "@/src/module_bindings/types";
import { useScopedTable } from "./useScopedTable";

export function useCalendarAccounts() {
  return useScopedTable<GoogleCalendarConnection>(
    tables.google_calendar_connection,
    "SELECT * FROM google_calendar_connection",
    () => true,
  );
}

export function useCalendarPages() {
  return useScopedTable<Page>(
    tables.page,
    "SELECT * FROM page",
    (page) => page.deletedAt == null,
  );
}
