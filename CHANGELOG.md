# Changelog

Workbench Explorer Sort Enhanced の変更履歴です。1.0.1 以前は元プラグイン Workbench Explorer Sort の履歴です。

## 1.1.1 - 2026-12-18

### 修正

- Folder Limit Enhanced と併用すると、「残り○件を表示」の行が上下とも先頭に並ぶなど、表示が崩れる問題を修正しました。
  - 原因：1.1.0 では、他のプラグインがエクスプローラーの並べ替え処理をビュー単位で差し替えている場合、その処理の結果まで並べ替えていました。そのため、他のプラグインが追加した行（親フォルダを指す「さらに表示」行など）も一緒に並べ替えられていました。
  - 並べ替えは Obsidian 本体の処理（プロトタイプ）の段階で 1 回だけ行い、他のプラグインの差し替えには手を加えないようにしました。他のプラグインは、並べ替え済みの一覧に対して件数制限や行の追加を行います。
  - 念のため、フォルダの直下にない行は位置を変えず、直下のファイル・フォルダだけを並べ替えるようにしました。

## 1.1.0 - 2026-12-18

Workbench Explorer Sort 1.0.1 からフォークした最初のリリースです。

### 修正

- Obsidian 起動時に、保存済みの並べ替えルールが適用されないことがある問題を修正しました。
  - 原因：`onLayoutReady()` 時点でファイルエクスプローラーが読み込み待ち（`DeferredView`）または未作成だと、処理の差し替えに失敗したまま再試行されていませんでした。
  - `file-explorer` ビューの生成時に差し替えるようにし、最初の描画からルールが適用されるようにしました。
  - `layout-change` を監視し、エクスプローラーの再表示やワークスペース切り替え時にも適用するようにしました。
  - 準備ができていない場合は、回数を制限して再試行するようにしました。
- 複数のファイルエクスプローラーがある場合、最初の 1 つしか再ソートされなかった問題を修正しました。
- 起動中の大量の `create` イベントで再ソートを繰り返さないようにしました。ファイルイベントによる再ソートは、関係するフォルダにルールがある場合だけ、まとめて 1 回行います。
- 更新日時ルールのフォルダで、ファイルを更新しても並び順が変わらなかった問題を修正しました。
- プラグイン停止時に、標準の並び順へすぐ戻るようにしました。ビュー生成のフック・タイマーも解除します。
- 停止時に、他のプラグインが後から差し替えたエクスプローラーの処理を壊さないようにしました。
- 大量のファイルを含むフォルダの日時集計でスタックあふれが起きる可能性をなくし、名前順の並べ替えを高速化しました（並び順は変わりません）。

### 変更

- プラグイン ID を `workbench-explorer-sort-enhanced`、名前を「Workbench Explorer Sort Enhanced」に変更しました。
- 日本語に対応しました。Obsidian の表示言語が日本語なら日本語、それ以外は英語で表示します。
- 中国語の翻訳と言語判定を削除しました。
- 初回起動時に、元プラグインの設定を自動で引き継ぐようにしました。元プラグインが同時に有効な場合は通知します。
- 設定画面から元プラグインのサポート用リンク（Discord、Telegram）を削除しました。
- `package-lock.json` の取得先を npm 公式レジストリに変更しました。
- GitHub Releases には `main.js`、`manifest.json`、`styles.css` の 3 ファイルを登録し、ダウンロードできることを自動で確認するようにしました。
- 模擬 Obsidian 環境でのスモークテストを追加しました。

## 1.0.1

Open the product’s Discord community from the plugin settings.

## 1.0.0 - 2026-09-21

### Added

- Automated lint, test, and build checks.
- Unit coverage for settings validation, folder rename/delete lifecycle, and all sort modes.
- A polished English product demo and refreshed documentation.

### Changed

- Folder rules now migrate with renamed folders and are removed when folders are deleted.
- Settings writes are serialized to prevent concurrent updates from overwriting each other.
- The settings page now uses Obsidian's current settings API.
- The minimum supported Obsidian version is now 1.13.0.

### Fixed

- Invalid saved rule data is ignored safely.
- File Explorer patch detection no longer skips custom sorting silently.
- Plugin unload no longer overwrites a newer File Explorer method replacement.
