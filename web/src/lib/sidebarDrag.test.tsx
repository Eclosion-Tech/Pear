// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DisplayModeProvider } from "../components/DisplayMode";
import { Sidebar } from "../components/Sidebar";

const move = vi.fn(async (_args: unknown) => {});
const visit = vi.fn();
const pages = [
  { id: 1n, title: "Family", sortOrder: 10 },
  { id: 2n, title: "Calendar", sortOrder: 20 },
  { id: 3n, title: "Notes", sortOrder: 30 },
  { id: 4n, title: "Work", sortOrder: 40 },
  { id: 5n, title: "Child", parentId: 1n, sortOrder: 10 },
].map(p => ({ ...p, pageType: { tag: "Doc" } }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: visit }), usePathname: () => "/workspace/5", useParams: () => ({}),
}));
vi.mock("@/src/providers/WorkspaceProvider", () => ({ useWorkspace: () => ({ workspaces: [] }) }));
vi.mock("@/src/hooks/usePages", () => ({
  usePages: () => ({ pages, isReady: true }), filterNavVisiblePages: (p: unknown) => p,
  useMovePage: () => move, useConnection: () => ({ isActive: true }),
  useDeletedPages: () => ({ pages: [] }), useCreatePage: vi.fn(), useUpdatePageIcon: vi.fn(),
  useDeleteSelectedPages: vi.fn(), useDeletePageSubtree: vi.fn(),
}));
vi.mock("@/src/hooks/useUser", () => ({ useCurrentUser: () => ({}) }));
vi.mock("../components/CalendarViewPages", () => ({}));
vi.mock("../components/SettingsPopover", () => ({}));
vi.mock("../components/QuickSwitcher", () => ({ QuickSwitcher: () => null }));
vi.mock("../components/RepeaterSidebarTree", () => ({}));
vi.mock("../components/component-renderers/ComponentLibraryProvider", () => ({ WorkspaceComponentsButton: () => null }));
vi.mock("@/src/lib/blobUpload", () => ({}));

let root: Root;
let host: HTMLElement;
let hit: HTMLElement | null;
const row = (id: number) => host.querySelector<HTMLElement>(`[data-sidebar-page="${id}"]`)!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  hit = null;
  vi.spyOn(document, "elementFromPoint").mockImplementation(() => hit!);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function render(mode: "standard" | "touch", desktop = false) {
  localStorage.setItem("pear:display-mode", mode);
  vi.stubGlobal("isTauri", desktop);
  act(() => root.render(<DisplayModeProvider><Sidebar mobileOpen onNavigate={vi.fn()} /></DisplayModeProvider>));
  for (const element of host.querySelectorAll<HTMLElement>("[data-sidebar-page]")) {
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 220, 48));
  }
}

function pointer(source: HTMLElement, type: string, y: number, kind = "touch") {
  act(() => {
    source.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, isPrimary: true, button: 0, pointerType: kind, clientX: 50, clientY: y, bubbles: true,
    }));
  });
}

it("keeps taps and scrolling on titles separate from a touch grip drag", async () => {
  render("touch");
  const title = row(2).querySelector<HTMLElement>("[data-sidebar-title]")!;
  const grip = row(2).querySelector<HTMLElement>("[data-sidebar-grip]")!;
  expect(grip.style.touchAction).toBe("none");
  hit = row(4);
  for (const event of ["pointerdown", "pointermove", "pointerup"]) {
    pointer(title, event, event === "pointerdown" ? 0 : 120);
  }
  expect(move).not.toHaveBeenCalled();
  act(() => title.click());
  expect(visit).toHaveBeenCalledTimes(1);

  pointer(grip, "pointerdown", 0);
  pointer(grip, "pointermove", 120);
  hit = row(3).querySelector("button");
  await act(async () => pointer(grip, "pointerup", 144));
  expect(move).toHaveBeenCalledExactlyOnceWith({ pageId: 2n, newParentId: undefined, afterPageId: 3n });
  expect(visit).toHaveBeenCalledTimes(1);
});

it.each(["standard", "touch"] as const)("moves pages by mouse in Desktop %s without any HTML drag events", async mode => {
  render(mode, true);
  expect(row(2).getAttribute("draggable")).toBe("false");
  const title = row(2).querySelector<HTMLElement>("[data-sidebar-title]")!;
  hit = row(4);
  pointer(title, "pointerdown", 0, "mouse");
  pointer(title, "pointermove", 103, "mouse");
  await act(async () => pointer(title, "pointerup", 103, "mouse"));
  act(() => { title.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
  expect(visit).not.toHaveBeenCalled();
  expect(move).toHaveBeenCalledExactlyOnceWith({ pageId: 2n, newParentId: undefined, afterPageId: 3n });
});

it("never commits a canceled, out-of-tree, self or descendant drop, then accepts the next drag", async () => {
  render("touch");
  const grip = row(1).querySelector<HTMLElement>("[data-sidebar-grip]")!;
  for (const end of ["pointercancel", "lostpointercapture", "Escape", "outside", "self", "child"]) {
    hit = row(3);
    pointer(grip, "pointerdown", 0);
    pointer(grip, "pointermove", 120);
    if (end === "Escape") act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: end })); });
    if (end === "pointercancel" || end === "lostpointercapture") pointer(grip, end, 120);
    if (end === "outside") hit = null;
    if (end === "self") hit = row(1);
    if (end === "child") hit = row(5);
    pointer(grip, "pointerup", 120);
  }
  expect(move).not.toHaveBeenCalled();
  hit = row(3);
  pointer(grip, "pointerdown", 0);
  pointer(grip, "pointermove", 120);
  await act(async () => pointer(grip, "pointerup", 120));
  expect(move).toHaveBeenCalledExactlyOnceWith({ pageId: 1n, newParentId: 3n, afterPageId: undefined });
});

it("keeps browser page attachment data and only moves on an actual sidebar drop", async () => {
  render("standard");
  const dataTransfer = new DataTransfer();
  const dispatch = (id: number, type: string) => act(() => {
    // Happy DOM's DragEvent constructor discards the dataTransfer initializer.
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: 123 });
    row(id).dispatchEvent(Object.assign(event, { dataTransfer }));
  });
  expect(row(2).getAttribute("draggable")).toBe("true");
  dispatch(2, "dragstart");
  expect(JSON.parse(dataTransfer.getData("application/x-pear-page"))).toEqual({ pageId: "2", title: "Calendar" });
  dispatch(4, "dragover");
  dispatch(2, "dragend");
  expect(move).not.toHaveBeenCalled();
  dispatch(2, "dragstart");
  dispatch(4, "dragover");
  await act(async () => dispatch(4, "drop"));
  dispatch(2, "dragend");
  expect(move).toHaveBeenCalledExactlyOnceWith({ pageId: 2n, newParentId: 4n, afterPageId: undefined });
});

it("offers grips in Standard on touch-capable Desktop even when WebKit reports zero touch points", async () => {
  vi.spyOn(navigator, "maxTouchPoints", "get").mockReturnValue(0);
  const coarse = window.matchMedia("(any-pointer: coarse)");
  vi.spyOn(coarse, "matches", "get").mockReturnValue(true);
  vi.spyOn(window, "matchMedia").mockReturnValue(coarse);
  render("standard", true);
  const grip = row(3).querySelector<HTMLElement>("[data-sidebar-grip]")!;
  expect(grip).not.toBeNull();
  hit = row(1);
  pointer(grip, "pointerdown", 0);
  pointer(grip, "pointermove", 103);
  await act(async () => pointer(grip, "pointerup", 103));
  expect(move).toHaveBeenCalledExactlyOnceWith({ pageId: 3n, newParentId: undefined, afterPageId: undefined });
});

it("surfaces a rejected move and keeps the previous tree intact", async () => {
  render("touch");
  move.mockRejectedValueOnce(new Error("Page is read-only"));
  const grip = row(2).querySelector<HTMLElement>("[data-sidebar-grip]")!;
  hit = row(4);
  pointer(grip, "pointerdown", 0);
  pointer(grip, "pointermove", 120);
  await act(async () => pointer(grip, "pointerup", 120));
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Page is read-only");
  expect(host.querySelector('[aria-label="Expand Work"]')).not.toBeNull();
});
