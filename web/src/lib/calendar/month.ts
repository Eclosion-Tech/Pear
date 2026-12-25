import type { Catalog, UiDocument } from "@eclosion-tech/trellis";

export const dayMs = 86_400_000;
export const monthCatalog: Catalog = {
  version: "pear.calendar.v1",
  actions: [],
  components: {
    CalendarHours: {
      props: { type: "object", properties: {} },
      acceptsChildren: true,
    },
    CalendarHourDay: {
      props: {
        type: "object",
        properties: { date: { type: "string" } },
        required: ["date"],
      },
      acceptsChildren: false,
    },
    CalendarMonth: {
      props: { type: "object", properties: {} },
      acceptsChildren: true,
    },
    CalendarDay: {
      props: {
        type: "object",
        properties: { date: { type: "string" }, inMonth: { type: "boolean" } },
        required: ["date", "inMonth"],
      },
      acceptsChildren: false,
    },
  },
};
export function monthDocument(
  databaseId: string,
  month: number,
  rollingStart?: number,
): UiDocument {
  const first = new Date(month);
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  );
  const count =
    rollingStart !== undefined
      ? 35
      : Math.ceil((first.getUTCDay() + last.getUTCDate()) / 7) * 7;
  const gridStart = rollingStart ?? month - first.getUTCDay() * dayMs;
  return {
    protocol: "trellis_ui_v1",
    documentId: "pear.calendar:" + databaseId,
    revision: 0,
    catalogVersion: monthCatalog.version,
    rootId: "month",
    retiredIds: [],
    nodes: [
      {
        id: "month",
        type: "CalendarMonth",
        parentId: null,
        props: {},
        order: 0,
      },
      ...Array.from({ length: count }, (_, i) => {
        const d = new Date(gridStart + i * dayMs),
          date = d.toISOString().slice(0, 10);
        return {
          id: "day:" + date,
          parentId: "month",
          type: "CalendarDay",
          order: i,
          props: {
            date,
            inMonth:
              rollingStart !== undefined ||
              d.getUTCMonth() === first.getUTCMonth(),
          },
        };
      }),
    ],
  };
}
