import { randomUUID } from "node:crypto";
import { HttpStdbTransport } from "../../../web/src/lib/api-endpoint/http-transport.js";
import { encryptWorkerCredential } from "../../../web/src/lib/api-endpoint/credential-envelope.js";
import { encodeU64 } from "../../../web/src/lib/mcp/encode.js";
import { wsUriToHttpBase } from "../bridge-sql.js";
import { mailEncryptionKey, decryptMailPassword } from "../mail/credentials.js";
import {
  eventPages,
  GoogleError,
  importWindow,
  listCalendars,
  tokenRequest,
  sourceDetails,
  patchSchedule,
  coloredItem,
  eventPalette,
  type EventPalette,
  insertEvent,
  type Draft,
} from "./google.js";

type Account = { id: number | string; calendar_id: string };
type Secret = {
  credential: string;
  is_code: boolean;
  cursor: string;
  window: string;
};
type Change = {
  page_id: number;
  connection_id: number;
  expected: string;
  start_ms: number;
  end_ms: number;
};
type Key = ReturnType<typeof mailEncryptionKey>;

export class CalendarRunner {
  private readonly db: HttpStdbTransport;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private palette?: EventPalette;
  private refreshColorsAt = 0;
  private async colors(token: string) {
    if (Date.now() >= this.refreshColorsAt) {
      try {
        this.palette = await eventPalette(token);
        this.refreshColorsAt = Date.now() + 86_400_000;
      } catch {
        // Keep syncing appointments and preserve previously imported colors
        // if the optional palette request fails. Retry on the next poll.
        this.refreshColorsAt = Date.now() + 60_000;
      }
    }
    return this.palette;
  }
  private readonly nextCheck = new Map<string, number>();
  constructor(options: { uri: string; dbName: string; token: string }) {
    this.db = new HttpStdbTransport({
      ...options,
      baseUrl: wsUriToHttpBase(options.uri),
      timeoutMs: 20_000,
    });
  }
  start() {
    const {
      PEAR_GOOGLE_CLIENT_ID: clientId,
      PEAR_GOOGLE_CLIENT_SECRET: clientSecret,
      PEAR_GOOGLE_CALENDAR_ORIGIN: origin,
      PEAR_GOOGLE_CALENDAR_PRIVATE_KEY_B64: pem,
    } = process.env;
    if (!clientId || !clientSecret || !origin || !pem) return;
    let key: Key;
    try {
      key = mailEncryptionKey(pem);
      if (new URL(origin).origin !== origin) throw new Error();
    } catch {
      console.error("[calendar] Invalid worker encryption key or web origin");
      return;
    }
    const tick = async () => {
      try {
        await this.db.call("publish_google_calendar_host", [
          clientId,
          origin,
          key.publicKeyJwk,
          key.keyId,
        ]);
        const accounts = await this.db.sql<Account>(
          "SELECT * FROM google_calendar_connection WHERE enabled = true",
        );
        const pending = await this.db.sql<Change>(
          "SELECT * FROM calendar_change WHERE status = 'Pending'",
        );
        const drafts = await this.db.sql<Draft>(
          "SELECT * FROM calendar_draft WHERE status = 'Pending'",
        );
        const ids = new Set(accounts.map((a) => String(a.id)));
        for (const id of this.nextCheck.keys())
          if (!ids.has(id)) this.nextCheck.delete(id);
        for (const a of accounts) {
          if (this.stopped) break;
          const edits = pending.filter(
            (edit) => String(edit.connection_id) === String(a.id),
          );
          const creates = drafts.filter(
            (d) => String(d.connection_id) === String(a.id),
          );
          if (
            !creates.length &&
            !edits.length &&
            (this.nextCheck.get(String(a.id)) ?? 0) > Date.now()
          )
            continue;
          await this.sync(
            a,
            clientId,
            clientSecret,
            origin,
            key,
            edits,
            creates,
          );
          this.nextCheck.set(
            String(a.id),
            Date.now() + (a.calendar_id ? 60_000 : 5000),
          );
        }
      } catch {
        console.warn(
          "[calendar] Could not check workspace calendar connections",
        );
      } finally {
        if (!this.stopped) this.timer = setTimeout(tick, 5000);
      }
    };
    void tick();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }
  private async sync(
    account: Account,
    clientId: string,
    clientSecret: string,
    origin: string,
    key: Key,
    edits: Change[],
    creates: Draft[],
  ) {
    const id = encodeU64(BigInt(account.id)),
      lease = randomUUID();
    const call = (name: string, ...args: unknown[]) => {
      if (this.stopped) throw new Error("Stopped");
      return this.db.call(name, [id, lease, ...args]);
    };
    try {
      await call("claim_google_calendar");
    } catch {
      return;
    }
    try {
      const [s] = await this.db.sql<Secret>(
        "SELECT * FROM google_calendar_secret WHERE id = ?",
        [BigInt(account.id)],
      );
      const credential = decryptMailPassword(s.credential, key);
      const grant = s.is_code
        ? (JSON.parse(credential) as { code: string; verifier: string })
        : null;
      const token = await tokenRequest(
        clientId,
        clientSecret,
        grant
          ? {
              grant_type: "authorization_code",
              code: grant.code,
              code_verifier: grant.verifier,
              redirect_uri: origin + "/integrations/google-calendar/callback",
            }
          : { grant_type: "refresh_token", refresh_token: credential },
      );
      const scopes = new Set(
        token.scope
          ?.split(" ")
          .map((s) => s.replace("https://www.googleapis.com/auth/", "")),
      );
      const mayWrite = scopes.has("calendar.events");
      if (
        token.scope &&
        (!scopes.has("calendar.calendarlist.readonly") ||
          (!mayWrite && !scopes.has("calendar.events.readonly")))
      )
        throw new GoogleError(403, true);
      if (s.is_code && !token.refresh_token) throw new GoogleError(401, true);
      if (token.refresh_token) {
        await call(
          "save_google_calendar_grant",
          await encryptWorkerCredential(
            token.refresh_token,
            key.publicKeyJwk,
            key.keyId,
          ),
        );
      }
      if (!account.calendar_id) {
        await call(
          "offer_google_calendars",
          await listCalendars(token.access_token),
        );
        return;
      }
      const window = importWindow(new Date());
      const details = await sourceDetails(
        token.access_token,
        account.calendar_id,
      );
      const writable =
        mayWrite &&
        ["owner", "writer", "writerWithoutPrivateAccess"].includes(
          details.accessRole,
        );
      const zone = details.timeZone || "UTC";
      await call(
        "save_calendar_source",
        details.backgroundColor || "#2563eb",
        writable,
        zone,
      );
      const palette = await this.colors(token.access_token);
      const apply = (items: ReturnType<typeof coloredItem>[]) =>
        palette
          ? call("apply_colored_calendar_events", items)
          : call(
              "apply_identified_calendar_events",
              items.map((i) => i.event),
            );
      for (const draft of creates) {
        try {
          if (!writable) throw new GoogleError(403);
          const created = await insertEvent(
            token.access_token,
            account.calendar_id,
            draft,
          );
          await apply([coloredItem(created, zone, window, palette)]);
          await call("finish_calendar_draft", draft.key, true);
        } catch (e) {
          if (
            !(e instanceof GoogleError) ||
            ![400, 403, 404, 409].includes(e.status)
          )
            throw e;
          await call("finish_calendar_draft", draft.key, false);
        }
      }
      for (const edit of edits) {
        const [slot] = await this.db.sql<{ event_key: string }>(
          "SELECT event_key FROM calendar_slot WHERE page_id = ?",
          [BigInt(edit.page_id)],
        );
        if (!slot) continue;
        let status = "Saved";
        try {
          if (!writable) throw new GoogleError(403);
          const event = await patchSchedule(
            token.access_token,
            account.calendar_id,
            slot.event_key,
            edit.expected,
            Number(edit.start_ms),
            Number(edit.end_ms),
          );
          await apply([coloredItem(event, zone, window, palette)]);
        } catch (e) {
          if (
            !(e instanceof GoogleError) ||
            ![400, 403, 404, 410, 412].includes(e.status)
          )
            throw e;
          status =
            e.status === 412
              ? "Changed in Google"
              : "Google declined this edit";
        }
        await call(
          "finish_calendar_change",
          encodeU64(BigInt(edit.page_id)),
          edit.expected,
          status,
        );
      }
      // A new checkpoint triggers one full pass for existing connections,
      // even for events that have not changed since the upgrade.
      const colored = "colored:" + window.key;
      const checkpoint = palette ? colored : "identified:" + window.key;
      const sync = async (cursor: string) => {
        let next = "";
        for await (const page of eventPages(
          token.access_token,
          account.calendar_id,
          cursor,
          window,
          palette,
        )) {
          await apply(page.items);
          next = page.cursor ?? "";
        }
        await call("finish_google_calendar", next, checkpoint, !cursor);
      };
      const cursor =
        s.window === checkpoint || (!palette && s.window === colored)
          ? s.cursor
          : "";
      try {
        await sync(cursor);
      } catch (e) {
        // Start a fresh lease for the authoritative scan so a partial delta cannot mark rows as seen.
        if (!(cursor && e instanceof GoogleError && e.status === 410)) throw e;
        await call("reset_google_calendar_cursor");
      }
    } catch (e) {
      if (!this.stopped)
        await call(
          "fail_google_calendar",
          e instanceof GoogleError && e.reconnect,
        ).catch(() => {});
    }
  }
}
