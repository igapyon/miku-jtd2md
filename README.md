# miku-jtd2md

一太郎 JTD から本文を Markdown に抽出する実験的な Node.js CLI です。一太郎2018で保存したテスト文書を使って初期検証しています。

## できること

- `.jtd` の本文と段落を Markdown に抽出
- 段落情報から見出しとリストを一部復元
- 文字スタイルから太字・斜体・下線・取り消し線を一部復元
- 一部の外部HTTPリンクを Markdown リンクとして出力
- 対応する形式のコメントを Markdown 脚注として出力
- `--assets-dir` を指定して JPEG・PNG を抽出し、本文位置に画像リンクを出力
- 文字枠が格子を形成する表を Markdown 表として出力
- 結合セルを `←M←`、`↑M↑` の目印で表現
- 変換サマリーを表示または保存
- Node.js CLI と JavaScript runtime API をローカルで利用

## 使い方

GitHub Release から CLI の `miku-jtd2md-<version>.mjs` を取得できる場合は、Node.js 22 以降で直接起動できます。以下の `VERSION` は取得したファイルの版数に置き換えてください。

```bash
node ./miku-jtd2md-VERSION.mjs ./sample.jtd --out ./sample.md
```

### ソースから実行

Node.js 22 以降で依存関係をインストールし、ビルドします。

```bash
npm ci
npm run build
npm run cli -- --help
npm run cli -- ./sample.jtd --out ./sample.md
```

標準出力に変換結果を表示する場合は `--out` を省略します。メタデータを除き、サマリーを保存する例です。

```bash
npm run cli -- ./sample.jtd --out ./sample.md --front-matter exclude --summary-out ./summary.txt
```

入力は JTD 1件です。既定では YAML メタデータ付きの Markdown を出力します。`--summary` は標準出力にサマリーを追加し、`--summary-out` はファイルに保存します。警告と `--verbose` の処理状況は標準エラー出力に出ます。出力先が既にある場合はエラーになります。CLIの詳細は `npm run cli -- --help` を参照してください。

画像と一覧を Markdown と一緒に保存する例です。

```bash
npm run cli -- ./sample.jtd --out ./sample.md --assets-dir ./sample.assets
```

## 出力方針

本文と読み取れた文書構造を Markdown に取り出します。検証には一太郎2018で保存した文書を使っています。画像、表、装飾などの対応は保存形式によって異なるため、出力は元文書と照合してください。

## 詳細ドキュメント

- [CLI の使い方と対応範囲](./docs/usage.md)
- [GitHub Release の準備と確認](./docs/release.md)

## ビルドとテスト

```bash
npm test
npm run build:bundle
npm run smoke:bundle
```

`bundle/` に単一ファイルのCLI、runtimeとソースアーカイブを生成します。runtime は `convertJtd` と製品名・バージョンを含む `metadata` をexportします。ソースアーカイブはビルド時のGit `HEAD` を対象とします。GitHub Release を公開すると、対象タグをチェックアウトして3つの配布物をビルド・検証し、Releaseに添付します。

## License

Apache License 2.0。詳細は [LICENSE](./LICENSE) を参照してください。

仕様の参考: [EZPZ File JTD format specification](https://github.com/ezpzfile/ezpzfile-jtd/blob/main/docs/spec/JTD-FORMAT.md)。独立した解析結果であり、ジャストシステムの公式仕様ではありません。

コンテナの読み取りには Apache-2.0 の `cfb` を利用します。Node.js 標準ライブラリには CFB 解析機能がなく、独自実装より既存ライブラリを使う方が初期実装の複雑さを抑えられるためです。この依存関係は npm インストール時に必要です。

## repository 運用

`workplace/` はローカル作業用であり、`workplace/.gitkeep` のみ Git 管理します。`.DS_Store` と `.codex/skills/` は Git 管理しません。
