import {
  App,
  debounce,
  getLanguage,
  Menu,
  normalizePath as normalizeVaultPath,
  Notice,
  Plugin,
  PluginSettingTab,
  SettingDefinition,
  SettingDefinitionItem,
  TAbstractFile,
  TFile,
  TFolder,
} from "obsidian";
import {
  ExplorerSortManager,
  EXPLORER_VIEW_TYPE,
  type ViewRegistry,
} from "./explorer";
import { getText, type UiText } from "./i18n";
import {
  hasRuleOnPath,
  normalizePath,
  removeRulePaths,
  remapRulePaths,
  sanitizeSettings,
  type PluginSettings,
  type SortMode,
  type SortRule,
} from "./rules";
import {
  compareItems as compareSortableItems,
  getNodeStats,
  type SortableItem,
} from "./sorting";

/* ═══════════════════════════════════════════════════════════════════════
   Types / constants
   ═══════════════════════════════════════════════════════════════════════ */

interface FileTreeItem {
  file: TAbstractFile;
}

interface InternalApp {
  viewRegistry?: ViewRegistry;
  plugins?: { enabledPlugins?: Set<string> };
}

/** Plugin id of the original plugin this fork migrates settings from. */
const LEGACY_PLUGIN_ID = "workbench-explorer-sort";
/** Coalesces bursts of file events / rule changes into one re-sort. */
const SORT_DEBOUNCE_MS = 100;

/* ═══════════════════════════════════════════════════════════════════════
   Plugin
   ═══════════════════════════════════════════════════════════════════════ */

export default class WorkbenchExplorerSortPlugin extends Plugin {
  settings: PluginSettings = { rules: {} };
  private settingsMutation: Promise<void> = Promise.resolve();
  private layoutReady = false;
  private explorer: ExplorerSortManager | null = null;
  private readonly queueSort = debounce(
    () => this.explorer?.requestSortAll(),
    SORT_DEBOUNCE_MS,
    true
  );

  /* ── Lifecycle ─────────────────────────────────────────────────────── */

  async onload(): Promise<void> {
    // Settings must be loaded before the explorer is patched, otherwise the
    // first render would run without rules.
    await this.loadSettings();
    this.addSettingTab(new SortSettingTab(this.app, this));

    this.explorer = new ExplorerSortManager(
      {
        getLeaves: () => this.app.workspace.getLeavesOfType(EXPLORER_VIEW_TYPE),
        setTimeout: (callback, ms) => window.setTimeout(callback, ms),
        clearTimeout: (id) => window.clearTimeout(id),
        warn: (message) => console.warn(`[${this.manifest.id}] ${message}`),
      },
      (folder, items) => this.sortFolderItems(folder, items)
    );
    // Patch explorer views at construction time, before their first render.
    this.explorer.hookViewFactory((this.app as unknown as InternalApp).viewRegistry);

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) =>
        this.addSortMenu(menu, file)
      )
    );
    this.registerEvent(
      this.app.workspace.on("files-menu", (menu, files) => {
        if (files.length > 0) this.addSortMenu(menu, files[0]);
      })
    );
    this.registerVaultEvents();

    this.app.workspace.onLayoutReady(() => {
      this.layoutReady = true;
      this.explorer?.sync();
      // Explorer opened/closed, workspace layout loaded, deferred view loaded.
      this.registerEvent(
        this.app.workspace.on("layout-change", () => this.explorer?.sync())
      );
      this.warnIfLegacyPluginEnabled();
    });
  }

  onunload(): void {
    this.queueSort.cancel();
    this.explorer?.dispose();
    this.explorer = null;
  }

  /* ── Settings ──────────────────────────────────────────────────────── */

  async loadSettings(): Promise<void> {
    const stored: unknown = await this.loadData();
    this.settings = sanitizeSettings(stored);
    if (stored === null || stored === undefined) {
      await this.migrateLegacySettings();
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /**
   * First run only: imports rules from the original plugin's data.json so
   * users can switch to this fork without reconfiguring their folders.
   */
  private async migrateLegacySettings(): Promise<void> {
    const path = normalizeVaultPath(
      `${this.app.vault.configDir}/plugins/${LEGACY_PLUGIN_ID}/data.json`
    );
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(path))) return;
      const legacy = sanitizeSettings(JSON.parse(await adapter.read(path)));
      const count = Object.keys(legacy.rules).length;
      if (count === 0) return;
      this.settings = legacy;
      await this.saveSettings();
      new Notice(text().migratedRules(count));
    } catch (error) {
      console.warn(`[${this.manifest.id}] Could not import legacy settings`, error);
    }
  }

  private warnIfLegacyPluginEnabled(): void {
    const enabled = (this.app as unknown as InternalApp).plugins?.enabledPlugins;
    if (enabled?.has(LEGACY_PLUGIN_ID)) new Notice(text().legacyPluginEnabled, 10000);
  }

  private updateRules(
    update: (rules: Record<string, SortRule>) => Record<string, SortRule>
  ): Promise<void> {
    const operation = this.settingsMutation.then(async () => {
      const rules = update(this.settings.rules);
      if (rules === this.settings.rules) return;
      this.settings = { rules };
      await this.saveSettings();
    });
    this.settingsMutation = operation.catch(() => {
      new Notice(text().saveFailed);
    });
    return operation;
  }

  /* ── Vault events ──────────────────────────────────────────────────── */

  private registerVaultEvents(): void {
    // Vault events fired while Obsidian is still indexing files at startup are
    // ignored: the explorer is sorted once in onLayoutReady instead.
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (this.layoutReady) this.sortIfAffected(file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        // Content changes only matter for modified-time rules.
        if (this.layoutReady) {
          this.sortIfAffected(file.path, (rule) => rule.mode.startsWith("mtime"));
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", async (file) => {
        if (file instanceof TFolder) {
          await this.updateRules((rules) => removeRulePaths(rules, file.path));
        }
        if (this.layoutReady) this.sortIfAffected(file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", async (file, oldPath) => {
        if (file instanceof TFolder) {
          await this.updateRules((rules) => remapRulePaths(rules, oldPath, file.path));
        }
        if (this.layoutReady) {
          this.sortIfAffected(file.path);
          this.sortIfAffected(oldPath);
        }
      })
    );
  }

  /** Queues a re-sort when `path` lies in a folder that has a matching rule. */
  private sortIfAffected(
    path: string,
    predicate?: (rule: SortRule) => boolean
  ): void {
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (hasRuleOnPath(this.settings.rules, parent, predicate)) this.queueSort();
  }

  /* ── Rule management ───────────────────────────────────────────────── */

  async setRule(folderPath: string, rule: SortRule): Promise<void> {
    await this.updateRules((rules) => ({
      ...rules,
      [normalizePath(folderPath)]: rule,
    }));
    this.queueSort();
  }

  async clearRule(folderPath: string): Promise<void> {
    await this.updateRules((rules) => {
      const key = normalizePath(folderPath);
      if (!(key in rules)) return rules;
      const next = { ...rules };
      delete next[key];
      return next;
    });
    this.queueSort();
  }

  /* ── Sorting ───────────────────────────────────────────────────────── */

  private sortFolderItems(folder: unknown, items: unknown[]): unknown[] {
    if (!(folder instanceof TFolder)) return items;
    const rule = this.settings.rules[normalizePath(folder.path)];
    if (!rule) return items;
    return sortChildRows(folder, items, rule);
  }

  /* ── Right-click menu ──────────────────────────────────────────────── */

  private addSortMenu(menu: Menu, file: TAbstractFile) {
    const folderPath =
      file instanceof TFolder
        ? normalizePath(file.path)
        : normalizePath(file.parent?.path ?? "");
    const current = this.settings.rules[folderPath];

    menu.addItem((item) => {
      item.setTitle(text().sortRules).setIcon("arrow-up-down");
      const submenu = extractSubmenu(item);
      if (!submenu) {
        item.onClick((evt) => {
          const popup = new Menu();
          this.populateSortMenu(popup, folderPath, current);
          if (evt instanceof MouseEvent) popup.showAtMouseEvent(evt);
          else popup.showAtPosition({ x: 0, y: 0 });
        });
        return;
      }
      this.populateSortMenu(submenu, folderPath, current);
    });
  }

  private populateSortMenu(
    menu: Menu,
    folderPath: string,
    current: SortRule | undefined
  ) {
    const labels = text();
    this.addModeGroup(menu, folderPath, current, labels.name, [
      ["name-asc", labels.ascName],
      ["name-desc", labels.descName],
    ]);
    this.addModeGroup(menu, folderPath, current, labels.createdTime, [
      ["ctime-desc", labels.newestFirst],
      ["ctime-asc", labels.oldestFirst],
    ]);
    this.addModeGroup(menu, folderPath, current, labels.modifiedTime, [
      ["mtime-desc", labels.newestFirst],
      ["mtime-asc", labels.oldestFirst],
    ]);
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(labels.clearRule)
        .setIcon("trash")
        .setDisabled(!current)
        .onClick(async () => {
          await this.clearRule(folderPath);
          new Notice(labels.clearedRule(displayFolder(folderPath)));
        })
    );
  }

  private addModeGroup(
    menu: Menu,
    folderPath: string,
    current: SortRule | undefined,
    title: string,
    modes: Array<[SortMode, string]>
  ) {
    menu.addItem((item) => {
      item.setTitle(title);
      const sub = extractSubmenu(item);
      if (!sub) {
        item.setDisabled(true);
        return;
      }
      for (const [mode, label] of modes) {
        this.addModeItem(sub, folderPath, current, mode, label);
      }
    });
  }

  private addModeItem(
    menu: Menu,
    folderPath: string,
    current: SortRule | undefined,
    mode: SortMode,
    label: string
  ) {
    menu.addItem((item) =>
      item
        .setTitle(label)
        .setChecked(current?.mode === mode)
        .onClick(async () => {
          await this.setRule(folderPath, { mode });
          new Notice(text().setRule(displayFolder(folderPath), text().modes[mode]));
        })
    );
  }
}

/* ═══════════════════════════════════════════════════════════════════════
   Standalone helpers
   ═══════════════════════════════════════════════════════════════════════ */

/** UI text in Obsidian's display language (Japanese, otherwise English). */
function text(): UiText {
  return getText(getLanguage());
}

function displayFolder(path: string): string {
  return path || text().vaultRoot;
}

function extractSubmenu(item: unknown): Menu | null {
  const c = item as { setSubmenu?: () => Menu };
  return typeof c.setSubmenu === "function" ? c.setSubmenu() : null;
}

/**
 * Sorts the rows that represent direct children of `folder`. Any other row
 * (e.g. a "show more" row added by another plugin) keeps its position, so the
 * plugin never reorders content it does not own.
 */
function sortChildRows(
  folder: TFolder,
  items: unknown[],
  rule: SortRule
): unknown[] {
  const slots: number[] = [];
  const rows: FileTreeItem[] = [];
  items.forEach((item, index) => {
    if (isChildRow(item, folder)) {
      slots.push(index);
      rows.push(item);
    }
  });
  if (rows.length < 2) return items;

  const sorted = rows
    .map((item, idx) => ({ item, s: toSortable(item.file, idx) }))
    .sort((a, b) => compareSortableItems(a.s, b.s, rule.mode))
    .map(({ item }) => item);
  const result = items.slice();
  slots.forEach((slot, i) => (result[slot] = sorted[i]));
  return result;
}

function isChildRow(value: unknown, folder: TFolder): value is FileTreeItem {
  if (typeof value !== "object" || value === null) return false;
  const file = (value as { file?: unknown }).file;
  return file instanceof TAbstractFile && file.parent === folder;
}

function toSortable(file: TAbstractFile, idx: number): SortableItem {
  const stats =
    file instanceof TFile || file instanceof TFolder
      ? getNodeStats(file)
      : { ctime: 0, mtime: 0 };
  return {
    name: file.name,
    ctime: stats.ctime,
    mtime: stats.mtime,
    originalIndex: idx,
  };
}

/* ═══════════════════════════════════════════════════════════════════════
   Settings tab
   ═══════════════════════════════════════════════════════════════════════ */

class SortSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: WorkbenchExplorerSortPlugin
  ) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const labels = text();
    const rules = Object.entries(this.plugin.settings.rules).sort(([a], [b]) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
    );

    const items: SettingDefinition[] =
      rules.length === 0
        ? [{ name: labels.noRules, desc: labels.noRulesDesc }]
        : rules.map(([folder, rule]) => ({
            name: displayFolder(folder),
            desc: labels.modes[rule.mode],
            render: (setting) => {
              setting.addExtraButton((button) =>
                button
                  .setIcon("trash-2")
                  .setTooltip(labels.removeRule)
                  .onClick(async () => {
                    await this.plugin.clearRule(folder);
                    this.update();
                  })
              );
            },
          }));

    return [
      { name: labels.settingsHelp, desc: labels.settingsDesc },
      { type: "group", heading: labels.configuredRules, items },
    ];
  }
}
