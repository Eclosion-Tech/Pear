// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  DisplayModeProvider,
  DisplayModeSettings,
  TouchModeSwitch,
} from "../../components/DisplayMode";
import { PageMoreMenu } from "../../components/PageMoreMenu";
import { CalendarDateFields } from "../../components/CalendarDateFields";

import { CalendarCreateEvent } from "../../components/CalendarCreateEvent";
import {
  CalendarEventSchedule,
  type Schedule,
  type Slot,
} from "../../components/CalendarEventSchedule";

import { TrellisCalendarView } from "../../components/TrellisCalendarView";
import type { PageRow } from "../../hooks/usePages";

const colorRows = vi.hoisted(() => [] as { pageId: bigint; color: string }[]);
const create = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("next/navigation", () => ({ useParams: () => ({}) }));
vi.mock("spacetimedb/react", () => ({
  useTable: () => [[]],
  useReducer: () => create,
  useSpacetimeDB: () => ({ identity: { toHexString: () => "me" } }),
}));
vi.mock("@/src/module_bindings", () => ({
  reducers: {},
  tables: {
    calendar_slot: "slot",
    calendar_source: "source",
    calendar_event_color: "eventColor",
    google_calendar_connection: "connection",
    calendar_read_only: "readOnly",
    page: "page",
  },
}));
vi.mock("@/src/hooks/useScopedTable", () => ({
  useScopedTable: (key: string) => {
    if (key === "page") return { ready: true, rows: [{ id: 1n, title: "Family" }] };
    if (key === "connection") return { ready: true, rows: [{ id: 10n, pageId: 1n, enabled: true }] };
    if (key === "eventColor") return { ready: true, rows: colorRows.slice() };
    if (key === "source") return { ready: true, rows: [{ id: 10n, writable: true, color: "#445566" }] };
    const start = BigInt(new Date().setHours(9, 0, 0, 0));
    return {
      ready: true,
      rows:
        key === "slot"
          ? [
              {
                pageId: 2n,
                connectionId: 10n,
                timing: {
                  allDay: false,
                  startMs: start,
                  endMs: start + 900000n,
                  etag: "v1",
                  locked: false,
                },
              },
            ]
          : [],
    };
  },
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  create.mockClear();
  colorRows.length = 0;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (allDay = false) =>
  act(() => {
    root.render(
      h(
        DisplayModeProvider,
        null,
        h(DisplayModeSettings),
        h(TouchModeSwitch),
        h(
          "form",
          null,
          h(CalendarDateFields, {
            allDay,
            start: allDay
              ? Date.UTC(2026, 11, 25)
              : new Date(2026, 11, 25, 9).getTime(),
            last: allDay
              ? Date.UTC(2026, 11, 25)
              : new Date(2026, 11, 25, 10).getTime(),
            setError: vi.fn(),
          }),
        ),
      ),
    );
  });

function click(label: string) {
  const btn = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === label,
  )!;
  act(() => btn.click());
}
const field = (name: string) =>
  host.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
const checked = () =>
  host.querySelector<HTMLInputElement>("input:checked")?.value;

it("defaults to Standard and changes modes without remounting or resetting an open form", () => {
  render();
  expect(checked()).toBe("standard");
  const start = field("start");
  expect(host.textContent).not.toContain("+15 min");
  click("Touch mode");
  expect(checked()).toBe("touch");
  expect(localStorage.getItem("pear:display-mode")).toBe("touch");
  const submit = vi.fn((e: Event) => e.preventDefault());
  host.querySelector("form")!.addEventListener("submit", submit);
  click("+15 min");
  click("+1 day");
  expect(field("start").value).toBe("2026-12-26T09:15");
  expect(field("end").value).toBe("2026-12-26T10:15");
  expect(submit).not.toHaveBeenCalled();
  act(() =>
    host.querySelector<HTMLInputElement>('input[value="standard"]')!.click(),
  );
  expect(field("start")).toBe(start);
  expect(start.value).toBe("2026-12-26T09:15");
  expect(localStorage.getItem("pear:display-mode")).toBe("standard");
  expect(host.textContent).not.toContain("+15 min");
});

it("restores Touch, limits all-day adjustments to days and follows other tabs", () => {
  localStorage.setItem("pear:display-mode", "touch");
  render(true);
  expect(checked()).toBe("touch");
  expect(host.textContent).not.toContain("+15 min");
  click("−1 day");
  expect(field("start").value).toBe("2026-12-24");
  expect(field("end").value).toBe("2026-12-24");
  localStorage.clear();
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
  });
  expect(checked()).toBe("standard");
  expect(field("start").value).toBe("2026-12-24");
});

it("allows session-only use when storage is blocked", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {
      throw Error("blocked");
    },
  });
  render();
  click("Touch mode");
  expect(checked()).toBe("touch");
  expect(host.textContent).toContain("Only for this session");
});

it("creates one event on the selected Google calendar only after confirmation", async () => {
  localStorage.setItem("pear:display-mode", "touch");
  const onClose = vi.fn();
  act(() => {
    root.render(
      h(
        DisplayModeProvider,
        null,
        h(CalendarCreateEvent, {
          calendars: [
            { pageId: 1n, kind: "google", connectionId: 10n, label: "Family" },
          ],
          day: Date.UTC(2026, 11, 25),
          minute: 540,
          manageHref: "/settings",
          unavailable: "",
          openInGoogle: false,
          onClose,
          onSubmitted: vi.fn(),
          onRowCreated: vi.fn(),
        }),
      ),
    );
  });
  const dialog = document.querySelector("dialog")!;
  expect(dialog.dataset.pearDisplay).toBe("touch");
  dialog.querySelector<HTMLInputElement>('input[name="title"]')!.value =
    "Garden";
  const buttons = [...dialog.querySelectorAll("button")];
  act(() => buttons.find((b) => b.textContent === "+15 min")!.click());
  expect(create).not.toHaveBeenCalled();
  await act(async () =>
    buttons.find((b) => b.textContent === "Create in Google")!.click(),
  );
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 10n,
      title: "Garden",
      allDay: false,
      startMs: BigInt(new Date(2026, 11, 25, 9, 15).getTime()),
      endMs: BigInt(new Date(2026, 11, 25, 10, 15).getTime()),
    }),
  );
  expect(onClose).toHaveBeenCalledOnce();
});

function scheduleFixture() {
  const send = vi.fn(async () => {});
  function show(readOnly = false, etag = "v1", changes: unknown[] = [], writable = true) {
    const schedule = {
      ready: true,
      accounts: [{ id: 10n, enabled: true, label: "Family", readOnly }],
      sources: [{ id: 10n, writable }],
      changes,
      send,
    } as unknown as Schedule;
    const slot = {
      pageId: 2n,
      connectionId: 10n,
      timing: {
        allDay: false,
        startMs: BigInt(new Date(2026, 11, 25, 9).getTime()),
        endMs: BigInt(new Date(2026, 11, 25, 10).getTime()),
        etag,
        locked: false,
      },
    } as Slot;
    act(() =>
      root.render(
        h(
          DisplayModeProvider,
          null,
          h(CalendarEventSchedule, { schedule, slot }),
        ),
      ),
    );
  }
  return { show, send };
}

it("moves the same event, cancels without writing and gates Undo on the saved version", async () => {
  localStorage.setItem("pear:display-mode", "touch");
  const { show, send } = scheduleFixture();
  show();
  click("Edit time");
  click("+1 day");
  click("Cancel");
  expect(send).not.toHaveBeenCalled();
  click("Edit time");
  click("+15 min");
  await act(async () => {
    host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({
    pageId: 2n,
    expected: "v1",
    startMs: BigInt(new Date(2026, 11, 25, 9, 15).getTime()),
    endMs: BigInt(new Date(2026, 11, 25, 10, 15).getTime()),
  });
  const saved = [
    {
      pageId: 2n,
      status: "Saved",
      savedEtag: "v2",
      originalStart: 1000n,
      originalEnd: 2000n,
    },
  ];
  show(false, "v2", saved);
  click("Undo");
  expect(send).toHaveBeenLastCalledWith({
    pageId: 2n,
    expected: "v2",
    startMs: 1000n,
    endMs: 2000n,
  });
  show(false, "v3", saved);
  expect(host.textContent).not.toContain("Undo");
});

it("closes the touch editor and blocks Undo when a writable calendar becomes read-only in Pear", () => {
  localStorage.setItem("pear:display-mode", "touch");
  const { show, send } = scheduleFixture();
  show();
  click("Edit time");
  click("+15 min");
  show(true, "v1", [{ pageId: 2n, status: "Saved", savedEtag: "v1" }]);
  expect(host.textContent).toContain("read-only");
  expect(host.textContent).not.toContain("Save to Google");
  expect(host.textContent).not.toContain("Undo");
  expect(send).not.toHaveBeenCalled();
});

it("does not allow edits to read-only, pending or stale copies", () => {
  const { show, send } = scheduleFixture();
  show(false, "v1", [], false);
  expect(host.textContent).toContain("read-only");
  expect(host.textContent).not.toContain("Edit time");
  show(false, "v1", [{ pageId: 2n, status: "Pending" }]);
  expect(host.textContent).toContain("Saving to Google");
  expect(host.textContent).not.toContain("Edit time");
  show();
  click("Edit time");
  show(false, "v2");
  expect(host.textContent).toContain("This event changed");
  expect(host.textContent).not.toContain("Save to Google");
  expect(send).not.toHaveBeenCalled();
});

it("keeps the selected week while disabling drag and resize only in Touch mode", () => {
  const open = vi.fn();
  act(() =>
    root.render(
      h(
        DisplayModeProvider,
        null,
        h(TouchModeSwitch),
        h(TrellisCalendarView, {
          pageId: 1n,
          rows: [{ id: 2n, parentId: 1n, title: "Garden" } as PageRow],
          properties: [],
          values: new Map(),
          config: { calendarTime: "1" },
          save: vi.fn(),
          open,
        }),
      ),
    ),
  );
  const view = host.querySelector<HTMLSelectElement>(
    '[aria-label="Calendar view"]',
  )!;
  act(() => {
    view.value = "Week";
    view.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const entry = () =>
    host.querySelector<HTMLButtonElement>('[aria-label^="Garden"]')!;
  expect(entry().getAttribute("draggable")).toBe("true");
  expect(host.querySelector('[title="Drag to resize"]')).not.toBeNull();
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="Next week"]')!.click(),
  );
  const week = host.querySelector("h3")!.textContent;
  click("Touch mode");
  expect(view.value).toBe("Week");
  expect(host.querySelector("h3")!.textContent).toBe(week);
  click("Today");
  expect(entry().getAttribute("draggable")).toBe("false");
  expect(host.querySelector('[title="Drag to resize"]')).toBeNull();
  act(() => entry().click());
  expect(open).toHaveBeenCalledOnce();
  expect(create).not.toHaveBeenCalled();
  click("Touch mode");
  expect(entry().getAttribute("draggable")).toBe("true");
});

it.each([true, false])(
  "offers a device switch with or without page layout controls (document = %s)",
  (documentPage) => {
    const toggleWidth = vi.fn();
    const onLayoutChange = vi.fn();
    act(() =>
      root.render(
        h(
          DisplayModeProvider,
          null,
          h(PageMoreMenu, {
            items: [],
            compositionLayout: documentPage
              ? { layout: "structured", onLayoutChange }
              : undefined,
            fullWidth: false,
            onToggleFullWidth: documentPage ? toggleWidth : undefined,
          }),
          h(TouchModeSwitch),
        ),
      ),
    );
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="More options"]')!
        .click(),
    );
    const device = document.querySelector(
      '[role="group"][aria-label="This device"]',
    )!;
    const touch = device.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(touch.textContent).toContain("Touch mode");
    expect(document.body.textContent?.includes("Full width")).toBe(
      documentPage,
    );
    act(() => touch.click());
    expect(touch.getAttribute("aria-checked")).toBe("true");
    expect(
      host.querySelector('[role="switch"]')!.getAttribute("aria-checked"),
    ).toBe("true");
    expect(toggleWidth).not.toHaveBeenCalled();
    expect(onLayoutChange).not.toHaveBeenCalled();
    if (documentPage) {
      const width = [
        ...document.querySelectorAll<HTMLButtonElement>('[role="switch"]'),
      ].find((b) => b.textContent === "Full width")!;
      act(() => width.click());
      expect(toggleWidth).toHaveBeenCalledOnce();
      expect(localStorage.getItem("pear:display-mode")).toBe("touch");
      expect(document.body.contains(device)).toBe(false);
    }
  },
);

function calendarPage() {
  const open = vi.fn();
  act(() =>
    root.render(
      h(
        DisplayModeProvider,
        null,
        h(TrellisCalendarView, {
          pageId: 1n,
          databaseKey: "family",
          page: {
            title: "Family",
            settings: h("div", null, "Page controls"),
            template: null,
            menuItems: [],
          },
          databaseTools: h("div", null, "Filter and sort"),
          rows: [{ id: 2n, parentId: 1n, title: "Garden" } as PageRow],
          properties: [],
          values: new Map(),
          config: { calendarTime: "1" },
          save: vi.fn(),
          open,
        }),
      ),
    ),
  );
  const view = host.querySelector<HTMLSelectElement>(
    '[aria-label="Calendar view"]',
  )!;
  const choose = (period: string) =>
    act(() => {
      view.value = period;
      view.dispatchEvent(new Event("change", { bubbles: true }));
    });
  const first = () =>
    host.querySelector("[data-month-date]")?.getAttribute("aria-label");
  return { view, choose, first, open };
}

it("rolls the top week at local midnight and restores the preferred view after inspecting a date", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 26, 23, 59, 55));
    localStorage.setItem("pear:display-mode", "touch");
    const { choose, first, view } = calendarPage();
    choose("Rolling");
    expect(first()).toContain("2026-12-20");
    expect(host.querySelectorAll("[data-month-date]")).toHaveLength(35);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(first()).toContain("2026-12-27");
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Next week"]')!
        .click(),
    );
    expect(first()).toContain("2027-01-03");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(first()).toContain("2027-01-03");
    click("Today");
    act(() =>
      host.querySelector<HTMLButtonElement>('[aria-current="date"]')!.click(),
    );
    expect(host.querySelector("dialog")?.textContent).toContain("Garden");
    click("Open day");
    expect(view.value).toBe("Day");
    act(() => root.render(null));
    const restored = calendarPage();
    expect(restored.view.value).toBe("Rolling");
    expect(restored.first()).toContain("2026-12-27");
    act(() =>
      host.querySelector<HTMLButtonElement>('[aria-current="date"]')!.click(),
    );
    act(() =>
      [...host.querySelectorAll<HTMLButtonElement>("dialog button")]
        .find((b) => b.textContent?.includes("Garden"))!
        .click(),
    );
    expect(restored.open).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it.each(["Week", "Day"])(
  "keeps the local clock visible in %s without taking over manual scrolling",
  (period) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 25, 13, 30));
      const { choose } = calendarPage();
      choose(period);
      const pane = host.querySelector<HTMLElement>("[data-calendar-hours]")!;
      Object.defineProperty(pane, "clientHeight", { value: 600 });
      click("Today");
      expect(pane.scrollTop).toBe(880);
      const clock = () => host.querySelector("time")!.dateTime;
      const initial = clock();
      act(() => {
        vi.advanceTimersByTime(60000);
      });
      expect(clock()).not.toBe(initial);
      expect(pane.scrollTop).toBe(880);
      vi.setSystemTime(new Date(2026, 11, 25, 18, 30));
      act(() => {
        window.dispatchEvent(new Event("pageshow"));
      });
      expect(pane.scrollTop).toBe(1280);
      pane.scrollTop = 100;
      act(() => {
        vi.advanceTimersByTime(60000);
      });
      expect(pane.scrollTop).toBe(100);
      click("Today");
      expect(pane.scrollTop).toBeGreaterThan(1280);
    } finally {
      vi.useRealTimers();
    }
  },
);

it("shows Google event colors in both month grids, details, week, day and agenda", () => {
  localStorage.setItem("pear:display-mode", "touch");
  colorRows.push({pageId:2n,color:"#ee9900"});
  const {choose}=calendarPage();
  const accent=(selector:string)=>host.querySelector<HTMLElement>(selector)!.style.borderInlineStartColor;
  const expected=document.createElement("div");
  expected.style.borderInlineStartColor="#ee9900";
  for(const period of ["Month","Rolling"]){
    choose(period);
    expect(accent("[data-month-preview]")).toBe(expected.style.borderInlineStartColor);
  }
  act(()=>host.querySelector<HTMLButtonElement>('[aria-current="date"]')!.click());
  expect(accent('dialog button[style]')).toBe(expected.style.borderInlineStartColor);
  click("Close");
  for(const period of ["Week","Day","Agenda"]){
    choose(period);
    expect(accent("[data-calendar-entry]")).toBe(expected.style.borderInlineStartColor);
  }
  colorRows.length=0;
  expected.style.borderInlineStartColor="#445566";
  choose("Month");
  expect(accent("[data-month-preview]")).toBe(expected.style.borderInlineStartColor);
  expect(create).not.toHaveBeenCalled();
});
