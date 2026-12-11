"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useSpacetimeDB } from "spacetimedb/react";
import {
  classifyRowMembership,
  unscopedFallbackSql,
} from "@/src/lib/scopedTable";

/**
 * `useTable` twin that subscribes with a **raw SQL string** instead of the
 * typed query builder (ticket 14384 — stop downloading whole tables).
 *
 * Why raw SQL: the SDK 2.0.3 query builder renders the generated camelCase
 * accessor name into SQL (`WHERE surfaceId = …`) against snake_case server
 * columns (`surface_id`), so `.where()` subscriptions error out server-side —
 * a previous scoping attempt was reverted for exactly this reason (commit
 * 801af29 "fix failing connections"). Raw SQL strings pass through untouched
 * (see `SubscriptionBuilderImpl.subscribe`), so we write the server-side
 * names ourselves.
 *
 * Semantics mirror `useTable` (spacetimedb/src/react/useTable.ts): subscribe
 * on mount / whenever `sql` changes, rebuild the snapshot at most once per
 * transaction (event-id guard), unsubscribe on unmount, `ready` false until
 * the subscription for the *current* `sql` is applied.
 *
 * By default, if the server rejects the scoped query, `onError` logs a warning
 * with the SQL and falls back to subscribing the unscoped
 * `SELECT * FROM <table>` — degrading to the pre-scoping behavior instead of
 * a broken page.
 *
 * The client cache is shared by every subscription of a table, so it can hold
 * rows from *other* mounted scopes (and the whole table on fallback). `filter`
 * therefore ALWAYS re-filters rows client-side; it must be a pure function of
 * the row and of the same parameters that produced `sql` (multiple
 * simultaneous mounts with different scopes each keep their own subscription
 * and their own filter).
 */
export interface UseScopedTableCallbacks<Row> {
  /** Set to false for page data that must stay scoped on the wire. */
  fallbackToFullTable?: boolean;
  onInsert?: (row: Row) => void;
  /**
   * Fires when a row leaves the scope — a true cache delete or an update
   * moving the row outside `filter` — matching `useTable`'s membership
   * semantics.
   */
  onDelete?: (row: Row) => void;
  onUpdate?: (oldRow: Row, newRow: Row) => void;
}

/**
 * The subset of a `tables.*` registry entry the hook needs. `sourceName` is
 * the server-side (snake_case) table name; `accessorName` keys the client
 * cache on `connection.db`.
 */
export interface ScopedTableHandle {
  sourceName: string;
  accessorName: string;
}

// Minimal structural view of the SDK internals `useTable` relies on, to avoid
// importing non-exported types from package internals.
type RowEventCtx = { event: { id: string } };
type ClientTableCache<Row> = {
  iter(): Iterable<Row>;
  onInsert(cb: (ctx: RowEventCtx, row: Row) => void): void;
  removeOnInsert(cb: (ctx: RowEventCtx, row: Row) => void): void;
  onDelete(cb: (ctx: RowEventCtx, row: Row) => void): void;
  removeOnDelete(cb: (ctx: RowEventCtx, row: Row) => void): void;
  onUpdate?: (cb: (ctx: RowEventCtx, oldRow: Row, newRow: Row) => void) => void;
  removeOnUpdate?: (
    cb: (ctx: RowEventCtx, oldRow: Row, newRow: Row) => void,
  ) => void;
};
type SubscriptionHandle = { unsubscribe(): void; isEnded(): boolean };

function endSubscription(handle: SubscriptionHandle | null) {
  if (handle && !handle.isEnded()) handle.unsubscribe();
}

type Snapshot<Row> = { rows: readonly Row[]; ready: boolean };

const EMPTY_SNAPSHOT: Snapshot<never> = Object.freeze({
  rows: Object.freeze([]) as readonly never[],
  ready: false,
});

const EMPTY_READY_SNAPSHOT = Object.freeze({ ...EMPTY_SNAPSHOT, ready: true });

export function useScopedTable<Row>(
  table: ScopedTableHandle,
  sql: string | string[] | null,
  filter: (row: Row) => boolean,
  callbacks?: UseScopedTableCallbacks<Row>,
): Snapshot<Row> {
  const { sourceName, accessorName } = table;

  let connectionState: ReturnType<typeof useSpacetimeDB>;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- unconditional; try/catch only rewrites the error (same pattern as the SDK's useTable)
    connectionState = useSpacetimeDB();
  } catch {
    throw new Error(
      "Could not find SpacetimeDB client! `useScopedTable` must be used in " +
        "the React component tree under a `SpacetimeDBProvider` component.",
    );
  }

  // `filter`/`callbacks` are read through refs so inline closures at call
  // sites don't churn the subscription or the store wiring.
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  // Track WHICH sql is currently applied rather than a boolean, so changing
  // scope (e.g. navigating surfaces) reads as not-ready in the very same
  // render instead of flashing stale readiness over an empty cache.
  const connection = connectionState.getConnection();
  const principal = connectionState.identity?.toHexString();
  // A rebuilt list of the same node IDs should keep its live subscription.
  const queryKey = JSON.stringify(sql);
  const queriesRef = useRef(sql);
  queriesRef.current = sql;
  const enabled = sql !== null;
  const allowFallback = callbacks?.fallbackToFullTable !== false;
  // Each mount of a scope must receive its own acknowledgement, even A → B → A.
  const scope = useMemo(() => ({ queryKey, connection, principal, active: connectionState.isActive }),
    [queryKey, connection, principal, connectionState.isActive]);
  const [applied, setApplied] = useState<typeof scope | null>(null);
  const [failed, setFailed] = useState<{ scope: typeof scope; error: Error } | null>(null);
  const ready = !enabled || (scope.active && applied === scope);

  const latestTransactionEventId = useRef<string | null>(null);
  const lastSnapshotRef = useRef<Snapshot<Row> | null>(null);

  const computeSnapshot = useCallback((): Snapshot<Row> => {
    const connection = connectionState.getConnection();
    if (!enabled) return EMPTY_READY_SNAPSHOT;
    if (!connection || !connectionState.isActive) {
      return EMPTY_SNAPSHOT;
    }
    const cache = (connection.db as Record<string, unknown>)[
      accessorName
    ] as ClientTableCache<Row>;
    // ALWAYS re-filter: the shared cache can hold rows from other scoped
    // subscriptions of this table (or the whole table after a fallback).
    const rows = Array.from(cache.iter()).filter((row) =>
      filterRef.current(row),
    );
    return { rows, ready };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sql invalidates the snapshot when the scope changes; filter is intentionally a ref
  }, [connectionState, connection, principal, accessorName, queryKey, enabled, ready]);

  // Invalidate the cached snapshot when computeSnapshot changes (e.g. when
  // `ready` flips or `sql` changes) so getSnapshot() recomputes on the next
  // read instead of returning a stale tuple — same trick as useTable.
  useEffect(() => {
    lastSnapshotRef.current = null;
  }, [computeSnapshot]);

  // Keep the previous text query set alive during an edit until its replacement
  // has applied. Overlapping sets share SDK row refcounts, so unchanged blocks
  // retain their text while newly added blocks receive an initial snapshot.
  const retained = useRef<SubscriptionHandle | null>(null);
  useEffect(() => () => {
    endSubscription(retained.current);
    retained.current = null;
  }, [connection, principal, sourceName]);

  useEffect(() => {
    const queries = queriesRef.current;
    if (!connectionState.isActive || !connection || queries === null) {
      endSubscription(retained.current);
      retained.current = null;
      return;
    }

    let retainedOnApply = false;
    let disposed = false;
    let handle: SubscriptionHandle | null = null;
    let fallback: SubscriptionHandle | null = null;
    const onApplied = () => {
      if (disposed) return;
      if (Array.isArray(queries)) {
        endSubscription(retained.current);
        retained.current = handle;
        retainedOnApply = true;
      }
      setFailed(null);
      setApplied(scope);
    };
    const onFailure = (cause: unknown) => {
      if (disposed) return;
      endSubscription(retained.current);
      retained.current = null;
      setFailed({ scope, error: new Error(`Could not load ${sourceName}: ${String(cause)}`) });
    };
    const builder = connection.subscriptionBuilder().onApplied(onApplied).onError(ctx => {
      if (disposed) return;
      if (!allowFallback) {
        onFailure(ctx.event);
        return;
      }
      console.warn(`[useScopedTable] Scoped subscription failed; falling back to full-table subscription of "${sourceName}".`, ctx.event);
      fallback = connection.subscriptionBuilder().onApplied(onApplied)
        .onError(ctx => console.warn(`[useScopedTable] Full-table fallback failed for "${sourceName}".`, ctx.event))
        .subscribe(unscopedFallbackSql(sourceName));
    });
    handle = builder.subscribe(Array.isArray(queries) ? queries : [queries]);

    return () => {
      disposed = true;
      if (!retainedOnApply) endSubscription(handle);
      endSubscription(fallback);
    };
  }, [scope, connectionState.isActive, connection, sourceName, allowFallback]);

  // Row-event wiring for useSyncExternalStore, mirroring useTable: run
  // callbacks per row (filtered / membership-classified), but rebuild the
  // snapshot at most once per transaction via the event-id guard.
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const connection = connectionState.getConnection();
      if (!enabled || !connection) {
        return () => {};
      }

      const maybeNotify = (ctx: RowEventCtx) => {
        if (ctx.event.id !== latestTransactionEventId.current) {
          latestTransactionEventId.current = ctx.event.id;
          lastSnapshotRef.current = computeSnapshot();
          onStoreChange();
        }
      };

      const onInsert = (ctx: RowEventCtx, row: Row) => {
        if (!filterRef.current(row)) return;
        callbacksRef.current?.onInsert?.(row);
        maybeNotify(ctx);
      };

      const onDelete = (ctx: RowEventCtx, row: Row) => {
        if (!filterRef.current(row)) return;
        callbacksRef.current?.onDelete?.(row);
        maybeNotify(ctx);
      };

      const onUpdate = (ctx: RowEventCtx, oldRow: Row, newRow: Row) => {
        const change = classifyRowMembership(filterRef.current, oldRow, newRow);
        switch (change) {
          case "leave":
            callbacksRef.current?.onDelete?.(oldRow);
            break;
          case "enter":
            callbacksRef.current?.onInsert?.(newRow);
            break;
          case "stayIn":
            callbacksRef.current?.onUpdate?.(oldRow, newRow);
            break;
          case "stayOut":
            return; // no-op
        }
        maybeNotify(ctx);
      };

      const cache = (connection.db as Record<string, unknown>)[
        accessorName
      ] as ClientTableCache<Row>;
      cache.onInsert(onInsert);
      cache.onDelete(onDelete);
      cache.onUpdate?.(onUpdate);

      return () => {
        cache.removeOnInsert(onInsert);
        cache.removeOnDelete(onDelete);
        cache.removeOnUpdate?.(onUpdate);
      };
    },
    [connectionState, enabled, accessorName, computeSnapshot],
  );

  const snapshotComputer = useRef(computeSnapshot);
  const getSnapshot = useCallback((): Snapshot<Row> => {
    if (snapshotComputer.current !== computeSnapshot) {
      snapshotComputer.current = computeSnapshot;
      lastSnapshotRef.current = null;
    }
    if (!lastSnapshotRef.current) {
      lastSnapshotRef.current = computeSnapshot();
    }
    return lastSnapshotRef.current;
  }, [computeSnapshot]);

  // SSR fallback can be the same getter (returns the empty snapshot).
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (failed?.scope === scope) throw failed.error;
  return snapshot;
}
