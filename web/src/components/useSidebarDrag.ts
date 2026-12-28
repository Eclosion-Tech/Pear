import { useEffect, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { PageRow } from "@/src/hooks/usePages";
import { PAGE_DRAG_MIME } from "@/src/lib/chatAttachments";
import { isTauri } from "@/src/lib/tauri";
import { useDisplayMode } from "./DisplayMode";

type SidebarTarget = { pageId: bigint; type: "before" | "after" | "into" };

function targetAt(row: HTMLElement, y: number): SidebarTarget {
  const { top, height } = row.getBoundingClientRect();
  const fraction = (y - top) / height;
  return {
    pageId: BigInt(row.dataset.sidebarPage!),
    type: fraction < 0.25 ? "before" : fraction > 0.75 ? "after" : "into",
  };
}

function setPageData(data: DataTransfer, page: PageRow) {
  data.setData(PAGE_DRAG_MIME, JSON.stringify({ pageId: String(page.id), title: page.title }));
}

type Gesture = {
  id: number;
  page: PageRow;
  startX: number;
  startY: number;
  x: number;
  y: number;
  nav: HTMLElement;
  frame?: number;
};

// The desktop webview can consume HTML drag events. Use pointer capture there
// and in Touch mode, keeping native mouse drags in Standard mode on the web.
export function useSidebarDrag(move: (id: bigint, target: SidebarTarget) => void) {
  const { mode } = useDisplayMode();
  const [client, setClient] = useState<"browser" | "desktop" | "touchDesktop">("browser");
  useEffect(() => {
    if (!isTauri()) return;
    // WebKit can report zero touch points even with a coarse pointer.
    const touch = navigator.maxTouchPoints > 0 || window.matchMedia("(any-pointer: coarse)").matches;
    setClient(touch ? "touchDesktop" : "desktop");
  }, []);
  const native = client === "browser" && mode === "standard";
  const showGrip = mode === "touch" || client === "touchDesktop";
  const [draggingId, setDraggingId] = useState<bigint | null>(null);
  const [target, setTarget] = useState<SidebarTarget | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);

  function hover(next: SidebarTarget | null) {
    setTarget(prev => prev?.pageId === next?.pageId && prev?.type === next?.type ? prev : next);
  }

  function clear() {
    if (gesture.current?.frame != null) cancelAnimationFrame(gesture.current.frame);
    gesture.current = null;
    setDraggingId(null);
    setTarget(null);
  }

  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && gesture.current) {
        e.preventDefault();
        clear();
      }
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", clear);
      if (gesture.current?.frame != null) cancelAnimationFrame(gesture.current.frame);
    };
  }, []);

  function rowAt(g: Gesture) {
    const row = document.elementFromPoint(g.x, g.y)?.closest<HTMLElement>("[data-sidebar-page]");
    return row && g.nav.contains(row) ? targetAt(row, g.y) : null;
  }

  // Pointer capture doesn't provide the edge scrolling of a native drag.
  function track(g: Gesture) {
    g.frame = undefined;
    const { top, bottom, left, right } = g.nav.getBoundingClientRect();
    if (g.x >= left && g.x <= right && g.y >= top && g.y <= bottom) {
      const step = g.y < top + 32 ? -7 : g.y > bottom - 32 ? 7 : 0;
      const previous = g.nav.scrollTop;
      if (step) g.nav.scrollTop += step;
      if (g.nav.scrollTop !== previous) g.frame = requestAnimationFrame(() => track(g));
    }
    hover(rowAt(g));
  }

  function pointerMove(e: ReactPointerEvent<HTMLElement>) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    g.x = e.clientX;
    g.y = e.clientY;
    if (!suppressClick.current) {
      if (Math.hypot(g.x - g.startX, g.y - g.startY) < 6) return;
      suppressClick.current = true;
      setDraggingId(g.page.id);
    }
    if (g.frame == null) g.frame = requestAnimationFrame(() => track(g));
  }

  function pointerUp(e: ReactPointerEvent<HTMLElement>) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    clear();
    if (!suppressClick.current) return;
    // Hit-test again on release. Never commit the last hovered row on cancel.
    g.x = e.clientX;
    g.y = e.clientY;
    const drop = rowAt(g);
    if (drop) {
      move(g.page.id, drop);
      return;
    }
    // Only route page attachments to the two existing chat drop zones.
    const composer = document.elementFromPoint(g.x, g.y)?.closest("[data-page-drop]");
    if (composer) {
      const dataTransfer = new DataTransfer();
      setPageData(dataTransfer, g.page);
      composer.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    }
  }

  function cancelPointer(e: ReactPointerEvent) {
    if (gesture.current?.id === e.pointerId) clear();
  }

  return {
    draggingId, target, showGrip,
    navProps: {
      onPointerDownCapture() {
        if (gesture.current) clear();
        suppressClick.current = false;
      },
      onPointerMove: pointerMove,
      onPointerUp: pointerUp,
      onPointerCancel: cancelPointer,
      onLostPointerCapture: cancelPointer,
      onClickCapture(e: React.MouseEvent) {
        if (suppressClick.current && e.detail !== 0) {
          suppressClick.current = false;
          e.preventDefault();
          e.stopPropagation();
        }
      },
    },
    rowProps(page: PageRow) {
      return {
        "data-sidebar-page": String(page.id),
        draggable: native,
        onPointerDown(e: ReactPointerEvent<HTMLElement>) {
          if (!e.isPrimary || e.button !== 0) return;
          const source = e.target as HTMLElement;
          // A finger can pan anywhere except on the grip. A mouse can drag
          // from the row, including its icon. Ignore portaled popovers.
          if (native || !e.currentTarget.contains(source)) return;
          if (e.pointerType !== "mouse" && !source.closest("[data-sidebar-grip]")) return;
          const nav = e.currentTarget.closest("nav")!;
          source.setPointerCapture(e.pointerId);
          gesture.current = {
            id: e.pointerId, page, nav, startX: e.clientX, startY: e.clientY,
            x: e.clientX, y: e.clientY,
          };
        },
        onDragStart(e: ReactDragEvent) {
          if (!native || gesture.current) {
            e.preventDefault();
            return;
          }
          e.stopPropagation();
          setPageData(e.dataTransfer, page);
          setDraggingId(page.id);
        },
        onDragEnd: clear,
        onDragOver(e: ReactDragEvent<HTMLElement>) {
          if (!native || draggingId == null) return;
          e.preventDefault();
          hover(targetAt(e.currentTarget, e.clientY));
        },
        onDragLeave(e: ReactDragEvent<HTMLElement>) {
          if (native && draggingId != null && !e.currentTarget.contains(e.relatedTarget as Node | null)) hover(null);
        },
        onDrop(e: ReactDragEvent<HTMLElement>) {
          if (!native || draggingId == null) return;
          e.preventDefault();
          e.stopPropagation();
          clear();
          move(draggingId, targetAt(e.currentTarget, e.clientY));
        },
      };
    },
  };
}
