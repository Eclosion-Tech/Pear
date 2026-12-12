// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PageReadAloud } from "@/src/components/PageReadAloud";
import type { PageRow } from "@/src/hooks/usePages";
import { readComponentTreeDoc } from "@/src/lib/mcp/component-tree";

const connection = vi.hoisted(() => ({
  isActive: false,
  token: undefined as string | undefined,
}));

// The hosted Next.js client bundles a React build without this hook.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffectEvent: undefined,
}));
vi.mock("spacetimedb/react", () => ({ useSpacetimeDB: () => connection }));
vi.mock("@/src/hooks/useAiUsers", () => ({
  useAiUserProfiles: () => ({ profiles: [] }),
}));
vi.mock("@/src/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    activeWorkspace: { wsUri: "wss://workspace.test", dbName: "pear" },
  }),
}));
vi.mock("@/src/lib/mcp/component-tree", () => ({
  readComponentTreeDoc: vi.fn(),
}));

it("opens the hosted reader offline and loads passages when the workspace reconnects", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = { id: 3n, createdBy: { tag: "Human" } } as PageRow;
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    act(async () => {
      root.render(
        <PageReadAloud
          page={page}
          editorRef={{ current: null }}
          onClose={() => {}}
        />,
      );
    });
  const playButton = () =>
    Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Play",
    );
  const load = vi.mocked(readComponentTreeDoc);
  try {
    await render();
    expect(container.textContent).toContain("Reconnect to this workspace");
    expect(load).not.toHaveBeenCalled();
    expect(playButton()?.disabled).toBe(true);

    let finishOldRead!: () => void;
    load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOldRead = () => resolve(undefined);
        }),
    );
    connection.isActive = true;
    connection.token = "first-test-session";
    await render();
    expect(container.textContent).toContain("Loading page");
    expect(load).toHaveBeenCalledTimes(1);

    connection.token = "refreshed-test-session";
    load.mockImplementationOnce(async (_transport, _id, onBlock) => {
      onBlock?.(7, "Read this paragraph.");
      return "Read this paragraph.";
    });
    await render();
    await act(async () => finishOldRead());
    expect(playButton()?.disabled).toBe(false);
    expect(container.textContent).not.toContain("Reconnect");
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
