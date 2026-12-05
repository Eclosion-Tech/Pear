const historyKey = "pearPageScroll";
const settleDelayMs = 250;
const slotPrefix = "pear:scroll:";
const inputEvents = ["wheel", "touchstart", "pointerdown", "keydown"];

type Offset = { top: number; left: number };
type Position = Offset & { page: string; href: string; entry?: string };

function validOffset(value: Offset | null | undefined): value is Offset {
  return !!value && Number.isFinite(value.top) && value.top >= 0 &&
    Number.isFinite(value.left) && value.left >= 0;
}

function savedPosition(page: string, href: string): Position | null {
  const saved = window.history.state?.[historyKey] as Position | undefined;
  if (saved?.page !== page || saved.href !== href || !validOffset(saved)) return null;
  if (saved.entry !== undefined && (typeof saved.entry !== "string" || !saved.entry.startsWith(slotPrefix))) {
    return { page, href, top: saved.top, left: saved.left };
  }
  if (saved.entry) {
    try {
      const stored = window.sessionStorage.getItem(saved.entry);
      const offset = stored && JSON.parse(stored);
      if (validOffset(offset)) return { ...saved, top: offset.top, left: offset.left };
    } catch {
      // The offset on the history entry also supports older or storage-restricted tabs.
    }
  }
  return saved;
}

function saveToHistory(position: Position) {
  try {
    window.history.replaceState({ ...window.history.state, [historyKey]: position }, "");
  } catch (error) {
    // A browser can throttle or disable history writes. Scrolling should still work.
    if (!(error instanceof DOMException && error.name === "SecurityError")) throw error;
  }
}

/** Next restores the window, while Pear documents scroll in their own pane. */
export function trackPageScroll(element: HTMLElement, page: string) {
  const href = window.location.href;
  let saved = savedPosition(page, href);
  let target = saved;
  let pending: Offset | null = null;
  let timer: number | undefined;

  function flush() {
    window.clearTimeout(timer);
    if (!pending || !saved?.entry) return;
    try {
      window.sessionStorage.setItem(saved.entry, JSON.stringify(pending));
    } catch {
      // If tab storage is disabled, checkpoint only while this entry is current.
      if (window.location.href === href && window.history.state?.[historyKey]?.entry === saved.entry) {
        saveToHistory({ ...saved, ...pending });
      }
    }
    saved = { ...saved, ...pending };
    pending = null;
  }

  function capture() {
    if (target || window.location.href !== href) return;
    const top = element.scrollTop;
    const left = element.scrollLeft;
    const previous = pending ?? saved;
    if (top === (previous?.top ?? 0) && left === (previous?.left ?? 0)) return;
    if (!saved?.entry) {
      // Give each visit its own slot, even when two entries have the same URL.
      const entry = `${slotPrefix}${Date.now()}:${Math.random()}`;
      saved = { page, href, entry, top, left };
      saveToHistory(saved);
      return;
    }
    pending = { top, left };
  }

  const onScroll = () => {
    capture();
    if (pending) {
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, settleDelayMs);
    }
  };
  const checkpoint = () => { capture(); flush(); };
  const restore = () => {
    if (window.location.href !== href || !target) return;
    element.scrollTop = target.top;
    element.scrollLeft = target.left;
    // Wait for subscriptions if an early layout clamps the requested position.
    if (Math.abs(element.scrollTop - target.top) < 1 && Math.abs(element.scrollLeft - target.left) < 1) target = null;
  };
  const onPopState = () => {
    flush();
    if (window.location.href !== href) return;
    saved = savedPosition(page, href);
    target = saved;
    restore();
  };
  const onInput = () => { target = null; };
  const mutations = new MutationObserver(restore);
  mutations.observe(element, { childList: true, subtree: true });
  const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(restore);
  resize?.observe(element);
  if (element.firstElementChild) resize?.observe(element.firstElementChild);
  if (target) restore();
  else if (!window.location.hash) {
    element.scrollTop = 0;
    element.scrollLeft = 0;
  }
  element.addEventListener("scroll", onScroll, { passive: true });
  // Sidebar clicks can leave the document before the next scroll event fires.
  document.addEventListener("click", checkpoint, true);
  window.addEventListener("pagehide", checkpoint);
  for (const event of inputEvents) element.addEventListener(event, onInput, { passive: true });
  window.addEventListener("popstate", onPopState);
  return () => {
    flush();
    mutations.disconnect();
    resize?.disconnect();
    element.removeEventListener("scroll", onScroll);
    document.removeEventListener("click", checkpoint, true);
    window.removeEventListener("pagehide", checkpoint);
    for (const event of inputEvents) element.removeEventListener(event, onInput);
    window.removeEventListener("popstate", onPopState);
  };
}
