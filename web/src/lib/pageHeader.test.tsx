// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DatabasePage } from "../components/DatabasePage";
import { DocPage } from "../components/DocPage";
import { DisplayModeProvider } from "../components/DisplayMode";
import type { PageRow } from "../hooks/usePages";

const session = vi.hoisted(() => ({ idbNamespace: "family" }));
vi.mock("next/navigation", () => ({ useParams: () => ({}), useRouter: () => ({}) }));
vi.mock("spacetimedb/react", () => ({ useTable: () => [[]] }));
vi.mock("@/src/module_bindings", () => ({ tables: {} }));
vi.mock("@/src/providers/WorkspaceProvider", () => ({ useWorkspace: () => session }));
vi.mock("@/src/hooks/usePages", () => ({
  pageAncestors: () => [],
  usePageAncestors: () => [],
  useUpdatePageTitle: () => vi.fn(),
  useUpdatePageIcon: () => vi.fn(),
  useDeletePageSubtree: () => vi.fn(),
}));
vi.mock("@/src/hooks/useLegacyPageContent", () => ({ useLegacyPageContent: () => "" }));
vi.mock("@/src/hooks/useDatabase", () => ({}));
vi.mock("@/src/lib/spacetime", () => ({}));
vi.mock("../components/WorkspaceShell", () => ({ useWorkspaceAiPanel: () => ({}) }));
vi.mock("../components/PageHistoryPanel", () => ({}));
vi.mock("../components/PageAccessMenu", () => ({ PageAccessMenu: () => null }));
vi.mock("../components/PageReadAloud", () => ({ PageListenButton: () => null }));
vi.mock("../components/PagePropertiesPanel", () => ({}));
vi.mock("../components/PageTemplatePicker", () => ({
  PageTemplatePicker: () => <button>New from page template</button>,
}));
vi.mock("../components/PageEditorSurface", () => ({
  PageEditorSurface: () => <input aria-label="Embedded view" />,
}));
vi.mock("../components/GridView", () => ({
  GridView: ({ calendarPage }: { calendarPage: { onActive: (active: boolean) => void } }) => (
    <>
      <button onClick={() => calendarPage.onActive(true)}>Calendar</button>
      <button onClick={() => calendarPage.onActive(false)}>Table</button>
    </>
  ),
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  session.idbNamespace = "family";
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render(type: "Doc" | "Database", id = 1n) {
  const page = { id, title: "Household", pageType: { tag: type } } as PageRow;
  const Page = type === "Doc" ? DocPage : DatabasePage;
  act(() => root.render(<DisplayModeProvider><Page page={page} /></DisplayModeProvider>));
}
function click(name: string) {
  const control = Array.from(document.querySelectorAll("button")).find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
  expect(control, name).toBeDefined();
  act(() => control!.click());
}
function toggle() {
  click("More options");
  expect(document.querySelector('[aria-label="Page layout"]')?.textContent).toContain("Compact header");
  click("Compact header");
  expect(document.activeElement).toBe(host.querySelector("[data-page-options]"));
}
const title = () => host.querySelector<HTMLButtonElement>("[data-compact-header] > button[aria-controls]")!;
const editor = () => host.querySelector('[aria-label="Page title"]')!;

it("remembers compact headers per page and workspace without resetting an embedded view or changing other layout choices", () => {
  localStorage.setItem("pear:display-mode", "touch");
  render("Doc");
  const view = host.querySelector('[aria-label="Embedded view"]');
  expect(title()).toBeNull();
  click("More options");
  click("Full width");
  toggle();
  expect(title().getAttribute("aria-expanded")).toBe("false");
  expect(editor().closest("[hidden]")).not.toBeNull();
  act(() => title().click());
  expect(editor().closest("[hidden]")).toBeNull();
  expect(host.querySelector("nav")?.textContent).toContain("Workspace");
  expect(host.querySelector('[title="Change icon"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Embedded view"]')).toBe(view);
  render("Doc", 2n);
  expect(title()).toBeNull();
  session.idbNamespace = "work";
  render("Doc");
  expect(title()).toBeNull();
  session.idbNamespace = "family";
  render("Doc");
  expect(title().getAttribute("aria-expanded")).toBe("false");
  expect(localStorage.getItem("pear:family:page:1:width")).toBe("full");
  expect(localStorage.getItem("pear:display-mode")).toBe("touch");
  toggle();
  expect(title()).toBeNull();
  render("Doc", 2n);
  render("Doc");
  expect(title()).toBeNull();
});

it("keeps database templates available and leaves the standalone calendar in charge of its own header", () => {
  render("Database");
  const history = host.querySelector('[aria-label="Page history"]');
  toggle();
  expect(host.querySelector('[aria-label="Page history"]')).toBe(history);
  act(() => title().click());
  const template = Array.from(host.querySelectorAll("button")).find(b => b.textContent === "New from page template");
  expect(template).toBeDefined();
  expect(template!.closest("[hidden]")).toBeNull();
  click("Calendar");
  expect(host.querySelector("[data-page-options]")).toBeNull();
  expect(title()).toBeNull();
  click("Table");
  expect(title().getAttribute("aria-expanded")).toBe("false");
});

it("still lets readers toggle the header when local storage is blocked", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw Error("blocked"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("blocked"); });
  render("Database");
  toggle();
  expect(title()).not.toBeNull();
  toggle();
  expect(title()).toBeNull();
});
