import { createHash } from "node:crypto";
const api = "https://www.googleapis.com/calendar/v3";
const day = 86_400_000;

export class GoogleError extends Error {
  constructor(
    readonly status: number,
    readonly reconnect = false,
  ) {
    super("Google Calendar request failed");
  }
}

export async function tokenRequest(
  clientId: string,
  secret: string,
  fields: Record<string, string>,
) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: secret,
      ...fields,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json();
  if (!response.ok || !result.access_token)
    throw new GoogleError(response.status, result.error === "invalid_grant");
  return result as {
    access_token: string;
    refresh_token?: string;
    scope?: string;
  };
}

async function list<T>(path: string, token: string, params: URLSearchParams) {
  const response = await fetch(api + path + "?" + params, {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok)
    throw new GoogleError(
      response.status,
      response.status === 401 || response.status === 404,
    );
  return (await response.json()) as {
    items?: T[];
    nextPageToken?: string;
    nextSyncToken?: string;
    timeZone?: string;
  };
}

export async function listCalendars(token: string) {
  const params = new URLSearchParams({
    minAccessRole: "reader",
    fields: "nextPageToken,items(id,summary,summaryOverride,primary)",
    maxResults: "250",
  });
  const choices = [];
  while (true) {
    const page = await list<{
      id: string;
      summary: string;
      summaryOverride?: string;
      primary?: boolean;
    }>("/users/me/calendarList", token, params);
    for (const c of page.items ?? [])
      choices.push({
        id: c.id,
        label: c.summaryOverride || c.summary || c.id,
        primary: !!c.primary,
      });
    if (!page.nextPageToken) return choices;
    params.set("pageToken", page.nextPageToken);
  }
}

type When = { date?: string; dateTime?: string; timeZone?: string };
type Event = {
  iCalUID?: string;
  colorId?: string;
  originalStartTime?: When;
  id: string;
  status?: string;
  etag?: string;
  locked?: boolean;
  organizer?: { self?: boolean };
  guestsCanModify?: boolean;
  start?: When;
  end?: When;
  summary?: string;
  location?: string;
  htmlLink?: string;
};
export function importWindow(now: Date) {
  const y = now.getUTCFullYear(),
    m = now.getUTCMonth();
  return {
    start: Date.UTC(y, m - 1, 1),
    end: Date.UTC(y, m + 13, 1),
    key: now.toISOString().slice(0, 7),
  };
}

export function calendarItem(
  event: Event,
  zone: string,
  window: ReturnType<typeof importWindow>,
) {
  const removed = {
    key: event.id,
    title: "",
    start: 0,
    end: 0,
    time: "",
    location: "",
    link: "",
    removed: true,
  };
  if (event.status === "cancelled") return removed;
  const allDay = !!event.start?.date;
  const start = Date.parse(event.start?.date ?? event.start?.dateTime ?? "");
  const end = Date.parse(event.end?.date ?? event.end?.dateTime ?? "");
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
    throw new Error("Invalid event dates");
  if (start >= window.end || (end <= window.start && start < window.start))
    return removed;
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const dateStamp = (ms: number) => {
    const parts = Object.fromEntries(
      date.formatToParts(ms).map((p) => [p.type, p.value]),
    );
    return Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
    );
  };
  const last = Math.max(start, end - 1);
  return {
    key: event.id,
    title: event.summary || "Untitled event",
    start: Math.max(0, allDay ? start : dateStamp(start)),
    end: Math.max(0, allDay ? Math.floor(last / day) * day : dateStamp(last)),
    time: allDay ? "All day" : clock.format(start) + " – " + clock.format(end),
    location: event.location ?? "",
    link: event.htmlLink?.startsWith("https://") ? event.htmlLink : "",
    removed: false,
  };
}

export type EventPalette = ReadonlyMap<string, string>;

// Google defines separate global palettes for events and calendars. Only cache
// the public ID-to-RGB mapping, never a token, calendar ID or event.
export async function eventPalette(token: string): Promise<EventPalette> {
  const colors = await resource<{
    event?: Record<string, { background?: string }>;
  }>("/colors?fields=event", token);
  const palette = new Map<string, string>();
  for (const [id, value] of Object.entries(colors.event ?? {})) {
    if (value?.background && /^#[0-9a-f]{6}$/i.test(value.background)) {
      palette.set(id, value.background.toLowerCase());
    }
  }
  if (!palette.size) throw new Error("Missing Google event colors");
  return palette;
}

export function coloredItem(
  event: Event,
  zone: string,
  window: ReturnType<typeof importWindow>,
  palette?: EventPalette,
) {
  return {
    event: timedItem(event, zone, window),
    color: event.colorId ? (palette?.get(event.colorId) ?? "") : "",
  };
}

export async function* eventPages(
  token: string,
  calendarId: string,
  cursor: string,
  window: ReturnType<typeof importWindow>,
  palette?: EventPalette,
) {
  const params = new URLSearchParams({
    singleEvents: "true",
    showDeleted: "true",
    maxResults: "100",
    fields:
      "nextPageToken,nextSyncToken,timeZone,items(id,iCalUID,colorId,originalStartTime,etag,locked,organizer/self,guestsCanModify,status,summary,start,end,location,htmlLink)",
  });
  if (cursor) params.set("syncToken", cursor);
  else {
    params.set("timeMin", new Date(window.start).toISOString());
    params.set("timeMax", new Date(window.end).toISOString());
  }
  while (true) {
    const page = await list<Event>(
      "/calendars/" + encodeURIComponent(calendarId) + "/events",
      token,
      params,
    );
    yield {
      items: (page.items ?? []).map((e) =>
        coloredItem(e, page.timeZone || "UTC", window, palette),
      ),
      cursor: page.nextSyncToken,
    };
    if (!page.nextPageToken) break;
    params.set("pageToken", page.nextPageToken);
  }
}

export function timedItem(
  event: Event,
  zone: string,
  window: ReturnType<typeof importWindow>,
) {
  const item = calendarItem(event, zone, window);
  const original = event.originalStartTime;
  const instance =
    original?.date ??
    (original?.dateTime ? new Date(original.dateTime).toISOString() : "");
  const occurrenceKey = createHash("sha256")
    .update(
      JSON.stringify([
        event.iCalUID ? "uid" : "id",
        event.iCalUID || event.id,
        instance,
      ]),
    )
    .digest("hex");
  return {
    item,
    occurrence_key: occurrenceKey,
    timing: {
      start_ms: item.removed
        ? 0
        : Date.parse(event.start!.date ?? event.start!.dateTime!),
      end_ms: item.removed
        ? 0
        : Date.parse(event.end!.date ?? event.end!.dateTime!),
      all_day: !!event.start?.date,
      etag: event.etag ?? "",
      locked:
        !!event.locked ||
        (!!event.organizer && !event.organizer.self && !event.guestsCanModify),
    },
  };
}
async function resource<T>(url: string, token: string, init: RequestInit = {}) {
  const res = await fetch(api + url, {
    ...init,
    headers: { Authorization: "Bearer " + token, ...init.headers },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new GoogleError(res.status, res.status === 401);
  return (await res.json()) as T;
}
export async function sourceDetails(token: string, calendarId: string) {
  return resource<{
    backgroundColor?: string;
    accessRole: string;
    timeZone: string;
  }>(
    "/users/me/calendarList/" +
      encodeURIComponent(calendarId) +
      "?fields=backgroundColor,accessRole,timeZone",
    token,
  );
}
export async function patchSchedule(
  token: string,
  calendar: string,
  key: string,
  expected: string,
  start: number,
  end: number,
) {
  const path =
    "/calendars/" +
    encodeURIComponent(calendar) +
    "/events/" +
    encodeURIComponent(key);
  const current = await resource<Event>(path, token);
  if (current.status === "cancelled" || !current.start || !current.end)
    throw new GoogleError(410);
  const stamp = (when: When) => Date.parse(when.date ?? when.dateTime ?? "");
  // A successful PATCH can lose its HTTP response. Replaying the exact dates is safe.
  if (stamp(current.start) === start && stamp(current.end) === end)
    return current;
  if (current.etag !== expected) throw new GoogleError(412);
  const when = (ms: number, old: When) =>
    old.date
      ? { date: new Date(ms).toISOString().slice(0, 10) }
      : { dateTime: new Date(ms).toISOString(), timeZone: old.timeZone };
  return resource<Event>(path + "?sendUpdates=all", token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "If-Match": expected },
    body: JSON.stringify({
      start: when(start, current.start),
      end: when(end, current.end),
    }),
  });
}

export type Draft = {
  key: string;
  title: string;
  start_ms: number;
  end_ms: number;
  all_day: boolean;
  connection_id: number;
};
export async function insertEvent(
  token: string,
  calendar: string,
  draft: Draft,
) {
  const path = "/calendars/" + encodeURIComponent(calendar) + "/events";
  const when = (ms: number) =>
    draft.all_day
      ? { date: new Date(ms).toISOString().slice(0, 10) }
      : { dateTime: new Date(ms).toISOString() };
  try {
    return await resource<Event>(path, token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: draft.key,
        summary: draft.title,
        start: when(draft.start_ms),
        end: when(draft.end_ms),
        extendedProperties: { private: { pearCreation: draft.key } },
      }),
    });
  } catch (e) {
    if (!(e instanceof GoogleError) || e.status !== 409) throw e;
    const existing = await resource<
      Event & { extendedProperties?: { private?: { pearCreation?: string } } }
    >(path + "/" + draft.key, token);
    if (existing.extendedProperties?.private?.pearCreation !== draft.key)
      throw e;
    return existing;
  }
}
