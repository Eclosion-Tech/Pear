import { describe, expect, test } from "vitest";
import { componentTextQueries } from "./pageContentQueries";

describe("page text subscriptions", () => {
  test("an empty page has no text subscription", () => {
    expect(componentTextQueries(new Set())).toEqual([]);
  });

  test("ranges contain only this page's IDs, independent of row order", () => {
    const queries = componentTextQueries(new Set([9n, 4n, 2n, 3n, 7n]));
    expect(queries).toEqual([
      "SELECT * FROM component_yjs_state WHERE (component_node_id >= 2 AND component_node_id <= 4) OR component_node_id = 7 OR component_node_id = 9",
    ]);
  });

  test("sparse pages split into bounded queries and preserve full u64 IDs", () => {
    const first = 9007199254740993n;
    const ids = Array.from({ length: 65 }, (_, i) => first + BigInt(i * 2));
    const queries = componentTextQueries(new Set(ids));
    expect(queries).toHaveLength(3);
    expect(queries.flatMap(query =>
      Array.from(query.matchAll(/component_node_id = (\d+)/g), match => BigInt(match[1]))
    )).toEqual(ids);
    expect(queries[2]).toBe(`SELECT * FROM component_yjs_state WHERE component_node_id = ${ids[64]} OR false`);
  });
});
