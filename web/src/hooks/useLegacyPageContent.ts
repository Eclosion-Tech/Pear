"use client";

import { tables } from "@/src/module_bindings";
import type { PageContent } from "@/src/module_bindings/types";
import { legacyContentQuery } from "@/src/lib/pageContentQueries";
import { useScopedTable } from "./useScopedTable";
import type { PageRow } from "./usePages";

export function useLegacyPageContent(page: PageRow) {
  const { rows } = useScopedTable<PageContent>(
    tables.page_content,
    page.contentFormat?.tag === "ComponentTree" ? null : legacyContentQuery(page.id),
    row => row.pageId === page.id,
    { fallbackToFullTable: false },
  );
  return rows[0];
}
