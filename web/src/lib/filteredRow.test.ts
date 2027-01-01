import { describe, expect, it } from "vitest";
import {
  initialFilteredValue,
  matchesCell,
  type FilterRule,
} from "./filteredRow";

function rule(operator: FilterRule["operator"], value = ""): FilterRule {
  return { id: "filter", propertyId: 1n, operator, value };
}

describe("new rows in a filtered view", () => {
  it("checks the default owner without assigning people from partial names", () => {
    const users = [{ identity: { toHexString: () => "aa" }, name: "Alex Lee", email: "alex@example.org" }];
    const me = { tag: "Person" as const, value: ["aa"] };
    const owner = (filter: FilterRule) => initialFilteredValue("Person", [filter], me, [], users);
    expect(owner(rule("contains", "alex"))).toEqual({ value: me });
    expect(owner(rule("contains", "Sam"))).toEqual({ needsInput: true });
    expect(owner(rule("does_not_contain", "Alex"))).toEqual({});
    expect(owner(rule("is_empty"))).toEqual({});
  });

  it("keeps matching defaults and overrides a conflicting status", () => {
    const defaults = { tag: "Select" as const, value: "Open" };
    expect(
      initialFilteredValue("Select", [rule("is", "Open")], defaults, []),
    ).toEqual({ value: defaults });
    expect(
      initialFilteredValue("Select", [rule("is", "Done")], defaults, []),
    ).toEqual({ value: { tag: "Select", value: "Done" } });
    expect(
      initialFilteredValue("Select", [rule("is_empty")], defaults, []),
    ).toEqual({});
  });

  it("preserves compatible tags and seeds every required relation", () => {
    expect(
      initialFilteredValue(
        "MultiSelect",
        [rule("contains", "B"), rule("does_not_contain", "C")],
        { tag: "MultiSelect", value: ["A", "C"] },
        [],
      ),
    ).toEqual({ value: { tag: "MultiSelect", value: ["A", "B"] } });
    expect(
      initialFilteredValue(
        "Relation",
        [rule("contains", "71"), rule("contains", "92")],
        undefined,
        [],
      ),
    ).toEqual({ value: { tag: "Relation", value: [71n, 92n] } });
  });

  it("writes unchecked explicitly and uses the UTC calendar date", () => {
    expect(
      initialFilteredValue("Checkbox", [rule("unchecked")], undefined, []),
    ).toEqual({ value: { tag: "Checkbox", value: false } });
    expect(
      initialFilteredValue("Date", [rule("on", "2026-12-08")], undefined, []),
    ).toEqual({ value: { tag: "Date", value: BigInt(Date.UTC(2026, 11, 8)) } });
  });

  it("satisfies intersecting numeric bounds and rejects contradictions", () => {
    const rules = [rule("gt", "1"), rule("lt", "1.5")];
    const { value } = initialFilteredValue("Number", rules, undefined, []);
    expect(value).toBeDefined();
    expect(rules.every((filter) => matchesCell(filter, value))).toBe(true);
    expect(
      initialFilteredValue(
        "Number",
        [rule("gt", "1"), rule("lte", "1")],
        undefined,
        [],
      ),
    ).toEqual({ conflict: true });
    expect(
      initialFilteredValue(
        "MultiSelect",
        [rule("contains", "A"), rule("does_not_contain", "A")],
        undefined,
        [],
      ),
    ).toEqual({ conflict: true });
  });

  it("requests input when several choices remain", () => {
    expect(
      initialFilteredValue("Select", [rule("is_not", "Done")], undefined, [
        "Todo",
        "Active",
        "Done",
      ]),
    ).toEqual({ needsInput: true });
  });
});
