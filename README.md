# miku-jtd2md

一太郎 JTD から本文を Markdown に抽出する実験的な Node.js CLI です。一太郎2018で保存したテスト文書を使って初期検証しています。

## 使用方法

Node.js 22 以降が必要です。

```sh
npm ci
npm run build
node dist/cli.js --help
node dist/cli.js input.jtd
node dist/cli.js input.jtd --out output.md
node dist/cli.js input.jtd --out body.md --front-matter exclude --summary-out summary.txt
```

入力は JTD 1件です。既定では YAML メタデータ付きの Markdown を標準出力に書きます。`--front-matter exclude` で本文だけを取得できます。`--out` で保存先を指定できます。`--summary` は標準出力に変換結果のバイト数と警告を追加します。`--summary-out` は同じ情報をファイルに保存します。警告と `--verbose` の処理状況は標準エラー出力に出ます。終了コードは成功時に 0、失敗時に 1 です。

出力先が既にある場合は上書きせずエラーにします。ファイルはローカルで処理します。

## 現在の対応範囲

CFB コンテナの `DocumentText` にある SsmgV.01 ブロック格納庫と TextV.01 / QLSTV.01 を対象に、テキストと改行を抽出します。文字枠の座標が完全な格子を形成する場合は、先頭行をヘッダーとする Markdown 表を本文末尾に追加します。結合セルは miku-docx2md と同様に、左のセルへの結合を `←M←`、上のセルへの結合を `↑M↑` で示します。その他の文字枠は格納順に追加します。位置や構造の推定には警告を出します。元の書式から Markdown の見出し、箇条書き、画像、ルビなどを再現しません。圧縮形式やその他の形式は未対応です。内容の欠落や順序の違いがあり得るため、出力を元文書と照合してください。Markdown と誤認される一部の文字はエスケープします。

## 開発

```sh
npm test
```

仕様の参考: [EZPZ File JTD format specification](https://github.com/ezpzfile/ezpzfile-jtd/blob/main/docs/spec/JTD-FORMAT.md)。独立した解析結果であり、ジャストシステムの公式仕様ではありません。

コンテナの読み取りには Apache-2.0 の `cfb` を利用します。Node.js 標準ライブラリには CFB 解析機能がなく、独自実装より既存ライブラリを使う方が初期実装の複雑さを抑えられるためです。この依存関係は npm インストール時に必要です。リリース用の単一ファイル bundle は今後の課題です。

## repository 運用

`workplace/` はローカル作業用であり、`workplace/.gitkeep` のみ Git 管理します。`.DS_Store` と `.codex/skills/` は Git 管理しません。
