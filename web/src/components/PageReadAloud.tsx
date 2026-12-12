"use client";

import { useEffect, useState, type RefObject } from "react";
import { useSpacetimeDB } from "spacetimedb/react";
import { useAiUserProfiles } from "@/src/hooks/useAiUsers";
import type { PageRow } from "@/src/hooks/usePages";
import { useWorkspace } from "@/src/providers/WorkspaceProvider";
import { resolveWorkspaceWsUri } from "@/src/lib/workspaceConnections";
import { HttpStdbTransport } from "@/src/lib/api-endpoint/http-transport";
import { readComponentTreeDoc } from "@/src/lib/mcp/component-tree";
import {
  pagePassages,
  type ReadingCue,
  type ReadingPassage,
} from "@/src/lib/narration/text";
import { highlightParagraph } from "@/src/lib/narration/highlight";
import { ReadAloud } from "./ReadAloud";

export function PageListenButton({
  open,
  onClick,
}: {
  open: boolean;
  onClick: () => void;
}) {
  const label = open ? "Close reader" : "Listen";
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-expanded={open}
      onClick={onClick}
      className={`shrink-0 rounded p-1.5 transition-colors max-md:grid max-md:min-h-11 max-md:min-w-11 max-md:place-items-center ${open ? "bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200" : "text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:text-neutral-500 dark:hover:bg-neutral-800 dark:hover:text-neutral-300"}`}
    >
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 14v-2a9 9 0 0 1 18 0v2" />
        <rect x="3" y="12" width="4" height="8" rx="2" />
        <rect x="17" y="12" width="4" height="8" rx="2" />
      </svg>
    </button>
  );
}

export function PageReadAloud({
  page,
  parentPage,
  editorRef,
  onClose,
}: {
  page: PageRow;
  parentPage?: PageRow;
  onClose: () => void;
  editorRef: RefObject<HTMLDivElement | null>;
}) {
  const [cue, setCue] = useState<ReadingCue | null>(null);
  useEffect(() => {
    if (cue && editorRef.current)
      return highlightParagraph(editorRef.current, cue);
  }, [cue, editorRef, page.id]);
  const { activeWorkspace } = useWorkspace();
  const { isActive, token } = useSpacetimeDB();
  const dbName = activeWorkspace?.dbName;
  const wsUri = activeWorkspace?.wsUri;
  const { profiles } = useAiUserProfiles();
  const show =
    parentPage?.pageType.tag === "Database" &&
    parentPage.title.trim().toLowerCase() === "the morning download";
  const author =
    page.createdBy.tag === "Agent" ? page.createdBy.value.toLowerCase() : "";
  const narrator =
    profiles.find(
      (p) =>
        author === p.identity.toHexString().toLowerCase() ||
        author === p.displayName.toLowerCase(),
    ) ??
    (show
      ? profiles.find((p) => p.displayName.toLowerCase() === "marlowe")
      : undefined);
  const [passages, setPassages] = useState<ReadingPassage[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    setPassages(undefined);
    if (!dbName || !isActive || !token) {
      setError("Reconnect to this workspace to read the page.");
      return;
    }
    setError("");
    let disposed = false;
    async function loadPassages(dbName: string, token: string) {
      try {
        const transport = new HttpStdbTransport({
          baseUrl: resolveWorkspaceWsUri(wsUri).replace(/^ws/, "http"),
          dbName,
          token,
        });
        const blocks: { id: number; markdown: string }[] = [];
        await readComponentTreeDoc(transport, Number(page.id), (id, markdown) =>
          blocks.push({ id, markdown }),
        );
        if (!disposed) setPassages(pagePassages(blocks, show));
      } catch (err) {
        if (!disposed)
          setError(
            err instanceof Error ? err.message : "Could not load this page.",
          );
      }
    }
    void loadPassages(dbName, token);
    return () => {
      disposed = true;
    };
  }, [page.id, show, dbName, wsUri, isActive, token]);
  return (
    <>
      <link rel="stylesheet" href="/narration/reader-highlight.css" />
      <ReadAloud
        key={String(page.id)}
        getText={() => passages ?? []}
        pageReader={{ passages, error, onClose }}
        onCue={setCue}
        preferredVoice={narrator?.narrationVoice}
      />
    </>
  );
}
