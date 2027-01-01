"use client";

import { useEffect, useState } from "react";
import { MODEL_CATALOG } from "../../../worker/src/model-catalog";
import type { ProviderPresetKey } from "@/src/lib/aiUserApi";
import type { ModelSuggestion } from "@/src/lib/aiModelCatalog";

type Props = {
  provider: ProviderPresetKey;
  value?: string;
  onSelect: (model: string) => void;
  disabled?: boolean;
  conversation?: boolean;
};

type Suggestions = { models: ModelSuggestion[]; stale: boolean };

export function AiModelChoices(props: Props) {
  // Custom endpoints and local installations have no public model catalog.
  if (props.provider === "Ollama" || props.provider === "OpenAiCompatible") return null;
  return <ProviderChoices key={props.provider} {...props} />;
}

function ProviderChoices({ provider, value, onSelect, disabled, conversation }: Props) {
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [expanded, setExpanded] = useState(!!conversation);
  const [query, setQuery] = useState("");
  const builtIn = MODEL_CATALOG[provider];

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/ai-models/${provider}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Catalog unavailable");
        const data: Suggestions = await response.json();
        if (!Array.isArray(data.models) || !data.models.length) throw new Error("Empty catalog");
        if (!controller.signal.aborted) setSuggestions(data);
      } catch {
        if (!controller.signal.aborted) setSuggestions({ models: builtIn, stale: true });
      }
    }
    void load();
    return () => controller.abort();
  }, [provider, builtIn]);

  if (!suggestions) {
    return <p role="status" className="p-1 text-xs text-neutral-500">Loading models…</p>;
  }
  const { models, stale } = suggestions;
  const search = query.trim().toLowerCase();
  // The thread header already has a dedicated row for the pinned model.
  const choices = expanded
    ? models.filter((m) => (!conversation || m.id !== value) && `${m.label} ${m.id}`.toLowerCase().includes(search))
    : models.slice(0, 4);
  const unlisted = value && !models.some((m) => m.id === value);

  return (
    <div className="mt-1.5 text-xs">
      {expanded && models.length > 4 && (
        <input
          type="search"
          aria-label="Search models"
          placeholder={`Search ${models.length} models by name or ID`}
          className="mb-1 w-full rounded-md border border-neutral-200 bg-transparent px-2 py-1.5 dark:border-neutral-700"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
          disabled={disabled}
        />
      )}
      <div className={expanded ? "max-h-52 overflow-y-auto overscroll-contain" : "flex flex-wrap gap-1"}>
        {choices.map(({ id, label }) => {
          const tier = builtIn.find((m) => m.id === id)?.tier;
          return (
            <button
              key={id}
              type="button"
              title={id}
              aria-pressed={value === id}
              disabled={disabled}
              onClick={() => {
                onSelect(id);
                if (!conversation) {
                  setExpanded(false);
                  setQuery("");
                }
              }}
              className={`flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-2 text-left disabled:opacity-50 ${
                expanded ? "w-full justify-between py-1.5" : "py-1"
              } ${
                value === id
                  ? "bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-100"
                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
              }`}
            >
              <span className="min-w-0 truncate">
                {label}
                {expanded && label !== id && <span className="block truncate font-mono text-[10px] opacity-70">{id}</span>}
              </span>
              {tier && <span className="text-[10px] opacity-70">{tier}</span>}
            </button>
          );
        })}
        {search && !choices.length && <p className="p-2 text-neutral-500">No matching models</p>}
      </div>
      {!conversation && models.length > 4 && (
        <button
          type="button"
          className="mt-1.5 text-violet-700 hover:underline dark:text-violet-300"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show fewer" : `Browse all ${models.length} models`}
        </button>
      )}
      {stale && <p role="status" className="mt-1 text-neutral-500">Showing saved suggestions. The latest list is unavailable.</p>}
      {!conversation && (
        <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
          {unlisted ? "This ID isn’t listed. You can still use it if your key has access." : "Model access depends on your API key."}
        </p>
      )}
    </div>
  );
}
