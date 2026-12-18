import type { SortMode } from "./rules";

/**
 * Supported UI languages. Japanese is used when Obsidian's display language
 * is Japanese; every other language falls back to English.
 */
export const LOCALES = ["en", "ja"] as const;

export type Locale = (typeof LOCALES)[number];

export interface UiText {
  sortRules: string;
  name: string;
  createdTime: string;
  modifiedTime: string;
  ascName: string;
  descName: string;
  newestFirst: string;
  oldestFirst: string;
  clearRule: string;
  clearedRule: (folder: string) => string;
  setRule: (folder: string, label: string) => string;
  settingsHelp: string;
  settingsDesc: string;
  configuredRules: string;
  noRules: string;
  noRulesDesc: string;
  removeRule: string;
  saveFailed: string;
  vaultRoot: string;
  migratedRules: (count: number) => string;
  legacyPluginEnabled: string;
  modes: Record<SortMode, string>;
}

const TEXT: Record<Locale, UiText> = {
  en: {
    sortRules: "Sort rules",
    name: "Name",
    createdTime: "Created time",
    modifiedTime: "Modified time",
    ascName: "Ascending A → Z",
    descName: "Descending Z → A",
    newestFirst: "New → Old",
    oldestFirst: "Old → New",
    clearRule: "Clear sort rule",
    clearedRule: (folder) => `Cleared sort rule: ${folder}`,
    setRule: (folder, label) => `Sort rule: ${folder} → ${label}`,
    settingsHelp: "Set rules from the File Explorer",
    settingsDesc: "Right-click a folder → Sort rules to set how that folder is sorted.",
    configuredRules: "Folder rules",
    noRules: "No folder rules yet",
    noRulesDesc: "Right-click a folder in the File Explorer to add one.",
    removeRule: "Remove rule",
    saveFailed: "Could not save folder rules.",
    vaultRoot: "Vault root",
    migratedRules: (count) =>
      `Imported ${count} folder rule${count === 1 ? "" : "s"} from Workbench Explorer Sort.`,
    legacyPluginEnabled:
      "The original Workbench Explorer Sort plugin is also enabled. Disable one of them to avoid conflicting sort orders.",
    modes: {
      "name-asc": "Name A → Z",
      "name-desc": "Name Z → A",
      "ctime-desc": "Created time New → Old",
      "ctime-asc": "Created time Old → New",
      "mtime-desc": "Modified time New → Old",
      "mtime-asc": "Modified time Old → New",
    },
  },
  ja: {
    sortRules: "並べ替えルール",
    name: "名前",
    createdTime: "作成日時",
    modifiedTime: "更新日時",
    ascName: "昇順（A → Z）",
    descName: "降順（Z → A）",
    newestFirst: "新しい順",
    oldestFirst: "古い順",
    clearRule: "並べ替えルールを解除",
    clearedRule: (folder) => `並べ替えルールを解除しました：${folder}`,
    setRule: (folder, label) => `並べ替えルール：${folder} → ${label}`,
    settingsHelp: "ファイルエクスプローラーから設定",
    settingsDesc: "フォルダを右クリックし「並べ替えルール」から、そのフォルダの並べ替え方法を選べます。",
    configuredRules: "フォルダ別設定",
    noRules: "フォルダ別設定はまだありません",
    noRulesDesc: "ファイルエクスプローラーでフォルダを右クリックすると追加できます。",
    removeRule: "ルールを削除",
    saveFailed: "並べ替えルールを保存できませんでした。",
    vaultRoot: "保管庫のルート",
    migratedRules: (count) =>
      `Workbench Explorer Sort から ${count} 件のフォルダ別設定を引き継ぎました。`,
    legacyPluginEnabled:
      "元の Workbench Explorer Sort も有効になっています。並び順の競合を避けるため、どちらか一方を無効にしてください。",
    modes: {
      "name-asc": "名前（昇順）",
      "name-desc": "名前（降順）",
      "ctime-desc": "作成日時（新しい順）",
      "ctime-asc": "作成日時（古い順）",
      "mtime-desc": "更新日時（新しい順）",
      "mtime-asc": "更新日時（古い順）",
    },
  },
};

/** Maps an Obsidian language code (e.g. "ja", "en-GB") to a supported locale. */
export function resolveLocale(language: string | null | undefined): Locale {
  return (language ?? "").toLowerCase().startsWith("ja") ? "ja" : "en";
}

export function getText(language: string | null | undefined): UiText {
  return TEXT[resolveLocale(language)];
}
