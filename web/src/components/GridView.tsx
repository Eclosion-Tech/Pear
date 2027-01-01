"use client";

import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, type RefObject } from "react";
import { useParams, useRouter } from "next/navigation";
import { databaseScrollPosition, restoreDatabaseScroll, type DatabaseScrollPosition } from "@/src/lib/databaseScroll";
import { blockReferenceHref } from "@/src/lib/blockReferenceLink";
import { useTable, useSpacetimeDB } from "spacetimedb/react";
import { tables, type DbConnection } from "@/src/module_bindings";
import {
  useChildPages,
  useCreatePage,
  useAddProperty,
  useCreateDatabaseSchema,
  useCreateView,
  useSetPropertyValue,
  useDeletePage,
  useDeleteSelectedPages,
  useUpdatePageTitle,
} from "@/src/hooks/usePages";
import type { PageRow } from "@/src/hooks/usePages";
import { useUsers, type UserRow } from "@/src/hooks/useUser";
import {
  useDatabaseSchema,
  useDatabaseViews,
  usePropertyDefinitions,
  usePagePropertyValues,
  useClearPropertyValue,
  useDeleteProperty,
  useReorderProperty,
  useRenameProperty,
  useUpdatePropertyType,
  useUpdatePropertyConfig,
  useUpdateViewConfig,
  useUpdateDatabaseSchemaConfig,
} from "@/src/hooks/useDatabase";
import type { PropertyDefinitionRow } from "@/src/hooks/useDatabase";
import { PropertyCell } from "./PropertyCell";
import { initialFilteredValue, cellPredicate, inputCell, type FilterOperator, type FilterRule } from "@/src/lib/filteredRow";
import type { PropertyValue } from "@/src/module_bindings/types";
import { createDocumentRow } from "@/src/lib/createDocumentRow";
import {
  buildSiblingValues,
  parseSelectConfig,
  serializeSelectConfig,
  parseOptionFormula,
  getOptionColorClass,
  COLOR_KEYS,
  OPTION_CHIP_CLASSES,
  SWATCH_BG_CLASSES,
  type SelectOptionCondition,
  type OptionColorKey,
} from "@/src/lib/formulaEval";
import {
  getDefaultExpr,
  mergeDefaultIntoConfig,
  getFormulaHints,
  resolveDefault,
} from "@/src/lib/propertyDefaults";
import { RowDetailModal } from "./RowDetailModal";
import { DatabaseLayoutPicker, databaseLayout, type DatabaseViewMode } from "./DatabaseLayoutPicker";
import { TrellisCalendarView, type CalendarCopy, type CalendarConfig, type CalendarPage } from "./TrellisCalendarView";
import { BoardView } from "./BoardView";
import {
  PropertyTypePicker,
  type PropertyTypeTag,
} from "./PropertyTypePicker";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FloatingPopup } from "./FloatingPopup";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";

// ──── Filter types & helpers ──────────────────────────────────────────────────

// ──── Sort types & helpers ────────────────────────────────────────────────────

interface SortRule {
  id: string;
  propertyId: bigint | null; // null = row title
  direction: "asc" | "desc";
}

function compareForSort(
  a: PageRow,
  b: PageRow,
  rule: SortRule,
  valueByPageProp: ReadonlyMap<string, PropValRow>,
): number {
  const dir = rule.direction === "asc" ? 1 : -1;

  if (rule.propertyId === null) {
    return dir * (a.title ?? "").localeCompare(b.title ?? "");
  }

  const aEntry = valueByPageProp.get(`${a.id}|${rule.propertyId}`);
  const bEntry = valueByPageProp.get(`${b.id}|${rule.propertyId}`);

  // Rows missing a value sort last regardless of direction
  if (!aEntry && !bEntry) return 0;
  if (!aEntry) return 1;
  if (!bEntry) return -1;

  const av = aEntry.value;
  const bv = bEntry.value;
  if (av.tag !== bv.tag) return 0;

  switch (av.tag) {
    case "Text": case "Select": case "Url":
      return dir * (av.value as string).localeCompare(bv.value as string);
    case "Number":
      return dir * ((av.value as number) - (bv.value as number));
    case "Date":
      return dir * (Number(av.value as bigint) - Number(bv.value as bigint));
    case "Checkbox":
      return dir * ((av.value ? 1 : 0) - (bv.value ? 1 : 0));
    case "MultiSelect": {
      const af = (av.value as string[])[0] ?? "";
      const bf = (bv.value as string[])[0] ?? "";
      return dir * af.localeCompare(bf);
    }
    case "Relation":
      return dir * ((av.value as bigint[]).length - (bv.value as bigint[]).length);
    default:
      return 0;
  }
}

const OP_LABELS: Record<FilterOperator, string> = {
  contains: "contains",
  does_not_contain: "does not contain",
  is: "is",
  is_not: "is not",
  equals: "=",
  not_equals: "≠",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  is_empty: "is empty",
  is_not_empty: "is not empty",
  checked: "is checked",
  unchecked: "is unchecked",
  before: "before",
  after: "after",
  on: "on",
};

function opsForType(type: string): FilterOperator[] {
  switch (type) {
    case "Number":
      return ["equals", "not_equals", "gt", "gte", "lt", "lte", "is_empty", "is_not_empty"];
    case "Select":
      return ["is", "is_not", "is_empty", "is_not_empty"];
    case "MultiSelect":
      return ["contains", "does_not_contain", "is_empty", "is_not_empty"];
    case "Checkbox":
      return ["checked", "unchecked"];
    case "Date":
      return ["before", "after", "on", "is_empty", "is_not_empty"];
    case "Relation":
      return ["contains", "does_not_contain", "is_empty", "is_not_empty"];
    case "Person":
    case "Text":
    case "Url":
    default:
      return ["contains", "does_not_contain", "is", "is_not", "is_empty", "is_not_empty"];
  }
}

const TITLE_OPS: FilterOperator[] = [
  "contains", "does_not_contain", "is", "is_not", "is_empty", "is_not_empty",
];

function needsValueInput(op: FilterOperator): boolean {
  return !["is_empty", "is_not_empty", "checked", "unchecked"].includes(op);
}

function parseConfig(cfg: string): Record<string, unknown> {
  try { return JSON.parse(cfg); } catch { return {}; }
}

function configOptions(cfg: string): string[] {
  const parsed = parseConfig(cfg);
  return Array.isArray(parsed.options) ? (parsed.options as string[]) : [];
}

/** One row's property values, same element type as `usePagePropertyValues`. */
type RowPropertyValues = ReturnType<typeof usePagePropertyValues>;
type PropValRow = RowPropertyValues[number];
const NO_ROW_VALUES: RowPropertyValues = [];

// ─── View config (column widths) ──────────────────────────────────────────────

const NAME_COL_KEY = "__name";
const DEFAULT_NAME_WIDTH = 224;  // w-56
const DEFAULT_COL_WIDTH  = 160;
const MIN_COL_WIDTH      = 60;

export interface ViewConfig extends CalendarConfig {
  layout?: DatabaseViewMode;
  columnWidths?: Record<string, number>;
  boardGroupByPropertyId?: string; // property definition id as string (bigint serialization)
}
function parseViewConfig(raw: string): ViewConfig {
  try { return JSON.parse(raw) as ViewConfig; } catch { return {}; }
}
function serializeViewConfig(cfg: ViewConfig): string {
  return JSON.stringify(cfg);
}

// ─────────────────────────────────────────────────────────────────────────────


export type EmbeddedDatabaseView = {
  layout: DatabaseViewMode;
  overrides?: ViewConfig;
  updateSettings: (patch: ViewConfig) => Promise<boolean> | void;
  sourceMappings?: ReadonlyMap<string, CalendarConfig>;
  viewId?: string;
  columns?: string[];
};

type DatabaseReturnView = {
  databaseKey: string;
  href: string;
  position: DatabaseScrollPosition;
  viewMode: DatabaseViewMode;
  activeFilters: FilterRule[];
  activeSort: SortRule[];
  filterBarOpen: boolean;
  sortBarOpen: boolean;
};

interface GridViewProps {
  page: PageRow;
  databaseKey: string;
  scrollPane: HTMLElement | null;
  embedded?: EmbeddedDatabaseView;
  calendarPage?: CalendarPage & { onActive: (active: boolean) => void };
}

export function GridView({ page, databaseKey, scrollPane, embedded, calendarPage }: GridViewProps) {
  const router = useRouter();
  const { slug } = useParams<{ slug?: string }>() ?? {};
  const [returnView] = useState(() => {
    if (typeof window === "undefined") return undefined;
    const saved: DatabaseReturnView | undefined = window.history.state?.pearDatabaseView;
    return saved?.databaseKey === databaseKey && saved.href === window.location.href ? saved : undefined;
  });
  const { schema, isReady: schemaReady } = useDatabaseSchema(page.id);
  const properties = usePropertyDefinitions(schema?.id ?? BigInt(0));
  const { children: rows } = useChildPages(page.id);
  const { views, isReady: viewsReady } = useDatabaseViews(page.id);
  const view = views.find(v => String(v.id) === embedded?.viewId) ?? views.find(v => v.isDefault) ?? views[0] ?? null;
  const rootRef = useRef<HTMLDivElement>(null);
  const embeddedRef = useRef(embedded);
  embeddedRef.current = embedded;
  const defaultViewPendingRef = useRef(false);
  const { identity, getConnection, isActive } = useSpacetimeDB();

  const createPage = useCreatePage();
  const addProperty = useAddProperty();
  const createSchema = useCreateDatabaseSchema();
  const createView = useCreateView();
  const updateViewConfig = useUpdateViewConfig();
  const updateSchemaConfig = useUpdateDatabaseSchemaConfig();

  // Databases created by agents/MCP already have a schema, so they skip the
  // browser's brand-new-DB seeding path below. Ensure those databases still
  // receive the default view that persists board group-by and column config.
  useEffect(() => {
    if (view || embedded) {
      defaultViewPendingRef.current = false;
      return;
    }
    if (
      !schemaReady ||
      !viewsReady ||
      !schema ||
      defaultViewPendingRef.current
    ) {
      return;
    }
    defaultViewPendingRef.current = true;
    createView({
      pageId: page.id,
      name: "Default Grid",
      viewType: { tag: "Grid" },
      ownerIdentity: undefined,
    });
  }, [createView, page.id, schema, schemaReady, view, viewsReady]);

  // Name column default
  const [nameDefaultOpen, setNameDefaultOpen] = useState(false);
  const [nameDefaultDraft, setNameDefaultDraft] = useState("");
  const nameColRef = useRef<HTMLTableCellElement>(null);
  const currentNameDefault = schema?.config ? getDefaultExpr(schema.config) : null;

  // ── Column widths ───────────────────────────────────────────────────────────
  const [colWidths, setColWidths] = useState<Record<string, number>>({});
  const colWidthsRef = useRef(colWidths);
  colWidthsRef.current = colWidths;
  const viewRef = useRef(view);
  viewRef.current = view;
  const updateViewConfigRef = useRef(updateViewConfig);
  updateViewConfigRef.current = updateViewConfig;

  // Hydrate widths from persisted view config whenever the view first arrives
  useEffect(() => {
    if (!view?.config) return;
    const parsed = parseViewConfig(view.config);
    setColWidths(embedded?.overrides?.columnWidths ?? parsed.columnWidths ?? {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.id, embedded?.overrides?.columnWidths]);

  // Stable drag state lives in a ref so mouse handlers don't go stale
  const dragRef = useRef<{ key: string; startX: number; startWidth: number } | null>(null);
  const [isResizing, setIsResizing] = useState(false);

  function startColResize(key: string, clientX: number, currentWidth: number) {
    dragRef.current = { key, startX: clientX, startWidth: currentWidth };
    setIsResizing(true);
  }

  function saveColWidths(widths: Record<string, number>) {
    if (embeddedRef.current) { embeddedRef.current.updateSettings({ columnWidths: widths }); return; }
    const v = viewRef.current;
    if (!v) return;
    const existing = parseViewConfig(v.config);
    updateViewConfigRef.current({
      viewId: v.id,
      config: serializeViewConfig({ ...existing, columnWidths: widths }),
    });
  }

  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      if (!dragRef.current) return;
      const { key, startX, startWidth } = dragRef.current;
      const next = Math.max(MIN_COL_WIDTH, startWidth + e.clientX - startX);
      setColWidths((prev) => ({ ...prev, [key]: next }));
    }
    function onMouseUp() {
      if (!dragRef.current) return;
      dragRef.current = null;
      setIsResizing(false);
      saveColWidths(colWidthsRef.current);
    }
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Table ref for auto-fit measurement
  const tableRef = useRef<HTMLTableElement>(null);

  function autoFitColumn(key: string) {
    if (!tableRef.current) return;
    const dp = localPropOrderRef.current
      ? localPropOrderRef.current
          .map((id) => propertiesRef.current.find((p) => p.id === id))
          .filter(Boolean)
      : propertiesRef.current;
    const allKeys = [NAME_COL_KEY, ...dp.map((p) => String(p!.id))];
    const colIdx = allKeys.indexOf(key);
    if (colIdx < 0) return;
    const cells = tableRef.current.querySelectorAll<HTMLElement>(
      `tr > :nth-child(${colIdx + 1})`
    );
    let maxW = MIN_COL_WIDTH;
    cells.forEach((cell) => { maxW = Math.max(maxW, cell.scrollWidth); });
    const next = { ...colWidthsRef.current, [key]: maxW };
    setColWidths(next);
    saveColWidths(next);
  }

  // ── Column reorder ──────────────────────────────────────────────────────────
  const reorderProperty = useReorderProperty();
  const propertiesRef = useRef(properties);
  propertiesRef.current = properties;

  const [localPropOrder, setLocalPropOrder] = useState<bigint[] | null>(null);
  const localPropOrderRef = useRef(localPropOrder);
  localPropOrderRef.current = localPropOrder;

  const displayProperties = useMemo(() => {
    if (embedded?.columns) return properties.filter(prop => embedded.columns!.includes(String(prop.id)));
    if (!localPropOrder) return properties;
    return localPropOrder
      .map((id) => properties.find((p) => p.id === id))
      .filter((p): p is NonNullable<PropertyDefinitionRow> => p != null);
  }, [localPropOrder, properties, embedded?.columns]);

  const [draggingColKey, setDraggingColKey] = useState<string | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);

  const colDragRef = useRef<{
    key: string;
    fromIdx: number;
    startX: number;
    startY: number;
    started: boolean;
  } | null>(null);

  function computeDragOverIdx(clientX: number): number {
    if (!tableRef.current) return 0;
    const dp = localPropOrderRef.current
      ? localPropOrderRef.current
          .map((id) => propertiesRef.current.find((p) => p.id === id))
          .filter(Boolean)
      : propertiesRef.current;
    const rect = tableRef.current.getBoundingClientRect();
    let x = rect.left + (colWidthsRef.current[NAME_COL_KEY] ?? DEFAULT_NAME_WIDTH);
    for (let i = 0; i < dp.length; i++) {
      const pw = colWidthsRef.current[String(dp[i]!.id)] ?? DEFAULT_COL_WIDTH;
      if (clientX < x + pw / 2) return i;
      x += pw;
    }
    return dp.length;
  }

  function startColDrag(key: string, fromIdx: number, clientX: number, clientY: number) {
    colDragRef.current = { key, fromIdx, startX: clientX, startY: clientY, started: false };
  }

  // Delegating-ref pattern: always calls the freshest closure
  const colDragHandlersRef = useRef({ onMouseMove: (_e: MouseEvent) => {}, onMouseUp: (_e: MouseEvent) => {} });
  colDragHandlersRef.current = {
    onMouseMove(e: MouseEvent) {
      if (!colDragRef.current) return;
      const { startX, startY, key } = colDragRef.current;
      if (!colDragRef.current.started) {
        if (Math.abs(e.clientX - startX) < 5 && Math.abs(e.clientY - startY) < 5) return;
        colDragRef.current.started = true;
        setDraggingColKey(key);
        setLocalPropOrder(propertiesRef.current.map((p) => p.id));
      }
      setGhostPos({ x: e.clientX, y: e.clientY });

      // Live reorder: move the column into its new slot as the cursor crosses midpoints
      const fromIdx = colDragRef.current.fromIdx;
      const overIdx = computeDragOverIdx(e.clientX);
      if (overIdx !== fromIdx && overIdx !== fromIdx + 1) {
        const currentOrder = localPropOrderRef.current ?? propertiesRef.current.map((p) => p.id);
        const ids = [...currentOrder];
        const [moved] = ids.splice(fromIdx, 1);
        const insertAt = overIdx > fromIdx ? overIdx - 1 : overIdx;
        ids.splice(insertAt, 0, moved);
        setLocalPropOrder(ids);
        colDragRef.current.fromIdx = insertAt; // track new position synchronously
      }
    },
    onMouseUp(_e: MouseEvent) {
      if (!colDragRef.current) return;
      const { started } = colDragRef.current;
      colDragRef.current = null;
      if (!started) { setLocalPropOrder(null); setDraggingColKey(null); setDragOverIdx(null); setGhostPos(null); return; }
      // Persist whatever order the live drag ended on
      const finalOrder = localPropOrderRef.current;
      if (finalOrder) {
        finalOrder.forEach((id, i) => {
          reorderProperty({ propertyDefinitionId: id, newOrder: i * 1000 });
        });
      }
      setLocalPropOrder(null);
      setDraggingColKey(null);
      setDragOverIdx(null);
      setGhostPos(null);
    },
  };

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => colDragHandlersRef.current.onMouseMove(e);
    const onMouseUp   = (e: MouseEvent) => colDragHandlersRef.current.onMouseUp(e);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup",   onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup",   onMouseUp);
    };
  }, []);

  const [calendarCopies,setCalendarCopies]=useState<CalendarCopy[]>();
  const [selectedRow, setSelectedRow] = useState<PageRow | null>(null);

  // Two-phase seed for brand-new databases.
  // Phase 1: detect no schema → create schema + view.
  // Phase 2: schema arrives in subscription → add 3 columns + 3 rows.
  const seedingRef = useRef<"idle" | "schema-pending" | "done">("idle");

  useEffect(() => {
    if (embedded || !schemaReady || schema || seedingRef.current !== "idle") return;
    seedingRef.current = "schema-pending";
    createSchema({ pageId: page.id, name: page.title });
    if (!defaultViewPendingRef.current) {
      defaultViewPendingRef.current = true;
      createView({
        pageId: page.id,
        name: "Default Grid",
        viewType: { tag: "Grid" },
        ownerIdentity: undefined,
      });
    }
  }, [schemaReady, schema]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (seedingRef.current !== "schema-pending" || !schema) return;
    seedingRef.current = "done";
    const sid = schema.id;
    addProperty({ schemaId: sid, name: "Name",   propertyType: { tag: "Text" },   config: "{}" });
    addProperty({ schemaId: sid, name: "Tags",   propertyType: { tag: "Select" }, config: '{"options":["Todo","In Progress","Done"]}' });
    addProperty({ schemaId: sid, name: "Notes",  propertyType: { tag: "Text" },   config: "{}" });
    createPage({ parentId: page.id, pageType: { tag: "Doc" }, title: "Untitled" });
    createPage({ parentId: page.id, pageType: { tag: "Doc" }, title: "Untitled" });
    createPage({ parentId: page.id, pageType: { tag: "Doc" }, title: "Untitled" });
  }, [schema]); // eslint-disable-line react-hooks/exhaustive-deps

  // Add-column wizard state
  const [addStep, setAddStep] = useState<"idle" | "pick-type" | "name" | "relation-target">("idle");
  const [pendingType, setPendingType] = useState<PropertyTypeTag>("Text");
  const [newPropName, setNewPropName] = useState("");
  const [newPropDefault, setNewPropDefault] = useState("");
  const [relationTargetId, setRelationTargetId] = useState<bigint | null>(null);
  const addAnchorRef = useRef<HTMLButtonElement>(null);

  // All Database pages for Relation target picker; users for Person cells.
  // Both subscribed once here and threaded to every cell (ticket 14379).
  // The current database is included so a relation can target its own rows.
  const [allPages] = useTable(tables.page);
  const { users } = useUsers();
  const databasePages = allPages.filter(
    (p) => p.pageType.tag === "Database" && !p.deletedAt
  );

  // ── Filtering ───────────────────────────────────────────────────────────────
  const [allPropertyValues] = useTable(tables.page_property_value);
  const [activeFilters, setActiveFilters] = useState<FilterRule[]>(returnView?.activeFilters ?? []);
  const [filterBarOpen, setFilterBarOpen] = useState(returnView?.filterBarOpen ?? false);

  // Two indexes built in one pass so nothing below scans the whole
  // (workspace-wide) value table: per-row slices for GridRow/ListCellValue,
  // and a `${pageId}|${propId}` lookup for filter/sort/fill predicates —
  // .find() inside a sort comparator is O(rows log rows × table).
  const valuesByPage = useMemo(() => {
    const map = new Map<bigint, RowPropertyValues>();
    for (const v of allPropertyValues) {
      const list = map.get(v.pageId);
      if (list) list.push(v);
      else map.set(v.pageId, [v]);
    }
    return map;
  }, [allPropertyValues]);

  const valueByPageProp = useMemo(() => {
    const map = new Map<string, PropValRow>();
    for (const v of allPropertyValues) {
      map.set(`${v.pageId}|${v.propertyDefinitionId}`, v);
    }
    return map;
  }, [allPropertyValues]);

  const filteredRows = useMemo(() => {
    if (activeFilters.length === 0) return rows;
    const predicates = activeFilters.map((filter) => {
      const prop = properties.find((p) => p.id === filter.propertyId);
      const matches = cellPredicate(filter, prop?.propertyType.tag ?? "Text", users);
      return (row: PageRow) => matches(filter.propertyId === null
        ? { tag: "Text", value: row.title ?? "" }
        : valueByPageProp.get(`${row.id}|${filter.propertyId}`)?.value);
    });
    return rows.filter((row) => predicates.every((matches) => matches(row)));
  }, [rows, activeFilters, valueByPageProp, properties, users]);

  function addFilter() {
    const firstProp = properties[0] ?? null;
    const propId = firstProp ? firstProp.id : null;
    const ops = propId ? opsForType(firstProp!.propertyType.tag) : TITLE_OPS;
    setActiveFilters((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random()}`, propertyId: propId, operator: ops[0], value: "" },
    ]);
  }

  function removeFilter(id: string) {
    setActiveFilters((prev) => prev.filter((f) => f.id !== id));
  }

  function updateFilter(id: string, changes: Partial<FilterRule>) {
    setActiveFilters((prev) =>
      prev.map((f) => {
        if (f.id !== id) return f;
        const updated = { ...f, ...changes };
        if ("propertyId" in changes) {
          const prop = properties.find((p) => p.id === changes.propertyId);
          const ops = prop ? opsForType(prop.propertyType.tag) : TITLE_OPS;
          updated.operator = ops[0];
          updated.value = "";
        }
        if ("operator" in changes && changes.operator && !needsValueInput(changes.operator)) {
          updated.value = "";
        }
        return updated;
      }),
    );
  }
  // ────────────────────────────────────────────────────────────────────────────

  // ── Sorting ─────────────────────────────────────────────────────────────────
  const [activeSort, setActiveSort] = useState<SortRule[]>(returnView?.activeSort ?? []);
  const [sortBarOpen, setSortBarOpen] = useState(returnView?.sortBarOpen ?? false);

  const sortedRows = useMemo(() => {
    if (activeSort.length === 0) return filteredRows;
    return [...filteredRows].sort((a, b) => {
      for (const rule of activeSort) {
        const cmp = compareForSort(a, b, rule, valueByPageProp);
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  }, [filteredRows, activeSort, valueByPageProp]);

  function addSort() {
    const firstProp = properties[0] ?? null;
    setActiveSort((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random()}`, propertyId: firstProp?.id ?? null, direction: "asc" },
    ]);
  }

  function removeSort(id: string) {
    setActiveSort((prev) => prev.filter((s) => s.id !== id));
  }

  function updateSort(id: string, changes: Partial<SortRule>) {
    setActiveSort((prev) => prev.map((s) => (s.id === id ? { ...s, ...changes } : s)));
  }
  // ────────────────────────────────────────────────────────────────────────────

  // ── View mode (grid / list) ──────────────────────────────────────────────────
  const [chosenMode, setViewMode] = useState<DatabaseViewMode | undefined>(returnView?.viewMode);
  const calendarConfig = useMemo(() => ({
    ...parseViewConfig(view?.config ?? "{}"), ...embedded?.overrides,
    ...(embedded?.sourceMappings ? { calendarSources: [...embedded.sourceMappings.keys()] } : {}),
  }), [view?.config, embedded?.overrides, embedded?.sourceMappings]);
  const combinedCalendar = Array.isArray(calendarConfig.calendarSources);
  const viewMode = embedded?.layout ?? (combinedCalendar
    ? "calendar"
    : chosenMode ?? databaseLayout(calendarConfig.layout, view?.viewType.tag));

  const fullCalendar = !!calendarPage && viewMode === "calendar";
  const reportCalendar = calendarPage?.onActive;
  useLayoutEffect(() => reportCalendar?.(fullCalendar), [reportCalendar, fullCalendar]);

  const toolbarRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    const root = rootRef.current;
    if (!root || !toolbar) return;
    const measure = () => root.style.setProperty(
      "--pear-database-toolbar-height", toolbar.getBoundingClientRect().height + "px",
    );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--pear-database-toolbar-height");
    };
  }, [viewMode]);

  useLayoutEffect(() => {
    if (scrollPane && returnView && rootRef.current) return restoreDatabaseScroll(scrollPane, returnView.position, rootRef.current);
  }, [scrollPane, returnView]);

  function openRow(row: PageRow,copies?:CalendarCopy[]) {
    setCalendarCopies(copies);
    clearRowSelection();
    setSelectedCells(new Set());
    setEditingCell(null);
    if (viewMode === "calendar" || (!embedded && window.matchMedia("(min-width: 768px)").matches)) {
      setSelectedRow(row);
      return;
    }
    openFullPage(row);
  }

  function openFullPage(row: PageRow) {
    const snapshot: DatabaseReturnView = {
      databaseKey,
      href: window.location.href,
      position: databaseScrollPosition(scrollPane, rootRef.current),
      viewMode,
      activeFilters,
      activeSort,
      filterBarOpen,
      sortBarOpen,
    };
    window.history.replaceState({ ...window.history.state, pearDatabaseView: snapshot }, "");
    router.push(blockReferenceHref({ surfaceId: row.id }, slug));
  }

  // ── Row virtualization (ticket 14386) ──────────────────────────────────────
  // Windowed against DatabasePage's overflow-auto scroller: only ~a viewport
  // of <GridRow>s mounts instead of all R rows (the DOM was R×(P+2) cells).
  // Rows are ~36px (h-9); measureElement corrects for borders/zoom drift.
  const [gridScrollMargin, setGridScrollMargin] = useState(0);
  useEffect(() => {
    if (!scrollPane || !tableRef.current) return;
    setGridScrollMargin(
      tableRef.current.getBoundingClientRect().top -
        scrollPane.getBoundingClientRect().top +
        scrollPane.scrollTop,
    );
  }, [scrollPane, filterBarOpen, sortBarOpen, viewMode]);
  const rowVirtualizer = useVirtualizer({
    count: sortedRows.length,
    getScrollElement: () => scrollPane,
    estimateSize: () => 36,
    overscan: 12,
    scrollMargin: gridScrollMargin,
    enabled: viewMode === "grid",
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const virtualPadTop =
    virtualRows.length > 0
      ? Math.max(0, virtualRows[0].start - rowVirtualizer.options.scrollMargin)
      : 0;
  const virtualPadBottom =
    virtualRows.length > 0
      ? Math.max(
          0,
          rowVirtualizer.getTotalSize() -
            (virtualRows[virtualRows.length - 1].end -
              rowVirtualizer.options.scrollMargin),
        )
      : 0;

  const [newRowToFocus, setNewRowToFocus] = useState<PageRow | null>(null);
  const [focusDetailTitle, setFocusDetailTitle] = useState(false);
  const newRowIndex = newRowToFocus
    ? sortedRows.findIndex(row => row.id === newRowToFocus.id)
    : -1;
  useLayoutEffect(() => {
    if (!newRowToFocus || !rows.some(row => row.id === newRowToFocus.id)) return;
    if (viewMode === "grid" && newRowIndex >= 0) {
      rowVirtualizer.scrollToIndex(newRowIndex, { align: "center" });
    } else {
      // A new row may have no date, or may be hidden by the active filters.
      setCalendarCopies(undefined);
      setFocusDetailTitle(true);
      setSelectedRow(newRowToFocus);
      setNewRowToFocus(null);
    }
  }, [newRowToFocus, newRowIndex, rows, viewMode, rowVirtualizer]);
  const finishNewRowFocus = useCallback(() => setNewRowToFocus(null), []);

  // ── Row multi-select ────────────────────────────────────────────────────────
  const [selectedRowIds, setSelectedRowIds] = useState<Set<bigint>>(new Set());
  const [lastSelectedRowIdx, setLastSelectedRowIdx] = useState<number | null>(null);

  function toggleRowSelect(rowId: bigint, rowIdx: number, shiftKey: boolean) {
    if (shiftKey && lastSelectedRowIdx !== null) {
      // Range: replace selection with the full span
      const from = Math.min(lastSelectedRowIdx, rowIdx);
      const to   = Math.max(lastSelectedRowIdx, rowIdx);
      setSelectedRowIds(() => {
        const next = new Set<bigint>();
        for (let i = from; i <= to; i++) next.add(sortedRows[i].id);
        return next;
      });
    } else {
      setSelectedRowIds((prev) => {
        const next = new Set(prev);
        if (next.has(rowId)) next.delete(rowId); else next.add(rowId);
        return next;
      });
      setLastSelectedRowIdx(rowIdx);
    }
  }

  function clearRowSelection() {
    setSelectedRowIds(new Set());
    setLastSelectedRowIdx(null);
  }

  const deleteSelectedPages = useDeleteSelectedPages();
  const [deletingRows, setDeletingRows] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  async function bulkDeleteRows() {
    if (deletingRows || !selectedRowIds.size) return;
    setDeletingRows(true);
    setDeleteError("");
    try {
      await deleteSelectedPages({ pageIds: [...selectedRowIds], includeDescendants: false });
      clearRowSelection();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeletingRows(false);
    }
  }

  // ── Cell selection & keyboard navigation ────────────────────────────────────
  // Key format: `${rowId}|${propDefinitionId}` (both as decimal strings)
  const [selectedCells, setSelectedCells] = useState<Set<string>>(new Set());
  // When non-null, the matching PropertyCell starts in edit mode.
  const [editingCell, setEditingCell] = useState<string | null>(null);
  const setPropertyValue = useSetPropertyValue();
  const deletePage = useDeletePage();
  const updatePageTitle = useUpdatePageTitle();
  const clearPropertyValue = useClearPropertyValue();

  // ── Fill handle ─────────────────────────────────────────────────────────────
  const [fillSource, setFillSource] = useState<{ rowId: bigint; propId: bigint } | null>(null);
  const [fillTarget, setFillTarget] = useState<bigint | null>(null);
  const isDraggingFillRef = useRef(false);

  const fillRangeCells = useMemo(() => {
    const cells = new Set<string>();
    if (!fillSource || !fillTarget) return cells;
    const sourceIdx = sortedRows.findIndex((r) => r.id === fillSource.rowId);
    const targetIdx = sortedRows.findIndex((r) => r.id === fillTarget);
    if (sourceIdx === -1 || targetIdx === -1) return cells;
    const [start, end] = sourceIdx <= targetIdx ? [sourceIdx, targetIdx] : [targetIdx, sourceIdx];
    for (let i = start; i <= end; i++) {
      cells.add(`${sortedRows[i].id}|${fillSource.propId}`);
    }
    return cells;
  }, [fillSource, fillTarget, sortedRows]);

  function handleFillDragStart(rowId: bigint, propId: bigint) {
    isDraggingFillRef.current = true;
    setFillSource({ rowId, propId });
    setFillTarget(rowId);
  }

  function handleFillDragEnter(rowId: bigint, propId: bigint) {
    if (!isDraggingFillRef.current || !fillSource) return;
    if (propId !== fillSource.propId) return;
    setFillTarget(rowId);
  }

  useEffect(() => {
    function onMouseUp() {
      if (!isDraggingFillRef.current) return;
      isDraggingFillRef.current = false;

      if (fillSource && fillTarget && fillSource.rowId !== fillTarget) {
        const sourceValue = valueByPageProp.get(
          `${fillSource.rowId}|${fillSource.propId}`,
        )?.value;

        if (sourceValue) {
          const sourceIdx = sortedRows.findIndex((r) => r.id === fillSource.rowId);
          const targetIdx = sortedRows.findIndex((r) => r.id === fillTarget);
          if (sourceIdx !== -1 && targetIdx !== -1) {
            const [fillStart, fillEnd] = sourceIdx < targetIdx
              ? [sourceIdx + 1, targetIdx]
              : [targetIdx, sourceIdx - 1];
            for (let i = fillStart; i <= fillEnd; i++) {
              setPropertyValue({
                pageId: sortedRows[i].id,
                propertyDefinitionId: fillSource.propId,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                value: sourceValue as any,
              });
            }
            // Expand selection to cover the full filled range
            const newSelected = new Set<string>();
            const [selStart, selEnd] = sourceIdx <= targetIdx ? [sourceIdx, targetIdx] : [targetIdx, sourceIdx];
            for (let i = selStart; i <= selEnd; i++) {
              newSelected.add(`${sortedRows[i].id}|${fillSource.propId}`);
            }
            setSelectedCells(newSelected);
          }
        }
      }

      setFillSource(null);
      setFillTarget(null);
    }

    document.addEventListener("mouseup", onMouseUp);
    return () => document.removeEventListener("mouseup", onMouseUp);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillSource, fillTarget, sortedRows, valueByPageProp]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);

  function cellKey(rowId: bigint, propId: bigint) {
    return `${rowId}|${propId}`;
  }

  function handleCellClick(rowId: bigint, propId: bigint, e: React.MouseEvent) {
    const key = cellKey(rowId, propId);
    if (e.metaKey || e.ctrlKey) {
      // Toggle the cell in/out of the selection
      setSelectedCells((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    } else {
      // Single-cell selection (replaces any existing selection)
      setSelectedCells(new Set([key]));
    }
  }

  function clearSelectedCells() {
    for (const key of selectedCells) {
      const [rowIdStr, propIdStr] = key.split("|");
      const propId = BigInt(propIdStr);
      const prop = properties.find((p) => p.id === propId);
      if (!prop) continue;
      setPropertyValue({
        pageId: BigInt(rowIdStr),
        propertyDefinitionId: propId,
        value: emptyPropertyValue(prop.propertyType.tag),
      });
    }
    setSelectedCells(new Set());
  }

  // ── Navigation helpers ──────────────────────────────────────────────────────

  function navigateFrom(
    fromKey: string,
    dir: "up" | "down" | "left" | "right"
  ): string | null {
    const [rowIdStr, propIdStr] = fromKey.split("|");
    const rowId = BigInt(rowIdStr);
    const propId = BigInt(propIdStr);
    const rowIdx = sortedRows.findIndex((r) => r.id === rowId);
    const propIdx = properties.findIndex((p) => p.id === propId);
    if (rowIdx === -1 || propIdx === -1) return null;

    let newRowIdx = rowIdx;
    let newPropIdx = propIdx;
    if (dir === "up") newRowIdx = Math.max(0, rowIdx - 1);
    else if (dir === "down") newRowIdx = Math.min(sortedRows.length - 1, rowIdx + 1);
    else if (dir === "left") newPropIdx = Math.max(0, propIdx - 1);
    else if (dir === "right") newPropIdx = Math.min(properties.length - 1, propIdx + 1);

    // No movement at boundary — don't wrap
    if (newRowIdx === rowIdx && newPropIdx === propIdx) return null;
    return cellKey(sortedRows[newRowIdx].id, properties[newPropIdx].id);
  }

  // Called by PropertyCell sub-components after Enter / Tab / Escape
  function handleCellNavigate(dir: "down" | "right" | "left" | "escape") {
    const current = [...selectedCells][0];
    setEditingCell(null);
    if (dir === "escape" || !current) return;
    const navDir = dir === "down" ? "down" : dir === "right" ? "right" : "left";
    const next = navigateFrom(current, navDir);
    if (next) setSelectedCells(new Set([next]));
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Don't intercept while the user is typing inside an input / textarea / editor
      const target = e.target as HTMLElement;
      const owner = target.closest("[data-pear-database-view]");
      if ((owner || embedded) && owner !== rootRef.current) return;
      if (target.closest("select")) return;
      const isEditing =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable;

      if (e.key === "Escape") {
        if (editingCell) {
          setEditingCell(null);
        } else if (selectedCells.size > 0) {
          setSelectedCells(new Set());
        } else {
          clearRowSelection();
        }
        return;
      }

      // Ctrl/Cmd+A → select all rows
      if (!isEditing && (e.metaKey || e.ctrlKey) && e.key === "a") {
        e.preventDefault();
        setSelectedRowIds(new Set(sortedRows.map((r) => r.id)));
        setLastSelectedRowIdx(sortedRows.length - 1);
        setSelectedCells(new Set());
        return;
      }

      // While a cell is actively editing, let the input handle keys
      if (isEditing) return;

      const single = selectedCells.size === 1 ? [...selectedCells][0] : null;

      // Arrow key navigation (only when not editing)
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) && single) {
        e.preventDefault();
        const dir = e.key.slice(5).toLowerCase() as "up" | "down" | "left" | "right";
        const next = navigateFrom(single, dir);
        if (next) setSelectedCells(new Set([next]));
        return;
      }

      // Tab navigation
      if (e.key === "Tab" && single) {
        e.preventDefault();
        const next = navigateFrom(single, e.shiftKey ? "left" : "right");
        if (next) setSelectedCells(new Set([next]));
        return;
      }

      // Enter → start editing the selected cell
      if (e.key === "Enter" && single) {
        e.preventDefault();
        setEditingCell(single);
        return;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && selectedCells.size > 0) {
        e.preventDefault();
        clearSelectedCells();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCells, selectedRowIds, editingCell, sortedRows, properties]);
  // ────────────────────────────────────────────────────────────────────────────

  async function ensureSchemaAndView() {
    if (!schema) {
      await createSchema({ pageId: page.id, name: page.title });
      await createView({
        pageId: page.id,
        name: "Default Grid",
        viewType: { tag: "Grid" },
        ownerIdentity: undefined,
      });
    }
  }


  const [rowError, setRowError] = useState("");
  const [adding, setAdding] = useState(false);
  type ColumnGroup = { id: bigint; value: string | null; multi: boolean };
  const [missing, setMissing] = useState<{ name: string; id: bigint | null; type: string; config: string; group?: ColumnGroup } | null>(null);
  const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});

  async function handleAddRow(group?: ColumnGroup, inputs: Record<string, string> = {}) {
    if (adding || newRowToFocus) return;
    setRowError("");
    setMissing(null);
    setDraftInputs(inputs);
    setAdding(true);
    try {
      await ensureSchemaAndView();
      const filters = [...activeFilters];
      if (group) filters.push({
        id: "board-column", propertyId: group.id, value: group.value ?? "",
        operator: group.value === null ? "is_empty" : group.multi ? "contains" : "is",
      });
      const userIdentityHex = identity?.toHexString() ?? "";
      const siblingValues: Record<string, string> = {};
      const values: { propertyDefinitionId: bigint; value: PropertyValue }[] = [];
      let title = "Untitled";
      if (schema?.config) {
        const resolved = resolveDefault(getDefaultExpr(schema.config) ?? "", "Text", {
          userIdentityHex, siblingValues, existingColumnValues: rows.map(r => r.title), selectOptions: [],
        });
        if (resolved?.tag === "Text") title = resolved.value;
      }

      function choose(id: bigint | null, name: string, type: string, config: string, fallback?: PropertyValue) {
        const rules = filters.filter(f => f.propertyId === id);
        const key = id === null ? "title" : String(id);
        const options = parseSelectConfig(config).options;
        if (Object.hasOwn(inputs, key)) {
          const value = inputCell(type, inputs[key]);
          if (value && rules.every(f => cellPredicate(f, type, users)(value))) return { value };
          setRowError(`Choose a value for ${name} that matches every active filter.`);
        } else {
          const seed = initialFilteredValue(type, rules, fallback, options, users);
          if (seed.conflict) throw new Error(`The filters for ${name} conflict or contain an invalid value. Adjust them before adding a row.`);
          if (!seed.needsInput) return seed;
        }
        if (!["Text", "Url", "Select", "MultiSelect", "Number", "Date", "Relation"].includes(type)) {
          throw new Error(`Adjust the filter for ${name} before adding a row. This field cannot be filled here.`);
        }
        setMissing({ id, name, type, config, group });
        return null;
      }

      const name = choose(null, "Name", "Text", "{}", { tag: "Text", value: title });
      if (!name) return;
      if (name.value?.tag !== "Text" || !name.value.value.trim()) throw new Error("A row needs a name. Adjust the empty-name filter.");
      title = name.value.value;
      for (const prop of properties) {
        const expr = getDefaultExpr(prop.config);
        const fallback = expr ? resolveDefault(expr, prop.propertyType.tag, {
          userIdentityHex, siblingValues, selectOptions: parseSelectConfig(prop.config).options,
          existingColumnValues: allPropertyValues.filter(v => v.propertyDefinitionId === prop.id).map(v => String(v.value.value)),
        }) : undefined;
        const seed = choose(prop.id, prop.name, prop.propertyType.tag, prop.config, fallback ?? undefined);
        if (!seed) return;
        if (seed.value) {
          values.push({ propertyDefinitionId: prop.id, value: seed.value });
          if (["Text","Select","Url","Number","Checkbox"].includes(seed.value.tag)) siblingValues[prop.name] = String(seed.value.value);
        }
      }
      if (filters.some(f => f.propertyId !== null && !properties.some(p => p.id === f.propertyId))) {
        throw new Error("A filtered column is unavailable. Refresh the view before adding a row.");
      }
      const connection = getConnection() as DbConnection | null;
      if (!connection) throw new Error("Reconnect to the workspace to add a row.");
      setNewRowToFocus(await createDocumentRow(connection, page.id, title, values));
      setDraftInputs({});
    } catch (error) {
      setRowError(error instanceof Error ? error.message : String(error));
    } finally {
      setAdding(false);
    }
  }

  function startAddProperty() {
    setAddStep("pick-type");
  }

  function onTypePicked(tag: PropertyTypeTag) {
    setPendingType(tag);
    setNewPropName("");
    setNewPropDefault("");
    setRelationTargetId(null);
    setAddStep("name");
  }

  async function commitAddProperty() {
    const name = newPropName.trim();
    if (!name) {
      setAddStep("idle");
      return;
    }

    if (!schema) {
      setAddStep("idle");
      return;
    }

    const configObj: Record<string, unknown> = {};
    if (pendingType === "Relation" && relationTargetId) {
      configObj.targetPageId = String(relationTargetId);
    }
    const defaultVal = newPropDefault.trim();
    if (defaultVal) {
      configObj.defaultValue = defaultVal;
    }

    await addProperty({
      schemaId: schema.id,
      name,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      propertyType: { tag: pendingType } as any,
      config: JSON.stringify(configObj),
    });
    setAddStep("idle");
    setNewPropName("");
    setNewPropDefault("");
  }

  function cancelAdd() {
    setAddStep("idle");
    setNewPropName("");
    setNewPropDefault("");
  }

  const toolbar = (
      <div ref={toolbarRef} hidden={combinedCalendar} className="sticky top-0 z-10 bg-white dark:bg-neutral-950">
      {/* Grid toolbar */}
      <div className="flex flex-wrap items-center gap-1 md:gap-3 px-3 py-1.5 border-b border-neutral-200 dark:border-neutral-800">
        <button
          onClick={() => setFilterBarOpen((prev) => !prev)}
          className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded transition-colors ${
            filterBarOpen || activeFilters.length > 0
              ? "bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400"
              : "text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-700 dark:hover:text-neutral-300"
          }`}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
            <path d="M1 2.5h10M3 6h6M5 9.5h2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
          Filter
          {activeFilters.length > 0 && (
            <span className="bg-blue-500 text-white text-[10px] font-medium rounded-full min-w-[16px] h-4 flex items-center justify-center px-1">
              {activeFilters.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setSortBarOpen((prev) => !prev)}
          className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded transition-colors ${
            sortBarOpen || activeSort.length > 0
              ? "bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400"
              : "text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-700 dark:hover:text-neutral-300"
          }`}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
            <path d="M2 2h8M2 5.5h5.5M2 9h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
          Sort
          {activeSort.length > 0 && (
            <span className="bg-blue-500 text-white text-[10px] font-medium rounded-full min-w-[16px] h-4 flex items-center justify-center px-1">
              {activeSort.length}
            </span>
          )}
        </button>

        {!embedded && <div className="ml-auto">
          <DatabaseLayoutPicker value={viewMode} onChange={layout => {
            setViewMode(layout);
            if (view) void updateViewConfig({ viewId: view.id, config: serializeViewConfig({ ...parseViewConfig(view.config), layout }) })
              .catch(() => { /* A reader can still choose a layout for this session. */ });
          }} />
        </div>}
      </div>

      {deleteError && <p role="alert" className="px-3 text-sm text-red-600">{deleteError}</p>}
      {/* Bulk selection bar */}
      {selectedRowIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-1 md:gap-3 px-3 py-1.5 border-b border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/40">
          <span className="text-xs font-medium text-blue-700 dark:text-blue-300">
            {selectedRowIds.size} row{selectedRowIds.size !== 1 ? "s" : ""} selected
          </span>
          <button
            disabled={deletingRows}
            onClick={bulkDeleteRows}
            className="text-xs px-2 py-0.5 rounded text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
          >
            {deletingRows ? "Deleting…" : "Delete"}
          </button>
          <button
            disabled={deletingRows}
            onClick={clearRowSelection}
            className="text-xs px-2 py-0.5 rounded text-neutral-500 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors ml-auto"
          >
            Clear selection
          </button>
        </div>
      )}

      {/* Filter bar (collapsible) */}
      {filterBarOpen && (
        <div className="px-3 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/30 flex flex-col gap-1.5 shrink-0">
          {activeFilters.map((filter, i) => (
            <FilterRuleRow
              key={filter.id}
              filter={filter}
              properties={properties}
              isFirst={i === 0}
              onChange={(changes) => updateFilter(filter.id, changes)}
              onRemove={() => removeFilter(filter.id)}
            />
          ))}
          <button
            onClick={addFilter}
            className="text-xs text-neutral-400 dark:text-neutral-500 hover:text-neutral-600 dark:hover:text-neutral-300 self-start transition-colors pl-10"
          >
            + Add filter
          </button>
        </div>
      )}

      {/* Sort bar (collapsible) */}
      {sortBarOpen && (
        <div className="px-3 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/30 flex flex-col gap-1.5">
          {activeSort.map((rule, i) => (
            <SortRuleRow
              key={rule.id}
              rule={rule}
              properties={properties}
              isFirst={i === 0}
              onChange={(changes) => updateSort(rule.id, changes)}
              onRemove={() => removeSort(rule.id)}
            />
          ))}
          <button
            onClick={addSort}
            className="text-xs text-neutral-400 dark:text-neutral-500 hover:text-neutral-600 dark:hover:text-neutral-300 self-start transition-colors pl-10"
          >
            + Add sort
          </button>
        </div>
      )}
      </div>
  );
  const addRow = (
      <div hidden={combinedCalendar} className="border-t border-neutral-200 dark:border-neutral-800 px-3 py-2">
        <button
          disabled={adding || !!newRowToFocus || !isActive}
          onClick={() => void handleAddRow()}
          className="text-sm text-neutral-400 dark:text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200 transition-colors"
        >
          {adding ? "Adding row…" : "+ New row"}
        </button>
        {missing && <form className="mt-2 flex flex-wrap items-center gap-2 text-sm"
          onSubmit={e => { e.preventDefault(); void handleAddRow(missing.group, draftInputs); }}>
          <label>New row · {missing.name}
            <FilterValueInput propType={missing.type} propConfig={missing.config}
              operator={missing.type === "Relation" ? "contains" : "is"}
              value={draftInputs[String(missing.id ?? "title")] ?? ""}
              onChange={v => setDraftInputs(previous => ({ ...previous, [String(missing.id ?? "title")]: v }))} />
          </label>
          <button type="submit" disabled={adding}>Add row</button>
          <button type="button" onClick={() => { setMissing(null); setRowError(""); }}>Cancel</button>
        </form>}
        {rowError && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{rowError}</p>}
      </div>
  );

  return (
    <div ref={rootRef} data-pear-database-view="" hidden={!embedded && !viewsReady && !view} tabIndex={embedded ? -1 : undefined}
      className={fullCalendar ? "flex h-full min-h-0 flex-col" : "flex flex-col"}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {!fullCalendar && toolbar}

      {viewMode === "list" && (
        <ListView
          rows={sortedRows}
          properties={displayProperties}
          valuesByPage={valuesByPage}
          selectedRowIds={selectedRowIds}
          anyRowsSelected={selectedRowIds.size > 0}
          onRowSelect={toggleRowSelect}
          onOpenRow={openRow}
        />
      )}
      {viewMode === "calendar" && (
        <TrellisCalendarView
          page={calendarPage}
          databaseKey={calendarPage && databaseKey}
          databaseTools={fullCalendar && !combinedCalendar ? <>{toolbar}{addRow}</> : undefined}
          filtersActive={activeFilters.length > 0 || activeSort.length > 0}
          pageId={page.id}
          rows={sortedRows}
          properties={properties}
          values={valuesByPage}
          open={openRow}
          config={calendarConfig}
          sourceMappings={embedded?.sourceMappings}
          save={(cfg) => embedded ? embedded.updateSettings(cfg) : view ? updateViewConfig({
            viewId: view.id,
            config: serializeViewConfig({ ...parseViewConfig(view.config), ...cfg }),
          }) : undefined}
        />
      )}
      {viewMode === "kanban" && (
        <BoardView
          page={page}
          schema={schema ?? null}
          onAddRow={(id, value, multi) => void handleAddRow({ id, value, multi })}
          adding={adding || !!newRowToFocus || !isActive}
          properties={properties}
          rows={sortedRows}
          groupByPropertyId={calendarConfig.boardGroupByPropertyId ?? null}
          onSetGroupByPropertyId={(id) => {
            if (embedded) { embedded.updateSettings({ boardGroupByPropertyId: id ?? undefined }); return; }
            if (!view) return;
            const cfg = parseViewConfig(view.config);
            cfg.boardGroupByPropertyId = id ?? undefined;
            updateViewConfig({ viewId: view.id, config: serializeViewConfig(cfg) });
          }}
          onOpenRow={openRow}
        />
      )}
      <div className={`${viewMode !== "grid" ? "hidden" : ""}${isResizing || draggingColKey ? " select-none" : ""}${isResizing ? " cursor-col-resize" : ""}${draggingColKey ? " cursor-grabbing" : ""}`}>
        <table
          ref={tableRef}
          className={`border-collapse text-sm${fillSource ? " cursor-nwse-resize select-none" : ""}`}
          style={{
            tableLayout: "fixed",
            width:
              (colWidths[NAME_COL_KEY] ?? DEFAULT_NAME_WIDTH) +
              displayProperties.reduce(
                (sum, p) => sum + (colWidths[String(p.id)] ?? DEFAULT_COL_WIDTH),
                0
              ) +
              40,
          }}
        >
          <colgroup>
            <col style={{ width: colWidths[NAME_COL_KEY] ?? DEFAULT_NAME_WIDTH }} />
            {displayProperties.map((prop) => (
              <col key={String(prop.id)} style={{ width: colWidths[String(prop.id)] ?? DEFAULT_COL_WIDTH }} />
            ))}
            <col style={{ width: 40 }} />
          </colgroup>
          <thead className="sticky top-[var(--pear-database-toolbar-height,0px)] z-[3] bg-white dark:bg-neutral-950">
            <tr className="border-b border-neutral-200 dark:border-neutral-800">
              <th
                ref={nameColRef}
                className="text-left px-3 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 sticky left-0 z-[2] group/col overflow-hidden [box-shadow:1px_0_0_0_#e5e7eb] dark:[box-shadow:1px_0_0_0_#262626]"
              >
                <button
                  className="flex items-center gap-1 w-full text-left hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors"
                  onClick={() => { setNameDefaultDraft(currentNameDefault ?? ""); setNameDefaultOpen(true); }}
                >
                  <span className="text-[10px] font-mono text-neutral-400 dark:text-neutral-500">T</span>
                  Name
                  {currentNameDefault && (
                    <span className="ml-auto text-[9px] text-neutral-400 dark:text-neutral-500 font-mono truncate max-w-[60px]">
                      {currentNameDefault}
                    </span>
                  )}
                </button>
                <div
                  className="absolute top-0 right-0 h-full w-1 cursor-col-resize opacity-0 group-hover/col:opacity-100 bg-blue-400/60 hover:bg-blue-500 transition-opacity z-10"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    startColResize(NAME_COL_KEY, e.clientX, colWidths[NAME_COL_KEY] ?? DEFAULT_NAME_WIDTH);
                  }}
                  onDoubleClick={(e) => { e.stopPropagation(); autoFitColumn(NAME_COL_KEY); }}
                />
                {nameDefaultOpen && schema && (
                  <FloatingPopup
                    anchorRef={nameColRef}
                    onClose={() => setNameDefaultOpen(false)}
                    className="w-64 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg shadow-xl p-3"
                  >
                    <div className="text-xs text-neutral-500 dark:text-neutral-400 mb-1.5 font-medium">
                      Name column default
                    </div>
                    <input
                      autoFocus
                      className="w-full bg-neutral-100 dark:bg-neutral-700 text-sm text-neutral-900 dark:text-white px-2 py-1 rounded outline-none border border-blue-500/60 font-mono"
                      placeholder="Value or formula…"
                      value={nameDefaultDraft}
                      onChange={(e) => setNameDefaultDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const val = nameDefaultDraft.trim() || null;
                          updateSchemaConfig({
                            schemaId: schema.id,
                            config: mergeDefaultIntoConfig(schema.config ?? "{}", val),
                          });
                          setNameDefaultOpen(false);
                        }
                        if (e.key === "Escape") setNameDefaultOpen(false);
                      }}
                    />
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {["now()", 'counter("TASK-")', "uuid()"].map((h) => (
                        <button
                          key={h}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900/40 text-violet-600 dark:text-violet-300 font-mono hover:bg-violet-200 dark:hover:bg-violet-800/60 transition-colors"
                          onClick={() => setNameDefaultDraft(h)}
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2 mt-2 border-t border-neutral-100 dark:border-neutral-700 pt-2">
                      {currentNameDefault && (
                        <button
                          className="text-xs py-1 px-2 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30"
                          onClick={() => {
                            updateSchemaConfig({
                              schemaId: schema.id,
                              config: mergeDefaultIntoConfig(schema.config ?? "{}", null),
                            });
                            setNameDefaultOpen(false);
                          }}
                        >
                          Clear
                        </button>
                      )}
                      <div className="flex-1" />
                      <button
                        className="text-xs py-1 px-3 rounded bg-blue-500 text-white hover:bg-blue-600"
                        onClick={() => {
                          const val = nameDefaultDraft.trim() || null;
                          updateSchemaConfig({
                            schemaId: schema.id,
                            config: mergeDefaultIntoConfig(schema.config ?? "{}", val),
                          });
                          setNameDefaultOpen(false);
                        }}
                      >
                        Save
                      </button>
                    </div>
                  </FloatingPopup>
                )}
              </th>
              {displayProperties.map((prop, propIdx) => (
                <ColumnHeader
                  key={String(prop.id)}
                  prop={prop}
                  schemaId={schema?.id ?? BigInt(0)}
                  allProperties={displayProperties}
                  databasePages={databasePages}
                  colWidth={colWidths[String(prop.id)] ?? DEFAULT_COL_WIDTH}
                  onResizeStart={(clientX) => startColResize(String(prop.id), clientX, colWidths[String(prop.id)] ?? DEFAULT_COL_WIDTH)}
                  onAutoFit={() => autoFitColumn(String(prop.id))}
                  onDragStart={(clientX, clientY) => startColDrag(String(prop.id), propIdx, clientX, clientY)}
                  isDragging={draggingColKey === String(prop.id)}
                />
              ))}
              <th
                className="px-3 py-2 bg-white dark:bg-neutral-950"
              >
                <button
                  ref={addAnchorRef}
                  onClick={startAddProperty}
                  className="text-neutral-400 dark:text-neutral-600 hover:text-neutral-700 dark:hover:text-neutral-300 text-lg leading-none transition-colors"
                  title="Add property"
                >
                  +
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.length === 0 && (
              <tr>
                <td
                  colSpan={displayProperties.length + 2}
                  className="px-3 py-6 text-center text-neutral-400 dark:text-neutral-600 text-sm italic"
                >
                  {rows.length === 0
                    ? "No rows yet — click below to add one"
                    : "No rows match the active filters"}
                </td>
              </tr>
            )}
            {virtualPadTop > 0 && (
              <tr aria-hidden="true" style={{ height: virtualPadTop }} />
            )}
            {virtualRows.map((vi) => {
              const row = sortedRows[vi.index];
              const rowIdx = vi.index;
              return (
              <GridRow
                key={String(row.id)}
                focusNewTitle={row.id === newRowToFocus?.id && viewMode === "grid"}
                onNewTitleFocused={finishNewRowFocus}
                virtualIndex={vi.index}
                measureRef={rowVirtualizer.measureElement}
                row={row}
                rowIdx={rowIdx}
                properties={displayProperties}
                values={valuesByPage.get(row.id) ?? NO_ROW_VALUES}
                allPages={allPages}
                users={users}
                selectedCells={selectedCells}
                editingCell={editingCell}
                isRowSelected={selectedRowIds.has(row.id)}
                anyRowsSelected={selectedRowIds.size > 0}
                onRowSelect={(shiftKey) => { setSelectedCells(new Set()); toggleRowSelect(row.id, rowIdx, shiftKey); }}
                onCellClick={(rowId, propId, e) => { clearRowSelection(); handleCellClick(rowId, propId, e); }}
                onCellNavigate={handleCellNavigate}
                fillRangeCells={fillRangeCells}
                isDraggingFill={fillSource !== null}
                onFillDragStart={handleFillDragStart}
                onFillDragEnter={handleFillDragEnter}
                onOpenRow={openRow}
                onRenameRow={(pageId, title) => updatePageTitle({ pageId, title })}
                onRowContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    items: [
                      {
                        label: "Move to trash",
                        onClick: () => deletePage({ pageId: row.id }),
                        destructive: true,
                      },
                    ],
                  });
                }}
                onCellContextMenu={(e, propId) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const prop = properties.find((p) => p.id === propId);
                  if (!prop) return;
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    items: [
                      {
                        label: "Move to trash",
                        onClick: () => deletePage({ pageId: row.id }),
                        destructive: true,
                      },
                      {
                        label: "Clear",
                        onClick: () =>
                          clearPropertyValue({
                            pageId: row.id,
                            propertyDefinitionId: propId,
                          }),
                      },
                    ],
                  });
                }}
              />
              );
            })}
            {virtualPadBottom > 0 && (
              <tr aria-hidden="true" style={{ height: virtualPadBottom }} />
            )}
          </tbody>
        </table>
      </div>

      {!fullCalendar && addRow}

      {selectedRow && (
        <RowDetailModal
          key={String(selectedRow.id)}
          copies={calendarCopies} onChooseCopy={setSelectedRow}
          focusTitleOnOpen={focusDetailTitle}
          page={selectedRow}
          parentPage={allPages.find(p=>p.id===selectedRow.parentId) ?? page}
          onExpand={() => openFullPage(selectedRow)}
          onClose={() => { setSelectedRow(null); setFocusDetailTitle(false); }}
        />
      )}

      {/* Column drag ghost */}
      {ghostPos && draggingColKey && (
        <div
          className="fixed pointer-events-none z-[9999] flex items-center gap-1 px-2.5 py-1.5 bg-white dark:bg-neutral-800 shadow-xl rounded text-xs font-medium text-neutral-500 dark:text-neutral-400 border border-neutral-200 dark:border-neutral-700 whitespace-nowrap"
          style={{ left: ghostPos.x + 14, top: ghostPos.y - 16 }}
        >
          <PropertyTypeIcon type={displayProperties.find((p) => String(p.id) === draggingColKey)?.propertyType.tag ?? "Text"} />
          {displayProperties.find((p) => String(p.id) === draggingColKey)?.name ?? "Column"}
        </div>
      )}

      {/* Add-column wizard — portal-based so it escapes overflow-auto */}
      {addStep === "pick-type" && (
        <FloatingPopup
          anchorRef={addAnchorRef}
          onClose={cancelAdd}
          className="w-44 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg shadow-xl overflow-hidden"
        >
          <PropertyTypePicker onSelect={onTypePicked} />
        </FloatingPopup>
      )}

      {addStep === "name" && (
        <FloatingPopup
          anchorRef={addAnchorRef}
          onClose={cancelAdd}
          className="w-56 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg shadow-xl p-3"
        >
          <div className="text-xs text-neutral-500 dark:text-neutral-400 mb-1.5 font-medium">
            {pendingType} property name
          </div>
          <input
            autoFocus
            className="w-full bg-neutral-100 dark:bg-neutral-700 text-sm text-neutral-900 dark:text-white px-2 py-1 rounded outline-none border border-blue-500/60"
            placeholder="Property name…"
            value={newPropName}
            onChange={(e) => setNewPropName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                pendingType === "Relation" ? setAddStep("relation-target") : commitAddProperty();
              }
            }}
          />
          <div className="mt-2">
            <div className="text-xs text-neutral-500 dark:text-neutral-400 mb-1 font-medium">
              Default value <span className="text-neutral-400 dark:text-neutral-600 font-normal">(optional)</span>
            </div>
            <input
              className="w-full bg-neutral-100 dark:bg-neutral-700 text-sm text-neutral-900 dark:text-white px-2 py-1 rounded outline-none border border-neutral-300 dark:border-neutral-600 font-mono text-xs"
              placeholder="Value or formula…"
              value={newPropDefault}
              onChange={(e) => setNewPropDefault(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  pendingType === "Relation" ? setAddStep("relation-target") : commitAddProperty();
                }
              }}
            />
            {(() => {
              const hints = getFormulaHints(pendingType);
              return hints.length > 0 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {hints.map((h) => (
                    <button
                      key={h}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900/40 text-violet-600 dark:text-violet-300 font-mono hover:bg-violet-200 dark:hover:bg-violet-800/60 transition-colors"
                      onClick={() => setNewPropDefault(h)}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              ) : null;
            })()}
          </div>
          <div className="flex gap-2 mt-2">
            <button
              className="flex-1 text-xs py-1 rounded bg-neutral-100 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-600"
              onClick={cancelAdd}
            >
              Cancel
            </button>
            <button
              className="flex-1 text-xs py-1 rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-40"
              disabled={!newPropName.trim()}
              onClick={() =>
                pendingType === "Relation" ? setAddStep("relation-target") : commitAddProperty()
              }
            >
              {pendingType === "Relation" ? "Next →" : "Add"}
            </button>
          </div>
        </FloatingPopup>
      )}

      {addStep === "relation-target" && (
        <RelationTargetPicker
          anchorRef={addAnchorRef}
          onClose={cancelAdd}
          databasePages={databasePages}
          selectedId={relationTargetId}
          onSelect={setRelationTargetId}
          onBack={() => setAddStep("name")}
          onCommit={commitAddProperty}
          commitLabel="Add"
        />
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

// ————————————————— Relation target picker —————————————————
// Shared by the add-column wizard and ColumnHeader's change-type flow.

function RelationTargetPicker({
  anchorRef,
  onClose,
  databasePages,
  selectedId,
  onSelect,
  onBack,
  onCommit,
  commitLabel,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  databasePages: { id: bigint; title: string }[];
  selectedId: bigint | null;
  onSelect: (id: bigint | null) => void;
  onBack: () => void;
  onCommit: () => void;
  commitLabel: string;
}) {
  const [search, setSearch] = useState("");
  const filtered = databasePages.filter((db) =>
    (db.title || "Untitled").toLowerCase().includes(search.toLowerCase())
  );

  return (
    <FloatingPopup
      anchorRef={anchorRef}
      onClose={onClose}
      className="w-64 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg shadow-xl p-3"
    >
      <div className="text-xs text-neutral-500 dark:text-neutral-400 mb-1.5 font-medium">
        Link to database
      </div>
      <input
        autoFocus
        className="w-full bg-neutral-100 dark:bg-neutral-700 text-sm text-neutral-900 dark:text-white px-2 py-0.5 rounded outline-none mb-1.5"
        placeholder="Search databases…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="max-h-40 overflow-y-auto space-y-0.5">
        {filtered.length === 0 ? (
          <p className="text-xs text-neutral-400 dark:text-neutral-600 italic py-2">
            No databases found
          </p>
        ) : (
          filtered.map((db) => (
            <button
              key={String(db.id)}
              className={`w-full text-left px-2 py-1.5 text-sm rounded transition-colors ${
                selectedId === db.id
                  ? "bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-200"
                  : "text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700"
              }`}
              onClick={() => onSelect(selectedId === db.id ? null : db.id)}
            >
              {db.title || "Untitled"}
            </button>
          ))
        )}
      </div>
      <div className="flex gap-2 mt-2 border-t border-neutral-100 dark:border-neutral-700 pt-2">
        <button
          className="flex-1 text-xs py-1 rounded bg-neutral-100 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-600"
          onClick={onBack}
        >
          ← Back
        </button>
        <button
          className="flex-1 text-xs py-1 rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-40"
          disabled={!selectedId}
          onClick={onCommit}
        >
          {commitLabel}
        </button>
      </div>
    </FloatingPopup>
  );
}

// ————————————————— Column header with context menu —————————————————

function ColumnHeader({
  prop,
  schemaId: _schemaId,
  allProperties,
  databasePages,
  colWidth: _colWidth,
  onResizeStart,
  onAutoFit,
  onDragStart,
  isDragging,
}: {
  prop: NonNullable<PropertyDefinitionRow>;
  schemaId: bigint;
  allProperties: PropertyDefinitionRow[];
  databasePages: { id: bigint; title: string; deletedAt: unknown }[];
  colWidth: number;
  onResizeStart: (clientX: number) => void;
  onAutoFit: () => void;
  onDragStart: (clientX: number, clientY: number) => void;
  isDragging: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [mode, setMode] = useState<"idle" | "rename" | "change-type" | "relation-target" | "edit-options" | "set-default">("idle");
  const [renameValue, setRenameValue] = useState(prop.name);
  const [relTargetId, setRelTargetId] = useState<bigint | null>(null);
  const [defaultDraft, setDefaultDraft] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);

  const deleteProperty = useDeleteProperty();
  const renameProperty = useRenameProperty();
  const updatePropertyType = useUpdatePropertyType();
  const updatePropertyConfig = useUpdatePropertyConfig();

  const currentDefault = getDefaultExpr(prop.config);

  function closeMenu() {
    setMenuOpen(false);
    setMode("idle");
    setRenameValue(prop.name);
    setRelTargetId(null);
    setDefaultDraft("");
  }

  async function commitRename() {
    const name = renameValue.trim();
    if (name && name !== prop.name) {
      await renameProperty({ propertyDefinitionId: prop.id, name });
    }
    closeMenu();
  }

  async function handleChangeType(tag: PropertyTypeTag) {
    if (tag === "Relation") {
      // Pre-select the saved target when the column is already a Relation.
      const saved = (() => {
        if (prop.propertyType.tag !== "Relation") return null;
        try {
          const cfg = JSON.parse(prop.config) as { targetPageId?: string };
          return cfg.targetPageId ? BigInt(cfg.targetPageId) : null;
        } catch {
          return null;
        }
      })();
      setRelTargetId(saved);
      setMode("relation-target");
      return;
    }
    await updatePropertyType({
      propertyDefinitionId: prop.id,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      propertyType: { tag } as any,
    });
    closeMenu();
  }

  async function commitRelationTarget() {
    if (!relTargetId) return;
    await updatePropertyType({
      propertyDefinitionId: prop.id,
      propertyType: { tag: "Relation" },
    });
    await updatePropertyConfig({
      propertyDefinitionId: prop.id,
      config: JSON.stringify({ targetPageId: String(relTargetId) }),
    });
    closeMenu();
  }

  async function handleDelete() {
    await deleteProperty({ propertyDefinitionId: prop.id });
    closeMenu();
  }

  return (
    <th
      className={`text-left px-3 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 relative group/col overflow-hidden transition-opacity${isDragging ? " opacity-30" : ""}`}
      onMouseDown={(e) => {
        if (mode !== "idle") return;
        onDragStart(e.clientX, e.clientY);
      }}
    >
      {mode === "rename" ? (
        <input
          autoFocus
          className="bg-neutral-100 dark:bg-neutral-700 text-neutral-900 dark:text-white text-xs px-1.5 py-0.5 rounded outline-none border border-blue-500/60 w-full"
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename();
            if (e.key === "Escape") closeMenu();
          }}
        />
      ) : (
        <button
          ref={buttonRef}
          className="flex items-center gap-1 w-full text-left hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors cursor-grab active:cursor-grabbing"
          onClick={() => setMenuOpen(true)}
        >
          <PropertyTypeIcon type={prop.propertyType.tag} />
          {prop.name}
        </button>
      )}
      <div
        className="absolute top-0 right-0 h-full w-1 cursor-col-resize opacity-0 group-hover/col:opacity-100 bg-blue-400/60 hover:bg-blue-500 transition-opacity z-10"
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation(); // don't trigger column drag
          onResizeStart(e.clientX);
        }}
        onDoubleClick={(e) => { e.stopPropagation(); onAutoFit(); }}
      />

      {menuOpen && mode === "idle" && (
        <FloatingPopup
          anchorRef={buttonRef}
          onClose={closeMenu}
          className="w-44 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg shadow-xl overflow-hidden"
        >
          <button
            className="w-full text-left px-3 py-1.5 text-sm text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700"
            onClick={() => { setMenuOpen(false); setMode("rename"); }}
          >
            Rename
          </button>
          {(prop.propertyType.tag === "Select" || prop.propertyType.tag === "MultiSelect") && (
            <button
              className="w-full text-left px-3 py-1.5 text-sm text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700"
              onClick={() => { setMenuOpen(false); setMode("edit-options"); }}
            >
              Edit options
            </button>
          )}
          <button
            className="w-full text-left px-3 py-1.5 text-sm text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700"
            onClick={() => { setMenuOpen(false); setDefaultDraft(currentDefault ?? ""); setMode("set-default"); }}
          >
            <div className="flex items-center justify-between">
              <span>Set default</span>
              {currentDefault && (
                <span className="text-[10px] text-neutral-400 dark:text-neutral-500 font-mono truncate max-w-[80px] ml-2">
                  {currentDefault}
                </span>
              )}
            </div>
          </button>
          <button
            className="w-full text-left px-3 py-1.5 text-sm text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700"
            onClick={() => { setMenuOpen(false); setMode("change-type"); }}
          >
            Change type
          </button>
          <div className="border-t border-neutral-100 dark:border-neutral-700" />
          <button
            className="w-full text-left px-3 py-1.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30"
            onClick={handleDelete}
          >
            Delete
          </button>
        </FloatingPopup>
      )}

      {mode === "change-type" && (
        <FloatingPopup
          anchorRef={buttonRef}
          onClose={closeMenu}
          className="w-44 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg shadow-xl overflow-hidden"
        >
          <PropertyTypePicker onSelect={handleChangeType} />
        </FloatingPopup>
      )}

      {mode === "edit-options" && (
        <FloatingPopup
          anchorRef={buttonRef}
          onClose={closeMenu}
          className="w-72 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg shadow-xl overflow-hidden"
        >
          <OptionsEditor prop={prop} allProperties={allProperties} onClose={closeMenu} />
        </FloatingPopup>
      )}

      {mode === "relation-target" && (
        <RelationTargetPicker
          anchorRef={buttonRef}
          onClose={closeMenu}
          databasePages={databasePages}
          selectedId={relTargetId}
          onSelect={setRelTargetId}
          onBack={() => setMode("change-type")}
          onCommit={commitRelationTarget}
          commitLabel="Save"
        />
      )}

      {mode === "set-default" && (
        <FloatingPopup
          anchorRef={buttonRef}
          onClose={closeMenu}
          className="w-64 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg shadow-xl p-3"
        >
          <div className="text-xs text-neutral-500 dark:text-neutral-400 mb-1.5 font-medium">
            Default value
          </div>
          <input
            autoFocus
            className="w-full bg-neutral-100 dark:bg-neutral-700 text-sm text-neutral-900 dark:text-white px-2 py-1 rounded outline-none border border-blue-500/60 font-mono"
            placeholder="Value or formula…"
            value={defaultDraft}
            onChange={(e) => setDefaultDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const val = defaultDraft.trim() || null;
                updatePropertyConfig({
                  propertyDefinitionId: prop.id,
                  config: mergeDefaultIntoConfig(prop.config, val),
                });
                closeMenu();
              }
              if (e.key === "Escape") closeMenu();
            }}
          />
          {(() => {
            const hints = getFormulaHints(prop.propertyType.tag);
            return hints.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {hints.map((h) => (
                  <button
                    key={h}
                    className="text-[10px] px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900/40 text-violet-600 dark:text-violet-300 font-mono hover:bg-violet-200 dark:hover:bg-violet-800/60 transition-colors"
                    onClick={() => setDefaultDraft(h)}
                  >
                    {h}
                  </button>
                ))}
              </div>
            ) : null;
          })()}
          <div className="text-[10px] text-neutral-400 dark:text-neutral-500 mt-1.5 leading-snug">
            Also supports: this[Field]=&quot;Value&quot;?&quot;Result&quot;
          </div>
          <div className="flex gap-2 mt-2 border-t border-neutral-100 dark:border-neutral-700 pt-2">
            {currentDefault && (
              <button
                className="text-xs py-1 px-2 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30"
                onClick={() => {
                  updatePropertyConfig({
                    propertyDefinitionId: prop.id,
                    config: mergeDefaultIntoConfig(prop.config, null),
                  });
                  closeMenu();
                }}
              >
                Clear
              </button>
            )}
            <div className="flex-1" />
            <button
              className="text-xs py-1 px-3 rounded bg-blue-500 text-white hover:bg-blue-600"
              onClick={() => {
                const val = defaultDraft.trim() || null;
                updatePropertyConfig({
                  propertyDefinitionId: prop.id,
                  config: mergeDefaultIntoConfig(prop.config, val),
                });
                closeMenu();
              }}
            >
              Save
            </button>
          </div>
        </FloatingPopup>
      )}
    </th>
  );
}

// ————————————————— Options editor (for Select / MultiSelect columns) —————————

// Same palette order as PropertyCell so colors match between editor and cells.

function OptionsEditor({
  prop,
  allProperties,
  onClose: _onClose,
}: {
  prop: NonNullable<PropertyDefinitionRow>;
  allProperties: PropertyDefinitionRow[];
  onClose: () => void;
}) {
  const updatePropertyConfig = useUpdatePropertyConfig();
  const setPropertyValue = useSetPropertyValue();
  const [allValues] = useTable(tables.page_property_value);

  const initialCfg = parseSelectConfig(prop.config);
  const [options, setOptions] = useState<string[]>(initialCfg.options);
  const [conditions, setConditions] = useState<Record<string, SelectOptionCondition>>(
    initialCfg.conditions ?? {}
  );
  const [colors, setColors] = useState<Record<string, OptionColorKey>>(
    initialCfg.colors ?? {}
  );
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  // Which option's condition is open for editing
  const [condEditingFor, setCondEditingFor] = useState<string | null>(null);
  const [condPropName, setCondPropName] = useState("");
  const [condValue, setCondValue] = useState("");
  // Which option's color picker is open
  const [colorPickerFor, setColorPickerFor] = useState<string | null>(null);
  const [newInput, setNewInput] = useState("");
  const newInputRef = useRef<HTMLInputElement>(null);

  // Sibling properties that can be used as condition fields (not this property itself).
  const siblingProps = allProperties.filter((p) => p.id !== prop.id);

  function optColor(opt: string) {
    const cfg = { options, conditions, colors };
    return getOptionColorClass(opt, cfg);
  }

  function saveConfig(
    newOpts: string[],
    newConds: Record<string, SelectOptionCondition>,
    newColors: Record<string, OptionColorKey>
  ) {
    updatePropertyConfig({
      propertyDefinitionId: prop.id,
      config: serializeSelectConfig({
        options: newOpts,
        conditions: Object.keys(newConds).length ? newConds : undefined,
        colors: Object.keys(newColors).length ? newColors : undefined,
      }),
    });
  }

  function startRename(idx: number) {
    setCondEditingFor(null);
    setColorPickerFor(null);
    setEditingIdx(idx);
    setEditingLabel(options[idx]);
  }

  function commitRename(idx: number) {
    const oldLabel = options[idx];
    const newLabel = editingLabel.trim();
    setEditingIdx(null);
    if (!newLabel || newLabel === oldLabel) return;

    const newOpts = options.map((o, i) => (i === idx ? newLabel : o));
    const newConds: Record<string, SelectOptionCondition> = {};
    for (const [k, v] of Object.entries(conditions)) {
      newConds[k === oldLabel ? newLabel : k] = v;
    }
    const newColors: Record<string, OptionColorKey> = {};
    for (const [k, v] of Object.entries(colors)) {
      newColors[k === oldLabel ? newLabel : k] = v;
    }
    setOptions(newOpts);
    setConditions(newConds);
    setColors(newColors);
    saveConfig(newOpts, newConds, newColors);

    const propId = prop.id;
    const propTag = prop.propertyType.tag;
    for (const pv of allValues) {
      if (pv.propertyDefinitionId !== propId) continue;
      if (propTag === "Select" && pv.value.tag === "Select" && pv.value.value === oldLabel) {
        setPropertyValue({ pageId: pv.pageId, propertyDefinitionId: propId, value: { tag: "Select", value: newLabel } });
      } else if (propTag === "MultiSelect" && pv.value.tag === "MultiSelect") {
        const vals = pv.value.value as string[];
        if (vals.includes(oldLabel)) {
          setPropertyValue({ pageId: pv.pageId, propertyDefinitionId: propId, value: { tag: "MultiSelect", value: vals.map((v) => (v === oldLabel ? newLabel : v)) } });
        }
      }
    }
  }

  function deleteOption(label: string) {
    const newOpts = options.filter((o) => o !== label);
    const newConds = { ...conditions };
    delete newConds[label];
    const newColors = { ...colors };
    delete newColors[label];
    if (condEditingFor === label) setCondEditingFor(null);
    if (colorPickerFor === label) setColorPickerFor(null);
    setOptions(newOpts);
    setConditions(newConds);
    setColors(newColors);
    saveConfig(newOpts, newConds, newColors);
  }

  function openConditionEditor(label: string) {
    setEditingIdx(null);
    setColorPickerFor(null);
    const existing = conditions[label];
    setCondPropName(existing?.propName ?? "");
    setCondValue(existing?.value ?? "");
    setCondEditingFor(label);
  }

  function commitCondition(label: string) {
    if (!condPropName || !condValue) {
      setCondEditingFor(null);
      return;
    }
    const newConds = { ...conditions, [label]: { propName: condPropName, value: condValue } };
    setConditions(newConds);
    setCondEditingFor(null);
    saveConfig(options, newConds, colors);
  }

  function removeCondition(label: string) {
    const newConds = { ...conditions };
    delete newConds[label];
    setConditions(newConds);
    setCondEditingFor(null);
    saveConfig(options, newConds, colors);
  }

  function setOptionColor(label: string, colorKey: OptionColorKey) {
    const newColors = { ...colors, [label]: colorKey };
    setColors(newColors);
    setColorPickerFor(null);
    saveConfig(options, conditions, newColors);
  }

  // Get the available values for a condition field (for Select/MultiSelect props).
  function getCondFieldOptions(propName: string): string[] {
    const p = siblingProps.find((sp) => sp.name === propName);
    if (!p) return [];
    if (p.propertyType.tag === "Select" || p.propertyType.tag === "MultiSelect") {
      return parseSelectConfig(p.config).options;
    }
    return [];
  }

  const condFieldOptions = getCondFieldOptions(condPropName);

  function addOption() {
    const trimmed = newInput.trim();
    if (!trimmed) return;
    const label = trimmed;
    if (options.some((o) => o.toLowerCase() === label.toLowerCase())) return;
    const newOpts = [...options, label];
    setOptions(newOpts);
    setNewInput("");
    saveConfig(newOpts, conditions, colors);
    newInputRef.current?.focus();
  }

  const selectCls = "bg-neutral-100 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs px-1.5 py-0.5 rounded border-0 outline-none cursor-pointer";

  return (
    <div>
      <div className="px-3 py-2 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider border-b border-neutral-100 dark:border-neutral-700">
        Options
      </div>

      <div className="max-h-72 overflow-y-auto">
        {options.length === 0 && (
          <div className="px-3 py-3 text-sm text-neutral-400 dark:text-neutral-600 italic">
            No options yet
          </div>
        )}

        {options.map((opt, idx) => {
          const cond = conditions[opt];
          const isRenamingThis = editingIdx === idx;
          const isEditingCondThis = condEditingFor === opt;
          const isEditingColorThis = colorPickerFor === opt;
          const currentColorKey = (colors[opt] ?? COLOR_KEYS[(options.indexOf(opt)) % COLOR_KEYS.length]) as OptionColorKey;

          return (
            <div key={opt} className="border-b border-neutral-50 dark:border-neutral-700/50 last:border-0">
              {/* Main row */}
              <div className="flex items-center gap-1.5 px-3 py-1.5 group">
                {/* Color swatch button */}
                {!isRenamingThis && (
                  <button
                    onClick={() => {
                      setEditingIdx(null);
                      setCondEditingFor(null);
                      setColorPickerFor(isEditingColorThis ? null : opt);
                    }}
                    className={`w-3 h-3 rounded-full flex-shrink-0 ring-1 ring-offset-1 ring-transparent hover:ring-neutral-400 dark:hover:ring-neutral-500 transition-all ${SWATCH_BG_CLASSES[currentColorKey]}`}
                    title="Change color"
                  />
                )}

                {isRenamingThis ? (
                  <input
                    autoFocus
                    className="flex-1 min-w-0 text-xs bg-neutral-100 dark:bg-neutral-700 text-neutral-900 dark:text-white px-1.5 py-0.5 rounded outline-none border border-blue-500/60"
                    value={editingLabel}
                    onChange={(e) => setEditingLabel(e.target.value)}
                    onBlur={() => commitRename(idx)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(idx);
                      if (e.key === "Escape") setEditingIdx(null);
                    }}
                  />
                ) : (
                  <button
                    className={`text-xs px-2 py-0.5 rounded-full font-medium truncate max-w-[100px] ${optColor(opt)}`}
                    onClick={() => startRename(idx)}
                    title="Click to rename"
                  >
                    {opt}
                  </button>
                )}

                {/* Condition chip / add-condition button */}
                {!isRenamingThis && (
                  cond ? (
                    <button
                      onClick={() => isEditingCondThis ? setCondEditingFor(null) : openConditionEditor(opt)}
                      className={`flex items-center gap-0.5 shrink-0 text-[10px] px-1.5 py-0.5 rounded font-medium transition-colors ${
                        isEditingCondThis
                          ? "bg-violet-200 dark:bg-violet-800/60 text-violet-700 dark:text-violet-200"
                          : "bg-violet-100 dark:bg-violet-900/40 text-violet-600 dark:text-violet-300 hover:bg-violet-200 dark:hover:bg-violet-800/60"
                      }`}
                      title="Edit condition"
                    >
                      {cond.propName} = {cond.value}
                      <span className="ml-0.5 opacity-60">✎</span>
                    </button>
                  ) : (
                    siblingProps.length > 0 && (
                      <button
                        onClick={() => openConditionEditor(opt)}
                        className="opacity-0 group-hover:opacity-100 shrink-0 text-[10px] text-neutral-400 dark:text-neutral-500 hover:text-violet-500 dark:hover:text-violet-400 transition-all"
                        title="Add condition"
                      >
                        + when…
                      </button>
                    )
                  )
                )}

                <button
                  onClick={() => deleteOption(opt)}
                  className="ml-auto opacity-0 group-hover:opacity-100 text-neutral-400 hover:text-red-500 dark:hover:text-red-400 text-xs transition-all shrink-0 leading-none"
                  title="Delete option"
                >
                  ✕
                </button>
              </div>

              {/* Inline condition editor */}
              {isEditingCondThis && (
                <div className="px-3 pb-2.5 flex flex-col gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] text-neutral-400 dark:text-neutral-500 font-medium">Show when</span>
                    <select
                      value={condPropName}
                      onChange={(e) => { setCondPropName(e.target.value); setCondValue(""); }}
                      className={selectCls}
                    >
                      <option value="">Field…</option>
                      {siblingProps.map((sp) => (
                        <option key={String(sp.id)} value={sp.name}>{sp.name}</option>
                      ))}
                    </select>
                    <span className="text-[10px] text-neutral-400 dark:text-neutral-500">=</span>
                    {condFieldOptions.length > 0 ? (
                      <select
                        value={condValue}
                        onChange={(e) => setCondValue(e.target.value)}
                        className={selectCls}
                      >
                        <option value="">Value…</option>
                        {condFieldOptions.map((o) => (
                          <option key={o} value={o}>{o}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className="bg-neutral-100 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs px-1.5 py-0.5 rounded outline-none border border-transparent focus:border-blue-500/60 w-20"
                        placeholder="value…"
                        value={condValue}
                        onChange={(e) => setCondValue(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") commitCondition(opt); if (e.key === "Escape") setCondEditingFor(null); }}
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => commitCondition(opt)}
                      disabled={!condPropName || !condValue}
                      className="text-[10px] px-2 py-0.5 rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-40 transition-colors"
                    >
                      Save
                    </button>
                    {cond && (
                      <button
                        onClick={() => removeCondition(opt)}
                        className="text-[10px] px-2 py-0.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                      >
                        Remove condition
                      </button>
                    )}
                    <button
                      onClick={() => setCondEditingFor(null)}
                      className="text-[10px] text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300 transition-colors ml-auto"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Inline color picker */}
              {isEditingColorThis && (
                <div className="px-3 pb-2.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] text-neutral-400 dark:text-neutral-500 font-medium mr-0.5">Color</span>
                    {COLOR_KEYS.map((key) => (
                      <button
                        key={key}
                        onClick={() => setOptionColor(opt, key)}
                        title={key}
                        className={`w-5 h-5 rounded-full transition-all ${SWATCH_BG_CLASSES[key]} ${
                          currentColorKey === key
                            ? "ring-2 ring-offset-1 ring-neutral-500 dark:ring-neutral-400 scale-110"
                            : "hover:scale-110 ring-1 ring-transparent hover:ring-neutral-400 dark:hover:ring-neutral-500"
                        }`}
                      />
                    ))}
                    <span className="text-[10px] text-neutral-400 dark:text-neutral-500 ml-1">
                      — preview:
                    </span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${OPTION_CHIP_CLASSES[currentColorKey]}`}>
                      {opt}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="px-3 py-2 border-t border-neutral-100 dark:border-neutral-700">
        <input
          ref={newInputRef}
          className="w-full text-xs bg-neutral-100 dark:bg-neutral-700 text-neutral-900 dark:text-white px-2 py-1.5 rounded outline-none placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-transparent focus:border-blue-500/60 transition-colors"
          placeholder="New option…"
          value={newInput}
          onChange={(e) => setNewInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") addOption(); }}
        />
      </div>
    </div>
  );
}

// ————————————————— Grid row —————————————————

// ─── List view ────────────────────────────────────────────────────────────────

function ListView({
  rows,
  properties,
  valuesByPage,
  selectedRowIds,
  anyRowsSelected,
  onRowSelect,
  onOpenRow,
}: {
  rows: PageRow[];
  properties: ReturnType<typeof usePropertyDefinitions>;
  valuesByPage: ReadonlyMap<bigint, RowPropertyValues>;
  selectedRowIds: Set<bigint>;
  anyRowsSelected: boolean;
  onRowSelect: (rowId: bigint, rowIdx: number, shiftKey: boolean) => void;
  onOpenRow: (r: PageRow) => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="px-4 py-10 text-center text-sm text-neutral-400 dark:text-neutral-600 italic">
        No rows yet
      </div>
    );
  }
  return (
    <div className="flex flex-col">
      {rows.map((row, rowIdx) => {
        const isSelected = selectedRowIds.has(row.id);
        return (
          <div
            key={String(row.id)}
            className={`group flex items-center gap-2 px-3 h-9 border-b border-neutral-200/60 dark:border-neutral-800/60 hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors cursor-pointer${isSelected ? " bg-blue-50/60 dark:bg-blue-950/30" : ""}`}
            onClick={() => onOpenRow(row)}
          >
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => {/* handled by onClick */}}
              onClick={(e) => { e.stopPropagation(); onRowSelect(row.id, rowIdx, e.shiftKey); }}
              className={`h-3.5 w-3.5 flex-shrink-0 rounded border-neutral-300 dark:border-neutral-600 text-blue-600 cursor-pointer transition-opacity ${anyRowsSelected || isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
            />
            <span className="flex-1 text-sm text-neutral-800 dark:text-neutral-200 truncate">
              {row.title || "Untitled"}
            </span>
            {/* Inline chips for first few select/multi-select properties */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {properties.slice(0, 4).map((prop) => (
                <ListCellValue
                  key={String(prop.id)}
                  values={valuesByPage.get(row.id) ?? NO_ROW_VALUES}
                  prop={prop}
                />
              ))}
            </div>
            <button
              onClick={(e) => { e.stopPropagation(); onOpenRow(row); }}
              className="md:opacity-0 group-hover:opacity-100 text-xs text-neutral-400 dark:text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition-all flex-shrink-0"
              title="Open"
            >
              ↗
            </button>
          </div>
        );
      })}
    </div>
  );
}

function ListCellValue({ values, prop }: { values: RowPropertyValues; prop: NonNullable<ReturnType<typeof usePropertyDefinitions>[number]> }) {
  const val = values.find((v) => v.propertyDefinitionId === prop.id);
  if (!val) return null;
  const tag = prop.propertyType.tag;
  if (tag === "Select" || tag === "MultiSelect") {
    const chips = tag === "Select"
      ? (typeof val.value === "string" ? [val.value] : [])
      : (Array.isArray(val.value) ? val.value as string[] : []);
    if (chips.length === 0) return null;
    const cfg = parseSelectConfig(prop.config);
    return (
      <div className="flex items-center gap-1">
        {chips.slice(0, 2).map((chip) => (
          <span key={chip} className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${getOptionColorClass(chip, cfg)}`}>
            {chip}
          </span>
        ))}
        {chips.length > 2 && <span className="text-[10px] text-neutral-400">+{chips.length - 2}</span>}
      </div>
    );
  }
  if (tag === "Checkbox") {
    const pv = val.value as { tag?: string; value?: boolean } | undefined;
    const checked = pv && "tag" in pv && pv.tag === "Checkbox" && pv.value === true;
    return checked ? (
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="text-blue-500 flex-shrink-0">
        <rect x="0.5" y="0.5" width="11" height="11" rx="2.5" fill="currentColor" fillOpacity="0.15" stroke="currentColor"/>
        <path d="M3 6l2.5 2.5L9 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    ) : null;
  }
  if (tag === "Text" || tag === "Number" || tag === "Url") {
    const text = typeof val.value === "string" || typeof val.value === "number" ? String(val.value) : null;
    if (!text) return null;
    return <span className="text-xs text-neutral-400 dark:text-neutral-500 truncate max-w-[80px]">{text}</span>;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────

function GridRow({
  row,
  rowIdx: _rowIdx,
  focusNewTitle,
  onNewTitleFocused,
  properties,
  values,
  allPages,
  users,
  virtualIndex,
  measureRef,
  selectedCells,
  editingCell,
  isRowSelected,
  anyRowsSelected,
  onRowSelect,
  onCellClick,
  onCellNavigate,
  onOpenRow,
  onRenameRow,
  onRowContextMenu,
  onCellContextMenu,
  fillRangeCells,
  isDraggingFill,
  onFillDragStart,
  onFillDragEnter,
}: {
  row: PageRow;
  rowIdx: number;
  focusNewTitle: boolean;
  onNewTitleFocused: () => void;
  properties: ReturnType<typeof usePropertyDefinitions>;
  /** This row's slice of page_property_value, from GridView's valuesByPage index. */
  values: RowPropertyValues;
  /** Raw page rows + workspace users, subscribed once in GridView (for Relation/Person cells). */
  allPages: readonly PageRow[];
  users: UserRow[];
  /** Windowing (14386): index + measure callback from GridView's virtualizer. */
  virtualIndex?: number;
  measureRef?: (el: HTMLTableRowElement | null) => void;
  selectedCells: Set<string>;
  editingCell: string | null;
  isRowSelected: boolean;
  anyRowsSelected: boolean;
  onRowSelect: (shiftKey: boolean) => void;
  onCellClick: (rowId: bigint, propId: bigint, e: React.MouseEvent) => void;
  onCellNavigate: (dir: "down" | "right" | "left" | "escape") => void;
  onOpenRow: (p: PageRow) => void;
  onRenameRow: (pageId: bigint, title: string) => void;
  onRowContextMenu?: (e: React.MouseEvent) => void;
  onCellContextMenu?: (e: React.MouseEvent, propId: bigint) => void;
  fillRangeCells: Set<string>;
  isDraggingFill: boolean;
  onFillDragStart: (rowId: bigint, propId: bigint) => void;
  onFillDragEnter: (rowId: bigint, propId: bigint) => void;
}) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(row.title);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (!focusNewTitle) return;
    setTitleDraft(row.title);
    setEditingTitle(true);
  }, [focusNewTitle, row.title]);

  useLayoutEffect(() => {
    if (!editingTitle) return;
    titleInputRef.current?.focus();
    titleInputRef.current?.select();
    if (focusNewTitle) onNewTitleFocused();
  }, [editingTitle, focusNewTitle, onNewTitleFocused]);

  function commitTitle() {
    const title = titleDraft.trim();
    setEditingTitle(false);
    if (!title) {
      setTitleDraft(row.title);
      return;
    }
    if (title !== row.title) onRenameRow(row.id, title);
  }

  // Build { propName → currentStringValue } for conditional option evaluation.
  const siblingValues = useMemo(
    () => buildSiblingValues(values, properties),
    [values, properties]
  );

  return (
    <tr
      ref={measureRef}
      data-index={virtualIndex}
      className={`border-b border-neutral-200/60 dark:border-neutral-800/60 hover:bg-neutral-50 dark:hover:bg-neutral-900/40 group${isRowSelected ? " bg-blue-50/60 dark:bg-blue-950/30" : ""}`}>
      <td
        className={`px-3 py-0 h-9 border-r border-neutral-200 dark:border-neutral-800 sticky left-0 z-[1] transition-colors [box-shadow:1px_0_0_0_#e5e7eb] dark:[box-shadow:1px_0_0_0_#262626] ${isRowSelected ? "bg-blue-50/80 dark:bg-blue-950/40 group-hover:bg-blue-100/60 dark:group-hover:bg-blue-950/60" : "bg-white dark:bg-neutral-950 group-hover:bg-neutral-50 dark:group-hover:bg-neutral-900/40"}`}
        onContextMenu={onRowContextMenu}
      >
        <div className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={isRowSelected}
            onChange={() => {/* handled by onClick */}}
            onClick={(e) => { e.stopPropagation(); onRowSelect(e.shiftKey); }}
            className={`h-3.5 w-3.5 flex-shrink-0 rounded border-neutral-300 dark:border-neutral-600 text-blue-600 cursor-pointer transition-opacity ${anyRowsSelected || isRowSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
          />
          {editingTitle ? (
            <input
              ref={titleInputRef}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setTitleDraft(row.title);
                  setEditingTitle(false);
                }
              }}
              className="min-w-0 flex-1 rounded-sm border border-blue-500/70 bg-transparent px-1 py-0.5 text-sm text-neutral-900 outline-none dark:text-white"
              aria-label="Row name"
            />
          ) : (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setTitleDraft(row.title);
                setEditingTitle(true);
              }}
              className="min-w-0 flex-1 truncate text-left text-sm text-neutral-800 hover:text-neutral-900 dark:text-neutral-200 dark:hover:text-white"
              title="Edit row name"
            >
              {row.title || "Untitled"}
            </button>
          )}
          <button
            onClick={() => onOpenRow(row)}
            className="md:opacity-0 group-hover:opacity-100 text-xs text-neutral-400 dark:text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition-all flex-shrink-0"
            title="Open"
          >
            ↗
          </button>
        </div>
      </td>
      {properties.map((prop) => {
        const val = values.find((v) => v.propertyDefinitionId === prop.id);
        const cellKey = `${row.id}|${prop.id}`;
        const isSelected = selectedCells.has(cellKey);
        const isFillRange = fillRangeCells.has(cellKey);
        // Show the fill handle only on the single selected cell, when not already dragging
        const showFillHandle = isSelected && selectedCells.size === 1 && !isDraggingFill;

        return (
          <td
            key={String(prop.id)}
            className={`px-0 py-0 h-9 border-r border-neutral-200 dark:border-neutral-800 relative select-none ${
              isSelected
                ? "shadow-[inset_0_0_0_2px_#3b82f6] bg-blue-50/40 dark:bg-blue-900/20"
                : isFillRange
                ? "bg-blue-50/60 dark:bg-blue-900/25 shadow-[inset_0_0_0_1px_#93c5fd]"
                : ""
            }`}
            onClick={(e) => onCellClick(row.id, prop.id, e)}
            onContextMenu={(e) => onCellContextMenu?.(e, prop.id)}
            onMouseEnter={() => {
              if (isDraggingFill) onFillDragEnter(row.id, prop.id);
            }}
          >
            <PropertyCell
              pageId={row.id}
              definition={prop}
              value={val?.value}
              siblingValues={siblingValues}
              forceEdit={editingCell === cellKey}
              onRequestNavigate={onCellNavigate}
              allPages={allPages}
              users={users}
            />
            {showFillHandle && (
              <div
                title="Drag to fill cells"
                className="absolute bottom-0 right-0 w-3 h-3 z-10 cursor-nwse-resize translate-x-1/2 translate-y-1/2 rounded-sm border border-white dark:border-neutral-900 bg-blue-500 shadow-sm hover:bg-blue-600 hover:scale-110 transition-transform"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onFillDragStart(row.id, prop.id);
                }}
              />
            )}
          </td>
        );
      })}
      <td />
    </tr>
  );
}

// Returns the "cleared" value for a given property type tag.
// BigInt(0) is falsy in JS so DateCell treats it as "no date".
function emptyPropertyValue(tag: string) {
  switch (tag) {
    case "Number":      return { tag: "Number" as const, value: 0 };
    case "Checkbox":    return { tag: "Checkbox" as const, value: false };
    case "Select":      return { tag: "Select" as const, value: "" };
    case "MultiSelect": return { tag: "MultiSelect" as const, value: [] as string[] };
    case "Relation":    return { tag: "Relation" as const, value: [] as bigint[] };
    case "Date":        return { tag: "Date" as const, value: BigInt(0) };
    case "Url":         return { tag: "Url" as const, value: "" };
    default:            return { tag: "Text" as const, value: "" };
  }
}

// ────────────────────────── Sort rule row ────────────────────────────────────

function SortRuleRow({
  rule,
  properties,
  isFirst,
  onChange,
  onRemove,
}: {
  rule: SortRule;
  properties: PropertyDefinitionRow[];
  isFirst: boolean;
  onChange: (changes: Partial<SortRule>) => void;
  onRemove: () => void;
}) {
  const selectCls =
    "bg-neutral-100 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 px-2 py-1 rounded text-xs border-0 outline-none cursor-pointer hover:bg-neutral-200 dark:hover:bg-neutral-600 transition-colors";

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-neutral-400 dark:text-neutral-500 w-10 text-right shrink-0 font-medium">
        {isFirst ? "Sort by" : "Then by"}
      </span>

      {/* Column picker */}
      <select
        value={rule.propertyId === null ? "__title__" : String(rule.propertyId)}
        onChange={(e) => {
          const v = e.target.value;
          onChange({ propertyId: v === "__title__" ? null : BigInt(v) });
        }}
        className={selectCls}
      >
        <option value="__title__">Name</option>
        {properties.map((p) => (
          <option key={String(p.id)} value={String(p.id)}>
            {p.name}
          </option>
        ))}
      </select>

      {/* Direction toggle */}
      <button
        onClick={() => onChange({ direction: rule.direction === "asc" ? "desc" : "asc" })}
        className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 px-2 py-1 rounded text-xs hover:bg-neutral-200 dark:hover:bg-neutral-600 transition-colors"
        title="Toggle sort direction"
      >
        {rule.direction === "asc" ? (
          <>↑ <span>A → Z</span></>
        ) : (
          <>↓ <span>Z → A</span></>
        )}
      </button>

      {/* Remove */}
      <button
        onClick={onRemove}
        className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors ml-1 shrink-0 text-base leading-none"
        title="Remove sort"
      >
        ×
      </button>
    </div>
  );
}

// ────────────────────────── Filter rule row ──────────────────────────────────

function FilterRuleRow({
  filter,
  properties,
  isFirst,
  onChange,
  onRemove,
}: {
  filter: FilterRule;
  properties: PropertyDefinitionRow[];
  isFirst: boolean;
  onChange: (changes: Partial<FilterRule>) => void;
  onRemove: () => void;
}) {
  const currentProp = filter.propertyId !== null
    ? properties.find((p) => p.id === filter.propertyId)
    : null;
  const propType = currentProp?.propertyType.tag ?? "Text";
  const ops = filter.propertyId === null ? TITLE_OPS : opsForType(propType);
  const showValue = needsValueInput(filter.operator);

  const selectCls =
    "bg-neutral-100 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 px-2 py-1 rounded text-xs border-0 outline-none cursor-pointer hover:bg-neutral-200 dark:hover:bg-neutral-600 transition-colors";

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-neutral-400 dark:text-neutral-500 w-10 text-right shrink-0 font-medium">
        {isFirst ? "Where" : "And"}
      </span>

      {/* Column picker */}
      <select
        value={filter.propertyId === null ? "__title__" : String(filter.propertyId)}
        onChange={(e) => {
          const v = e.target.value;
          onChange({ propertyId: v === "__title__" ? null : BigInt(v) });
        }}
        className={selectCls}
      >
        <option value="__title__">Name</option>
        {properties.map((p) => (
          <option key={String(p.id)} value={String(p.id)}>
            {p.name}
          </option>
        ))}
      </select>

      {/* Operator picker */}
      <select
        value={filter.operator}
        onChange={(e) => onChange({ operator: e.target.value as FilterOperator })}
        className={selectCls}
      >
        {ops.map((op) => (
          <option key={op} value={op}>
            {OP_LABELS[op]}
          </option>
        ))}
      </select>

      {/* Value input — adapts to property type */}
      {showValue && (
        <FilterValueInput
          propType={propType}
          propConfig={currentProp?.config ?? "{}"}
          operator={filter.operator}
          value={filter.value}
          onChange={(v) => onChange({ value: v })}
        />
      )}

      {/* Remove */}
      <button
        onClick={onRemove}
        className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors ml-1 shrink-0 text-base leading-none"
        title="Remove filter"
      >
        ×
      </button>
    </div>
  );
}

// ────────────────────────── Filter value input ───────────────────────────────

function FilterValueInput({
  propType,
  propConfig,
  operator,
  value,
  onChange,
}: {
  propType: string;
  propConfig: string;
  operator: FilterOperator;
  value: string;
  onChange: (v: string) => void;
}) {
  const sharedCls =
    "bg-neutral-100 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 px-2 py-1 rounded text-xs outline-none border border-transparent focus:border-blue-500/60 min-w-0 transition-colors";

  // Relation — enumerate actual pages from the target database
  const [allPages] = useTable(tables.page);
  if (
    propType === "Relation" &&
    (operator === "contains" || operator === "does_not_contain")
  ) {
    const targetPageId = (() => {
      try {
        const cfg = parseConfig(propConfig);
        return cfg.targetPageId ? BigInt(cfg.targetPageId as string) : null;
      } catch { return null; }
    })();
    const targetPages = targetPageId
      ? allPages.filter((p) => p.parentId === targetPageId && !p.deletedAt)
      : [];
    return (
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${sharedCls} cursor-pointer w-40`}
      >
        <option value="">Pick a page…</option>
        {targetPages.map((p) => (
          <option key={String(p.id)} value={String(p.id)}>
            {p.title || "Untitled"}
          </option>
        ))}
      </select>
    );
  }

  // Select / MultiSelect — show the field's own options as a dropdown
  if (
    (propType === "Select" || propType === "MultiSelect") &&
    (operator === "is" || operator === "is_not" || operator === "contains" || operator === "does_not_contain")
  ) {
    const options = configOptions(propConfig);
    return (
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${sharedCls} cursor-pointer w-36`}
      >
        <option value="">Pick an option…</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    );
  }

  // Number
  if (propType === "Number") {
    return (
      <input
        type="number"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Value…"
        className={`${sharedCls} w-24`}
      />
    );
  }

  // Date
  if (propType === "Date") {
    return (
      <input
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${sharedCls} w-36`}
      />
    );
  }

  // Default: plain text
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={propType === "Person" ? "Name or email…" : "Value…"}
      className={`${sharedCls} w-32`}
    />
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function PropertyTypeIcon({ type }: { type: string }) {
  const icons: Record<string, string> = {
    Text: "T",
    Number: "#",
    Date: "📅",
    Select: "◉",
    MultiSelect: "☰",
    Person: "👤",
    Relation: "↗",
    Checkbox: "✓",
    Url: "🔗",
  };
  return (
    <span className="text-neutral-400 dark:text-neutral-600 font-mono text-xs">
      {icons[type] ?? "?"}
    </span>
  );
}
