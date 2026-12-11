import { describe, expect, it, vi } from "vitest";
import { makeTree } from "../test/fixtures";
import type { PulpMutations } from "../types";
import { SurfaceUndoCoordinator } from "./SurfaceUndoCoordinator";

function editor(pasteBlocks: NonNullable<PulpMutations["pasteBlocks"]>) {
  const undo = new SurfaceUndoCoordinator();
  const setBlocksDeleted = vi.fn<NonNullable<PulpMutations["setBlocksDeleted"]>>().mockResolvedValue(undefined);
  const mutations = undo.wrapMutations({
    pasteBlocks, setBlocksDeleted,
    insertBlock: vi.fn(), deleteBlock: vi.fn(), moveBlock: vi.fn(),
    updateBlockProps: vi.fn(), saveYjsState: vi.fn(),
  }, () => makeTree([]));
  return { undo, mutations, setBlocksDeleted };
}

const paste = { afterId: 5n, replaceAnchor: true, blocks: [] };

describe("batch structural history", () => {
  it("undoes a pending paste using its server-assigned IDs and restores the empty anchor", async () => {
    let finish!: (ids: bigint[]) => void;
    const { undo, mutations, setBlocksDeleted } = editor(() => new Promise(resolve => { finish = resolve; }));
    const saved = mutations.pasteBlocks!(paste);
    const undone = undo.undo();
    expect(setBlocksDeleted).not.toHaveBeenCalled();
    finish([15n, 21n]);
    await saved;
    expect(await undone).toBe(true);
    expect(setBlocksDeleted).toHaveBeenLastCalledWith({ deleteIds: [15n, 21n], restoreIds: [5n] });
    expect(await undo.redo()).toBe(true);
    expect(setBlocksDeleted).toHaveBeenLastCalledWith({ deleteIds: [5n], restoreIds: [15n, 21n] });
  });

  it("discards a rejected paste without consuming an earlier delete", async () => {
    const { undo, mutations, setBlocksDeleted } = editor(async () => { throw Error("Disconnected"); });
    await mutations.setBlocksDeleted!({ deleteIds: [3n, 4n], restoreIds: [] });
    let failed!: Promise<bigint[]>;
    undo.transact(() => { failed = mutations.pasteBlocks!(paste); });
    await expect(failed).rejects.toThrow("Disconnected");
    expect(await undo.undo()).toBe(true);
    expect(setBlocksDeleted).toHaveBeenLastCalledWith({ deleteIds: [], restoreIds: [3n, 4n] });
    expect(undo.canUndo()).toBe(false);
  });
});
