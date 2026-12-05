// SpacetimeDB 2.0.3 pushes a bare equality below the caller's visibility
// join and then rejects the subscription for lack of an index on the view.
// OR false keeps the predicate above that join. The server still enforces
// both row visibility and the requested scope before sending any rows.
export function pageNodesQuery(pageId: bigint): string {
  return `SELECT * FROM component_node WHERE surface_id = ${pageId} OR false`;
}

export function legacyContentQuery(pageId: bigint): string {
  return `SELECT * FROM page_content WHERE page_id = ${pageId} OR false`;
}

// Text rows only carry a node ID. Subscribe to the exact set of live nodes,
// including ones that will receive their first text update after mounting.
// Collapse consecutive IDs to keep imported documents inexpensive, and bound
// the number of OR terms parsed by the server in any single query.
export function componentTextQueries(ids: ReadonlySet<bigint>): string[] {
  const sorted = Array.from(ids).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const column = "component_node_id";
  const terms: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1n) i++;
    const last = sorted[i];
    terms.push(first === last
      ? `${column} = ${first}`
      : `(${column} >= ${first} AND ${column} <= ${last})`);
  }

  const queries: string[] = [];
  const batchSize = 32;
  for (let i = 0; i < terms.length; i += batchSize) {
    const batch = terms.slice(i, i + batchSize);
    if (batch.length === 1) batch.push("false");
    queries.push(`SELECT * FROM component_yjs_state WHERE ${batch.join(" OR ")}`);
  }
  return queries;
}
