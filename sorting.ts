import type { SortMode } from "./rules";

export interface SortableItem {
  name: string;
  ctime: number;
  mtime: number;
  originalIndex: number;
}

export function compareItems(
  a: SortableItem,
  b: SortableItem,
  mode: SortMode
): number {
  switch (mode) {
    case "name-asc":
      return compareName(a, b);
    case "name-desc":
      return compareName(b, a);
    case "ctime-desc":
      return compareNumber(b.ctime, a.ctime) || compareName(a, b);
    case "ctime-asc":
      return compareNumber(a.ctime, b.ctime) || compareName(a, b);
    case "mtime-desc":
      return compareNumber(b.mtime, a.mtime) || compareName(a, b);
    case "mtime-asc":
      return compareNumber(a.mtime, b.mtime) || compareName(a, b);
    default:
      return a.originalIndex - b.originalIndex;
  }
}

// One shared collator: same order as `localeCompare(..., { numeric, base })`
// but without creating a collator per comparison (matters for large folders).
const NAME_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function compareName(a: SortableItem, b: SortableItem): number {
  return NAME_COLLATOR.compare(a.name, b.name);
}

function compareNumber(a: number, b: number): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

export interface StatNode {
  stat?: { ctime: number; mtime: number } | null;
  children?: readonly object[] | null;
}

/**
 * Created/modified time of a file, or of a folder derived from its contents:
 * the oldest created time and the newest modified time of all descendant
 * files. Iterative (no recursion / argument spreading), so very large or deep
 * folders cannot overflow the stack.
 */
export function getNodeStats(node: StatNode): { ctime: number; mtime: number } {
  if (!node.children) {
    return { ctime: node.stat?.ctime ?? 0, mtime: node.stat?.mtime ?? 0 };
  }

  let ctime = Infinity;
  let mtime = 0;
  const stack = [...node.children] as StatNode[];
  while (stack.length > 0) {
    const current = stack.pop() as StatNode;
    if (current.children) {
      for (const child of current.children) stack.push(child);
      continue;
    }
    const stat = current.stat;
    if (!stat) continue;
    if (stat.ctime && stat.ctime < ctime) ctime = stat.ctime;
    if (stat.mtime > mtime) mtime = stat.mtime;
  }
  return { ctime: ctime === Infinity ? 0 : ctime, mtime };
}
