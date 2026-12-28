"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useUpdatePageIcon, type PageRow } from "@/src/hooks/usePages";
import { Breadcrumb } from "./Breadcrumb";
import { EmojiPicker } from "./EmojiPicker";

interface PageHeaderProps {
  page: PageRow;
  ancestors: Array<{ id: bigint; title: string }>;
  title: string;
  onTitleChange: (title: string) => void;
  onTitleFocus?: () => void;
  onTitleBlur?: () => void;
  compact: boolean;
  template?: ReactNode;
  menu: ReactNode;
  children: ReactNode;
}

/** Keep the menu and page content mounted as the title area changes size. */
export function PageHeader({
  page, ancestors, title, onTitleChange, onTitleFocus, onTitleBlur,
  compact, template, menu, children,
}: PageHeaderProps) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  useEffect(() => {
    if (!compact) setExpanded(false);
  }, [compact]);
  const database = page.pageType.tag === "Database";
  const fallback = database ? "Untitled Database" : "Untitled";
  const icon = page.icon ?? (database ? "📊" : "📄");
  const breadcrumb = <Breadcrumb ancestors={ancestors} currentTitle={title} />;
  const editor = (
    <div className="flex w-full min-w-0 items-center gap-2 md:w-auto md:flex-1 md:gap-3">
      <PageIcon page={page} icon={icon} />
      <input
        className={`min-w-0 flex-1 text-2xl ${database ? "md:text-3xl" : "md:text-4xl"} font-bold text-neutral-900 dark:text-white bg-transparent outline-none placeholder:text-neutral-300 dark:placeholder:text-neutral-700`}
        aria-label="Page title"
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
        onFocus={onTitleFocus}
        onBlur={onTitleBlur}
        placeholder={fallback}
      />
    </div>
  );

  return (
    <>
      {!compact && template}
      {!compact && breadcrumb}
      <div
        data-compact-header={compact || undefined}
        className={compact
          ? "flex flex-wrap items-center gap-x-1 md:flex-nowrap"
          : `flex flex-wrap items-center gap-1 md:flex-nowrap md:gap-3 ${database ? "mt-1" : "mb-4 md:mb-6"}`}
      >
        {compact ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={detailsId}
            title={title || fallback}
            onClick={() => setExpanded(!expanded)}
            className="mr-auto flex min-h-11 min-w-0 max-md:flex-1 items-center gap-2 rounded-md px-1 text-left text-lg font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <span aria-hidden="true" className="shrink-0">{icon}</span>
            <span className="truncate">{title || fallback}</span>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" className={`shrink-0 text-neutral-500 ${expanded ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        ) : editor}
        <div className={compact
          ? `shrink-0 items-center gap-1 max-md:order-last max-md:w-full md:flex ${expanded ? "flex" : "hidden"}`
          : "contents"}>
          {children}
        </div>
        {menu}
      </div>
      {compact && (
        <div id={detailsId} hidden={!expanded} className={database ? "max-h-[40dvh] overflow-y-auto pb-3" : "pb-3"}>
          {breadcrumb}
          {editor}
          {template}
        </div>
      )}
    </>
  );
}

function PageIcon({ page, icon }: { page: PageRow; icon: string }) {
  const updatePageIcon = useUpdatePageIcon();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen(!open)}
        className="shrink-0 w-10 h-10 flex items-center justify-center rounded-lg text-2xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
        title="Change icon"
      >
        {icon}
      </button>
      {open && (
        <EmojiPicker
          anchorRef={anchor}
          currentIcon={page.icon ?? undefined}
          onSelect={(emoji) => { updatePageIcon({ pageId: page.id, icon: emoji ?? "" }); setOpen(false); }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
