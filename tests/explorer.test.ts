/* eslint-disable @typescript-eslint/unbound-method -- these tests intentionally compare and re-bind patched prototype methods */
import { strict as assert } from "node:assert";
import { test } from "node:test";

import {
  ExplorerSortManager,
  MAX_RETRIES,
  type ExplorerHost,
  type ExplorerLeaf,
  type ViewFactory,
} from "../explorer.ts";

/* ── Fakes ──────────────────────────────────────────────────────────── */

class FakeExplorerView {
  sortCount = 0;
  getSortedFolderItems(folder: unknown): unknown[] {
    return [...(folder as string[])];
  }
  requestSort(): void {
    this.sortCount++;
  }
}

/** Each test gets its own class so prototype patches do not leak. */
function makeViewClass() {
  return class extends FakeExplorerView {};
}

class FakeHost implements ExplorerHost {
  leaves: ExplorerLeaf[] = [];
  timers = new Map<number, { callback: () => void; ms: number }>();
  warnings: string[] = [];
  private nextId = 1;

  getLeaves(): ExplorerLeaf[] {
    return this.leaves;
  }
  setTimeout(callback: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, { callback, ms });
    return id;
  }
  clearTimeout(id: number): void {
    this.timers.delete(id);
  }
  warn(message: string): void {
    this.warnings.push(message);
  }
  runTimers(): number[] {
    const delays: number[] = [];
    const pending = [...this.timers.entries()];
    this.timers.clear();
    for (const [, { callback, ms }] of pending) {
      delays.push(ms);
      callback();
    }
    return delays;
  }
}

const reverse = (_folder: unknown, items: unknown[]) => [...items].reverse();

/* ── Tests ──────────────────────────────────────────────────────────── */

void test("sync patches the explorer and sorts each view exactly once", () => {
  const View = makeViewClass();
  const host = new FakeHost();
  const view = new View();
  host.leaves = [{ view }];
  const manager = new ExplorerSortManager(host, reverse);

  manager.sync();
  manager.sync(); // repeated layout-change events
  manager.sync();

  assert.deepEqual(view.getSortedFolderItems(["a", "b", "c"]), ["c", "b", "a"]);
  assert.equal(view.sortCount, 1, "no excessive redraws");
  assert.equal(manager.pendingRetry, false);
});

void test("multiple explorers are all patched and sorted", () => {
  const View = makeViewClass();
  const host = new FakeHost();
  const first = new View();
  const second = new View();
  host.leaves = [{ view: first }, { view: second }];
  const manager = new ExplorerSortManager(host, reverse);

  manager.sync();
  assert.equal(first.sortCount, 1);
  assert.equal(second.sortCount, 1);
  assert.deepEqual(second.getSortedFolderItems(["a", "b"]), ["b", "a"]);

  manager.requestSortAll();
  assert.equal(first.sortCount, 2);
  assert.equal(second.sortCount, 2);
});

void test("deferred explorer at startup is handled when its view is created", () => {
  const View = makeViewClass();
  const host = new FakeHost();
  const registry: { viewByType: Record<string, ViewFactory> } = {
    viewByType: { "file-explorer": () => new View() },
  };
  const manager = new ExplorerSortManager(host, reverse);
  assert.equal(manager.hookViewFactory(registry), true);

  // onLayoutReady: the sidebar tab is still a DeferredView.
  host.leaves = [{ view: {}, isDeferred: true }];
  manager.sync();
  assert.equal(manager.pendingRetry, false, "no polling for deferred leaves");

  // The user reveals the tab: Obsidian constructs the real view.
  const view = registry.viewByType["file-explorer"]({}) as FakeExplorerView;
  // Its very first render already uses the rules.
  assert.deepEqual(view.getSortedFolderItems(["a", "b"]), ["b", "a"]);

  host.leaves = [{ view }];
  manager.sync(); // layout-change
  assert.equal(view.sortCount, 0, "first render was already sorted");
});

void test("explorer that is not ready is retried a limited number of times", () => {
  const View = makeViewClass();
  const host = new FakeHost();
  host.leaves = [{ view: {} }]; // loaded leaf whose view is not usable yet
  const manager = new ExplorerSortManager(host, reverse);

  manager.sync();
  const delays: number[] = [];
  for (let i = 0; i < MAX_RETRIES + 5; i++) delays.push(...host.runTimers());

  assert.equal(delays.length, MAX_RETRIES, "retries are bounded");
  assert.ok(delays.every((d, i) => i === 0 || d >= delays[i - 1]), "back-off");
  assert.equal(host.warnings.length, 1);

  // It still recovers on the next layout-change.
  const view = new View();
  host.leaves = [{ view }];
  manager.sync();
  assert.equal(view.sortCount, 1);
});

void test("retry succeeds once the explorer becomes ready", () => {
  const View = makeViewClass();
  const host = new FakeHost();
  const leaf: ExplorerLeaf = { view: {} };
  host.leaves = [leaf];
  const manager = new ExplorerSortManager(host, reverse);

  manager.sync();
  host.runTimers();
  const view = new View();
  leaf.view = view;
  host.runTimers();

  assert.equal(view.sortCount, 1);
  assert.equal(manager.pendingRetry, false);
  assert.equal(host.warnings.length, 0);
});

void test("closing and reopening the explorer sorts the new view", () => {
  const View = makeViewClass();
  const host = new FakeHost();
  const manager = new ExplorerSortManager(host, reverse);

  host.leaves = [{ view: new View() }];
  manager.sync();
  host.leaves = []; // closed
  manager.sync();
  assert.equal(manager.pendingRetry, false);

  const reopened = new View();
  host.leaves = [{ view: reopened }]; // reopened / workspace switched
  manager.sync();
  assert.equal(reopened.sortCount, 1);
  assert.deepEqual(reopened.getSortedFolderItems(["a", "b"]), ["b", "a"]);
});

void test("dispose restores the original method, factory, and order", () => {
  const View = makeViewClass();
  const originalMethod = View.prototype.getSortedFolderItems;
  const factory: ViewFactory = () => new View();
  const registry = { viewByType: { "file-explorer": factory } };
  const host = new FakeHost();
  const view = new View();
  host.leaves = [{ view: {} }];
  const manager = new ExplorerSortManager(host, reverse);
  manager.hookViewFactory(registry);
  manager.sync();
  host.leaves = [{ view }];
  manager.sync();

  manager.dispose();

  assert.equal(View.prototype.getSortedFolderItems, originalMethod);
  assert.equal(registry.viewByType["file-explorer"], factory);
  assert.equal(host.timers.size, 0, "no timers left");
  assert.equal(view.sortCount, 2, "re-sorted to Obsidian's order");
  assert.deepEqual(view.getSortedFolderItems(["a", "b"]), ["a", "b"]);

  manager.sync();
  manager.requestSortAll();
  assert.equal(view.sortCount, 2, "inactive after dispose");
});

void test("dispose keeps another plugin's wrapper working", () => {
  const View = makeViewClass();
  const host = new FakeHost();
  const view = new View();
  host.leaves = [{ view }];
  const manager = new ExplorerSortManager(host, reverse);
  manager.sync();

  // Another plugin wraps our replacement afterwards.
  const ours = View.prototype.getSortedFolderItems;
  const theirs = function (this: FakeExplorerView, folder: unknown) {
    return [...ours.call(this, folder), "extra"];
  };
  View.prototype.getSortedFolderItems = theirs;

  manager.dispose();
  assert.equal(View.prototype.getSortedFolderItems, theirs, "not overwritten");
  assert.deepEqual(view.getSortedFolderItems(["a", "b"]), ["a", "b", "extra"]);
});

void test("instance overrides from other plugins post-process the sorted list", () => {
  // Mirrors Folder Limit Enhanced: an own-property override that reads the
  // prototype method at call time, truncates, and adds top/bottom rows.
  const View = makeViewClass();
  const host = new FakeHost();
  const view = new View();
  const proto = View.prototype;
  view.getSortedFolderItems = function (folder: unknown) {
    const sorted = proto.getSortedFolderItems.call(this, folder);
    return ["▼ more", ...sorted.slice(0, 2), "▲ more"];
  };
  host.leaves = [{ view }];
  const manager = new ExplorerSortManager(host, reverse);
  manager.sync();

  assert.deepEqual(
    view.getSortedFolderItems(["a", "b", "c"]),
    ["▼ more", "c", "b", "▲ more"],
    "sorted once, before truncation; extra rows stay at top and bottom"
  );
  assert.ok(Object.prototype.hasOwnProperty.call(view, "getSortedFolderItems"));

  manager.dispose();
  assert.deepEqual(view.getSortedFolderItems(["a", "b", "c"]), ["▼ more", "a", "b", "▲ more"]);
});

/* eslint-enable @typescript-eslint/unbound-method -- end of file */
