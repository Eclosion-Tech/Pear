// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AiModelChoices } from "../components/AiModelChoices";
import type { ProviderPresetKey } from "./aiUserApi";

let host: HTMLDivElement;
let root: Root;
const select = vi.fn();
const fetchModels = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchModels.mockReset());
  select.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(provider: ProviderPresetKey, conversation = false) {
  await act(async () => root.render(createElement(AiModelChoices, {
    provider, conversation, value: "my-saved-id", onSelect: select,
  })));
}

it("keeps an unlisted ID until the user explicitly selects a search result", async () => {
  const models = Array.from({ length: 8 }, (_, i) => ({ id: `vendor/slug-${i}`, label: `Choice ${i}` }));
  fetchModels.mockResolvedValueOnce(Response.json({ models, stale: false }));
  await render("OpenRouter");
  expect(fetchModels.mock.calls[0][0]).toBe("/api/ai-models/OpenRouter");
  expect(host.textContent).toContain("isn’t listed");
  expect(host.querySelectorAll("button[title]")).toHaveLength(4);
  act(() => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
  const search = host.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "SLUG-7");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelectorAll("button[title]")).toHaveLength(1);
  expect(select).not.toHaveBeenCalled();
  act(() => host.querySelector<HTMLButtonElement>("button[title]")!.click());
  expect(select).toHaveBeenCalledWith("vendor/slug-7");
});

it("ignores late responses when switching providers and skips custom endpoints", async () => {
  let resolve!: (result: Response) => void;
  fetchModels.mockReturnValueOnce(new Promise<Response>((done) => { resolve = done; }));
  fetchModels.mockResolvedValueOnce(Response.json({ models: [{ id: "other", label: "Other" }] }));
  await render("Anthropic");
  await render("Meta", true);
  await act(async () => resolve(Response.json({ models: [{ id: "late", label: "Late" }] })));
  expect(host.textContent).toContain("Other");
  expect(host.textContent).not.toContain("Late");
  await render("Ollama");
  await render("OpenAiCompatible");
  expect(host.textContent).toBe("");
  expect(fetchModels).toHaveBeenCalledTimes(2);
  expect(select).not.toHaveBeenCalled();
});

it("falls back to built-in models without changing the saved choice", async () => {
  fetchModels.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await render("Anthropic", true);
  expect(host.textContent).toContain("saved suggestions");
  expect(host.querySelector('button[title^="claude-"]')).toBeTruthy();
  expect(select).not.toHaveBeenCalled();
});
