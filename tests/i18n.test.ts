import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { getText, LOCALES, resolveLocale } from "../i18n.ts";
import { SORT_MODES } from "../rules.ts";

void test("Japanese follows Obsidian's language, everything else is English", () => {
  assert.equal(resolveLocale("ja"), "ja");
  assert.equal(resolveLocale("JA"), "ja");
  assert.equal(resolveLocale("en"), "en");
  assert.equal(resolveLocale("en-GB"), "en");
  assert.equal(resolveLocale("zh"), "en");
  assert.equal(resolveLocale("zh-TW"), "en");
  assert.equal(resolveLocale("fr"), "en");
  assert.equal(resolveLocale(""), "en");
  assert.equal(resolveLocale(undefined), "en");
});

void test("only English and Japanese are supported", () => {
  assert.deepEqual([...LOCALES], ["en", "ja"]);
});

void test("Japanese wording matches the agreed terminology", () => {
  const ja = getText("ja");
  assert.equal(ja.sortRules, "並べ替えルール");
  assert.equal(ja.name, "名前");
  assert.equal(ja.createdTime, "作成日時");
  assert.equal(ja.modifiedTime, "更新日時");
  assert.match(ja.ascName, /^昇順/);
  assert.match(ja.descName, /^降順/);
  assert.equal(ja.newestFirst, "新しい順");
  assert.equal(ja.oldestFirst, "古い順");
  assert.equal(ja.clearRule, "並べ替えルールを解除");
  assert.equal(ja.configuredRules, "フォルダ別設定");
  assert.equal(ja.vaultRoot, "保管庫のルート");
  assert.equal(ja.removeRule, "ルールを削除");
});

void test("every sort mode has a label in every locale", () => {
  for (const locale of LOCALES) {
    const t = getText(locale);
    for (const mode of SORT_MODES) assert.ok(t.modes[mode], `${locale}:${mode}`);
  }
});

void test("no Chinese localization remains in the source", () => {
  const sources = ["main.ts", "i18n.ts", "explorer.ts", "rules.ts", "sorting.ts"]
    .map((file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8"))
    .join("\n");
  assert.doesNotMatch(sources, /["']zh["']/);
  assert.doesNotMatch(sources, /startsWith\(["']zh/);
  // Strings from the removed Chinese translation (simplified-only characters).
  for (const word of ["排序规则", "名称", "创建时间", "修改时间", "清除", "库根目录", "文件夹规则"]) {
    assert.ok(!sources.includes(word), word);
  }
});
