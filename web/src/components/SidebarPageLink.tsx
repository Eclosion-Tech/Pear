"use client";

import Link from "next/link";
import { createContext } from "react";
import { useParams } from "next/navigation";
import { blockReferenceHref } from "@/src/lib/blockReferenceLink";
import type { PageRow } from "@/src/hooks/usePages";

export type SidebarTreeState = {
  pagesById: ReadonlyMap<bigint, PageRow>;
  childrenByParent: ReadonlyMap<bigint, PageRow[]>;
  expandedIds: ReadonlySet<string>;
  activeId?: string;
  toggleExpand: (id: string) => void;
  onNavigate: () => void;
};
export const SidebarTreeContext = createContext<SidebarTreeState | null>(null);

export function SidebarPageLink({ id, tree }: { id: bigint; tree: SidebarTreeState }) {
  const { slug } = useParams<{ slug?: string }>() ?? {};
  const page = tree.pagesById.get(id);
  if (!page) return null;
  const key = String(id);
  const title = page.title || "Untitled";
  const expanded = tree.expandedIds.has(key);
  const active = tree.activeId === key;
  const label = (expanded ? "Collapse " : "Expand ") + title;
  return (
    <div className={`flex min-w-0 items-center rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 ${active ? "bg-neutral-200 dark:bg-neutral-800" : ""}`}>
      {tree.childrenByParent.has(id) ? (
        <button type="button" aria-label={label} title={label} aria-expanded={expanded}
          className="grid size-7 shrink-0 place-items-center rounded hover:bg-neutral-200 dark:hover:bg-neutral-700"
          onClick={() => tree.toggleExpand(key)}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none"
            stroke="currentColor" strokeWidth="1.6" className={expanded ? "rotate-90" : undefined}>
            <path d="m6 3 5 5-5 5" />
          </svg>
        </button>
      ) : <span className="w-7 shrink-0" />}
      <Link href={blockReferenceHref({ surfaceId: id }, slug)} onNavigate={tree.onNavigate}
        aria-current={active ? "page" : undefined} title={title}
        className="flex min-w-0 flex-1 items-center gap-2 rounded py-1.5 pr-2 text-sm">
        <span aria-hidden="true">{page.icon || (page.pageType.tag === "Database" ? "📊" : "📄")}</span>
        <span className="truncate">{title}</span>
      </Link>
    </div>
  );
}
