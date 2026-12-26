"use client";
import { PageMoreMenu } from "./PageMoreMenu";
import type { ContextMenuItem } from "./ContextMenu";
import {
  hourPixels,
  monthCapacity,
  monthPreviews,
  periods,
  timeScrollOffset,
  useCalendarView,
} from "../lib/calendar/viewport";
import "./calendar-viewport.css";
import { useDisplayMode } from "./DisplayMode";
import { useParams } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  useMemo,
  useState,
  type DragEvent,
} from "react";
import {
  TrellisSurface,
  type BlockRendererProps,
} from "@eclosion-tech/trellis-react";
import { useReducer, useSpacetimeDB, useTable } from "spacetimedb/react";
import { reducers, tables } from "@/src/module_bindings";
import { useCalendarPages } from "@/src/hooks/useCalendarSources";
import { useScopedTable } from "@/src/hooks/useScopedTable";
import type {
  CalendarOccurrence,
  CalendarEventColor,
  PageAccessRule,
  DatabaseView,
} from "@/src/module_bindings/types";
import type { PageRow } from "@/src/hooks/usePages";
import type {
  PropertyDefinitionRow,
  usePagePropertyValues,
} from "@/src/hooks/useDatabase";
import { dayMs, monthCatalog, monthDocument } from "../lib/calendar/month";
import { calendarSourceColors, eventStyle } from "../lib/calendar/sourceColors";
import { effectivePagePermission, pageAccessScope } from "../lib/pageAccess";
import {
  columns,
  importedInterval,
  groupOccurrences,
  dayKey,
  localDay,
  localInstant,
  minutes,
  range,
  shiftDays,
  step,
  type CalendarPeriod,
} from "../lib/calendar/schedule";
import {
  canMove,
  ChangeStatus,
  reschedule,
  useCalendarSchedule,
  type Slot,
} from "./CalendarEventSchedule";

import { EditCalendarSources } from "./CalendarViewPages";
import {
  CalendarCreateEvent,
  type CalendarDestination,
} from "./CalendarCreateEvent";

export interface CalendarConfig {
  calendarColors?: Record<string, string>;
  calendarSources?: string[];
  calendarStart?: string;
  calendarEnd?: string;
  calendarTime?: string;
}
export type CalendarCopy = { row: PageRow; label: string; color: string };
type Entry = {
  occurrence?: string;
  sourceId?: bigint;
  copies?: Entry[];
  row: PageRow;
  start: number;
  end: number;
  allDay: boolean;
  slot?: Slot;
  movable: boolean;
  color: string;
  customColor?: boolean;
  label: string;
  time: string;
};
type Drag = { entry: Entry; day: number; resize: boolean };
export type CalendarPage = {
  title: string;
  settings: ReactNode;
  template: ReactNode;
  menuItems: ContextMenuItem[];
};
const shortTime = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
const stampLabel = (day: number, options: Intl.DateTimeFormatOptions) =>
  new Date(day).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });
const control =
  "rounded border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700";
const CalendarData = createContext<{
  touch: boolean;
  fullPage: boolean;
  now: number;
  jump: number;
  count: number;
  showAgenda: (day: number) => void;
  newLabel: string;
  days: Map<string, Entry[]>;
  period: CalendarPeriod;
  today: string;
  first: number;
  open: (row: PageRow, copies?: CalendarCopy[]) => void;
  begin: (drag: Drag, e: DragEvent) => void;
  drop: (day: number, minute?: number) => void;
  drag: Drag | null;
  focus: (day: number) => void;
  create?: (day: number, minute?: number) => void;
  createdRowId?: bigint;
} | null>(null);
function Chip({
  entry,
  day,
  positioned = false,
  compact = false,
}: {
  entry: Entry;
  day: number;
  positioned?: boolean;
  compact?: boolean;
}) {
  const data = useContext(CalendarData)!;
  return (
    <div className={"relative min-w-0 " + (positioned ? "h-full" : "mt-0.5")}>
      <button
        data-calendar-entry={positioned ? "timed" : "inline"}
        draggable={!data.touch && entry.movable}
        onDragStart={(e) => data.begin({ entry, day, resize: false }, e)}
        onClick={() => data.open(entry.row, entry.copies)}
        aria-label={[
          entry.row.title,
          entry.time,
          entry.copies && entry.copies.length + " calendars",
        ]
          .filter(Boolean)
          .join(" · ")}
        title={[
          entry.row.title,
          entry.time,
          entry.copies?.map((c) => c.label).join(", ") ?? entry.label,
        ]
          .filter(Boolean)
          .join(" · ")}
        style={{
          ...eventStyle(entry),
          borderImage:
            compact && entry.copies
              ? "linear-gradient(to bottom, " +
                entry.copies
                  .map(
                    (copy, i, copies) =>
                      copy.color +
                      " " +
                      (i * 100) / copies.length +
                      "% " +
                      ((i + 1) * 100) / copies.length +
                      "%",
                  )
                  .join(", ") +
                ") 1"
              : undefined,
        }}
        className={
          "w-full overflow-hidden rounded border-l-[3px] px-1.5 text-left text-xs hover:brightness-110 " +
          (compact
            ? "flex h-full items-center gap-1 whitespace-nowrap [container-type:inline-size]"
            : positioned
              ? "block h-full align-top"
              : "block truncate py-0.5")
        }
      >
        {compact && (
          <span className="min-w-0 flex-1 truncate font-medium">
            {entry.row.title}
          </span>
        )}
        {compact && entry.time && (
          <span className="shrink-0 text-[10px] [@container(max-width:9rem)]:hidden">
            {entry.time}
          </span>
        )}
        {entry.copies && (
          <span
            className={
              "mr-1 inline-flex shrink-0 items-center gap-0.5 rounded bg-white/15 px-1 align-middle text-[10px] tabular-nums " +
              (compact ? "[@container(max-width:7rem)]:hidden" : "")
            }
            title={entry.copies.map((c) => c.label).join(", ")}
          >
            {entry.copies.slice(0, 3).map((c) => (
              <i
                key={String(c.row.id)}
                aria-hidden
                className="h-2 w-2 rounded-full ring-1 ring-black/10"
                style={{ backgroundColor: c.color }}
              />
            ))}
            <span>
              {entry.copies.length}
              <span className="sr-only"> calendars</span>
            </span>
          </span>
        )}
        {!compact && (
          <>
            {entry.time && (
              <span data-event-time className="mr-1 font-medium">
                {entry.time}{" "}
              </span>
            )}
            {entry.row.title}
          </>
        )}
      </button>
      {positioned &&
        !data.touch &&
        entry.movable &&
        entry.slot &&
        (entry.allDay || localDay(entry.end - 1) === day) && (
          <span
            draggable
            role="presentation"
            title="Drag to resize"
            onDragStart={(e) => data.begin({ entry, day, resize: true }, e)}
            className={
              "absolute inset-x-1 bottom-0 cursor-ns-resize rounded-b border-b border-current opacity-30 " +
              (compact ? "h-1" : "h-2")
            }
          />
        )}
    </div>
  );
}
function Month({ children }: BlockRendererProps) {
  const { count, touch, fullPage } = useContext(CalendarData)!;
  const grid = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(3);
  const weeks = count / 7;
  useLayoutEffect(() => {
    const element = grid.current!;
    if (!fullPage) return;
    const measure = () => {
      if (element.clientHeight)
        setCapacity(monthCapacity(element.clientHeight, weeks, touch));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [weeks, fullPage, touch]);
  return (
    <div
      ref={grid}
      data-month-grid
      className="grid grid-cols-7 border-l border-t dark:border-neutral-700"
      style={{ gridTemplateRows: `33px repeat(${weeks}, minmax(48px, 1fr))` }}
    >
      {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
        <div
          key={d}
          className="border-b border-r py-2 text-center text-xs dark:border-neutral-700"
        >
          {d}
        </div>
      ))}
      <Capacity.Provider value={capacity}>{children}</Capacity.Provider>
    </div>
  );
}
const Capacity = createContext(3);

function Day({ node }: BlockRendererProps) {
  const { date, inMonth } = JSON.parse(node.props) as {
    date: string;
    inMonth: boolean;
  };
  const data = useContext(CalendarData)!;
  const capacity = useContext(Capacity);
  const entries = data.days.get(date) ?? [];
  const stamp = Date.parse(date);
  const today = date === data.today;
  const visible = monthPreviews(
    entries,
    capacity,
    today ? data.now : undefined,
  );
  const created = entries.find((e) => e.row.id === data.createdRowId);
  if (created && visible.length && !visible.includes(created))
    visible[visible.length - 1] = created;
  const more = entries.length - visible.length;
  const day = new Date(stamp).getUTCDate();
  const label =
    day === 1 || stamp === data.first
      ? stampLabel(stamp, { month: "short", day: "numeric" })
      : day;
  return (
    <section
      data-month-cell
      data-today={today || undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) data.showAgenda(stamp);
      }}
      onDragOver={(e) => {
        if (data.drag) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        data.drop(stamp);
      }}
      aria-label={stampLabel(stamp, { dateStyle: "full" })}
      className={`min-w-0 border-b border-r p-1 dark:border-neutral-700 ${inMonth ? "" : "bg-neutral-50 dark:bg-neutral-900"}`}
    >
      <button
        data-month-date
        aria-label={`Open ${date}, ${entries.length} ${entries.length === 1 ? "event" : "events"}`}
        aria-current={today ? "date" : undefined}
        onClick={() => data.showAgenda(stamp)}
      >
        <span className="flex w-full items-center justify-between gap-0 md:gap-1">
          <span
            className={`truncate rounded-full px-1 md:px-1.5 ${today ? "bg-blue-600 text-white" : "text-neutral-500 dark:text-neutral-400"}`}
          >
            {label}
          </span>
          {more > 0 && (
            <span className="truncate text-xs text-blue-600 dark:text-blue-400">
              +{more}
              <span className="hidden md:inline"> more</span>
            </span>
          )}
        </span>
        {data.touch &&
          visible.map((entry) => (
            <span
              key={String(entry.row.id)}
              data-month-preview
              style={eventStyle(entry)}
            >
              {entry.time && (
                <span className="mr-1 text-sm font-medium">{entry.time}</span>
              )}
              {entry.row.title}
            </span>
          ))}
      </button>
      {!data.touch &&
        visible.map((entry) => (
          <Chip key={String(entry.row.id)} entry={entry} day={stamp} />
        ))}
    </section>
  );
}

function DayAgenda({ day, close }: { day: number; close: () => void }) {
  const data = useContext(CalendarData)!;
  const entries = data.days.get(dayKey(day)) ?? [];
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const label = stampLabel(day, { dateStyle: "full" });
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[min(32rem,95vw)] overflow-auto rounded-xl border border-neutral-200 bg-white p-4 text-neutral-900 shadow-xl backdrop:bg-black/45 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
          )
            close();
        }
      }}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="font-semibold">{label}</h3>
        <button className={control} onClick={close}>
          Close
        </button>
      </div>
      {entries.length === 0 && (
        <p className="py-3 text-sm">No events on this day.</p>
      )}
      {entries.map((entry) => (
        <button
          key={String(entry.row.id)}
          className="mb-2 flex min-h-11 w-full items-center gap-3 rounded-lg border-l-4 px-3 py-2 text-left text-sm"
          style={eventStyle(entry)}
          onClick={() => {
            close();
            data.open(entry.row, entry.copies);
          }}
        >
          <span className="shrink-0 tabular-nums">
            {entry.time || "All day"}
          </span>
          <span className="min-w-0 break-words">
            {entry.row.title}
            {entry.copies && (
              <small className="block">{entry.copies.length} calendars</small>
            )}
          </span>
        </button>
      ))}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button
          className={control}
          onClick={() => {
            close();
            data.focus(day);
          }}
        >
          Open day
        </button>
        {data.create && (
          <button
            className={control}
            data-calendar-create
            onClick={() => {
              close();
              data.create?.(day, 540);
            }}
          >
            {data.newLabel}
          </button>
        )}
      </div>
    </dialog>
  );
}

function HourGrid({ children }: BlockRendererProps) {
  const data = useContext(CalendarData)!;
  const hourHeight = hourPixels(data.touch);
  const dates = Array.from(
    { length: data.period === "Week" ? 7 : 1 },
    (_, i) => data.first + i * dayMs,
  );
  const hasAllDay =
    dates.some((day) => data.days.get(dayKey(day))?.some((e) => e.allDay)) ||
    !!data.drag?.entry.allDay;
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const todayColumn = dates.findIndex((day) => dayKey(day) === data.today);

  // Remember where we placed the timeline so a refresh or a minute tick
  // can't pull someone away from a time they scrolled to.
  const automaticTop = useRef<number | null>(null);
  useLayoutEffect(() => {
    const pane = scroller.current!;
    const header = heading.current!;
    const position = () => {
      const visible = pane.clientHeight - header.offsetHeight;
      if (visible <= 0) return false;
      pane.scrollTop =
        todayColumn >= 0
          ? timeScrollOffset(Date.now(), hourHeight, visible)
          : 8 * hourHeight;
      automaticTop.current = pane.scrollTop;
      if (todayColumn >= 0 && pane.scrollWidth > pane.clientWidth) {
        const cell = header.children[todayColumn + 1] as HTMLElement;
        pane.scrollLeft =
          cell.offsetLeft + (cell.offsetWidth - pane.clientWidth) / 2;
      }
      return true;
    };
    if (position()) return;
    const observer = new ResizeObserver(() => {
      if (position()) observer.disconnect();
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [data.first, data.period, data.jump, todayColumn, hourHeight]);

  useLayoutEffect(() => {
    const pane = scroller.current!;
    if (todayColumn < 0 || pane.scrollTop !== automaticTop.current) return;
    const visible = pane.clientHeight - heading.current!.offsetHeight;
    const y = (minutes(data.now) * hourHeight) / 60 - pane.scrollTop;
    if (visible > 0 && (y < 0 || y > visible - 12)) {
      pane.scrollTop = timeScrollOffset(data.now, hourHeight, visible);
      automaticTop.current = pane.scrollTop;
    }
  }, [data.now, todayColumn, hourHeight]);

  return (
    <div ref={scroller} data-calendar-hours>
      <div
        className="grid border-t dark:border-neutral-700"
        style={{
          gridTemplateColumns: `3.75rem repeat(${dates.length}, minmax(0, 1fr))`,
          minWidth: dates.length === 7 ? (data.touch ? 816 : 640) : 0,
        }}
      >
        <div
          className="sticky z-[3] col-span-full grid grid-cols-subgrid bg-white dark:bg-neutral-950"
          ref={heading}
          style={{ top: 0 }}
        >
          <div aria-hidden="true" />
          {dates.map((day) => (
            <button
              key={day}
              onClick={() => data.focus(day)}
              className={
                "border-l p-2 text-sm dark:border-neutral-700 " +
                (dayKey(day) === data.today ? "font-bold text-blue-500" : "")
              }
            >
              {stampLabel(day, {
                weekday: "short",
                month: "short",
                day: "numeric",
              })}
            </button>
          ))}
          {hasAllDay && (
            <>
              <div className="border-y px-1 py-2 text-right text-xs text-neutral-500 dark:border-neutral-700">
                All day
              </div>
              {dates.map((day) => (
                <div
                  key={day}
                  role="group"
                  aria-label={`All-day events for ${dayKey(day)}`}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) data.create?.(day);
                  }}
                  onDragOver={(e) => {
                    if (data.drag?.entry.allDay) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (data.drag?.entry.allDay) data.drop(day);
                  }}
                  className="min-h-9 max-h-[25dvh] overflow-y-auto border-y border-l p-1 dark:border-neutral-700"
                >
                  {data.days
                    .get(dayKey(day))
                    ?.filter((e) => e.allDay)
                    .map((entry) => (
                      <Chip
                        key={String(entry.row.id)}
                        entry={entry}
                        day={day}
                      />
                    ))}
                </div>
              ))}
            </>
          )}
        </div>
        <div className="relative text-right text-xs text-neutral-500">
          {Array.from({ length: 24 }, (_, h) => (
            <div key={h} className="pr-2" style={{ height: hourHeight }}>
              {String(h).padStart(2, "0")}:00
            </div>
          ))}
        </div>
        {children}
      </div>
    </div>
  );
}
function HourDay({ node }: BlockRendererProps) {
  const data = useContext(CalendarData)!,
    { date } = JSON.parse(node.props) as { date: string },
    day = Date.parse(date);
  const hourHeight = hourPixels(data.touch);
  const entries = data.days.get(date) ?? [];
  const layout = columns(
    entries
      .filter((e) => !e.allDay)
      .map((entry) => {
        // Allocate lanes using the actual touch rectangles. Two adjacent
        // short events can then sit side by side without covering one another.
        const duration = data.touch ? 30 : 15;
        const top =
          localDay(entry.start) < day
            ? 0
            : Math.min(minutes(entry.start), 1440 - duration);
        const bottom =
          localDay(entry.end) > day
            ? 1440
            : Math.min(1440, Math.max(top + duration, minutes(entry.end)));
        return { entry, top, bottom };
      }),
  );
  return (
    <div
      role="group"
      aria-label={`Timed events for ${date}`}
      data-today={date === data.today || undefined}
      className="relative min-w-0 border-l dark:border-neutral-700"
      style={{
        height: 24 * hourHeight,
        backgroundSize: `100% ${hourHeight}px`,
        backgroundImage: "linear-gradient(to top, #8884 1px, transparent 1px)",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && data.create) {
          const bounds = e.currentTarget.getBoundingClientRect();
          data.create(
            day,
            Math.min(
              1425,
              Math.floor(((e.clientY - bounds.top) / bounds.height) * 96) * 15,
            ),
          );
        }
      }}
      onDragOver={(e) => {
        if (data.drag && !data.drag.entry.allDay) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (!data.drag || data.drag.entry.allDay) return;
        const bounds = e.currentTarget.getBoundingClientRect();
        const min =
          Math.round(((e.clientY - bounds.top) / bounds.height) * 96) * 15;
        data.drop(
          day,
          Math.max(0, Math.min(data.drag.resize ? 1440 : 1425, min)),
        );
      }}
    >
      {date === data.today && (
        <div
          data-current-time
          style={{ top: (minutes(data.now) / 1440) * 100 + "%" }}
        >
          <time dateTime={new Date(data.now).toISOString()}>
            {shortTime(data.now)}
          </time>
        </div>
      )}
      {layout.map(({ item: { entry, top, bottom }, lane, count }) => (
        <div
          key={String(entry.row.id)}
          className="absolute overflow-hidden pr-px"
          style={{
            top: (top / 1440) * 100 + "%",
            height: ((bottom - top) / 1440) * 100 + "%",
            left: (lane / count) * 100 + "%",
            width: 100 / count + "%",
          }}
        >
          <Chip
            entry={entry}
            day={day}
            positioned
            compact={bottom - top <= 30}
          />
        </div>
      ))}
    </div>
  );
}
const renderers = {
  CalendarMonth: Month,
  CalendarDay: Day,
  CalendarHours: HourGrid,
  CalendarHourDay: HourDay,
};

function CalendarColorForm({
  source,
  apply,
  cancel,
}: {
  source: { name: string; color: string };
  apply: (color?: string) => Promise<void>;
  cancel: () => void;
}) {
  const [color, setColor] = useState(source.color);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(value?: string) {
    if (busy) return;
    setBusy(true);
    try {
      await apply(value);
    } catch {
      setError("Could not save this calendar color. Try again.");
      setBusy(false);
    }
  }
  return (
    <form
      className="mb-3 flex flex-wrap items-center gap-2 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(color);
      }}
    >
      <label className="flex items-center gap-2">
        {source.name} color
        <input
          type="color"
          value={color}
          disabled={busy}
          onChange={(event) => setColor(event.target.value)}
        />
      </label>
      <button disabled={busy} className={control}>
        Apply
      </button>
      <button
        type="button"
        disabled={busy}
        className={control}
        onClick={() => void submit()}
      >
        Automatic
      </button>
      <button type="button" disabled={busy} onClick={cancel}>
        Cancel
      </button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export function TrellisCalendarView({
  page,
  databaseKey,
  databaseTools,
  filtersActive,
  pageId,
  rows,
  properties,
  values,
  config,
  sourceMappings,
  save,
  open,
}: {
  page?: CalendarPage;
  databaseKey?: string;
  databaseTools?: ReactNode;
  filtersActive?: boolean;
  pageId: bigint;
  rows: PageRow[];
  properties: PropertyDefinitionRow[];
  values: ReadonlyMap<bigint, ReturnType<typeof usePagePropertyValues>>;
  config: CalendarConfig;
  sourceMappings?: ReadonlyMap<string, CalendarConfig>;
  save: (cfg: CalendarConfig) => Promise<unknown> | void;
  open: (row: PageRow, copies?: CalendarCopy[]) => void;
}) {
  const touch = useDisplayMode().mode === "touch";
  const {
    anchor,
    period,
    choosePeriod,
    today,
    now,
    jump,
    goToday,
    selectDate,
    openDay,
  } = useCalendarView(databaseKey);
  const [panel, setPanel] = useState<"page" | "calendar">();
  const [agendaDay, setAgendaDay] = useState<number>();
  const [hidden, setHidden] = useState<Set<bigint>>(new Set()),
    [drag, setDrag] = useState<Drag | null>(null);
  const [creating, setCreating] = useState<{ day: number; minute?: number }>(),
    [submitted, setSubmitted] = useState("");
  const [createdRowId, setCreatedRowId] = useState<bigint>();
  const { rows: eventColors, ready: eventColorsReady } =
    useScopedTable<CalendarEventColor>(
      tables.calendar_event_color,
      "SELECT * FROM calendar_event_color",
      () => true,
    );
  const { rows: occurrences, ready: occurrencesReady } =
    useScopedTable<CalendarOccurrence>(
      tables.calendar_occurrence,
      "SELECT * FROM calendar_occurrence",
      () => true,
    );
  const [pickMove, setPickMove] = useState<{
    copies: Entry[];
    start: number;
    end: number;
  }>();
  const [drafts] = useTable(tables.calendar_draft);
  const draft = drafts.find((d) => d.key === submitted);
  const [message, setMessage] = useState(""),
    [last, setLast] = useState<bigint>();
  const { rows: pages, ready: pagesReady } = useCalendarPages(),
    schedule = useCalendarSchedule(),
    moveRow = useReducer(reducers.moveCalendarRow);
  const base = schedule.accounts.find((s) => s.pageId === pageId);
  const combined = Array.isArray(config.calendarSources);
  const { rows: views, ready: viewsReady } = useScopedTable<DatabaseView>(
    tables.database_view,
    "SELECT * FROM database_view",
    () => true,
  );
  const available = useMemo(() => {
    const byPage = new Map(
      schedule.accounts.filter((a) => a.pageId).map((a) => [a.pageId!, a]),
    );
    // Both page and view subscriptions are filtered by the workspace's read permissions.
    const visible = new Map(pages.map((p) => [p.id, p]));
    const imported = views.flatMap((v) => {
      if (
        !v.isDefault ||
        v.viewType.tag !== "Calendar" ||
        !visible.has(v.pageId)
      )
        return [];
      let mapping: CalendarConfig;
      try {
        mapping = JSON.parse(v.config);
      } catch {
        return [];
      }
      if (!mapping?.calendarTime || !mapping.calendarStart) return [];
      const account = byPage.get(v.pageId);
      return [
        {
          id: v.pageId,
          name: visible.get(v.pageId)!.title,
          account,
          mapping,
          color:
            schedule.sources.find((s) => s.id === account?.id)?.color ??
            "#2563eb",
        },
      ];
    });
    if (!sourceMappings) return imported;
    const importedIds = new Set(imported.map((source) => source.id));
    for (const page of pages) {
      const mapping = sourceMappings.get(String(page.id));
      if (mapping && !importedIds.has(page.id)) {
        imported.push({
          id: page.id,
          name: page.title,
          mapping,
          account: undefined,
          color: "#2563eb",
        });
      }
    }
    return imported;
  }, [schedule.accounts, schedule.sources, pages, views, sourceMappings]);
  const members = useMemo(() => {
    if (!combined) return available.filter((s) => s.id === pageId);
    const selected = available.filter((s) =>
      config.calendarSources!.includes(String(s.id)),
    );
    const colors = calendarSourceColors(selected, config.calendarColors);
    return selected.map((s) => ({ ...s, color: colors.get(s.id)! }));
  }, [
    available,
    combined,
    config.calendarSources,
    config.calendarColors,
    pageId,
  ]);
  const [editingColor, setEditingColor] = useState<bigint>();
  const { slug } = useParams<{ slug?: string }>() ?? {};
  const colorSource = members.find((s) => s.id === editingColor);
  const dates = properties.filter((p) => p.propertyType.tag === "Date");
  const startId =
    dates.find((p) => String(p.id) === config.calendarStart)?.id ??
    dates[0]?.id;
  const endId = dates.find((p) => String(p.id) === config.calendarEnd)?.id;
  const { identity } = useSpacetimeDB();
  const { rows: rules, ready: rulesReady } = useScopedTable<PageAccessRule>(
    tables.page_access_rule,
    "SELECT * FROM page_access_rule",
    () => true,
  );
  const [users] = useTable(tables.user);
  const [install] = useTable(tables.module_install_meta);
  const me = identity?.toHexString();
  const privileged =
    !!me &&
    (install[0]?.publisherIdentity.toHexString() === me ||
      users.some(
        (user) =>
          user.identity.toHexString() === me &&
          user.isAuthenticated &&
          user.isAdmin,
      ));
  const destinations = useMemo(() => {
    if (!me || !pagesReady || !viewsReady || !schedule.ready || !rulesReady)
      return [];
    const candidates = combined
      ? members
      : [
          {
            id: pageId,
            name: pages.find((p) => p.id === pageId)?.title ?? "Database",
            account: base,
            mapping: {
              ...config,
              calendarStart: startId?.toString(),
              calendarEnd: endId?.toString(),
            },
          },
        ];
    return candidates.flatMap((s): CalendarDestination[] => {
      if (
        hidden.has(s.id) ||
        effectivePagePermission(
          pageAccessScope(s.id, pages, rules),
          me,
          privileged,
        ) !== "Write"
      )
        return [];
      if (s.account) {
        return s.account.enabled &&
          schedule.sources.some(
            (src) => src.id === s.account!.id && src.writable,
          )
          ? [
              {
                kind: "google",
                pageId: s.id,
                label: s.name,
                connectionId: s.account.id,
              },
            ]
          : [];
      }
      // Shared imports can expose dates and events without exposing the owner's Google connection.
      if (
        s.mapping.calendarTime ||
        available.some((a) => a.id === s.id && a.mapping.calendarTime)
      )
        return [];
      if (
        !s.mapping.calendarStart ||
        !/^[1-9]\d*$/.test(s.mapping.calendarStart)
      )
        return [];
      return [
        {
          kind: "pear",
          pageId: s.id,
          label: s.name,
          startField: BigInt(s.mapping.calendarStart),
          endField:
            s.mapping.calendarEnd &&
            /^[1-9]\d*$/.test(s.mapping.calendarEnd) &&
            s.mapping.calendarEnd !== s.mapping.calendarStart
              ? BigInt(s.mapping.calendarEnd)
              : undefined,
        },
      ];
    });
  }, [
    me,
    pagesReady,
    viewsReady,
    schedule.ready,
    rulesReady,
    combined,
    members,
    pageId,
    pages,
    base,
    config,
    startId,
    endId,
    hidden,
    rules,
    privileged,
    schedule.sources,
    available,
  ]);
  const create = (day: number, minute?: number) => setCreating({ day, minute });
  const creationReady =
    !!me && pagesReady && viewsReady && schedule.ready && rulesReady;
  const visibleSources = members.filter((source) => !hidden.has(source.id));
  const googleImport = combined
    ? visibleSources.some(
        (source) => source.account || source.mapping.calendarTime,
      )
    : !!(
        base ||
        config.calendarTime ||
        members.some((source) => source.mapping.calendarTime)
      );
  const recoverySource = combined
    ? visibleSources.find(
        (source) => source.account || source.mapping.calendarTime,
      )?.id
    : pageId;
  const settingsPath = slug
    ? `/workspace/${encodeURIComponent(slug)}/settings`
    : "/workspace/settings";
  const manageHref =
    settingsPath +
    "?section=calendar" +
    (recoverySource ? "&calendarPage=" + recoverySource : "");
  const unavailable = !creationReady
    ? "Checking calendar access…"
    : combined && !visibleSources.length
      ? "Show a source calendar to add an event."
      : googleImport
        ? "Manage your connection to enable editing in Pear, or open a draft in Google Calendar."
        : !combined && !startId
          ? "Add a Date column in Grid view to schedule a row."
          : "Adding a row requires a visible source database with a Date column and write access.";
  const { first, count } = range(anchor, period);
  const month = Date.UTC(
    new Date(anchor).getUTCFullYear(),
    new Date(anchor).getUTCMonth(),
    1,
  );
  const doc = useMemo(() => {
    const monthDoc = monthDocument(
      String(pageId),
      month,
      period === "Rolling" ? first : undefined,
    );
    if (period !== "Week" && period !== "Day") return monthDoc;
    return {
      ...monthDoc,
      rootId: "hours",
      nodes: [
        {
          id: "hours",
          type: "CalendarHours",
          parentId: null,
          props: {},
          order: 0,
        },
        ...Array.from({ length: count }, (_, i) => ({
          id: "hour:" + dayKey(first + i * dayMs),
          parentId: "hours",
          type: "CalendarHourDay",
          order: i,
          props: { date: dayKey(first + i * dayMs) },
        })),
      ],
    };
  }, [pageId, month, first, count, period]);
  // Imported rows, source colors, and occurrence identities arrive on different subscriptions.
  // Render their first frame together, including when navigating back to a warm page cache.
  const colorsReady =
    !(combined || config.calendarTime || base) ||
    (pagesReady &&
      viewsReady &&
      schedule.ready &&
      occurrencesReady &&
      eventColorsReady);
  const days = useMemo(() => {
    const result = new Map<string, Entry[]>(),
      slots = new Map(schedule.slots.map((s) => [s.pageId, s]));
    if (!colorsReady) return result;
    const sources = new Map(schedule.sources.map((s) => [s.id, s])),
      accounts = new Map(schedule.accounts.map((a) => [a.id, a]));
    const overrides = new Map(
      eventColors.map(({ pageId, color }) => [pageId, color]),
    );
    const identities = new Map(
      occurrences.map((o) => [o.pageId, o.occurrenceKey]),
    );
    const selected = new Map(members.map((source) => [source.id, source]));
    const visibleRows = combined
      ? pages.filter(
          (p) => p.parentId !== undefined && selected.has(p.parentId),
        )
      : rows;
    for (const row of visibleRows) {
      const member =
        row.parentId === undefined ? undefined : selected.get(row.parentId);
      if (member && hidden.has(member.id)) continue;
      const slot = slots.get(row.id);
      let entry: Entry;
      if (slot) {
        const custom = overrides.get(row.id);
        const { startMs, endMs, allDay } = slot.timing,
          start = Number(startMs),
          end = Number(endMs);
        entry = {
          row,
          start,
          end,
          allDay,
          slot,
          sourceId: slot.connectionId,
          occurrence: identities.get(row.id),
          movable: canMove(schedule, slot),
          customColor: !!custom,
          color:
            custom ??
            member?.color ??
            sources.get(slot.connectionId)?.color ??
            "#2563eb",
          label: member?.name ?? accounts.get(slot.connectionId)?.label ?? "",
          time: allDay ? "" : shortTime(start),
        };
      } else {
        const cells = values.get(row.id);
        const start = cells?.find((v) =>
            member
              ? String(v.propertyDefinitionId) === member.mapping.calendarStart
              : v.propertyDefinitionId === startId,
          )?.value,
          end = cells?.find((v) =>
            member
              ? String(v.propertyDefinitionId) === member.mapping.calendarEnd
              : v.propertyDefinitionId === endId,
          )?.value;
        if (start?.tag !== "Date") continue;
        const time = cells?.find(
          (v) =>
            String(v.propertyDefinitionId) ===
            (member?.mapping.calendarTime ?? config.calendarTime),
        )?.value;
        const firstDate = Math.floor(Number(start.value) / dayMs) * dayMs;
        const lastDate = Math.max(
          firstDate,
          end?.tag === "Date"
            ? Math.floor(Number(end.value) / dayMs) * dayMs
            : firstDate,
        );
        const label = time?.tag === "Text" ? time.value : "";
        const timed = importedInterval(firstDate, lastDate, label);
        entry = {
          row,
          start: timed?.start ?? firstDate,
          end: timed?.end ?? lastDate + dayMs,
          allDay: !timed,
          movable: !combined && !base && !config.calendarTime,
          color: member?.color ?? "#2563eb",
          label: member?.name ?? "",
          time: timed
            ? shortTime(timed.start)
            : label === "All day"
              ? ""
              : label.split(" – ")[0],
        };
      }
      const begin = entry.allDay ? entry.start : localDay(entry.start);
      const finish = entry.allDay
        ? entry.end - dayMs
        : localDay(Math.max(entry.start, entry.end - 1));
      for (
        let day = Math.max(first, begin);
        day <= Math.min(first + (count - 1) * dayMs, finish);
        day += dayMs
      ) {
        const key = dayKey(day),
          items = result.get(key) ?? [];
        items.push(entry);
        result.set(key, items);
      }
    }
    for (const [day, entries] of result) {
      const visible = groupOccurrences(entries).map((group) =>
        group.length === 1
          ? group[0]
          : {
              ...group[0],
              copies: group,
              movable: group.some((e) => e.movable),
            },
      );
      result.set(
        day,
        visible.sort(
          (a, b) =>
            Number(b.allDay) - Number(a.allDay) ||
            a.start - b.start ||
            a.row.title.localeCompare(b.row.title),
        ),
      );
    }
    return result;
  }, [
    occurrences,
    eventColors,
    colorsReady,
    members,
    combined,
    schedule.slots,
    schedule.sources,
    schedule.accounts,
    schedule.changes,
    rows,
    pages,
    pageId,
    base,
    values,
    hidden,
    first,
    count,
    startId,
    endId,
    config.calendarTime,
  ]);
  async function drop(day: number, minute?: number) {
    if (!drag || touch) return;
    const { entry, day: from, resize } = drag;
    setDrag(null);
    setMessage("");
    try {
      if (entry.slot) {
        const delta = (day - from) / dayMs;
        const start = resize
          ? entry.start
          : minute === undefined
            ? shiftDays(entry.start, delta, entry.allDay)
            : localInstant(day, minute);
        const end = resize
          ? localInstant(day, minute ?? 0)
          : start + entry.end - entry.start;
        if (end <= start) throw Error("End must follow start.");
        if (start === entry.start && end === entry.end) return;
        if (entry.copies) {
          setPickMove({ copies: entry.copies, start, end });
          return;
        }
        await reschedule(schedule, entry.slot, start, end);
        setLast(entry.row.id);
      } else if (startId !== undefined && day !== from)
        await moveRow({
          pageId: entry.row.id,
          startField: startId,
          endField: endId,
          days: (day - from) / dayMs,
        });
    } catch {
      setMessage(
        "Could not move the event. Check its time and editing access.",
      );
    }
  }
  const lastSlot = schedule.slots.find((s) => s.pageId === last);
  const agenda = useRef<HTMLDivElement>(null);
  const agendaReady = colorsReady && days.size > 0;
  useLayoutEffect(() => {
    const pane = agenda.current;
    if (!pane || period !== "Agenda") return;
    const target = pane.querySelector<HTMLElement>("[data-agenda-start]");
    pane.scrollTop = target
      ? target.getBoundingClientRect().top -
        pane.getBoundingClientRect().top +
        pane.scrollTop
      : 0;
  }, [period, first, today, jump, agendaReady]);
  const rolling = period === "Rolling";
  const unit = rolling ? "week" : period.toLowerCase();
  const newLabel =
    destinations.length && destinations.every((d) => d.kind === "pear")
      ? "New row"
      : "New event";
  const lastDay = first + (count - 1) * dayMs;
  const navigate = (direction: 1 | -1) => {
    const next = step(anchor, period, direction);
    selectDate(next === today ? undefined : next);
  };
  const options = () => setPanel(panel === "calendar" ? undefined : "calendar");
  const settings = () => setPanel(panel === "page" ? undefined : "page");
  return (
    <div
      data-workspace-calendar
      data-calendar-page={page ? true : undefined}
      onDragEnd={() => setDrag(null)}
    >
      <header className="flex flex-wrap items-center gap-2 py-2">
        {page && (
          <button
            onClick={settings}
            data-calendar-title
            aria-expanded={panel === "page"}
            title={page.title || "Calendar"}
          >
            {page.title || "Calendar"}
          </button>
        )}
        <h3 aria-live="polite" className="mr-auto font-semibold">
          {period === "Week" || rolling
            ? stampLabel(first, {
                month: "short",
                day: "numeric",
                ...(new Date(first).getUTCFullYear() !==
                new Date(lastDay).getUTCFullYear()
                  ? { year: "numeric" }
                  : {}),
              }) +
              " – " +
              stampLabel(lastDay, {
                month: "short",
                day: "numeric",
                year: "numeric",
              })
            : stampLabel(anchor, {
                month: "long",
                year: "numeric",
                ...(period === "Day" ? { day: "numeric" as const } : {}),
              })}
        </h3>
        <select
          className={control}
          aria-label="Calendar view"
          value={period}
          onChange={(e) => choosePeriod(e.target.value as CalendarPeriod)}
        >
          {Object.entries(periods).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button
          className={control}
          aria-label={"Previous " + unit}
          onClick={() => navigate(-1)}
        >
          ‹
        </button>
        <button className={control} onClick={goToday}>
          Today
        </button>
        <button
          className={control}
          aria-label={"Next " + unit}
          onClick={() => navigate(1)}
        >
          ›
        </button>
        {creationReady && !destinations.length && googleImport && (
          <span className="text-xs text-neutral-500">
            Read-only in this session ·{" "}
            <a className="underline" href={manageHref}>
              Manage connection
            </a>
          </span>
        )}
        {(destinations.length > 0 || (creationReady && googleImport)) && (
          <button
            data-calendar-create
            className={control}
            onClick={() => create(anchor, 540)}
          >
            {newLabel}
          </button>
        )}
        {page && (
          <>
            {(filtersActive || hidden.size > 0) && (
              <button className={control} onClick={options}>
                Filters active
              </button>
            )}
            <PageMoreMenu
              items={[
                { label: "Calendar options", onClick: options },
                { label: "Page settings", onClick: settings },
                ...page.menuItems,
              ]}
            >
              <div className="max-w-[min(90vw,22rem)] px-3">
                {page.template}
              </div>
            </PageMoreMenu>
          </>
        )}
      </header>
      {page && panel && (
        <div className="flex items-center justify-between border-b py-1 text-sm dark:border-neutral-700">
          <strong>
            {panel === "page" ? "Page settings" : "Calendar options"}
          </strong>
          <button className={control} onClick={() => setPanel(undefined)}>
            Done
          </button>
        </div>
      )}
      {panel === "page" && page && (
        <div data-calendar-panel>{page.settings}</div>
      )}
      <div data-calendar-panel hidden={!!page && panel !== "calendar"}>
        {databaseTools}
        {!base && !combined && dates.length > 0 && (
          <details>
            <summary className={control}>Date fields</summary>
            <div className="grid w-52 gap-2 rounded border p-3">
              {(["Start", "End"] as const).map((label) => (
                <label key={label}>
                  {label}{" "}
                  <select
                    value={String((label === "Start" ? startId : endId) ?? "")}
                    onChange={(e) =>
                      save({
                        ...config,
                        [label === "Start" ? "calendarStart" : "calendarEnd"]:
                          e.target.value,
                      })
                    }
                  >
                    {label === "End" && <option value="">Same day</option>}
                    {dates.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </details>
        )}
        {combined && !sourceMappings && colorsReady && (
          <EditCalendarSources
            sources={available.filter(
              (s) => s.account || members.some((m) => m.id === s.id),
            )}
            selected={members.map((s) => String(s.id))}
            save={async (ids) => {
              await save({ ...config, calendarSources: ids });
            }}
          />
        )}
        <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-neutral-500">
          <span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
          {combined &&
            colorsReady &&
            members.map((a) => (
              <div key={String(a.id)} className="flex items-center gap-1">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={!hidden.has(a.id)}
                    style={{
                      accentColor: a.color,
                    }}
                    onChange={() =>
                      setHidden((prev) => {
                        const next = new Set(prev);
                        if (next.has(a.id)) next.delete(a.id);
                        else next.add(a.id);
                        return next;
                      })
                    }
                  />
                  {a.name}
                </label>
                <button
                  type="button"
                  aria-label={`Change color for ${a.name}`}
                  title={`Change color for ${a.name}`}
                  aria-expanded={editingColor === a.id}
                  className="grid size-6 place-items-center rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onClick={() =>
                    setEditingColor(editingColor === a.id ? undefined : a.id)
                  }
                >
                  <span
                    className="size-3 rounded-full border border-black/15"
                    style={{ backgroundColor: a.color }}
                  />
                </button>
              </div>
            ))}
        </div>
        {combined && colorSource && (
          <CalendarColorForm
            key={String(colorSource.id)}
            source={colorSource}
            cancel={() => setEditingColor(undefined)}
            apply={async (value) => {
              const calendarColors = { ...config.calendarColors };
              if (value) calendarColors[String(colorSource.id)] = value;
              else delete calendarColors[String(colorSource.id)];
              if ((await save({ calendarColors })) === false)
                throw Error("Save failed");
              setEditingColor(undefined);
            }}
          />
        )}
      </div>
      {lastSlot && <ChangeStatus schedule={schedule} slot={lastSlot} />}
      {pickMove && (
        <div
          role="group"
          aria-label="Choose the calendar copy to edit"
          className="mb-2 flex flex-wrap items-center gap-2 rounded border p-2 text-sm"
        >
          <span>Apply this move to</span>
          {pickMove.copies.map((copy) => (
            <button
              className={control}
              disabled={!copy.movable}
              key={String(copy.row.id)}
              onClick={async () => {
                try {
                  await reschedule(
                    schedule,
                    copy.slot!,
                    pickMove.start,
                    pickMove.end,
                  );
                  setLast(copy.row.id);
                } catch {
                  setMessage(
                    "Could not move this copy. Check its editing access.",
                  );
                }
                setPickMove(undefined);
              }}
            >
              {copy.label}
            </button>
          ))}
          <button onClick={() => setPickMove(undefined)}>Cancel</button>
        </div>
      )}
      {message && <p role="alert">{message}</p>}
      {!startId && !base && !combined && (
        <p>Add a Date column in Grid view to place rows on the calendar.</p>
      )}
      {creating && (
        <CalendarCreateEvent
          key={destinations.length ? "writable" : "unavailable"}
          calendars={destinations}
          unavailable={unavailable}
          openInGoogle={creationReady && googleImport}
          manageHref={manageHref}
          {...creating}
          onClose={() => setCreating(undefined)}
          onSubmitted={setSubmitted}
          onRowCreated={setCreatedRowId}
        />
      )}
      {draft && (
        <p role="status">
          {draft.status === "Pending" ? "Creating in Google…" : draft.status}
        </p>
      )}
      <CalendarData.Provider
        value={{
          touch,
          fullPage: !!page,
          count,
          now,
          jump,
          newLabel,
          showAgenda: setAgendaDay,
          create,
          createdRowId,
          days,
          period,
          today: dayKey(today),
          first,
          open,
          drag,
          drop,
          focus: openDay,
          begin: (d, e) => {
            if (touch) {
              e.preventDefault();
              return;
            }
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", String(d.entry.row.id));
            setDrag(d);
          },
        }}
      >
        {agendaDay !== undefined && (
          <DayAgenda day={agendaDay} close={() => setAgendaDay(undefined)} />
        )}
        <div ref={agenda} data-calendar-body key={period}>
          {!colorsReady ? (
            <p role="status" className="py-3 text-sm text-neutral-500">
              Loading calendar…
            </p>
          ) : period === "Agenda" ? (
            <div>
              {[...days]
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([date, entries]) => (
                  <section
                    key={date}
                    data-agenda-start={date >= dayKey(today) || undefined}
                    className="mb-3"
                  >
                    <h4 className="text-sm font-semibold">
                      {stampLabel(Date.parse(date), {
                        weekday: "long",
                        month: "short",
                        day: "numeric",
                      })}
                    </h4>
                    {entries.map((entry) => (
                      <Chip
                        key={String(entry.row.id)}
                        entry={entry}
                        day={Date.parse(date)}
                      />
                    ))}
                  </section>
                ))}
              {!days.size && <p>No events this month.</p>}
            </div>
          ) : (
            <TrellisSurface
              document={doc}
              catalog={monthCatalog}
              renderers={renderers}
            />
          )}
        </div>
      </CalendarData.Provider>
    </div>
  );
}
