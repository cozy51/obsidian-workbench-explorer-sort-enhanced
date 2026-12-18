/*
 * Smoke test: loads the built main.js against a minimal fake `obsidian`
 * runtime and walks through a cold start. This checks the wiring in main.ts
 * (settings load / migration, view factory hook, onLayoutReady, layout-change,
 * vault events, unload). It is NOT a substitute for testing in real Obsidian.
 *
 * Run after `npm run build`: node tests/smoke.cjs
 */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

/* ── Fake obsidian module ──────────────────────────────────────────── */

let language = "ja";
const notices = [];

class TAbstractFile {
  constructor(p, parent = null) {
    this.path = p;
    this.name = p.split("/").pop() || "";
    this.parent = parent;
  }
}
class TFile extends TAbstractFile {
  constructor(p, parent, ctime, mtime) {
    super(p, parent);
    this.stat = { ctime, mtime, size: 0 };
  }
}
class TFolder extends TAbstractFile {
  constructor(p, parent) {
    super(p, parent);
    this.children = [];
  }
}

class Events {
  constructor() {
    this.handlers = new Map();
  }
  on(name, cb) {
    const list = this.handlers.get(name) ?? [];
    list.push(cb);
    this.handlers.set(name, list);
    return { emitter: this, name, cb };
  }
  offref(ref) {
    const list = this.handlers.get(ref.name) ?? [];
    this.handlers.set(ref.name, list.filter((cb) => cb !== ref.cb));
  }
  async trigger(name, ...args) {
    for (const cb of this.handlers.get(name) ?? []) await cb(...args);
  }
}

class Plugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
    this.refs = [];
  }
  async loadData() {
    return this.app.__data;
  }
  async saveData(data) {
    this.app.__data = JSON.parse(JSON.stringify(data));
  }
  registerEvent(ref) {
    this.refs.push(ref);
  }
  addSettingTab() {}
  unload() {
    for (const ref of this.refs) ref.emitter.offref(ref);
    this.onunload();
  }
}

function debounce(cb, timeout) {
  let timer = null;
  const fn = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      cb(...args);
    }, timeout);
    return fn;
  };
  fn.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    return fn;
  };
  fn.run = () => cb();
  return fn;
}

const fakeObsidian = {
  Plugin,
  PluginSettingTab: class {},
  Menu: class {},
  Notice: class {
    constructor(message) {
      notices.push(message);
    }
  },
  TAbstractFile,
  TFile,
  TFolder,
  debounce,
  getLanguage: () => language,
  normalizePath: (p) => p.replace(/\/+/g, "/"),
};

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "obsidian") return fakeObsidian;
  return originalLoad.call(this, request, ...rest);
};
global.window = global;
global.MouseEvent = class {};

/* ── Fake app ──────────────────────────────────────────────────────── */

class ExplorerView {
  constructor() {
    this.sortCount = 0;
  }
  getSortedFolderItems(folder) {
    const rows = folder.children.map((file) => ({ file }));
    // Simulates a row that is not a direct child (e.g. added by another plugin).
    if (folder.__extra) rows.splice(1, 0, { file: folder, marker: "foreign" });
    return rows;
  }
  requestSort() {
    this.sortCount++;
  }
}

const root = new TFolder("", null);
const journal = new TFolder("Journal", root);
journal.children = [
  new TFile("Journal/a.md", journal, 100, 100),
  new TFile("Journal/b.md", journal, 300, 300),
  new TFile("Journal/c.md", journal, 200, 200),
];
root.children = [journal];

const workspace = new Events();
const vault = new Events();
let layoutReadyCallbacks = [];
let leaves = [];
const legacyData = JSON.stringify({ rules: { Journal: { mode: "mtime-desc" } } });

const app = {
  __data: null,
  workspace: Object.assign(workspace, {
    getLeavesOfType: (type) => (type === "file-explorer" ? leaves : []),
    onLayoutReady: (cb) => layoutReadyCallbacks.push(cb),
  }),
  vault: Object.assign(vault, {
    configDir: ".obsidian",
    adapter: {
      exists: async (p) => p === ".obsidian/plugins/workbench-explorer-sort/data.json",
      read: async () => legacyData,
    },
  }),
  viewRegistry: { viewByType: { "file-explorer": () => new ExplorerView() } },
  plugins: { enabledPlugins: new Set() },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const names = (view) =>
  view.getSortedFolderItems(journal).map((item) => item.file.name);

/* ── Scenario ──────────────────────────────────────────────────────── */

(async () => {
  const PluginClass = require(path.resolve(__dirname, "..", "main.js")).default;
  const plugin = new PluginClass(app, { id: "workbench-explorer-sort-enhanced" });
  await plugin.onload();

  // 1. Settings migrated from the original plugin on first run.
  assert.deepEqual(app.__data, { rules: { Journal: { mode: "mtime-desc" } } });
  assert.match(notices.at(-1), /引き継ぎました/);

  // 2. Cold start: the explorer leaf is still deferred at layout ready.
  leaves = [{ view: {}, isDeferred: true }];
  for (const cb of layoutReadyCallbacks.splice(0)) cb();

  // 3. The user reveals the explorer; Obsidian constructs the view.
  const view = app.viewRegistry.viewByType["file-explorer"]({});
  leaves = [{ view }];
  await workspace.trigger("layout-change");
  assert.deepEqual(names(view), ["b.md", "c.md", "a.md"], "rule applied on first render");

  // 4. Second explorer / workspace switch.
  const second = app.viewRegistry.viewByType["file-explorer"]({});
  leaves = [{ view }, { view: second }];
  await workspace.trigger("layout-change");
  assert.deepEqual(names(second), ["b.md", "c.md", "a.md"]);

  // 4b. Folder Limit Enhanced style instance override: truncates the sorted
  //     list and adds "show more" rows whose `file` is the folder itself.
  const limited = app.viewRegistry.viewByType["file-explorer"]({});
  const proto = Object.getPrototypeOf(limited);
  limited.getSortedFolderItems = function (folder) {
    const sorted = Reflect.get(proto, "getSortedFolderItems", this).call(this, folder);
    return [{ file: folder, toggle: "top" }, ...sorted.slice(0, 2), { file: folder, toggle: "bottom" }];
  };
  leaves = [{ view }, { view: second }, { view: limited }];
  await workspace.trigger("layout-change");
  const rows = limited.getSortedFolderItems(journal);
  assert.deepEqual(
    rows.map((row) => row.toggle ?? row.file.name),
    ["top", "b.md", "c.md", "bottom"],
    "toggle rows stay at top/bottom, truncation sees the rule order"
  );
  // Foreign rows inside the native list keep their slot; only children move.
  journal.__extra = true;
  assert.deepEqual(
    view.getSortedFolderItems(journal).map((row) => row.marker ?? row.file.name),
    ["b.md", "foreign", "c.md", "a.md"]
  );
  delete journal.__extra;
  leaves = [{ view }, { view: second }];

  // 5. Modifying a file in a folder with an mtime rule re-sorts (debounced).
  const before = view.sortCount;
  journal.children[0].stat.mtime = 999;
  for (let i = 0; i < 50; i++) await vault.trigger("modify", journal.children[0]);
  await sleep(250);
  assert.equal(view.sortCount, before + 1, "burst coalesced into one sort");
  assert.deepEqual(names(view), ["a.md", "b.md", "c.md"]);

  // 6. Folder rename carries the rule over.
  await vault.trigger("rename", Object.assign(journal, { path: "Diary" }), "Journal");
  assert.deepEqual(app.__data, { rules: { Diary: { mode: "mtime-desc" } } });

  // 7. Unload restores Obsidian's behaviour.
  plugin.unload();
  assert.deepEqual(names(view), ["a.md", "b.md", "c.md"].sort());
  journal.children.reverse();
  assert.deepEqual(names(view), ["c.md", "b.md", "a.md"], "original order, unpatched");
  assert.equal(typeof app.viewRegistry.viewByType["file-explorer"], "function");
  assert.equal(workspace.handlers.get("layout-change").length, 0, "events removed");

  // 8. English fallback for unsupported languages.
  language = "zh";
  app.__data = null;
  const english = new PluginClass(app, { id: "workbench-explorer-sort-enhanced" });
  await english.onload();
  assert.match(notices.at(-1), /^Imported 1 folder rule from/);
  english.unload();

  console.log("smoke test passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
