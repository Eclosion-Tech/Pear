import type { DbConnection, EventContext } from "@/src/module_bindings";
import type { Page as PageRow, PropertyValueInput } from "@/src/module_bindings/types";

export async function createDocumentRow(
  connection: DbConnection,
  parentId: bigint,
  title: string,
  values: PropertyValueInput[] = [],
) {
  const args = { databasePageId: parentId, title, values };
  // The SDK attaches this invocation's original args to its local reducer event.
  // Remote inserts and other blocks creating identically named rows cannot match.
  const created: PageRow[] = [];
  const onInsert = (ctx: EventContext, row: PageRow) => {
    if (
      ctx.event.tag === "Reducer" &&
      ctx.event.value.reducer.args === args &&
      row.parentId === parentId
    )
      created.push(row);
  };
  connection.db.page.onInsert(onInsert);
  try {
    await connection.reducers.createViewRow(args);
  } finally {
    connection.db.page.removeOnInsert(onInsert);
  }
  const [newRow] = created;
  if (!newRow) throw new Error("The row was created. Refresh to see it.");
  return newRow;
}
