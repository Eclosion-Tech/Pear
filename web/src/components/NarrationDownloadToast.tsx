"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  downloadPercent,
  subscribeToDownload,
} from "@/src/lib/narration/download";

export function NarrationDownloadToast() {
  const percent = useSyncExternalStore(
    subscribeToDownload,
    downloadPercent,
    () => null,
  );
  if (percent === null) return null;
  return createPortal(
    <aside
      aria-label="Read-aloud download"
      className="pointer-events-none fixed bottom-4 right-4 z-[9999] w-64 max-w-[calc(100vw_-_2rem)] rounded-lg border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-900 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span role="status">
          {percent === 100
            ? "Preparing read-aloud…"
            : "Downloading read-aloud…"}
        </span>
        <span aria-hidden="true" className="tabular-nums">
          {percent}%
        </span>
      </div>
      <progress
        aria-label="Read-aloud model download"
        max={100}
        value={percent}
        className="block h-1.5 w-full accent-emerald-600"
      />
    </aside>,
    document.body,
  );
}
