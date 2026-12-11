// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { databaseScrollPosition, restoreDatabaseScroll } from "./databaseScroll";

afterEach(() => { document.body.replaceChildren(); });

function databasePane() {
  const pane = document.createElement("div");
  const content = document.createElement("div");
  pane.append(content);
  document.body.append(pane);
  return { pane, content };
}

it("restores the database pane and a board that arrives after its subscription", async () => {
  const { pane, content } = databasePane();
  const stop = restoreDatabaseScroll(pane, { top: 735, left: 240 });
  try {
    const board = document.createElement("div");
    board.dataset.databaseColumns = "";
    content.append(board);
    await vi.waitFor(() => expect(databaseScrollPosition(pane)).toEqual({ top: 735, left: 240 }));
  } finally {
    stop();
  }
});

it("lets a new gesture override a pending restore", async () => {
  const { pane, content } = databasePane();
  const stop = restoreDatabaseScroll(pane, { top: 735, left: 240 });
  try {
    content.dispatchEvent(new Event("touchstart", { bubbles: true }));
    pane.scrollTop = 45;
    content.append(document.createElement("div"));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    expect(databaseScrollPosition(pane)).toEqual({ top: 45, left: 0 });
  } finally {
    stop();
  }
});

it("restores the page without moving columns in a sibling database block", async () => {
  const { pane, content } = databasePane();
  const grid = document.createElement("div");
  grid.dataset.databaseColumns = "";
  const calendar = document.createElement("div");
  content.append(grid, calendar);
  grid.scrollLeft = 115;
  expect(databaseScrollPosition(pane, calendar).left).toBe(0);
  const stop = restoreDatabaseScroll(pane, { top: 420, left: 0 }, calendar);
  try {
    await vi.waitFor(() => expect(pane.scrollTop).toBe(420));
    expect(grid.scrollLeft).toBe(115);
  } finally {
    stop();
  }
});

it("reapplies the column offset if browser history resets it after the first paint", async () => {
  const { pane, content } = databasePane();
  const grid = document.createElement("div");
  grid.dataset.databaseColumns = "";
  content.append(grid);
  const stop = restoreDatabaseScroll(pane, { top: 920, left: 55 });
  try {
    await vi.waitFor(() => expect(grid.scrollLeft).toBe(55));
    grid.scrollLeft = 0;
    grid.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(grid.scrollLeft).toBe(55));
    grid.dispatchEvent(new Event("wheel", { bubbles: true }));
    grid.scrollLeft = 20;
    grid.dispatchEvent(new Event("scroll"));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    expect(grid.scrollLeft).toBe(20);
  } finally {
    stop();
  }
});

it("restores the grid's horizontal position on its shared scroll pane", async () => {
  const { pane, content } = databasePane();
  const stop = restoreDatabaseScroll(pane, { top: 40, left: 160 }, content);
  try {
    await vi.waitFor(() => expect(databaseScrollPosition(pane, content)).toEqual({ top: 40, left: 160 }));
  } finally {
    stop();
  }
});
