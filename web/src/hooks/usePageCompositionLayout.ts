"use client";

import { useCallback, useLayoutEffect, useState } from "react";
import type { CompositionLayout } from "@eclosion-tech/pulp";

/** A reader's page layout is local UI state, never a shared document mutation. */
function usePagePreference<T extends string>(key: string, initial: T, alternate: T) {
  const [saved, setSaved] = useState<{ key: string; value: T } | null>(null);
  useLayoutEffect(() => {
    let value = initial;
    try { if (localStorage.getItem(key) === alternate) value = alternate; } catch { /* Storage may be unavailable. */ }
    setSaved({ key, value });
  }, [key, initial, alternate]);
  const setValue = useCallback((value: T) => {
    setSaved({ key, value });
    try { localStorage.setItem(key, value); } catch { /* The current view still works. */ }
  }, [key]);
  return [saved?.key === key ? saved.value : initial, setValue] as const;
}

export function usePageCompositionLayout(namespace: string, pageId: bigint) {
  return usePagePreference<CompositionLayout>(`pear:${namespace}:page:${pageId}:composition-layout`, "structured", "continuous");
}

export function usePageWidth(namespace: string, pageId: bigint) {
  return usePagePreference(`pear:${namespace}:page:${pageId}:width`, "standard", "full");
}
