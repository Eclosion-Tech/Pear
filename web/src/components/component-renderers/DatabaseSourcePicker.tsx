"use client";

import { useId, useMemo, useRef, useState } from "react";

type Props = {
  databases: readonly { id: bigint; title: string }[];
  initialIds: string[];
  ready: boolean;
  busy: boolean;
  onSave: (sourceIds: string[]) => void;
  onCancel?: () => void;
};

export function DatabaseSourcePicker({
  databases,
  initialIds,
  ready,
  busy,
  onSave,
  onCancel,
}: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(initialIds);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);

  const labels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { title } of databases)
      counts.set(title, (counts.get(title) ?? 0) + 1);
    return new Map(
      databases.map(({ id, title }) => [
        String(id),
        (counts.get(title) ?? 0) > 1 ? `${title} · #${id}` : title,
      ]),
    );
  }, [databases]);
  const search = query.trim().toLocaleLowerCase();
  const matches = [...labels].filter(([, label]) =>
    label.toLocaleLowerCase().includes(search),
  );
  const active = Math.min(index, matches.length - 1);
  const canSave = !busy && selected.some((key) => labels.has(key));

  function toggle(key: string) {
    setSelected((previous) =>
      previous.includes(key)
        ? previous.filter((item) => item !== key)
        : [...previous, key],
    );
    setQuery("");
    setIndex(0);
    input.current?.focus();
  }

  return (
    <form
      className="grid gap-2 border-t p-3 text-sm dark:border-neutral-700"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave(selected);
      }}
    >
      <label htmlFor={id} className="font-medium">
        Source databases
      </label>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-md border border-neutral-300 p-1.5 focus-within:border-blue-500 dark:border-neutral-600">
        {selected.map((key) => {
          const label = labels.get(key) ?? "Unavailable database";
          return (
            <button
              key={key}
              type="button"
              disabled={busy}
              aria-label={`Remove ${label}`}
              onClick={() => toggle(key)}
              className="inline-flex max-w-full items-center gap-1 rounded bg-neutral-100 px-2 py-1 text-xs hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700"
            >
              <span className="truncate">{label}</span>
              <span aria-hidden="true">×</span>
            </button>
          );
        })}
        <input
          ref={input}
          id={id}
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={id + "-options"}
          aria-activedescendant={
            open && active >= 0
              ? id + "-option-" + matches[active][0]
              : undefined
          }
          disabled={busy}
          placeholder="Search databases…"
          value={query}
          className="min-w-24 flex-1 bg-transparent px-1 py-1 outline-none"
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              event.stopPropagation();
              const next = !open
                ? 0
                : Math.max(
                    0,
                    Math.min(
                      active + (event.key === "ArrowDown" ? 1 : -1),
                      matches.length - 1,
                    ),
                  );
              setIndex(next);
              setOpen(true);
              if (matches[next])
                document
                  .getElementById(id + "-option-" + matches[next][0])
                  ?.scrollIntoView({ block: "nearest" });
            } else if (event.key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
              if (open && active >= 0) toggle(matches[active][0]);
              else setOpen(true);
            } else if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              setQuery("");
              setIndex(0);
            } else if (event.key === "Backspace" && !query && selected.length) {
              event.preventDefault();
              toggle(selected[selected.length - 1]);
            }
          }}
        />
      </div>
      <div
        hidden={!open}
        className="rounded-md border border-neutral-200 dark:border-neutral-700"
      >
        <ul
          id={id + "-options"}
          role="listbox"
          aria-label="Source databases"
          aria-multiselectable="true"
          className="max-h-48 overflow-y-auto"
        >
          {matches.map(([key, label], i) => (
            <li
              key={key}
              role="option"
              id={id + "-option-" + key}
              aria-selected={selected.includes(key)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (!busy) toggle(key);
              }}
              onMouseMove={() => setIndex(i)}
              className={`flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5 ${i === active ? "bg-neutral-100 dark:bg-neutral-800" : ""}`}
            >
              <span className="truncate">{label}</span>
              {selected.includes(key) && <span aria-hidden="true">✓</span>}
            </li>
          ))}
        </ul>
        {!matches.length && (
          <p role="status" className="px-2 py-1.5 text-neutral-500">
            {!ready
              ? "Loading databases…"
              : databases.length
                ? "No matching databases."
                : "Create or import a database to use it here."}
          </p>
        )}
      </div>
      <div className="flex gap-3">
        <button
          disabled={!canSave}
          className="rounded bg-blue-600 px-3 py-1 text-white disabled:opacity-50"
        >
          Save sources
        </button>
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
