import { strict as assert } from "node:assert";
import { test } from "node:test";

import { compareItems, type SortableItem } from "../sorting.ts";

const items: SortableItem[] = [
  { name: "Note 10", ctime: 100, mtime: 300, originalIndex: 0 },
  { name: "note 2", ctime: 300, mtime: 100, originalIndex: 1 },
  { name: "Archive", ctime: 200, mtime: 200, originalIndex: 2 },
];

void test("name sorting is numeric and case-insensitive", () => {
  const names = [...items]
    .sort((a, b) => compareItems(a, b, "name-asc"))
    .map(({ name }) => name);
  assert.deepEqual(names, ["Archive", "note 2", "Note 10"]);
});

void test("time sorting honors direction", () => {
  const newestCreated = [...items]
    .sort((a, b) => compareItems(a, b, "ctime-desc"))
    .map(({ name }) => name);
  const oldestModified = [...items]
    .sort((a, b) => compareItems(a, b, "mtime-asc"))
    .map(({ name }) => name);

  assert.deepEqual(newestCreated, ["note 2", "Archive", "Note 10"]);
  assert.deepEqual(oldestModified, ["note 2", "Archive", "Note 10"]);
});

void test("time ties fall back to name order", () => {
  const tied = [
    { name: "Beta", ctime: 100, mtime: 100, originalIndex: 0 },
    { name: "Alpha", ctime: 100, mtime: 100, originalIndex: 1 },
  ];
  assert.deepEqual(
    tied.sort((a, b) => compareItems(a, b, "mtime-desc")).map(({ name }) => name),
    ["Alpha", "Beta"]
  );
});

void test("folder stats use the oldest created and newest modified descendant", async () => {
  const { getNodeStats } = await import("../sorting.ts");
  const folder = {
    children: [
      { stat: { ctime: 50, mtime: 60 } },
      { children: [{ stat: { ctime: 10, mtime: 900 } }, { children: [] }] },
    ],
  };
  assert.deepEqual(getNodeStats(folder), { ctime: 10, mtime: 900 });
  assert.deepEqual(getNodeStats({ children: [] }), { ctime: 0, mtime: 0 });
  assert.deepEqual(getNodeStats({ children: [{ children: [] }] }), { ctime: 0, mtime: 0 });
  assert.deepEqual(getNodeStats({ stat: { ctime: 1, mtime: 2 } }), { ctime: 1, mtime: 2 });
});

void test("large folders sort quickly without stack overflow", async () => {
  const { getNodeStats } = await import("../sorting.ts");
  const count = 200_000;
  const files = Array.from({ length: count }, (_, i) => ({
    stat: { ctime: (i * 7919) % count, mtime: i },
  }));
  // Deeply nested chain of folders.
  let deep: { children: object[] } = { children: [files[0]] };
  for (let i = 0; i < 10_000; i++) deep = { children: [deep] };

  const start = performance.now();
  assert.deepEqual(getNodeStats({ children: files }), { ctime: 1, mtime: count - 1 });
  assert.equal(getNodeStats(deep).mtime, 0);
  const sortable: SortableItem[] = files.map((f, i) => ({
    name: `Note ${i}`,
    ctime: f.stat.ctime,
    mtime: f.stat.mtime,
    originalIndex: i,
  }));
  sortable.sort((a, b) => compareItems(a, b, "ctime-desc"));
  sortable.sort((a, b) => compareItems(a, b, "name-asc"));
  assert.ok(performance.now() - start < 10_000);
});
