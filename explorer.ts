/**
 * Keeps every File Explorer view patched and sorted.
 *
 * This module has no runtime dependency on the `obsidian` package so that the
 * startup / retry / unpatch logic can be unit-tested with fakes.
 *
 * Why the original plugin sometimes failed to apply rules at startup:
 *   - It patched `getSortedFolderItems` only once, from the *first*
 *     `file-explorer` leaf, inside `onLayoutReady()`.
 *   - Since Obsidian 1.7.2 sidebar leaves can still be a `DeferredView` at
 *     that moment (the File Explorer tab is not loaded yet). The view had no
 *     `getSortedFolderItems`, so the patch silently gave up.
 *   - Nothing retried. When the real view was created later it rendered with
 *     Obsidian's unpatched sort and stayed that way until an unrelated vault
 *     event (create / rename / delete) happened to call `triggerSort()`.
 *   - The same happened when the explorer was closed at startup and opened
 *     later, or when a workspace layout was loaded.
 *
 * The fix:
 *   1. Hook the `file-explorer` view factory so the prototype is patched the
 *      moment a view is constructed, before its first render.
 *   2. Re-scan all explorer leaves on `onLayoutReady` and every
 *      `layout-change` (explorer reopened, workspace switched, deferred view
 *      loaded). Each newly seen view gets exactly one `requestSort()`.
 *   3. If explorer leaves exist but are not usable yet, retry a bounded number
 *      of times with back-off instead of relying on one fixed delay.
 */

export interface ExplorerView {
  getSortedFolderItems(folder: unknown): unknown[];
  requestSort(): void;
}

export interface ExplorerLeaf {
  view: unknown;
  /** Present since Obsidian 1.7.2. */
  isDeferred?: boolean;
}

export type ViewFactory = (leaf: unknown) => unknown;

export interface ViewRegistry {
  viewByType?: Record<string, ViewFactory | undefined>;
}

export interface ExplorerHost {
  getLeaves(): ExplorerLeaf[];
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
  warn(message: string): void;
}

/** Re-orders the items Obsidian produced for `folder`, or returns them as-is. */
export type ItemSorter = (folder: unknown, items: unknown[]) => unknown[];

export const EXPLORER_VIEW_TYPE = "file-explorer";
export const MAX_RETRIES = 8;
const RETRY_BASE_MS = 50;
const RETRY_MAX_MS = 2000;

type GetSortedFolderItems = ExplorerView["getSortedFolderItems"];

interface MethodPatch {
  target: Record<string, unknown>;
  original: GetSortedFolderItems;
  replacement: GetSortedFolderItems;
}

export class ExplorerSortManager {
  private enabled = true;
  private readonly patches: MethodPatch[] = [];
  private readonly patchedTargets = new WeakSet<object>();
  private readonly sortedViews = new WeakSet<object>();
  private retryTimer: number | null = null;
  private retryCount = 0;
  private warned = false;
  private factoryUnhook: (() => void) | null = null;

  constructor(
    private readonly host: ExplorerHost,
    private readonly sortItems: ItemSorter
  ) {}

  /**
   * Wraps the registered `file-explorer` view factory so new views are
   * patched before they render. Returns false when the registry is not
   * available (the scan / retry path still works without it).
   */
  hookViewFactory(registry: ViewRegistry | undefined): boolean {
    const table = registry?.viewByType;
    const original = table?.[EXPLORER_VIEW_TYPE];
    if (!table || typeof original !== "function" || this.factoryUnhook) {
      return false;
    }

    const wrapped: ViewFactory = (leaf) => {
      const view = original(leaf);
      if (this.enabled && isExplorerView(view)) {
        this.patchView(view);
        // The first render of this view already uses the patched method.
        this.sortedViews.add(view);
      }
      return view;
    };
    table[EXPLORER_VIEW_TYPE] = wrapped;
    this.factoryUnhook = () => {
      if (table[EXPLORER_VIEW_TYPE] === wrapped) {
        table[EXPLORER_VIEW_TYPE] = original;
      }
    };
    return true;
  }

  /**
   * Patches and sorts every usable explorer view that has not been sorted yet.
   * Safe to call often: views that were already handled are skipped, so this
   * never causes repeated redraws.
   */
  sync(): void {
    if (!this.enabled) return;

    let waiting = false;
    for (const leaf of this.host.getLeaves()) {
      const view = leaf.view;
      if (!isExplorerView(view)) {
        // A deferred leaf is loaded by Obsidian when it becomes visible; the
        // view factory hook / next layout-change handles it then.
        if (leaf.isDeferred !== true) waiting = true;
        continue;
      }
      this.patchView(view);
      if (!this.sortedViews.has(view)) {
        this.sortedViews.add(view);
        view.requestSort();
      }
    }

    if (waiting) this.scheduleRetry();
    else this.resetRetry();
  }

  /** Asks every loaded explorer view to re-sort (after a rule or file change). */
  requestSortAll(): void {
    if (!this.enabled) return;
    this.sync();
    for (const view of this.getViews()) view.requestSort();
  }

  /** Undoes every patch and restores Obsidian's own order. */
  dispose(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.resetRetry();
    this.factoryUnhook?.();
    this.factoryUnhook = null;

    for (const patch of this.patches.splice(0)) {
      // Only restore when nobody wrapped our replacement in the meantime.
      // Otherwise the replacement stays in the chain as a pass-through
      // (`enabled` is now false) so the other plugin keeps working.
      if (patch.target.getSortedFolderItems === patch.replacement) {
        patch.target.getSortedFolderItems = patch.original;
      }
    }

    for (const view of this.getViews()) view.requestSort();
  }

  get pendingRetry(): boolean {
    return this.retryTimer !== null;
  }

  private getViews(): ExplorerView[] {
    const views: ExplorerView[] = [];
    for (const leaf of this.host.getLeaves()) {
      if (isExplorerView(leaf.view)) views.push(leaf.view);
    }
    return views;
  }

  /**
   * Patches the shared prototype only. This covers every explorer instance,
   * including ones created later, and keeps the rule-based order at the
   * innermost layer: plugins that override `getSortedFolderItems` on the
   * instance (e.g. Folder Limit Enhanced, which truncates the list and adds
   * "show more" rows) call through to the prototype and post-process an
   * already sorted list. Wrapping their instance override as well would
   * re-sort their output and move their extra rows.
   */
  private patchView(view: ExplorerView): void {
    const proto: unknown = Object.getPrototypeOf(view);
    if (isPatchable(proto)) this.patchTarget(proto);
  }

  private patchTarget(target: Record<string, unknown>): void {
    if (this.patchedTargets.has(target)) return;
    const original = target.getSortedFolderItems;
    if (typeof original !== "function") return;

    const originalFn = original as GetSortedFolderItems;
    const isEnabled = () => this.enabled;
    const sortItems = this.sortItems;
    const replacement: GetSortedFolderItems = function (
      this: unknown,
      folder: unknown
    ): unknown[] {
      const items = originalFn.call(this, folder);
      if (!isEnabled() || !Array.isArray(items)) return items;
      return sortItems(folder, items);
    };

    target.getSortedFolderItems = replacement;
    this.patchedTargets.add(target);
    this.patches.push({ target, original: originalFn, replacement });
  }

  private scheduleRetry(): void {
    if (this.retryTimer !== null) return;
    if (this.retryCount >= MAX_RETRIES) {
      if (!this.warned) {
        this.warned = true;
        this.host.warn(
          "File Explorer is not ready; sort rules will be applied when it opens."
        );
      }
      return;
    }
    const delay = Math.min(RETRY_BASE_MS * 2 ** this.retryCount, RETRY_MAX_MS);
    this.retryCount++;
    this.retryTimer = this.host.setTimeout(() => {
      this.retryTimer = null;
      this.sync();
    }, delay);
  }

  private resetRetry(): void {
    if (this.retryTimer !== null) this.host.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryCount = 0;
  }
}

export function isExplorerView(value: unknown): value is ExplorerView {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.getSortedFolderItems === "function" &&
    typeof candidate.requestSort === "function"
  );
}

function isPatchable(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    value !== Object.prototype &&
    typeof (value as Record<string, unknown>).getSortedFolderItems === "function"
  );
}
