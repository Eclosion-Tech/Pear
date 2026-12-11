"use client";

import { useEffect, useRef, useState } from "react";
type Source = { id: bigint; name: string };

function SourceForm({
  sources,
  selected,
  submit,
  cancel,
}: {
  sources: Source[];
  selected: string[];
  submit: (ids: string[]) => Promise<void>;
  cancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const fields = new FormData(event.currentTarget);
        const ids = fields.getAll("source").map(String);
        if (!ids.length) {
          setError("Choose at least one calendar.");
          return;
        }
        setBusy(true);
        setError("");
        try {
          await submit(ids);
        } catch {
          setError(
            "Could not save the view. Check your workspace access and try again.",
          );
          setBusy(false);
        }
      }}
    >
      <fieldset className="grid max-h-[40dvh] gap-2 overflow-y-auto">
        <legend className="mb-1 text-sm font-medium">Source calendars</legend>
        {sources.map((source) => (
          <label
            key={source.id}
            className="flex items-center gap-2 break-all text-sm"
          >
            <input
              type="checkbox"
              name="source"
              value={String(source.id)}
              defaultChecked={selected.includes(String(source.id))}
            />
            {source.name}
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3 text-sm">
        <button type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          disabled={busy}
          className="rounded bg-blue-600 px-3 py-1.5 text-white disabled:opacity-50"
        >
          Save sources
        </button>
      </div>
    </form>
  );
}

export function EditCalendarSources({
  sources,
  selected,
  save,
}: {
  sources: Source[];
  selected: string[];
  save: (ids: string[]) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return open ? (
    <div className="mb-3 w-fit rounded border p-3 dark:border-neutral-700">
      <SourceForm
        sources={sources}
        selected={selected}
        cancel={() => setOpen(false)}
        submit={async (ids) => {
          await save(ids);
          setOpen(false);
        }}
      />
    </div>
  ) : (
    <button
      type="button"
      className="mb-2 text-xs text-neutral-500 hover:underline"
      onClick={() => setOpen(true)}
    >
      Edit sources
    </button>
  );
}

export function NewWorkspacePage({
  createPage,
  dismiss,
}: {
  createPage: (type: "Doc" | "Database") => void;
  dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const choice =
    "w-full rounded px-3 py-2 text-left text-sm hover:bg-neutral-100 focus-visible:outline-blue-600 dark:hover:bg-neutral-800";
  return (
    <dialog
      ref={dialog}
      aria-labelledby="new-workspace-page-title"
      onCancel={dismiss}
      onClick={(e) => {
        if (e.target === dialog.current) dismiss();
      }}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[min(24rem,calc(100%_-_2rem))] overflow-auto rounded-xl border border-neutral-200 bg-white text-neutral-900 shadow-xl backdrop:bg-black/40 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
    >
      <div className="p-4">
        <header className="mb-3 flex items-center justify-between">
          <h2 id="new-workspace-page-title" className="font-semibold">
            Create a page
          </h2>
          <button
            type="button"
            aria-label="Close"
            className="rounded px-2 text-neutral-500"
            onClick={dismiss}
          >
            ✕
          </button>
        </header>
        <div className="grid gap-1">
          <button
            className={choice}
            onClick={() => {
              dismiss();
              createPage("Doc");
            }}
          >
            Document
          </button>
          <button
            className={choice}
            onClick={() => {
              dismiss();
              createPage("Database");
            }}
          >
            Database
          </button>
        </div>
      </div>
    </dialog>
  );
}
