"use client";

import { useCallback, useMemo, useState } from "react";
import { useSpacetimeDB } from "spacetimedb/react";
import type { PulpMutations } from "@eclosion-tech/pulp";
import type { DbConnection } from "@/src/module_bindings";

export function useBulkBlockMutations(surfaceId: bigint) {
  const { getConnection } = useSpacetimeDB();
  const [editError, setEditError] = useState("");
  const runBatch = useCallback(async <T,>(action: (conn: DbConnection) => Promise<T>) => {
    setEditError("");
    try {
      const conn = getConnection() as DbConnection | null;
      if (!conn) throw new Error("Workspace disconnected. Reconnect and try again.");
      return await action(conn);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }, [getConnection]);

  const bulkMutations = useMemo<Pick<PulpMutations, "pasteBlocks" | "setBlocksDeleted">>(
    () => ({
      pasteBlocks: args => runBatch(async conn => {
        // SDK 2.0 decodes Result as { ok } | { err } at runtime.
        const result = await conn.procedures.pastePageBlocks(args) as unknown as
          { ok: bigint[] } | { err: string };
        if ("err" in result) throw new Error(result.err);
        return result.ok;
      }),
      setBlocksDeleted: args => runBatch(conn =>
        conn.reducers.setPageBlocksDeleted({ pageId: surfaceId, ...args })),
    }),
    [runBatch, surfaceId],
  );
  return { editError, bulkMutations };
}
