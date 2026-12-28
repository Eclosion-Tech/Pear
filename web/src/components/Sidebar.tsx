"use client";

import { blockReferenceHref } from "@/src/lib/blockReferenceLink";
import { useState, useEffect, useMemo, useRef } from "react";
import { useParams, useRouter, usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import {
  usePages,
  useCreatePage,
  useDeletePageSubtree,
  useDeleteSelectedPages,
  useMovePage,
  useDeletedPages,
  useConnection,
  useUpdatePageIcon,
} from "@/src/hooks/usePages";
import { useCurrentUser } from "@/src/hooks/useUser";
import { NewWorkspacePage } from "./CalendarViewPages";
import { SettingsPopover } from "@/src/components/SettingsPopover";
import { ContextMenu, type ContextMenuItem } from "@/src/components/ContextMenu";
import { QuickSwitcher } from "@/src/components/QuickSwitcher";
import { EmojiPicker } from "@/src/components/EmojiPicker";
import { RepeaterSidebarTree } from "@/src/components/RepeaterSidebarTree";
import {WorkspaceComponentsButton} from "./component-renderers/ComponentLibraryProvider";
import { useRepeaterSidebarFlagState } from "@/src/lib/repeater/sidebarFlag";
import { measureDelivery, recordMount } from "@/src/lib/repeater/paintMetrics";
import type { PageRow } from "@/src/hooks/usePages";
import { filterNavVisiblePages } from "@/src/hooks/usePages";
import { useWorkspace } from "@/src/providers/WorkspaceProvider";
import { useSidebarDrag } from "./useSidebarDrag";

// ─── Theme toggle ─────────────────────────────────────────────────────────────

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return (
    <button
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      title="Toggle theme"
      className="text-neutral-400 dark:text-neutral-600 hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors text-sm"
    >
      {resolvedTheme === "dark" ? "☀︎" : "☾"}
    </button>
  );
}

// ─── Single page row in the sidebar tree ──────────────────────────────────────

const NO_CHILD_PAGES: PageRow[] = [];

interface SidebarItemProps {
  page: PageRow;
  childrenByParent: ReadonlyMap<bigint, PageRow[]>;
  depth: number;
  activeId: string | undefined;
  expandedIds: Set<string>;
  onToggleExpand: (id: string) => void;
  drag: ReturnType<typeof useSidebarDrag>;
  onContextMenu: (e: React.MouseEvent, page: PageRow) => void;
  selectedIds: Set<string>;
  onItemClick: (e: React.MouseEvent, page: PageRow) => void;
  emojiPickerPageId: bigint | null;
  onOpenEmojiPicker: (pageId: bigint) => void;
  onCloseEmojiPicker: () => void;
  updatePageIcon: (args: { pageId: bigint; icon: string }) => void;
}

function SidebarItem({
  page,
  childrenByParent,
  depth,
  activeId,
  expandedIds,
  onToggleExpand,
  drag,
  onContextMenu,
  selectedIds,
  onItemClick,
  emojiPickerPageId,
  onOpenEmojiPicker,
  onCloseEmojiPicker,
  updatePageIcon,
}: SidebarItemProps) {
  const iconButtonRef = useRef<HTMLButtonElement>(null);
  const id = String(page.id);
  const isActive = id === activeId;
  const isSelected = selectedIds.has(id);
  const isExpanded = expandedIds.has(id);
  const isDragging = drag.draggingId === page.id;
  const dragOver = !isDragging && drag.target?.pageId === page.id ? drag.target.type : null;
  const defaultIcon = page.pageType.tag === "Database" ? "📊" : "📄";
  const icon = page.icon ?? defaultIcon;
  const showEmojiPicker = emojiPickerPageId === page.id;

  const children = childrenByParent.get(page.id) ?? NO_CHILD_PAGES;
  const hasChildren = children.length > 0;

  return (
    <div>
      <div
        {...drag.rowProps(page)}
        data-drop-position={dragOver ?? undefined}
        onContextMenu={(e) => onContextMenu(e, page)}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        className={`group flex items-center gap-1 pr-2 py-1 rounded text-sm cursor-pointer select-none transition-colors
          data-[drop-position=before]:shadow-[inset_0_2px_#3b82f6] data-[drop-position=after]:shadow-[inset_0_-2px_#3b82f6] ${
          isDragging ? "opacity-40" : ""
        } ${
          dragOver === "into"
            ? "bg-blue-100 dark:bg-blue-900/30 outline outline-1 outline-blue-400"
            : isSelected
            ? "bg-blue-100 dark:bg-blue-900/40 text-neutral-900 dark:text-white"
            : isActive
            ? "bg-neutral-200 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            : "text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-white"
        }`}
      >
        {/* Expand chevron */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (hasChildren) onToggleExpand(id);
          }}
          aria-expanded={hasChildren ? isExpanded : undefined}
          aria-label={`${isExpanded ? "Collapse" : "Expand"} ${page.title}`}
          disabled={!hasChildren}
          className={`shrink-0 w-8 h-10 md:w-4 md:h-4 flex items-center justify-center text-neutral-400 dark:text-neutral-600 ${
            hasChildren ? "hover:text-neutral-700 dark:hover:text-neutral-300" : "pointer-events-none"
          }`}
        >
          {hasChildren ? (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`transition-transform ${isExpanded ? "rotate-90" : ""}`}
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          ) : null}
        </button>

        {/* Icon + title */}
        <div
          className="flex-1 flex items-center gap-1.5 min-w-0 min-h-10 md:min-h-0"
          onClick={(e) => onItemClick(e, page)}
        >
          <button
            ref={iconButtonRef}
            type="button"
            onClick={(e) => { e.stopPropagation(); onOpenEmojiPicker(page.id); }}
            className="shrink-0 w-6 h-6 flex items-center justify-center rounded text-base hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
            title="Change icon"
          >
            {icon}
          </button>
          {showEmojiPicker && (
            <EmojiPicker
              anchorRef={iconButtonRef}
              currentIcon={page.icon != null ? page.icon : undefined}
              onSelect={(emoji) => updatePageIcon({ pageId: page.id, icon: emoji ?? "" })}
              onClose={onCloseEmojiPicker}
            />
          )}
          <button type="button" data-sidebar-title className="min-w-0 flex-1 truncate text-left max-md:min-h-10">{page.title || "Untitled"}</button>
        </div>
        {drag.showGrip && (
          <button
            type="button"
            data-sidebar-grip
            aria-label={`Move ${page.title || "Untitled"}`}
            title="Drag to move page"
            style={{ touchAction: "none" }}
            className="grid size-11 shrink-0 cursor-grab place-items-center rounded text-neutral-500 hover:bg-neutral-200 active:cursor-grabbing dark:hover:bg-neutral-800"
            onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}
          >
            <svg aria-hidden="true" width="18" height="22" viewBox="0 0 18 22" fill="currentColor">
              <circle cx="6" cy="5" r="1.6" /><circle cx="12" cy="5" r="1.6" />
              <circle cx="6" cy="11" r="1.6" /><circle cx="12" cy="11" r="1.6" />
              <circle cx="6" cy="17" r="1.6" /><circle cx="12" cy="17" r="1.6" />
            </svg>
          </button>
        )}
      </div>

      {/* Children */}
      {isExpanded && hasChildren && (
        <div>
          {children.map((child) => (
            <SidebarItem
              key={String(child.id)}
              page={child}
              childrenByParent={childrenByParent}
              depth={depth + 1}
              activeId={activeId}
              expandedIds={expandedIds}
              onToggleExpand={onToggleExpand}
              drag={drag}
              onContextMenu={onContextMenu}
              selectedIds={selectedIds}
              onItemClick={onItemClick}
              emojiPickerPageId={emojiPickerPageId}
              onOpenEmojiPicker={onOpenEmojiPicker}
              onCloseEmojiPicker={onCloseEmojiPicker}
              updatePageIcon={(args) => updatePageIcon({ pageId: args.pageId, icon: args.icon ?? "" })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────

export function Sidebar({ mobileOpen, onNavigate }: { mobileOpen: boolean; onNavigate: () => void }) {
  const router = useRouter();
  const { slug } = useParams<{ slug?: string }>() ?? {};
  const pathname = usePathname();
  const activeId = pathname?.split("/").pop() ?? undefined;

  const { pages, isReady } = usePages();
  const navPages = useMemo(() => filterNavVisiblePages(pages), [pages]);
  const pagesById = useMemo(() => new Map(navPages.map(p => [p.id, p])), [navPages]);
  const { pages: deletedPages } = useDeletedPages();
  const createPage = useCreatePage();
  const deleteSelectedPages = useDeleteSelectedPages();
  const deletePageSubtree = useDeletePageSubtree();
  const movePage = useMovePage();
  const { isActive } = useConnection();
  const { user, displayName, initials } = useCurrentUser();
  const { workspaces, activeId: activeWorkspaceId, switchWorkspace } = useWorkspace();

  const roots = useMemo(
    () =>
      navPages
        .filter((p) => p.parentId == null)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [navPages],
  );

  // One pass over the tree instead of an O(pages) filter per SidebarItem —
  // the tree renders N nodes, so per-node filtering is O(N × pages) on every
  // render (and on every dragover frame while dragging).
  const childrenByParent = useMemo(() => {
    const map = new Map<bigint, PageRow[]>();
    for (const p of navPages) {
      if (p.parentId == null) continue;
      const list = map.get(p.parentId);
      if (list) list.push(p);
      else map.set(p.parentId, [p]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.sortOrder - b.sortOrder);
    }
    return map;
  }, [navPages]);

  const { enabled: repeaterSidebar, settled: flagSettled } = useRepeaterSidebarFlagState();

  // Time the bespoke path exactly as the repeater path is timed, so the M3
  // back-out bar compares like with like rather than against a remembered
  // number. Measured from the delivery that changed `navPages` through to the
  // frame that paints it.
  //
  // Gated on `flagSettled`: before the localStorage override is read, this
  // component renders once under the build default even when the repeater is
  // the one actually being measured. Recording that render attributes a
  // cold-start mount to whichever side happens to lose the race.
  const measuring = flagSettled && !repeaterSidebar;
  const bespokeCommitRef = useRef<(() => void) | null>(null);
  if (measuring) {
    bespokeCommitRef.current = measureDelivery("bespoke-sidebar");
  }
  useEffect(() => {
    if (!measuring) return;
    bespokeCommitRef.current?.();
    bespokeCommitRef.current = null;
  }, [navPages, measuring]);

  useEffect(() => {
    if (measuring) recordMount("bespoke-sidebar");
  }, [measuring]);

  const updatePageIcon = useUpdatePageIcon();
  const [newPageOpen, setNewPageOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [pendingNav, setPendingNav] = useState<Set<bigint> | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [emojiPickerPageId, setEmojiPickerPageId] = useState<bigint | null>(null);
  // Multi-select: cmd/ctrl-click toggles, shift-click range-selects across the
  // visible tree order. Anchor is the last non-shift click.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(null);
  const [sidebarError, setSidebarError] = useState("");
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);

  // Quick switcher
  const [switcherOpen, setSwitcherOpen] = useState(false);

  // Global ⌘K / Ctrl+K listener
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setSwitcherOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const drag = useSidebarDrag(async (id, target) => {
    const destination = pagesById.get(target.pageId);
    if (!destination || !pagesById.has(id)) return;
    // Reject self and descendants for both nesting and sibling drops.
    let ancestor: PageRow | undefined = destination;
    while (ancestor) {
      if (ancestor.id === id) return;
      ancestor = ancestor.parentId == null ? undefined : pagesById.get(ancestor.parentId);
    }

    const into = target.type === "into";
    const newParentId = into ? destination.id : destination.parentId;
    let afterPageId: bigint | undefined;
    if (target.type === "after") afterPageId = destination.id;
    if (target.type === "before") {
      const siblings = newParentId == null ? roots : childrenByParent.get(newParentId) ?? [];
      const others = siblings.filter(p => p.id !== id);
      const index = others.findIndex(p => p.id === destination.id);
      afterPageId = others[index - 1]?.id;
    }

    setSidebarError("");
    try {
      await movePage({ pageId: id, newParentId, afterPageId });
      if (into) setExpandedIds(previous => new Set(previous).add(String(destination.id)));
    } catch (error) {
      setSidebarError(error instanceof Error ? error.message : String(error));
    }
  });

  // Wait for the ancestry on deep links. Editing or syncing a sibling should
  // never re-open a branch the user just closed.
  const ancestorKey = useMemo(() => {
    let parent = activeId && /^\d+$/.test(activeId) ? pagesById.get(BigInt(activeId))?.parentId : undefined;
    const path = new Set<string>();
    while (parent != null && !path.has(String(parent))) {
      path.add(String(parent));
      parent = pagesById.get(parent)?.parentId;
    }
    return [...path].join(",");
  }, [activeId, pagesById]);
  useEffect(() => {
    if (!ancestorKey) return;
    const ids = ancestorKey.split(",");
    setExpandedIds(previous => ids.every(id => previous.has(id)) ? previous : new Set([...previous, ...ids]));
  }, [activeId, ancestorKey]);

  // Navigate to newly created page
  useEffect(() => {
    if (!pendingNav) return;
    const newPage = pages.find((p) => !pendingNav.has(p.id));
    if (newPage) {
      setPendingNav(null);
      router.push(blockReferenceHref({ surfaceId: newPage.id }, slug));
    }
  }, [pages, pendingNav, router, slug]);

  function toggleExpand(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  // ── Multi-select ────────────────────────────────────────────────────────────

  /** Page ids in the order they appear in the sidebar (expanded nodes only). */
  function visibleOrderedIds(): string[] {
    const out: string[] = [];
    const walk = (page: PageRow) => {
      const id = String(page.id);
      out.push(id);
      if (!expandedIds.has(id)) return;
      navPages
        .filter((p) => p.parentId === page.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .forEach(walk);
    };
    roots.forEach(walk);
    return out;
  }

  function clearSelection() {
    setSelectedIds(new Set());
    setSelectionAnchor(null);
  }

  function handleItemClick(e: React.MouseEvent, page: PageRow) {
    const id = String(page.id);
    if (e.shiftKey && (selectionAnchor !== null || selectedIds.size > 0)) {
      e.preventDefault();
      const order = visibleOrderedIds();
      const anchor = selectionAnchor ?? order.find((x) => selectedIds.has(x)) ?? id;
      const from = order.indexOf(anchor);
      const to = order.indexOf(id);
      if (from === -1 || to === -1) return;
      const [lo, hi] = from <= to ? [from, to] : [to, from];
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (let i = lo; i <= hi; i++) next.add(order[i]);
        return next;
      });
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
      });
      setSelectionAnchor(id);
      return;
    }
    if (selectedIds.size > 0) {
      // A plain click while selecting acts like cmd-click so runs of single
      // clicks build the selection instead of navigating away from it.
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
      });
      setSelectionAnchor(id);
      return;
    }
    setSelectionAnchor(id);
    onNavigate();
    router.push(blockReferenceHref({ surfaceId: page.id }, slug));
  }

  async function handleBulkDelete() {
    if (isBulkDeleting || selectedIds.size === 0) return;
    // Skip pages whose ancestor is also selected — the subtree delete cascades.
    const selectedPages = navPages.filter((p) => selectedIds.has(String(p.id)));
    const topLevel = selectedPages.filter((p) => {
      let cur = p;
      while (cur.parentId != null) {
        if (selectedIds.has(String(cur.parentId))) return false;
        const parent = navPages.find((x) => x.id === cur.parentId);
        if (!parent) break;
        cur = parent;
      }
      return true;
    });
    setIsBulkDeleting(true);
    setSidebarError("");
    try {
      await deleteSelectedPages({ pageIds: topLevel.map(p => p.id), includeDescendants: true });
      clearSelection();
    } catch (error) {
      setSidebarError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsBulkDeleting(false);
    }
  }

  // Escape clears the selection.
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearSelection();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds.size]);

  async function handleNewPage(parentId?: bigint, type: "Doc" | "Database" = "Doc") {
    const snapshot = new Set(pages.map((p) => p.id));
    setPendingNav(snapshot);
    if (parentId) setExpandedIds((prev) => new Set(prev).add(String(parentId)));
    setIsCreating(true);
    try {
      await createPage({
        parentId,
        pageType: { tag: type },
        title: type === "Database" ? "Untitled Database" : "Untitled",
      });
    } catch {
      setPendingNav(null);
    } finally {
      setIsCreating(false);
    }
  }

  function handleContextMenu(e: React.MouseEvent, page: PageRow) {
    e.preventDefault();
    e.stopPropagation();
    const inSelection = selectedIds.has(String(page.id)) && selectedIds.size > 1;
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          label: "New subpage",
          onClick: () => handleNewPage(page.id, "Doc"),
        },
        {
          label: "New sub-database",
          onClick: () => handleNewPage(page.id, "Database"),
        },
        inSelection
          ? {
              label: `Move ${selectedIds.size} pages to trash`,
              onClick: () => void handleBulkDelete(),
              destructive: true,
            }
          : {
              label: "Move to trash",
              onClick: () => deletePageSubtree({ pageId: page.id }),
              destructive: true,
            },
      ],
    });
  }

  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  useEffect(() => {
    try { setDesktopCollapsed(localStorage.getItem("pear:sidebar-collapsed") === "1"); }
    catch { /* Browser storage may be unavailable. */ }
  }, []);
  function toggleDesktopSidebar() {
    const next = !desktopCollapsed;
    setDesktopCollapsed(next);
    try { localStorage.setItem("pear:sidebar-collapsed", next ? "1" : "0"); }
    catch { /* The drawer still works for this session. */ }
  }

  return (
    <>
    <aside
      id="workspace-navigation"
      data-collapsed={desktopCollapsed}
      aria-label="Workspace navigation"
      onKeyDown={(event) => {
        if (mobileOpen && event.key === "Escape" && !event.defaultPrevented && !contextMenu && emojiPickerPageId == null && !selectedIds.size) {
          onNavigate();
        }
      }}
      className={`min-h-0 w-full flex-1 flex-col bg-neutral-50 dark:bg-neutral-950 md:flex md:w-56 md:flex-none md:border-r md:border-neutral-200 dark:md:border-neutral-800 md:transition-[margin-left,visibility] md:duration-200 motion-reduce:transition-none ${desktopCollapsed ? "md:-ml-56 md:invisible" : ""} ${mobileOpen ? "flex" : "hidden"}`}
    >
      {sidebarError && <p role="alert" className="px-3 text-sm text-red-600">{sidebarError}</p>}
      {/* Header */}
      <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center gap-2 md:pr-7">
          <span className="text-lg font-semibold text-neutral-900 dark:text-white tracking-tight">
            🍐 Pear
          </span>
          {!isActive && (
            <span className="ml-auto text-xs text-yellow-600 dark:text-yellow-500">connecting…</span>
          )}
          {isActive && (
            <button
              onClick={() => setSwitcherOpen(true)}
              title="Quick switcher (⌘K)"
              className="ml-auto text-neutral-400 dark:text-neutral-600 hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
            </button>
          )}
        </div>
        <label className="sr-only" htmlFor="pear-workspace-select">
          Workspace
        </label>
        <select
          id="pear-workspace-select"
          value={activeWorkspaceId ?? ""}
          onChange={(e) => switchWorkspace(e.target.value)}
          className="mt-2 w-full text-xs bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded px-2 py-1.5 text-neutral-800 dark:text-neutral-200"
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </div>

      {/* Page tree */}
      <nav {...drag.navProps} className="flex-1 overflow-y-auto px-2 py-2">
        <WorkspaceComponentsButton/>
        {repeaterSidebar ? (
          // M3 flag — off by default. Renders the same page tree through the
          // repeater runtime so the two paths can be compared on one clock.
          // Navigate-only; see `sidebarFlag.ts` for why.
          <RepeaterSidebarTree pagesById={pagesById} childrenByParent={childrenByParent} expandedIds={expandedIds}
            activeId={activeId} toggleExpand={toggleExpand} onNavigate={onNavigate} />
        ) : roots.length === 0 && !isReady ? (
          <div className="px-2 py-1 text-xs text-neutral-400 dark:text-neutral-500">Loading…</div>
        ) : roots.length === 0 ? (
          <div className="px-2 py-2 text-xs text-neutral-400 dark:text-neutral-500 italic">
            No pages yet — create one below
          </div>
        ) : (
          <div>
            {roots.map((page) => (
              <SidebarItem
                key={String(page.id)}
                page={page}
                childrenByParent={childrenByParent}
                depth={0}
                activeId={activeId}
                expandedIds={expandedIds}
                onToggleExpand={toggleExpand}
                drag={drag}
                onContextMenu={handleContextMenu}
                selectedIds={selectedIds}
                onItemClick={handleItemClick}
                emojiPickerPageId={emojiPickerPageId}
                onOpenEmojiPicker={setEmojiPickerPageId}
                onCloseEmojiPicker={() => setEmojiPickerPageId(null)}
                updatePageIcon={(args) => updatePageIcon({ pageId: args.pageId, icon: args.icon ?? "" })}
              />
            ))}
          </div>
        )}

        {/* Trash + Settings */}
        <button
          onClick={() => { onNavigate(); router.push("/workspace/trash"); }}
          className={`w-full text-left max-md:min-h-11 px-2 py-1.5 rounded text-sm transition-colors mt-2 ${
            activeId === "trash"
              ? "bg-neutral-200 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              : "text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-white"
          }`}
        >
          <span className="mr-1.5 text-xs">🗑</span>
          Trash
          {deletedPages.length > 0 && (
            <span className="ml-1 text-xs text-neutral-400 dark:text-neutral-500">
              ({deletedPages.length})
            </span>
          )}
        </button>
        <button
          onClick={() => { onNavigate(); router.push("/workspace/settings"); }}
          className={`w-full text-left max-md:min-h-11 px-2 py-1.5 rounded text-sm transition-colors ${
            activeId === "settings"
              ? "bg-neutral-200 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              : "text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-white"
          }`}
        >
          <span className="mr-1.5 text-xs">⚙</span>
          Settings
        </button>
      </nav>

      {/* Multi-select action bar */}
      {selectedIds.size > 0 && (
        <div className="px-2 py-2 border-t border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 flex items-center gap-2 text-xs">
          <span className="flex-1 text-neutral-700 dark:text-neutral-300 font-medium">
            {selectedIds.size} selected
          </span>
          <button
            onClick={() => void handleBulkDelete()}
            disabled={isBulkDeleting || !isActive}
            className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-medium transition-colors disabled:opacity-50"
          >
            {isBulkDeleting ? "Deleting…" : "Delete"}
          </button>
          <button
            onClick={clearSelection}
            disabled={isBulkDeleting}
            className="px-2 py-1 rounded text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors disabled:opacity-50"
          >
            Clear
          </button>
        </div>
      )}

      <div className="px-2 py-2 border-t border-neutral-200 dark:border-neutral-800">
        <button
          onClick={() => setNewPageOpen(true)}
          aria-haspopup="dialog"
          disabled={isCreating || !isActive}
          className="w-full text-left max-md:min-h-11 px-2 py-1.5 rounded text-xs text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-white transition-colors disabled:opacity-40"
        >
          + New
        </button>
      </div>

      {/* User widget */}
      {user && (
        <div className="px-3 py-2.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center gap-2.5">
          <div className="w-6 h-6 rounded-full bg-neutral-200 dark:bg-neutral-700 flex items-center justify-center flex-shrink-0">
            <span className="text-xs font-medium text-neutral-700 dark:text-neutral-200">{initials}</span>
          </div>
          <span className="flex-1 text-xs text-neutral-500 dark:text-neutral-400 truncate">{displayName}</span>
          <ThemeToggle />
          <SettingsPopover />
        </div>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}

    </aside>
    <div data-collapsed={desktopCollapsed} className={`relative hidden shrink-0 md:block ${desktopCollapsed ? "w-8" : "w-0"}`}>
      <button type="button" aria-controls="workspace-navigation" aria-expanded={!desktopCollapsed}
        aria-label={desktopCollapsed ? "Show sidebar" : "Hide sidebar"}
        title={desktopCollapsed ? "Show sidebar" : "Hide sidebar"}
        onClick={toggleDesktopSidebar}
        className={`absolute top-3 z-10 grid size-7 place-items-center rounded text-neutral-500 hover:bg-neutral-200 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-white ${desktopCollapsed ? "left-1" : "right-2"}`}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="1.75" y="3" width="16.5" height="14" rx="2" />
          <path d="M7 3v14" />
          <path d={desktopCollapsed ? "m11 7 3 3-3 3" : "m14 7-3 3 3 3"} />
        </svg>
      </button>
    </div>
    {newPageOpen && <NewWorkspacePage key={activeWorkspaceId} dismiss={() => setNewPageOpen(false)}
      createPage={type => { void handleNewPage(undefined, type); }} />}
    <QuickSwitcher open={switcherOpen} onClose={() => setSwitcherOpen(false)} onNavigate={onNavigate} />
    </>
  );
}
