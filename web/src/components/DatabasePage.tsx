"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useUpdatePageTitle, useUpdatePageIcon, useDeletePageSubtree } from "@/src/hooks/usePages";
import type { PageRow } from "@/src/hooks/usePages";
import { PageTemplatePicker } from "./PageTemplatePicker";
import { GridView } from "./GridView";
import { PageMoreMenu } from "./PageMoreMenu";
import { PageAccessMenu } from "./PageAccessMenu";
import { PageHistoryPanel } from "./PageHistoryPanel";
import { Breadcrumb } from "./Breadcrumb";
import { EmojiPicker } from "./EmojiPicker";
import { usePageAncestors } from "@/src/hooks/usePages";
import { clearIdbCache, clearIdbCacheForPage } from "@/src/lib/spacetime";
import { useWorkspace } from "@/src/providers/WorkspaceProvider";
import { useWorkspaceAiPanel } from "@/src/components/WorkspaceShell";

interface DatabasePageProps {
  page: PageRow;
}

export function DatabasePage({ page }: DatabasePageProps) {
  const { idbNamespace } = useWorkspace();
  const databaseKey = `${idbNamespace}:${page.id}`;
  const [scrollPane, setScrollPane] = useState<HTMLDivElement | null>(null);
  const [calendar, setCalendar] = useState(false);
  const aiPanel = useWorkspaceAiPanel();
  const router = useRouter();
  const updateTitle = useUpdatePageTitle();
  const updatePageIcon = useUpdatePageIcon();
  const deletePage = useDeletePageSubtree();
  const ancestors = usePageAncestors(page.id);
  const iconButtonRef = useRef<HTMLButtonElement>(null);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [title, setTitle] = useState(page.title);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    setTitle(page.title);
  }, [page.title]);

  async function handleTitleChange(value: string) {
    setTitle(value);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(async () => {
      if (value.trim()) await updateTitle({ pageId: page.id, title: value });
    }, 400);
  }

  const menuItems = [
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
  ];
  const template = <PageTemplatePicker key={String(page.id)} pageId={page.id} />;
  const pageHeader = (
      <div className={calendar ? "p-2" : `shrink-0 px-4 pt-4 pb-2 md:block md:px-8 md:pt-8 md:pb-4 ${historyOpen ? "hidden" : ""}`}>
        {!calendar && template}
        <Breadcrumb ancestors={ancestors} currentTitle={title} />
        <div className="flex flex-wrap items-center gap-1 mt-1 md:flex-nowrap md:gap-3">
          <div className="flex w-full min-w-0 items-center gap-2 md:w-auto md:flex-1 md:gap-3">
            <button
              ref={iconButtonRef}
              type="button"
              onClick={() => setEmojiPickerOpen((o) => !o)}
              className="shrink-0 w-10 h-10 flex items-center justify-center rounded-lg text-2xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              title="Change icon"
            >
              {page.icon ?? "📊"}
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
              className="min-w-0 flex-1 text-2xl md:text-3xl font-bold text-neutral-900 dark:text-white bg-transparent outline-none placeholder:text-neutral-300 dark:placeholder:text-neutral-700"
              aria-label="Page title"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="Untitled Database"
            />
          </div>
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
          {!calendar && <PageMoreMenu items={menuItems} />}
        </div>
        {!calendar && <p className="text-xs text-neutral-400 dark:text-neutral-600 mt-1">Database</p>}
      </div>
  );

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-col">
      {!calendar && pageHeader}
      <div ref={setScrollPane} className={`min-h-0 min-w-0 flex-1 overflow-auto px-2 md:block md:px-4 ${calendar ? "" : "pb-8"} ${historyOpen ? "hidden" : ""}`}>
        <GridView
          key={databaseKey}
          page={page}
          databaseKey={databaseKey}
          scrollPane={scrollPane}
          calendarPage={{ title, menuItems, template, settings: pageHeader, onActive: setCalendar }}
        />
      </div>

      {/* History panel — fixed overlay so it doesn't shrink the grid */}
      {historyOpen && (
        <div className="absolute top-0 right-0 h-full w-full md:w-72 border-l border-neutral-200 dark:border-neutral-800 shadow-xl z-20">
          <PageHistoryPanel
            pageId={page.id}
            onClose={() => setHistoryOpen(false)}
          />
        </div>
      )}

    </div>
  );
}
