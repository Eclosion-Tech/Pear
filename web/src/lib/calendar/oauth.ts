export const callbackPath = "/integrations/google-calendar/callback";
export const storageKey = "pear:google-calendar:oauth";
const scopes = ["calendar.calendarlist.readonly", "calendar.events.readonly"]
  .map((s) => "https://www.googleapis.com/auth/" + s)
  .join(" ");

interface Flow {
  state: string;
  verifier: string;
  returnPath: string;
  principal: string;
  workspace: string;
  created: number;
  code?: string;
  denied?: boolean;
}
function read(): Flow | null {
  const raw = sessionStorage.getItem(storageKey);
  if (!raw) return null;
  const flow: Flow = JSON.parse(raw);
  if (Date.now() - flow.created > 10 * 60_000) {
    sessionStorage.removeItem(storageKey);
    return null;
  }
  return flow;
}
function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
export async function authorize(
  clientId: string,
  principal: string,
  workspace: string,
  editing = false,
  refreshConnectionId?: bigint,
) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = crypto.randomUUID();
  const challenge = base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  const returnUrl = new URL(
    location.pathname + location.search,
    location.origin,
  );
  returnUrl.searchParams.delete("calendarPicker");
  returnUrl.searchParams.delete("refreshCalendar");
  if (refreshConnectionId !== undefined)
    returnUrl.searchParams.set("refreshCalendar", String(refreshConnectionId));
  const flow: Flow = {
    state,
    verifier,
    principal,
    workspace,
    created: Date.now(),
    returnPath: returnUrl.pathname + returnUrl.search,
  };
  sessionStorage.setItem(storageKey, JSON.stringify(flow));
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: location.origin + callbackPath,
    response_type: "code",
    access_type: "offline",
    prompt: "consent select_account",
    scope: editing
      ? scopes.replace("calendar.events.readonly", "calendar.events")
      : scopes,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + params);
}
export function takeGrant(principal: string, workspace: string) {
  const flow = read();
  if (!flow || (!flow.code && !flow.denied)) return null;
  sessionStorage.removeItem(storageKey);
  if (flow.workspace !== workspace || flow.principal !== principal)
    throw new Error("Workspace or signed-in user changed. Connect again.");
  if (flow.denied) throw new Error("Google sign-in was cancelled.");
  return JSON.stringify({ code: flow.code, verifier: flow.verifier });
}
