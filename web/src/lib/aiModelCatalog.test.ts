import { afterEach, expect, it, vi } from "vitest";
import { getAiModels, parseModelSuggestions } from "./aiModelCatalog";

const chat = {
  type: "chat",
  modalities: { input: ["text", "image"], output: ["text"] },
  capabilities: { tools: { supported: true } },
  api: { "chat-completions": {} },
};

function catalog(provider: string) {
  return getAiModels(new Request("https://pear.test/", { headers: { cookie: "session=test" } }), {
    params: Promise.resolve({ provider }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("selects text chat models that support the worker's protocol and tools, newest first", () => {
  const data = {
    id: "openai",
    models: {
      older: { ...chat, id: "old", release_date: "2025-02-02" },
      newest: { ...chat, id: "new", name: "New", release_date: "2026-01-03" },
      responses: { ...chat, id: "pro", api: { responses: {} } },
      media: { ...chat, id: "audio", modalities: { input: ["text"], output: ["text", "audio"] } },
      gone: { ...chat, id: "gone", status: "deprecated" },
      broken: null,
      noTools: { ...chat, id: "no-tools", capabilities: {} },
      invalid: { ...chat, id: "vendor/slug" },
    },
  };
  expect(parseModelSuggestions("OpenAi", data)).toEqual([
    { id: "new", label: "New" },
    { id: "old", label: "old" },
  ]);
  expect(parseModelSuggestions("Meta", data)).toEqual([]);
  expect(parseModelSuggestions("Anthropic", {
    id: "anthropic",
    models: { a: { ...chat, id: "claude", api: { messages: {} } }, b: { ...chat, id: "chat-only" } },
  })).toEqual([{ id: "claude", label: "claude" }]);
});

it("keeps distinct interactive OpenRouter slugs and excludes expired, tool-less and batch variants", () => {
  const row = {
    id: "vendor/model",
    created: 1,
    supported_parameters: ["tools"],
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    endpoints: ["/api/v1/chat/completions"],
  };
  expect(parseModelSuggestions("OpenRouter", { data: [
    row, row,
    { ...row, id: "other/new", created: 2, name: "New" },
    { ...row, id: "vendor/model:batch" },
    { ...row, id: "vendor/gone", expiration_date: "2000-01-01" },
    { ...row, id: "vendor/media", architecture: { input_modalities: ["text"], output_modalities: ["text", "image"] } },
    { ...row, id: "vendor/basic", supported_parameters: [] },
    { ...row, id: "vendor/responses", endpoints: ["/api/v1/responses"] },
  ] })).toEqual([{ id: "other/new", label: "New" }, { id: row.id, label: row.id }]);
});

it("does not proxy requests to arbitrary or local endpoints", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const provider of ["Ollama", "OpenAiCompatible", "https://example.org", "constructor"]) {
    expect((await catalog(provider)).status).toBe(404);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("deduplicates refreshes, retains the last good catalog on failure, then replaces retired entries", async () => {
  vi.useFakeTimers();
  const feed = (id: string) => Response.json({ id: "openai", models: { [id]: { ...chat, id } } });
  const fetch = vi.fn()
    .mockResolvedValueOnce(feed("original"))
    .mockResolvedValueOnce(Response.json({ models: {} }))
    .mockResolvedValueOnce(feed("replacement"));
  vi.stubGlobal("fetch", fetch);
  await Promise.all([catalog("OpenAi"), catalog("OpenAi")]);
  const first = await catalog("OpenAi");
  expect(await first.json()).toEqual({ models: [{ id: "original", label: "original" }], stale: false });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe("https://models.dev/experimental/v2.0/providers/openai.json");
  expect(fetch.mock.calls[0][1].headers).toBeUndefined();
  vi.advanceTimersByTime(6 * 60 * 60 * 1000);
  expect(await (await catalog("OpenAi")).json()).toEqual({
    models: [{ id: "original", label: "original" }], stale: true,
  });
  await catalog("OpenAi");
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(5 * 60 * 1000);
  expect(await (await catalog("OpenAi")).json()).toEqual({
    models: [{ id: "replacement", label: "replacement" }], stale: false,
  });
});

it("signals the client to use built-in choices on a cold start during an outage", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  expect((await catalog("Meta")).status).toBe(503);
});
