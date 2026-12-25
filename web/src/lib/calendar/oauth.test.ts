import { afterEach, expect, test, vi } from "vitest";
import { runInNewContext } from "node:vm";
import { authorize, storageKey, takeGrant } from "./oauth";
import { calendarCallback } from "./callback";
afterEach(() => vi.unstubAllGlobals());
async function flow(target?: bigint, search = "?section=calendar") {
  const values = new Map<string, string>();
  const store = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  };
  const loc = {
    origin: "http://localhost:3001",
    pathname: "/workspace/test/settings",
    search,
    assign: vi.fn(),
    replace: vi.fn(),
  };
  vi.stubGlobal("location", loc);
  vi.stubGlobal("sessionStorage", store);
  await authorize("client", "owner", "workspace", target);
  const auth = new URL(loc.assign.mock.calls[0][0]);
  const response = calendarCallback();
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  const script = (await response.text()).match(
    /<script[^>]*>([\s\S]*?)<\/script>/,
  )![1];
  function callback(state: string) {
    loc.search = "?code=example&state=" + state;
    runInNewContext(script, {
      location: loc,
      URLSearchParams,
      URL,
      history: { replaceState() {} },
      document: { getElementById: () => ({}) },
      sessionStorage: store,
    });
  }
  return { loc, auth, store, callback };
}
test("OAuth returns once to the initiating workspace with its original verifier", async () => {
  const { auth, loc, callback } = await flow();
  expect(auth.searchParams.get("access_type")).toBe("offline");
  expect(auth.searchParams.get("scope")?.split(" ")).toEqual([
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    "https://www.googleapis.com/auth/calendar.events",
  ]);
  callback(auth.searchParams.get("state")!);
  expect(loc.replace).toHaveBeenCalledWith(
    "http://localhost:3001/workspace/test/settings?section=calendar",
  );
  const grant = JSON.parse(takeGrant("owner", "workspace")!);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(grant.verifier),
  );
  expect(Buffer.from(digest).toString("base64url")).toBe(
    auth.searchParams.get("code_challenge"),
  );
  expect(takeGrant("owner", "workspace")).toBeNull();
});
test("foreign state and a changed workspace cannot consume a Google grant", async () => {
  const { auth, loc, store, callback } = await flow();
  callback("wrong");
  expect(loc.replace).not.toHaveBeenCalled();
  expect(JSON.parse(store.getItem(storageKey)!).code).toBeUndefined();
  callback(auth.searchParams.get("state")!);
  expect(() => takeGrant("owner", "other-workspace")).toThrow(/changed/);
  expect(store.getItem(storageKey)).toBeNull();
});

test("permission refresh returns to the selected connection and drops a stale picker", async () => {
  const { auth, loc, callback } = await flow(
    42n,
    "?section=calendar&calendarPage=7&refreshCalendar=12&calendarPicker=11",
  );
  expect(auth.searchParams.get("scope")?.split(" ")).toEqual([
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    "https://www.googleapis.com/auth/calendar.events",
  ]);
  callback(auth.searchParams.get("state")!);
  expect(loc.replace).toHaveBeenCalledWith(
    "http://localhost:3001/workspace/test/settings?section=calendar&calendarPage=7&refreshCalendar=42",
  );
});

test("a fresh connection clears a previous permission refresh", async () => {
  const { auth, loc, callback } = await flow(
    undefined,
    "?section=calendar&refreshCalendar=12&calendarPicker=11",
  );
  callback(auth.searchParams.get("state")!);
  expect(loc.replace).toHaveBeenCalledWith(
    "http://localhost:3001/workspace/test/settings?section=calendar",
  );
});
