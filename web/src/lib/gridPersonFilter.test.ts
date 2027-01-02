// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GridView } from "../components/GridView";
import type { PageRow } from "../hooks/usePages";

vi.mock("next/navigation", () => ({ useParams: () => ({}), useRouter: () => ({}) }));
vi.mock("../components/RowDetailModal", () => ({}));
vi.mock("../components/TrellisCalendarView", () => ({}));
vi.mock("../components/BoardView", () => ({}));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index, end: index + 1 })),
    getTotalSize: () => count,
    options: { scrollMargin: 0 },
  }),
}));
vi.mock("@/src/module_bindings", () => ({
  tables: new Proxy({}, { get: (_, key) => key }),
  reducers: {},
}));
vi.mock("spacetimedb/react", () => ({
  useTable: (table: string) => [data[table], true],
  useSpacetimeDB: () => ({}),
  useReducer: () => vi.fn(),
}));
vi.mock("../hooks/useScopedTable", () => ({
  useScopedTable: (table: string, _sql: string, filter: (row: unknown) => boolean) => ({
    rows: data[table].filter(filter), ready: true,
  }),
}));

const goals = [
  { title: "Solo", owners: ["aa"] },
  { title: "Shared", owners: ["bb", "aa"] },
  { title: "Other", owners: ["bb"] },
  { title: "Cleared", owners: [] },
  { title: "Unset" },
  { title: "Next year", owners: ["aa"], year: "2027" },
].map((goal, index) => ({ ...goal, id: BigInt(index + 1) }));
const data: Record<string, unknown[]> = {
  page: goals.map(({ id, title }) => ({ id, title, parentId: 10n, pageType: { tag: "Doc" } })),
  database_schema: [{ pageId: 10n, id: 20n }],
  database_view: [{ pageId: 10n, viewType: { tag: "Grid" }, config: "{}" }],
  property_definition: [
    { schemaId: 20n, id: 30n, order: 0, name: "Year", propertyType: { tag: "MultiSelect" }, config: '{"options":["2026","2027"]}' },
    { schemaId: 20n, id: 31n, order: 1, name: "Owner", propertyType: { tag: "Person" }, config: "{}" },
  ],
  page_property_value: goals.flatMap(({ id: pageId, owners, year }) => [
    { pageId, propertyDefinitionId: 30n, value: { tag: "MultiSelect", value: [year ?? "2026"] } },
    ...(owners ? [{ pageId, propertyDefinitionId: 31n, value: { tag: "Person", value: owners } }] : []),
  ]),
  user: [
    { identity: { toHexString: () => "aa" }, name: "Alex Example", email: "ae@example.com", isAuthenticated: true },
    { identity: { toHexString: () => "bb" }, name: "Sam Example", email: "sam@example.com", isAuthenticated: true },
  ],
};

let host: HTMLDivElement;
let root: Root;
const titles = () => [...host.querySelectorAll('button[title="Edit row name"]')].map(b => b.textContent);
function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent === label)!;
  act(() => button.click());
}
function selectLast(value: string) {
  const select = [...host.querySelectorAll("select")].reverse().find(
    el => [...el.options].some(option => option.value === value),
  )!;
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
function typeOwner(text: string) {
  const input = host.querySelector<HTMLInputElement>('input[type="text"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function renderGrid() {
  act(() => root.render(createElement(GridView, {
    page: { id: 10n, title: "Goals" } as PageRow, databaseKey: "goals", scrollPane: null,
  })));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  renderGrid();
  click("Filter");
  click("+ Add filter");
  selectLast("2026");
  click("+ Add filter");
  selectLast("31");
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("combines Year with Owner contains and negates across all assignees", () => {
  typeOwner("Alex");
  expect(titles()).toEqual(["Solo", "Shared"]);
  selectLast("does_not_contain");
  expect(titles()).toEqual(["Other", "Cleared", "Unset"]);
  typeOwner("");
  expect(titles()).toEqual(["Solo", "Shared", "Other", "Cleared", "Unset"]);
});

it("checks exact names and emails case-insensitively for is and is not", () => {
  selectLast("is");
  typeOwner("Alex");
  expect(titles()).toEqual([]);
  typeOwner("ALEX EXAMPLE");
  expect(titles()).toEqual(["Solo", "Shared"]);
  typeOwner("ae@example.com");
  expect(titles()).toEqual(["Solo", "Shared"]);
  selectLast("is_not");
  expect(titles()).toEqual(["Other", "Cleared", "Unset"]);
});

it("treats cleared and missing Owner cells alike", () => {
  selectLast("is_empty");
  expect(titles()).toEqual(["Cleared", "Unset"]);
  selectLast("is_not_empty");
  expect(titles()).toEqual(["Solo", "Shared", "Other"]);
});

it("keeps filters in sync with the displayed owners as workspace users load", () => {
  const users = data.user;
  try {
    data.user = users.slice(1);
    renderGrid();
    selectLast("is_empty");
    expect(titles()).toEqual(["Solo", "Cleared", "Unset"]);
    selectLast("contains");
    typeOwner("AE@");
    expect(titles()).toEqual([]);
    data.user = users;
    renderGrid();
    expect(titles()).toEqual(["Solo", "Shared"]);
  } finally {
    data.user = users;
  }
});
