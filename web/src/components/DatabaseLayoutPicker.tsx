"use client";

const layouts = {
  grid: "Grid",
  list: "List",
  kanban: "Board",
  calendar: "Calendar",
} as const;
export type DatabaseViewMode = keyof typeof layouts;

export function isDatabaseLayout(value: unknown): value is DatabaseViewMode {
  return typeof value === "string" && Object.hasOwn(layouts, value);
}

export function databaseLayout(
  configured: unknown,
  viewType?: string,
): DatabaseViewMode {
  if (isDatabaseLayout(configured)) return configured;
  const layout = viewType?.toLowerCase();
  return isDatabaseLayout(layout) ? layout : "grid";
}

export function DatabaseLayoutPicker({
  value,
  onChange,
  disabled,
}: {
  value: DatabaseViewMode;
  onChange: (value: DatabaseViewMode) => void;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label="Database layout"
      className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700"
      value={value}
      disabled={disabled}
      onChange={(event) => {
        if (isDatabaseLayout(event.target.value)) onChange(event.target.value);
      }}
    >
      {Object.entries(layouts).map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}
