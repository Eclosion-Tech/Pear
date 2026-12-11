"use client";

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTable } from "spacetimedb/react";
import { type BlockRendererProps, usePulp } from "@eclosion-tech/pulp";
import { useCalendarPages } from "@/src/hooks/useCalendarSources";
import { blockReferenceHref } from "@/src/lib/blockReferenceLink";
import { tables } from "@/src/module_bindings";
import type { ViewConfig } from "../GridView";
import { DatabaseLayoutPicker, databaseLayout } from "../DatabaseLayoutPicker";
import { DatabaseSourcePicker } from "./DatabaseSourcePicker";
import type { CalendarConfig } from "../TrellisCalendarView";

// Loading the interactive database on demand also keeps the page editor out of
// the registry initialization cycle (a database row can itself contain blocks).
const GridView = dynamic(() =>
  import("../GridView").then((module) => module.GridView),
);

type BlockSettings = {
  databaseId?: string | number;
  sourceIds?: string[];
  layout?: string;
  viewId?: string | number;
  columns?: (number | string)[];
  settings?: Record<string, ViewConfig>;
  calendarColors?: Record<string, string>;
};

function readSettings(raw: string): BlockSettings {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    return {};
  }
}

export function DatabaseViewBlock({ node }: BlockRendererProps) {
  const { config, updateBlockProps } = usePulp();
  const { slug } = useParams<{ slug?: string }>() ?? {};
  const { rows: pages, ready } = useCalendarPages();
  const [views] = useTable(tables.database_view);
  const [schemas] = useTable(tables.database_schema);
  const [definitions] = useTable(tables.property_definition);
  const props = useMemo(() => readSettings(node.props), [node.props]);
  const ids = useMemo(
    () =>
      Array.isArray(props.sourceIds)
        ? [
            ...new Set(
              props.sourceIds.filter(
                (id) => typeof id === "string" && /^[1-9]\d*$/.test(id),
              ),
            ),
          ]
        : props.databaseId && String(props.databaseId) !== "0"
          ? [String(props.databaseId)]
          : [],
    [props],
  );
  const choices = useMemo(
    () =>
      pages
        .filter((page) => page.pageType.tag === "Database" && !page.isHidden)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [pages],
  );
  const sources = useMemo(
    () => ids.flatMap((id) => choices.filter((page) => String(page.id) === id)),
    [choices, ids],
  );
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const savedView = views.find(
    (v) => v.pageId === sources[0]?.id && String(v.id) === String(props.viewId),
  );
  const layout = databaseLayout(props.layout, savedView?.viewType.tag);
  const attachPane = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || layout !== "calendar") {
        setPane(element);
        return;
      }
      // A calendar grows with its document (or row dialog). Use that scroll
      // position when opening an event and returning to this block.
      let parent = element.parentElement;
      while (
        parent &&
        !/^(auto|scroll)$/.test(getComputedStyle(parent).overflowY)
      ) {
        parent = parent.parentElement;
      }
      setPane(parent);
    },
    [layout],
  );
  const mappings = useMemo(() => {
    if (sources.length < 2 || layout !== "calendar") return;
    const result = new Map<string, CalendarConfig>();
    for (const source of sources) {
      const id = String(source.id);
      const schema = schemas.find((s) => s.pageId === source.id);
      const dateFields = definitions
        .filter(
          (p) => p.schemaId === schema?.id && p.propertyType.tag === "Date",
        )
        .sort((a, b) => a.order - b.order)
        .map((field) => String(field.id));
      const saved = views.find((v) => v.pageId === source.id && v.isDefault);
      let mapping: CalendarConfig = {};
      try {
        mapping = JSON.parse(saved?.config ?? "{}") ?? {};
      } catch {
        /* use the source's first date field */
      }
      const settings = { ...mapping, ...props.settings?.[id] };
      result.set(id, {
        ...settings,
        calendarStart: dateFields.find((field) => field === settings.calendarStart) ?? dateFields[0],
        calendarEnd: dateFields.find((field) => field === settings.calendarEnd),
      });
    }
    return result;
  }, [sources, schemas, definitions, views, props.settings, layout]);

  async function save(patch: Partial<BlockSettings>) {
    setError("");
    setBusy(true);
    try {
      await updateBlockProps({
        componentId: node.id,
        propsJson: JSON.stringify({ ...props, ...patch }),
      });
      return true;
    } catch {
      setError("Could not save this database view.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const editable = !config.readOnly;
  return (
    <section
      aria-label="Database view block"
      className="my-3 min-w-0 rounded-lg border border-neutral-200 dark:border-neutral-700"
    >
      <header className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="mr-auto min-w-0 truncate text-sm font-medium">
          {sources.map((source) => source.title).join(" + ") || "Database view"}
        </span>
        {editable && (
          <button
            type="button"
            aria-expanded={selecting || !ids.length}
            className="rounded px-2 py-1 text-sm hover:underline"
            onClick={() => setSelecting(!selecting)}
          >
            Sources
          </button>
        )}
        <DatabaseLayoutPicker
          value={layout}
          disabled={!editable || busy}
          onChange={(layout) => void save({ layout })}
        />
      </header>
      {editable && (selecting || !ids.length) && (
        <DatabaseSourcePicker
          key={ids.join(",")}
          databases={choices}
          initialIds={ids}
          ready={ready}
          busy={busy}
          onCancel={ids.length ? () => setSelecting(false) : undefined}
          onSave={async (sourceIds) => {
            const firstId = Number(sourceIds[0]);
            if (
              await save({
                sourceIds,
                // Older Table consumers use a numeric primary database.
                databaseId: Number.isSafeInteger(firstId) ? firstId : 0,
                viewId: undefined,
              })
            )
              setSelecting(false);
          }}
        />
      )}
      {error && (
        <p role="alert" className="px-3 text-sm text-red-600">
          {error}
        </p>
      )}
      {ready && ids.some((id) => !sources.some((s) => String(s.id) === id)) && (
        <p className="p-3 text-sm text-neutral-500">
          A source database is unavailable.
        </p>
      )}
      <div
        ref={attachPane}
        className={
          layout === "calendar"
            ? "relative"
            : "relative max-h-[65dvh] overflow-auto"
        }
      >
        {(mappings ? sources.slice(0, 1) : sources).map((source) => {
          const id = String(source.id);
          return (
            <div key={id}>
              {((sources.length > 1 && !mappings) || !editable) && (
                <Link
                  className="block px-3 py-1 text-sm underline"
                  href={blockReferenceHref({ surfaceId: source.id }, slug)}
                >
                  {source.title}
                </Link>
              )}
              <div inert={!editable || undefined}>
                <GridView
                  page={source}
                  databaseKey={`block-${node.id}-${id}`}
                  scrollPane={pane}
                  embedded={{
                    layout,
                    viewId: savedView && String(savedView.id),
                    overrides: {
                      ...props.settings?.[id],
                      calendarColors: props.calendarColors,
                    },
                    sourceMappings: mappings,
                    columns: Array.isArray(props.columns)
                      ? props.columns.map(String)
                      : undefined,
                    updateSettings: ({ calendarColors, ...patch }) =>
                      save({
                        ...(calendarColors && { calendarColors }),
                        ...(Object.keys(patch).length > 0 && {
                          settings: {
                            ...props.settings,
                            [id]: { ...props.settings?.[id], ...patch },
                          },
                        }),
                      }),
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
