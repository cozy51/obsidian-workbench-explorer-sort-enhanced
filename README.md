# Workbench Explorer Sort Enhanced

Obsidian 標準のファイルエクスプローラーで、**フォルダごとに並べ替え方法を設定**できるプラグインです。

[Workbench Explorer Sort](https://github.com/IvyYang1999/obsidian-workbench-explorer-sort)（作者：IvyYang1999、MIT ライセンス）のフォークで、次の点を改善しています。

- **起動時のソート不具合を修正**：Obsidian 起動時に、保存した並べ替えルールが適用されないことがある問題を修正しました。
- **日本語に対応**：Obsidian の表示言語が日本語なら日本語、それ以外なら英語で表示します（中国語対応は削除しました）。

> English summary: a fork of Workbench Explorer Sort that reliably restores per-folder sort rules at startup and supports Japanese and English UI.

<p align="center">
  <img src="assets/workbench-explorer-sort.gif" alt="ファイルエクスプローラーの右クリックメニューからフォルダの並べ替えルールを選ぶ様子（元プラグインのデモ、英語表示）" width="960">
</p>

## 特長

- **フォルダ単位**：プロジェクトは名前順、日記は新しい順、のように使い分けられます。
- **標準の操作感**：設定はファイルエクスプローラーの右クリックメニューから行います。専用ビューはありません。
- **設定を保持**：ルールは再起動後も維持され、フォルダ名を変更しても引き継がれます。
- **ローカルのみ**：ネットワーク通信は行いません。設定は保管庫内のプラグインデータに保存されます。

## 並べ替え方法

| 項目 | 並び順 |
| --- | --- |
| 名前 | 昇順（A → Z）、降順（Z → A） |
| 作成日時 | 新しい順、古い順 |
| 更新日時 | 新しい順、古い順 |

フォルダの作成日時・更新日時は、中に含まれるファイルのうち最も古い作成日時・最も新しい更新日時を使います。

## 使い方

1. ファイルエクスプローラーでフォルダを右クリックします。
2. **並べ替えルール** を選びます。
3. **名前**・**作成日時**・**更新日時** のいずれかを選び、並び順を選びます。

Obsidian 標準の並び順に戻すには **並べ替えルール → 並べ替えルールを解除** を選びます。
設定済みのルールは **設定 → Workbench Explorer Sort Enhanced → フォルダ別設定** で確認・削除できます。

## インストール

このフォークはコミュニティプラグインには登録されていません。BRAT または手動でインストールしてください。

### BRAT（自動更新に対応）

1. コミュニティプラグインから [BRAT](https://github.com/TfTHacker/obsidian42-brat) をインストールして有効にします。
2. コマンドパレットで BRAT の **Add a beta plugin** 系のコマンドを実行し、`cozy51/obsidian-workbench-explorer-sort-enhanced` を追加します。バージョンは **Latest version** を選びます（特定のバージョンを選ぶと固定され、更新されません）。

以降は BRAT の更新確認コマンド、または BRAT の設定で有効にした起動時の自動更新で、新しいリリースに更新されます。手動でインストール済みの場合も、同じ手順で追加すれば BRAT で更新できます（並べ替えルールは維持されます）。

### 手動

1. [最新リリース](https://github.com/cozy51/obsidian-workbench-explorer-sort-enhanced/releases/latest) から `main.js`、`manifest.json`、`styles.css` をダウンロードします。
2. 次のフォルダを作成し、3 つのファイルを入れます。

   ```text
   <保管庫>/.obsidian/plugins/workbench-explorer-sort-enhanced/
   ```

3. Obsidian を再起動し、**設定 → コミュニティプラグイン** で **Workbench Explorer Sort Enhanced** を有効にします。

### 元のプラグインからの移行

- 初回起動時に、元の **Workbench Explorer Sort** の設定（`.obsidian/plugins/workbench-explorer-sort/data.json`）を自動で読み込みます。設定データの形式は同じです。
- 移行後は、**元のプラグインを無効化**してください。両方を有効にすると並び順が競合します（両方が有効な場合は起動時に通知します）。

## 起動時のソート不具合について

### 原因

元のプラグインは `onLayoutReady()` の中で、**最初の 1 つ**のファイルエクスプローラーから `getSortedFolderItems` を 1 回だけ差し替えていました。

- Obsidian 1.7.2 以降、サイドバーのビューは表示されるまで `DeferredView`（読み込み待ち）のままになることがあります。この状態ではエクスプローラーの処理を差し替えられず、そのまま諦めていました。
- 再試行の仕組みがないため、あとでエクスプローラーが読み込まれても Obsidian 標準の並び順のまま表示されていました。ファイルの作成・名前変更・削除が起きたときに初めてルールが適用されるため、「適用されない場合がある」状態になっていました。
- 起動時にエクスプローラーを閉じていた場合や、ワークスペースを切り替えた場合も同様でした。
- また、起動時のファイル読み込み中に発生する大量の `create` イベントのたびに再ソートを要求していました。

### 修正内容

1. **ビュー生成時に差し替え**：`file-explorer` ビューの生成処理をフックし、ビューが作られた直後（最初の描画より前）に並べ替え処理を差し替えます。
2. **レイアウト変更を監視**：`onLayoutReady` と `layout-change`（エクスプローラーの再表示、ワークスペース切り替え、読み込み待ちビューの読み込み）のたびにすべてのエクスプローラーを確認し、新しいビューだけを 1 回ずつ再ソートします。
3. **回数制限付きの再試行**：エクスプローラーが存在するのに準備できていない場合は、間隔を延ばしながら最大 8 回再試行します。固定時間の遅延には依存しません。
4. **過剰な再描画の防止**：起動中のファイルイベントは無視し、起動後のイベントは関係するフォルダにルールがある場合だけ、まとめて 1 回再ソートします（更新日時ルールがあるフォルダではファイル更新時にも再ソートします）。
5. **確実な解除**：プラグイン停止時に、イベント・タイマー・差し替えた処理をすべて元に戻し、標準の並び順に戻します。他のプラグインが後から同じ処理を差し替えている場合は、それを壊さないようにしています。

## 他のプラグインとの併用

- ファイルエクスプローラーの DOM は変更しません。Obsidian が並び順を決める処理（`getSortedFolderItems`）の結果だけを並べ替えます。
- 並べ替えは Obsidian 本体の処理の段階で 1 回だけ行います。他のプラグイン（Folder Limit Enhanced の件数制限や「さらに表示」行など）は、並べ替え済みの一覧を受け取って処理します。他のプラグインがビュー単位で差し替えた処理の結果は、並べ替えません。
- フォルダの直下にない行（他のプラグインが追加した行など）は位置を変えません。
- Folder Limit Enhanced、ファイル一覧の分割表示、非表示、装飾系のプラグインとの併用は、**実機では未確認**です（「動作確認の状況」を参照）。

## 動作確認の状況

| 項目 | 状況 |
| --- | --- |
| 単体テスト（ルール管理、並べ替え、言語判定、エクスプローラー同期・再試行・解除） | ✅ 自動テストで確認 |
| 模擬 Obsidian 環境での起動シナリオ（設定移行、読み込み待ちビュー、複数エクスプローラー、ファイル更新、名前変更、停止） | ✅ 自動テスト（`tests/smoke.cjs`）で確認 |
| 大量ファイル（20 万件）の並べ替え・深い階層 | ✅ 自動テストで確認（実機の体感速度は未確認） |
| 中国語関連コードが残っていないこと | ✅ 自動テストで確認 |
| 実機の Obsidian での再起動・ワークスペース切り替え・表示言語の切り替え | ⚠️ 未確認 |
| Folder Limit Enhanced と同じ仕組み（ビュー単位の差し替え、件数制限、上下の「さらに表示」行）を再現したテスト | ✅ 自動テストで確認 |
| 他のプラグインとの実機での併用 | ⚠️ 未確認 |

不具合を見つけた場合は [Issues](https://github.com/cozy51/obsidian-workbench-explorer-sort-enhanced/issues) に、Obsidian のバージョン、OS、設定したルール、再現手順を添えて報告してください。

## CLI（任意）

`cli.js` を使うと、スクリプトから同じルールを読み書きできます（リリースには含めていません。リポジトリから取得してください）。保管庫のルートで実行します。

```bash
node /path/to/cli.js list
node /path/to/cli.js set "Projects" name-desc
node /path/to/cli.js clear "Projects"
```

別のフォルダから実行する場合は `--vault /path/to/vault` を指定します。モードは `name-asc`、`name-desc`、`ctime-desc`、`ctime-asc`、`mtime-desc`、`mtime-asc` です。

## 動作環境

- Obsidian 1.13.0 以降
- デスクトップ版のみ

## 開発

```bash
npm ci
npm run check   # lint・テスト・ビルド・スモークテスト
npm run dev     # 監視ビルド
```

### リリース

1. `manifest.json`・`package.json`・`package-lock.json` のバージョンを上げ、`versions.json` と `CHANGELOG.md` に追記します（バージョンに `v` は付けません）。
2. `main` にマージします。

`manifest.json` のバージョンが未リリースなら、GitHub Actions がビルド・テストを行い、同名のタグと GitHub Releases を作成して `main.js`・`manifest.json`・`styles.css` を登録します。BRAT はこのリリースを取得します。リリース済みのバージョンなら何もしません。バージョン番号のタグを push するか、Actions の **Release** を `main` で手動実行してもリリースできます。

## ライセンス

[MIT](LICENSE)

- © 2026 IvyYang1999（元プラグイン [Workbench Explorer Sort](https://github.com/IvyYang1999/obsidian-workbench-explorer-sort)）
- © 2026 cozy51（このフォークでの変更）
