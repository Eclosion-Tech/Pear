import * as Y from "yjs";
import { yDocToPlainText } from "@eclosion-tech/pulp/rich-text/yjsToHtml";
import { convertBlockNoteDocument } from "../../packages/pulp/src/migration/blockNoteToComponentTree.js";
import { renderDocTree, type DocNode } from "../../web/src/lib/mcp/doc-render.js";
import type { PearSnapshotV2 } from "../../packages/snapshot-core/src/index.js";

// Only consume rows produced by buildServerSnapshotV2. Keep u64s as strings,
// including when choosing filenames and matching parents to children.
type Id = { __pear: "bigint"; v: string };
type Page = { id: Id; parentId?: Id; title: string; isHidden: boolean; deletedAt?: unknown };
type Node = {
  id: Id; parentId?: Id; surfaceId: Id; componentType: string;
  props: string; order: number; deletedAt?: unknown;
};
type State = { componentNodeId: Id; data: { __pear: "bytes"; v: string } };
type Block = { id: string; parent?: string; componentType: string; order: number; props: string; bytes?: Uint8Array };

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(row);
  }
  return groups;
}

function plainText(bytes?: Uint8Array): string {
  if (!bytes?.length) return "";
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    return yDocToPlainText(doc);
  } finally {
    doc.destroy();
  }
}

function render(blocks: Block[]): string {
  // The shared renderer uses numeric IDs. Give it page-local indexes so even
  // adjacent component IDs above Number.MAX_SAFE_INTEGER remain distinct.
  // Subscription iteration order can change across exports. Break sibling ties by ID.
  blocks.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const indexes = new Map(blocks.map((block, i) => [block.id, i]));
  const nodes: DocNode[] = blocks.map(({ parent, componentType, props, order }, id) => ({
    id, componentType, props, order, deleted: false,
    parentId: parent === undefined ? null : indexes.get(parent) ?? -1,
  }));
  return renderDocTree(nodes, id => plainText(blocks[id].bytes)) ?? "";
}

function legacyBody(content: string): string {
  if (!content.trim().startsWith("[")) return content;
  let data: unknown;
  try { data = JSON.parse(content); } catch { return content; }
  if (!Array.isArray(data) || !data.every(block => typeof block?.id === "string")) return content;
  const blocks = convertBlockNoteDocument(data);
  if (data.length && !blocks.length) return content;
  const root = "root";
  return render([
    { id: root, componentType: "Container", order: 0, props: "{}" },
    ...blocks.map(block => ({
      id: "block-" + block.sourceBlockId,
      parent: block.parentSourceBlockId == null ? root : "block-" + block.parentSourceBlockId,
      componentType: block.componentType, props: JSON.stringify(block.props),
      order: block.siblingIndex, bytes: block.yjsUpdate ?? undefined,
    })),
  ]);
}

function title(page: Page) {
  return page.title.replace(/\s+/g, " ").trim().replace(/([\\[\]*_`<>])/g, "\\$1") || "Untitled";
}

export function* markdownPages({ tables }: PearSnapshotV2): Generator<[string, string]> {
  const pages = tables.page as Page[];
  const hiddenRoots = new Set((tables.ai_user_memory as { rootPageId: Id }[]).map(row => row.rootPageId.v));
  const children = groupBy(pages, page => page.parentId?.v ?? "");
  const nodes = groupBy((tables.component_node as Node[]).filter(n => !n.deletedAt), n => n.surfaceId.v);
  const states = new Map((tables.component_yjs_state as State[]).map(s => [s.componentNodeId.v, s.data.v]));
  const legacy = new Map((tables.page_content as { pageId: Id; content: string }[]).map(row => [row.pageId.v, row.content]));

  // Walk from the roots, never descending into hidden, memory or trash subtrees.
  const pending = [...(children.get("") ?? [])];
  const index: string[] = [];
  for (const page of pending) {
    const id = page.id.v;
    if (page.deletedAt || page.isHidden || hiddenRoots.has(id)) continue;
    if (!/^[0-9]+$/.test(id)) throw new Error("Invalid page ID.");
    for (const child of children.get(id) ?? []) pending.push(child);
    const blocks = nodes.get(id);
    const body = blocks?.length ? render(blocks.map(n => {
      const data = states.get(n.id.v);
      return {
        id: n.id.v, parent: n.parentId?.v, order: n.order, componentType: n.componentType,
        props: n.props, bytes: data ? Buffer.from(data, "base64") : undefined,
      };
    })) : legacyBody(legacy.get(id) ?? "");
    const parent = page.parentId ? `[Parent page](${page.parentId.v}.md)` : "";
    const name = title(page);
    index.push(`- [${name}](${id}.md)`);
    yield [`${id}.md`, [`# ${name}`, parent, body.trimEnd()].filter(Boolean).join("\n\n") + "\n"];
  }
  yield ["index.md", ["# Pages", index.sort().join("\n")].filter(Boolean).join("\n\n") + "\n"];
}
