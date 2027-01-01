import { dateOnlyKey } from "./date-only";
import type { PropertyValue } from "../module_bindings/types";

export type FilterOperator =
  | "contains"
  | "does_not_contain"
  | "is"
  | "is_not"
  | "equals"
  | "not_equals"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "is_empty"
  | "is_not_empty"
  | "checked"
  | "unchecked"
  | "before"
  | "after"
  | "on";

export interface FilterRule {
  id: string;
  propertyId: bigint | null; // null = row title
  operator: FilterOperator;
  value: string;
}

function isPropValueEmpty(pv: { tag: string; value: unknown }): boolean {
  switch (pv.tag) {
    case "Text":
    case "Select":
    case "Url":
      return (pv.value as string).trim() === "";
    case "MultiSelect":
      return (pv.value as string[]).length === 0;
    case "Relation":
      return (pv.value as bigint[]).length === 0;
    case "Date":
      return (pv.value as bigint) === BigInt(0);
    default:
      return false;
  }
}

function matchesTextOp(
  text: string,
  op: FilterOperator,
  value: string,
): boolean {
  const t = text.toLowerCase();
  const v = value.toLowerCase();
  switch (op) {
    case "contains":
      return t.includes(v);
    case "does_not_contain":
      return !t.includes(v);
    case "is":
      return t === v;
    case "is_not":
      return t !== v;
    case "is_empty":
      return text.trim() === "";
    case "is_not_empty":
      return text.trim() !== "";
    default:
      return true;
  }
}

type FilterUser = {
  identity: { toHexString(): string };
  name: string;
  email: string;
};

// Resolve the same identities PersonCell displays once per rule, including
// when checking a new row's default. A missing cell has no assignees.
export function cellPredicate(
  filter: FilterRule,
  type: string,
  users: readonly FilterUser[],
): (cell?: PropertyValue) => boolean {
  if (type !== "Person") return (cell) => matchesCell(filter, cell);

  const { operator, value } = filter;
  const checkEmpty = operator === "is_empty" || operator === "is_not_empty";
  const query = value.trim();
  if (!checkEmpty && !query) return () => true;

  const op = operator === "is" || operator === "is_not" ? "is" : "contains";
  const matchingIds = new Set<string>();
  for (const user of users) {
    if (checkEmpty || matchesTextOp(user.name, op, query) || matchesTextOp(user.email, op, query)) {
      matchingIds.add(user.identity.toHexString());
    }
  }
  const negate = operator === "is_empty" || operator === "is_not" || operator === "does_not_contain";
  return (cell) => {
    const matched = cell?.tag === "Person" && cell.value.some((id) => matchingIds.has(id));
    return negate ? !matched : matched;
  };
}

export function matchesCell(
  filter: FilterRule,
  val?: { tag: string; value: unknown },
): boolean {
  const { operator, value } = filter;
  if (operator === "is_empty") return !val || isPropValueEmpty(val);
  if (operator === "is_not_empty") return !!val && !isPropValueEmpty(val);
  if (!val) return false;
  switch (val.tag) {
    case "Text":
    case "Url":
      return matchesTextOp(val.value as string, operator, value);
    case "Number": {
      const n = parseFloat(value);
      if (isNaN(n)) return true;
      const v2 = val.value as number;
      if (operator === "equals") return v2 === n;
      if (operator === "not_equals") return v2 !== n;
      if (operator === "gt") return v2 > n;
      if (operator === "gte") return v2 >= n;
      if (operator === "lt") return v2 < n;
      if (operator === "lte") return v2 <= n;
      return true;
    }
    case "Select":
      if (operator === "is") return (val.value as string) === value;
      if (operator === "is_not") return (val.value as string) !== value;
      return true;
    case "MultiSelect":
      if (operator === "contains")
        return (val.value as string[]).includes(value);
      if (operator === "does_not_contain")
        return !(val.value as string[]).includes(value);
      return true;
    case "Checkbox":
      if (operator === "checked") return val.value === true;
      if (operator === "unchecked") return val.value === false;
      return true;
    case "Date": {
      const inputTs = new Date(value).getTime();
      if (isNaN(inputTs)) return true;
      const rowTs = Number(val.value as bigint);
      if (operator === "before") return rowTs < inputTs;
      if (operator === "after") return rowTs > inputTs;
      if (operator === "on") return dateOnlyKey(rowTs) === dateOnlyKey(inputTs);
      return true;
    }
    case "Relation": {
      const linked = val.value as bigint[];
      if (operator === "contains")
        return linked.some((id) => String(id) === value);
      if (operator === "does_not_contain")
        return !linked.some((id) => String(id) === value);
      return true;
    }
    default:
      return true;
  }
}

// The grid also uses matchesCell to show existing rows. Only return a seed if it
// passes every predicate for this column together.
export function inputCell(
  type: string,
  text: string,
): PropertyValue | undefined {
  switch (type) {
    case "Text":
    case "Url":
    case "Select":
      return { tag: type, value: text };
    case "Number":
      return text.trim() && Number.isFinite(Number(text))
        ? { tag: type, value: Number(text) }
        : undefined;
    case "Date": {
      const ms = Date.parse(text);
      return Number.isFinite(ms) && ms >= 0
        ? { tag: type, value: BigInt(ms) }
        : undefined;
    }
    case "MultiSelect":
      return { tag: type, value: [text] };
    case "Relation":
      return /^\d+$/.test(text)
        ? { tag: type, value: [BigInt(text)] }
        : undefined;
    default:
      return undefined;
  }
}

export function initialFilteredValue(
  type: string,
  filters: FilterRule[],
  fallback: PropertyValue | undefined,
  options: string[],
  users: readonly FilterUser[] = [],
): { value?: PropertyValue; needsInput?: boolean; conflict?: boolean } {
  const predicates = filters.map((f) => cellPredicate(f, type, users));
  const accepts = (v?: PropertyValue) => predicates.every((matches) => matches(v));
  if (accepts(fallback)) return { value: fallback };
  // A name fragment is not an identity. Never assign someone by guessing.
  if (type === "Person") return accepts() ? {} : { needsInput: true };
  if (filters.some((f) => f.operator === "is_empty"))
    return accepts() ? {} : { conflict: true };

  const exact = filters.find((f) =>
    ["is", "equals", "on", "checked", "unchecked"].includes(f.operator),
  );
  if (exact) {
    const v =
      type === "Checkbox"
        ? { tag: "Checkbox" as const, value: exact.operator === "checked" }
        : inputCell(type, exact.value);
    return v && accepts(v) ? { value: v } : { conflict: true };
  }

  const contains = filters
    .filter((f) => f.operator === "contains")
    .map((f) => f.value);
  const candidates: (PropertyValue | undefined)[] = [];
  if (type === "MultiSelect" || type === "Relation") {
    const existing = fallback?.tag === type ? fallback.value.map(String) : [];
    const excluded = new Set(
      filters
        .filter((f) => f.operator === "does_not_contain")
        .map((f) => f.value),
    );
    if (contains.some((value) => excluded.has(value)))
      return { conflict: true };
    const members = [
      ...new Set([...existing.filter((x) => !excluded.has(x)), ...contains]),
    ];
    if (type === "MultiSelect") candidates.push({ tag: type, value: members });
    else if (members.every((x) => /^\d+$/.test(x)))
      candidates.push({ tag: type, value: members.map(BigInt) });
  } else if (type === "Text" || type === "Url") {
    candidates.push(inputCell(type, contains.join(" ")));
  } else if (type === "Select") {
    const allowed = options
      .map((option) => inputCell(type, option))
      .filter(accepts);
    if (allowed.length === 1) candidates.push(allowed[0]);
  } else if (type === "Number" || type === "Date") {
    // Prefer an actual bound. When both boundaries are exclusive, try the midpoint too.
    const bounds = filters
      .filter((f) =>
        ["gt", "gte", "lt", "lte", "before", "after"].includes(f.operator),
      )
      .map((f) => ({
        op: f.operator,
        n: type === "Date" ? Date.parse(f.value) : Number(f.value),
      }))
      .filter((b) => Number.isFinite(b.n));
    const lower = Math.max(
      ...bounds
        .filter((b) => ["gt", "gte", "after"].includes(b.op))
        .map((b) => b.n),
    );
    const upper = Math.min(
      ...bounds
        .filter((b) => ["lt", "lte", "before"].includes(b.op))
        .map((b) => b.n),
    );
    if (
      lower > upper ||
      (lower === upper &&
        !bounds.every(
          (b) =>
            !["gt", "lt", "before", "after"].includes(b.op) || b.n !== lower,
        ))
    )
      return { conflict: true };
    const step = type === "Date" ? 86400000 : 1;
    for (const n of [
      lower,
      upper,
      lower + step,
      upper - step,
      lower / 2 + upper / 2,
    ]) {
      if (!Number.isFinite(n)) continue;
      if (type === "Number") candidates.push({ tag: type, value: n });
      else if (n >= 0 && n <= 8640000000000000)
        candidates.push({ tag: type, value: BigInt(Math.floor(n)) });
    }
  }
  const value = candidates.find((v) => v && accepts(v));
  return value ? { value } : { needsInput: true };
}
