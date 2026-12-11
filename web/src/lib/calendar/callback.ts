import { randomBytes } from "node:crypto";
import { storageKey } from "./oauth";

// This response runs before the application shell, analytics and workspace providers.
// Neither credentials nor Google-supplied strings are interpolated into HTML.
export function calendarCallback() {
  const nonce = randomBytes(18).toString("base64");
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Google Calendar · Pear</title>
<main><h1>Google Calendar</h1><p id="status">Returning to your workspace…</p></main>
<script nonce="${nonce}">
try {
  const params = new URLSearchParams(location.search);
  history.replaceState(null, "", location.pathname);
  const key = ${JSON.stringify(storageKey)};
  const flow = JSON.parse(sessionStorage.getItem(key));
  if (!flow || flow.state !== params.get("state") || flow.code || flow.denied ||
      Date.now() - flow.created > 600000) throw Error();
  const target = new URL(flow.returnPath, location.origin);
  if (target.origin !== location.origin || !target.pathname.startsWith("/workspace/")) throw Error();
  flow.code = params.get("code");
  flow.denied = !flow.code;
  sessionStorage.setItem(key, JSON.stringify(flow));
  location.replace(target.href);
} catch {
  document.getElementById("status").textContent = "Sign-in expired. Return to workspace settings and connect again.";
}
</script></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
      },
    },
  );
}
