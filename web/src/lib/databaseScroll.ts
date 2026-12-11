export type DatabaseScrollPosition = { top: number; left: number };

function columns(pane: HTMLElement) {
  return pane.querySelector<HTMLElement>("[data-database-columns]");
}

/** The database pane scrolls the grid in both axes. Boards have their own horizontal scroller. */
export function databaseScrollPosition(pane: HTMLElement | null, view = pane): DatabaseScrollPosition {
  return { top: pane?.scrollTop ?? 0, left: (view && columns(view))?.scrollLeft ?? pane?.scrollLeft ?? 0 };
}

export function restoreDatabaseScroll(pane: HTMLElement, { top, left }: DatabaseScrollPosition, view = pane) {
  // Subscriptions can replace columns, and the browser can apply its own
  // history scroll after mount. Follow both until the user interacts again.
  let frame: number | undefined;
  const inputs = ["pointerdown", "keydown", "wheel", "touchstart"];
  function restore() {
    frame = undefined;
    const horizontal = columns(view) ?? pane;
    if (Math.abs(pane.scrollTop - top) >= 1) pane.scrollTop = top;
    if (Math.abs(horizontal.scrollLeft - left) >= 1) horizontal.scrollLeft = left;
  }
  function schedule() {
    if (frame === undefined) frame = requestAnimationFrame(restore);
  }
  const resize = new ResizeObserver(schedule);
  const mutations = new MutationObserver(schedule);
  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    resize.disconnect();
    mutations.disconnect();
    pane.removeEventListener("scroll", schedule, true);
    for (const input of inputs) pane.removeEventListener(input, stop, true);
  }

  resize.observe(pane);
  if (pane.firstElementChild) resize.observe(pane.firstElementChild);
  mutations.observe(pane, { subtree: true, childList: true });
  pane.addEventListener("scroll", schedule, { capture: true, passive: true });
  for (const input of inputs) pane.addEventListener(input, stop, { capture: true, passive: true });
  schedule();
  return stop;
}
