/**
 * Public suggestions only. Neither credentials nor operator-supplied URLs
 * belong here. Fetch only the selected provider, including before setup.
 */
const sources = {
  Anthropic: "https://models.dev/experimental/v2.0/providers/anthropic.json",
  OpenAi: "https://models.dev/experimental/v2.0/providers/openai.json",
  Meta: "https://models.dev/experimental/v2.0/providers/meta.json",
  OpenRouter: "https://openrouter.ai/api/v1/models",
};
type Provider = keyof typeof sources;
export type ModelSuggestion = { id: string; label: string };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function includes(value: unknown, item: string): value is unknown[] {
  return Array.isArray(value) && value.includes(item);
}

// The worker can accept images, but renders only text and tool calls.
function textOutput(value: unknown): boolean {
  return includes(value, "text") && value.length === 1;
}

// models.dev distinguishes Chat Completions from Responses-only models.
function supportsChat(model: Record<string, unknown>, provider: Provider): boolean {
  const { api, capabilities, modalities } = model;
  const protocol = provider === "Anthropic" ? "messages" : "chat-completions";
  return model.type === "chat" && model.status !== "deprecated"
    && record(api) && record(api[protocol])
    && record(capabilities) && record(capabilities.tools) && capabilities.tools.supported === true
    && record(modalities) && includes(modalities.input, "text")
    && textOutput(modalities.output);
}

function supportsRouterChat(model: Record<string, unknown>): boolean {
  const { architecture, endpoints, expiration_date } = model;
  return includes(model.supported_parameters, "tools")
    && includes(endpoints, "/api/v1/chat/completions")
    && record(architecture) && includes(architecture.input_modalities, "text")
    && textOutput(architecture.output_modalities)
    && (expiration_date == null || (typeof expiration_date === "string" && Date.parse(expiration_date) > Date.now()));
}

export function parseModelSuggestions(provider: Provider, data: unknown): ModelSuggestion[] {
  if (!record(data)) return [];
  const router = provider === "OpenRouter";
  const rows = router
    ? (Array.isArray(data.data) ? data.data : [])
    : (data.id === provider.toLowerCase() && record(data.models) ? Object.values(data.models) : []);
  const models = new Map<string, ModelSuggestion & { released: number }>();
  // Require concrete IDs. OpenRouter also publishes aliases and serving
  // variants (e.g. :batch) which aren't regular interactive model choices.
  const validId = router
    ? /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i
    : /^[a-z0-9][a-z0-9._-]*$/i;
  for (const row of rows) {
    if (!record(row)) continue;
    const { id, name, created, release_date } = row;
    if (typeof id !== "string" || id.length > 160 || !validId.test(id)) continue;
    if (!(router ? supportsRouterChat(row) : supportsChat(row, provider))) continue;
    const label = typeof name === "string" && name.trim() && name.length <= 120 ? name.trim() : id;
    const released = router && typeof created === "number" ? created * 1000
      : typeof release_date === "string" ? Date.parse(release_date) : 0;
    models.set(id, { id, label, released: released || 0 });
  }
  return [...models.values()]
    .sort((a, b) => b.released - a.released || a.id.localeCompare(b.id))
    .map(({ id, label }) => ({ id, label }));
}

const sixHours = 6 * 60 * 60;
const retryDelay = 5 * 60;
type Catalog = { models: ModelSuggestion[]; stale: boolean; expires: number };
const cache = new Map<Provider, Catalog>();
const pending = new Map<Provider, Promise<Catalog>>();

async function refresh(provider: Provider): Promise<Catalog> {
  try {
    const response = await fetch(sources[provider], {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Catalog unavailable");
    const models = parseModelSuggestions(provider, await response.json());
    if (!models.length) throw new Error("Empty catalog");
    return { models, stale: false, expires: Date.now() + sixHours * 1000 };
  } catch {
    // A temporary outage or schema change must not erase a good list.
    const models = cache.get(provider)?.models ?? [];
    return { models, stale: true, expires: Date.now() + retryDelay * 1000 };
  }
}

async function catalogFor(provider: Provider): Promise<Catalog> {
  const cached = cache.get(provider);
  if (cached && cached.expires > Date.now()) return cached;
  const inFlight = pending.get(provider);
  if (inFlight) return inFlight;
  const request = refresh(provider);
  pending.set(provider, request);
  try {
    const catalog = await request;
    cache.set(provider, catalog);
    return catalog;
  } finally {
    pending.delete(provider);
  }
}

export async function getAiModels(
  _request: Request,
  { params }: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const { provider } = await params;
  if (!Object.hasOwn(sources, provider)) return new Response(null, { status: 404 });
  const { models, stale, expires } = await catalogFor(provider as Provider);
  const ttl = Math.max(0, Math.floor((expires - Date.now()) / 1000));
  return Response.json({ models, stale }, {
    status: models.length ? 200 : 503,
    headers: { "Cache-Control": `public, max-age=${Math.min(ttl, retryDelay)}, s-maxage=${ttl}` },
  });
}
