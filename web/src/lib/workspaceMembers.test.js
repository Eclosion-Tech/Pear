// @vitest-environment happy-dom
// Use the pinned SDK's React context so real subscription callbacks run.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { SpacetimeDBContext } from "../../node_modules/spacetimedb/src/react/useSpacetimeDB";
import { MembersSettings } from "../components/MembersSettings";
import { useUsers } from "../hooks/useUser";

vi.mock("spacetimedb/react", () => import("../../node_modules/spacetimedb/src/react/index"));
vi.mock("../hooks/useIdentityDriftRecovery", () => ({ useIdentityDriftRecovery: () => vi.fn() }));
vi.mock("../module_bindings", () => ({
  tables: { user: { sourceName: "user", accessorName: "user", toSql: () => "SELECT * FROM user" } },
  reducers: { setUserAdmin: { accessorName: "setUserAdmin" } },
}));

// Host controls read the same table through an independent subscription.
function Invite() {
  const { users, isReady } = useUsers();
  return createElement("button", {
    id: "invite",
    disabled: !isReady || !users.some(user => user.isAdmin),
  }, "Invite");
}

let root;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("member rows and host controls stay ready across user updates and follow admin changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const identity = { toHexString: () => "a".repeat(64), isEqual: other => other === identity };
  let row = { identity, name: "Ada", email: "ada@example.org", isAuthenticated: true, isAdmin: true };
  const updates = new Set();
  const applied = new Set();
  const connection = {
    reducers: {},
    db: { user: {
      iter: () => [row].values(),
      onInsert() {}, removeOnInsert() {}, onDelete() {}, removeOnDelete() {},
      onUpdate: callback => updates.add(callback),
      removeOnUpdate: callback => updates.delete(callback),
    } },
    subscriptionBuilder() {
      let callback;
      return {
        onApplied(fn) { callback = fn; return this; },
        onError() { return this; },
        subscribe() {
          applied.add(callback);
          return { unsubscribe: () => applied.delete(callback), isEnded: () => !applied.has(callback) };
        },
      };
    },
  };
  const value = { identity, isActive: true, getConnection: () => connection };
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(createElement(SpacetimeDBContext.Provider, { value },
    createElement(MembersSettings, { invitations: createElement(Invite) }))));
  const invite = () => host.querySelector("#invite");
  expect(invite().disabled).toBe(true);
  expect(host.textContent).toContain("Loading members");
  await act(async () => { for (const callback of applied) callback(); });
  expect(invite().disabled).toBe(false);
  expect(host.textContent).toContain("Ada");

  async function update(id, changes) {
    await act(async () => {
      const previous = row;
      row = { ...row, ...changes };
      for (const callback of [...updates]) callback({ event: { id } }, previous, row);
    });
    expect(host.textContent).not.toContain("Loading members");
  }
  await update("1", { name: "Ada Lovelace" });
  expect(host.textContent).toContain("Ada Lovelace");
  expect(invite().disabled).toBe(false);
  await update("2", { isAdmin: false });
  expect(invite().disabled).toBe(true);
  await update("3", { isAdmin: true });
  expect(invite().disabled).toBe(false);
  await update("4", { isAuthenticated: false });
  expect(host.textContent).toContain("No authenticated members yet");
  expect(invite().disabled).toBe(true);
});
