"use client";

import { useEffect, useState, type RefObject } from "react";
import { useSpacetimeDB } from "spacetimedb/react";
import { useAiUserProfiles } from "@/src/hooks/useAiUsers";
import type { PageRow } from "@/src/hooks/usePages";
import { useWorkspace } from "@/src/providers/WorkspaceProvider";
import { resolveWorkspaceWsUri } from "@/src/lib/workspaceConnections";
import { HttpStdbTransport } from "@/src/lib/api-endpoint/http-transport";
import { readComponentTreeDoc } from "@/src/lib/mcp/component-tree";
import { pagePassages, type ReadingCue } from "@/src/lib/narration/text";
import { highlightParagraph } from "@/src/lib/narration/highlight";
import "./reader-highlight.css";
import { ReadAloud } from "./ReadAloud";

export function PageReadAloud({
  page,
  parentPage,
  editorRef,
}: {
  page: PageRow;
  parentPage?: PageRow;
  editorRef: RefObject<HTMLDivElement | null>;
}) {
  const [cue, setCue] = useState<ReadingCue | null>(null);
  useEffect(() => {
    if (cue && editorRef.current)
      return highlightParagraph(editorRef.current, cue);
  }, [cue, editorRef, page.id]);
  const { activeWorkspace } = useWorkspace();
  const { getConnection } = useSpacetimeDB();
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
  async function getText() {
    const token = getConnection()?.token;
    if (!activeWorkspace || !token)
      throw new Error("Reconnect to this workspace to read the page.");
    const transport = new HttpStdbTransport({
      baseUrl: resolveWorkspaceWsUri(activeWorkspace.wsUri).replace(
        /^ws/,
        "http",
      ),
      dbName: activeWorkspace.dbName,
      token,
    });
    const blocks: { id: number; markdown: string }[] = [];
    await readComponentTreeDoc(transport, Number(page.id), (id, markdown) =>
      blocks.push({ id, markdown }),
    );
    return pagePassages(blocks, show);
  }
  return (
    <ReadAloud
      key={String(page.id)}
      getText={getText}
      onCue={setCue}
      preferredVoice={narrator?.narrationVoice}
    />
  );
}
