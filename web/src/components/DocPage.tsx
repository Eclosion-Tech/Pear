"use client";

import { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useTable } from "spacetimedb/react";
import { tables } from "@/src/module_bindings";
import { useLegacyPageContent } from "@/src/hooks/useLegacyPageContent";
import { useUpdatePageTitle, useUpdatePageIcon, useDeletePageSubtree } from "@/src/hooks/usePages";
import type { PageRow } from "@/src/hooks/usePages";
import { EmojiPicker } from "./EmojiPicker";
import { PageListenButton, PageReadAloud } from "./PageReadAloud";
import { PageEditorSurface } from "./PageEditorSurface";
import { PageMoreMenu } from "./PageMoreMenu";
import { PageAccessMenu } from "./PageAccessMenu";
import { PageHistoryPanel } from "./PageHistoryPanel";
import { PagePropertiesPanel } from "./PagePropertiesPanel";
import { Breadcrumb } from "./Breadcrumb";
import { useDatabaseSchema, usePropertyDefinitions } from "@/src/hooks/useDatabase";
import { clearIdbCache, clearIdbCacheForPage } from "@/src/lib/spacetime";
import { useWorkspace } from "@/src/providers/WorkspaceProvider";
import { pageAncestors } from "@/src/hooks/usePages";
import { useWorkspaceAiPanel } from "@/src/components/WorkspaceShell";
import { usePageWidth, usePageCompositionLayout } from "@/src/hooks/usePageCompositionLayout";

import { trackPageScroll } from "@/src/lib/pageScrollRestoration";

interface DocPageProps {
  page: PageRow;
}

export function DocPage({ page }: DocPageProps) {
  const { idbNamespace } = useWorkspace();
  const [layout, onLayoutChange] = usePageCompositionLayout(idbNamespace, page.id);
  const scrollPane = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scrollPane.current) return trackPageScroll(scrollPane.current, `${idbNamespace}:${page.id}`);
  }, [idbNamespace, page.id]);
  const aiPanel = useWorkspaceAiPanel();
  const router = useRouter();
  const updateTitle = useUpdatePageTitle();
  const updatePageIcon = useUpdatePageIcon();
  const deletePage = useDeletePageSubtree();
  const iconButtonRef = useRef<HTMLButtonElement>(null);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [width, setWidth] = usePageWidth(idbNamespace, page.id);
  const [readerPage, setReaderPage] = useState<bigint | null>(null);
  const readerOpen = readerPage === page.id;
  const editorRef = useRef<HTMLDivElement>(null);
  const content = useLegacyPageContent(page);

  const [allPages] = useTable(tables.page);
  const parentPage = page.parentId != null
    ? allPages.find((p) => p.id === page.parentId)
    : undefined;
  const parentIsDatabase = parentPage?.pageType?.tag === "Database";

  const ancestors = useMemo(() => pageAncestors(allPages, page.id), [allPages, page.id]);
  const [title, setTitle] = useState(page.title);
  const [historyOpen, setHistoryOpen] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Track whether the title input is focused so we can ignore server echoes
  // that would overwrite characters the user is still typing.
  const titleFocusedRef = useRef(false);

  useEffect(() => {
    if (!titleFocusedRef.current) {
      setTitle(page.title);
    }
  }, [page.title]);

  async function handleTitleChange(value: string) {
    setTitle(value);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(async () => {
      if (value.trim()) await updateTitle({ pageId: page.id, title: value });
    }, 400);
  }

  return (
    <div className="flex h-full overflow-hidden">
      {process.env.NODE_ENV !== "production" && (
        <div
          className="fixed bottom-3 right-3 z-50 rounded-md border border-neutral-200
                     dark:border-neutral-700 bg-white/90 dark:bg-neutral-900/90
                     px-2 py-1 text-[10px] font-mono text-neutral-500 dark:text-neutral-400
                     shadow-sm backdrop-blur-sm pointer-events-none"
          aria-hidden
        >
          {page.contentFormat?.tag === "ComponentTree" ? "ComponentTree" : "BlockNote"}
        </div>
      )}
      <div
        ref={scrollPane}
        data-pear-page-scroll={String(page.id)}
        className={`min-w-0 flex-1 flex-col overflow-y-auto lg:flex ${historyOpen ? "hidden" : "flex"}`}
      >
      <div className={`mx-auto w-full min-w-0 flex-1 px-4 pt-4 pb-24 md:pt-16 ${width === "full" ? "md:pl-24 md:pr-8 md:[&>[data-undo-surface]>.pulp-composition>.pulp-composition-editor]:-ml-20" : "max-w-3xl md:px-8"}`}>
        <Breadcrumb ancestors={ancestors} currentTitle={title} />
        <div className="flex flex-wrap items-center gap-1 mb-4 md:flex-nowrap md:gap-3 md:mb-6">
          <div className="flex w-full min-w-0 items-center gap-2 md:w-auto md:flex-1 md:gap-3">
            <button
              ref={iconButtonRef}
              type="button"
              onClick={() => setEmojiPickerOpen((o) => !o)}
              className="shrink-0 w-10 h-10 flex items-center justify-center rounded-lg text-2xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              title="Change icon"
            >
              {page.icon ?? "📄"}
            </button>
            {emojiPickerOpen && (
              <EmojiPicker
                anchorRef={iconButtonRef}
                currentIcon={page.icon != null ? page.icon : undefined}
                onSelect={(emoji) => { updatePageIcon({ pageId: page.id, icon: emoji ?? "" }); setEmojiPickerOpen(false); }}
                onClose={() => setEmojiPickerOpen(false)}
              />
            )}
            <input
              className="min-w-0 flex-1 text-2xl md:text-4xl font-bold text-neutral-900 dark:text-white bg-transparent outline-none placeholder:text-neutral-300 dark:placeholder:text-neutral-700"
              aria-label="Page title"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              onFocus={() => { titleFocusedRef.current = true; }}
              onBlur={() => {
                titleFocusedRef.current = false;
                setTitle(page.title);
              }}
              placeholder="Untitled"
            />
          </div>
          <PageListenButton
            open={readerOpen}
            onClick={() => setReaderPage(readerOpen ? null : page.id)}
          />
          <button
            onClick={() => aiPanel.togglePanelForPage(page.id)}
            title="AI jobs"
            aria-label="AI jobs"
            className={`shrink-0 max-md:min-h-11 max-md:min-w-11 max-md:grid max-md:place-items-center p-1.5 rounded transition-colors ${
              aiPanel.isOpen && aiPanel.activePageId === page.id
                ? "text-neutral-900 dark:text-white bg-neutral-200 dark:bg-neutral-700"
                : "text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z"/>
            </svg>
          </button>
          <button
            onClick={() => setHistoryOpen((o) => !o)}
            title="Page history"
            aria-label="Page history"
            className={`shrink-0 max-md:min-h-11 max-md:min-w-11 max-md:grid max-md:place-items-center p-1.5 rounded transition-colors ${
              historyOpen
                ? "text-neutral-900 dark:text-white bg-neutral-200 dark:bg-neutral-700"
                : "text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
          </button>
          <PageAccessMenu key={String(page.id)} pageId={page.id} />
          <PageMoreMenu
            fullWidth={width === "full"}
            onToggleFullWidth={() => setWidth(width === "full" ? "standard" : "full")}
            compositionLayout={{ layout, onLayoutChange }}
            items={[
              {
                label: "Clear cache for this page",
                onClick: async () => {
                  await clearIdbCacheForPage(page.id, idbNamespace);
                  window.location.reload();
                },
              },
              {
                label: "Clear cache for workspace",
                onClick: async () => {
                  await clearIdbCache(idbNamespace);
                  window.location.reload();
                },
              },
              {
                label: "Move to trash",
                onClick: () => {
                  deletePage({ pageId: page.id });
                  router.push("/workspace");
                },
                destructive: true,
              },
            ]}
          />
        </div>
        {readerOpen && <PageReadAloud key={String(page.id)} page={page} parentPage={parentPage} editorRef={editorRef} onClose={() => setReaderPage(null)} />}
        {parentIsDatabase && parentPage && <RowProperties pageId={page.id} databaseId={parentPage.id} />}
        {/*
          BlockNote pages lazy-migrate to ComponentTree on first open
          (`PageEditorSurface`). Batch sweep: `pnpm --filter web migrate-blocknote`.
        */}
        <div ref={editorRef}>
          <PageEditorSurface
            page={page}
            layout={layout}
            onLayoutChange={onLayoutChange}
            content={content}
            onOpenThread={(conversationId) =>
              aiPanel.openPanel({ pageId: page.id, conversationId })
            }
          />
        </div>
      </div>
      </div>
      {historyOpen && (
        <div className="w-full lg:w-72 shrink-0 border-l border-neutral-200 dark:border-neutral-800">
          <PageHistoryPanel
            pageId={page.id}
            onClose={() => setHistoryOpen(false)}
          />
        </div>
      )}
    </div>
  );
}

function RowProperties({ pageId, databaseId }: { pageId: bigint; databaseId: bigint }) {
  const { schema } = useDatabaseSchema(databaseId);
  const properties = usePropertyDefinitions(schema?.id ?? 0n);
  if (!properties.length) return null;
  return (
    <div className="mb-6 pb-4 border-b border-neutral-100 dark:border-neutral-800">
      <PagePropertiesPanel pageId={pageId} properties={properties} />
    </div>
  );
}
