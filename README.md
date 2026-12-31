# miku-jtd2md

一太郎をインストールせずに、手元の `.jtd` を Markdown に変換できます。必要なのは **Node.js 22 以降と、配布版の CLI 1 ファイルだけ**です。

昔の一太郎文書をまとめて検索したいときや、報告書の表を新しい原稿に取り込みたいときに使えます。対応する形式なら、罫線で描いた表は Markdown の表に、ルビは読みを添えた HTML に、コメントは脚注に変換します。文書の解析から画像の取り出しまで、すべて手元の端末で完結します。

## 最初の 1 件を変換する

[GitHub Releases](https://github.com/igapyon/miku-jtd2md/releases) の添付ファイルから `miku-jtd2md-<version>.mjs` をダウンロードし、`miku-jtd2md.mjs` に名前を変えてください。JTD を読み取るライブラリも同梱しているため、追加のランタイムや `npm install` は不要です。

変換したい `sample.jtd` と同じディレクトリにファイルを置き、次のコマンドを実行します。

```bash
node ./miku-jtd2md.mjs ./sample.jtd --out ./sample.md
```

`sample.md` をテキストエディターや Markdown ビューアーで開いてください。先頭には元のファイル名と変換ツールの名前・バージョンが YAML 形式で入ります。本文から始めたい場合は `--front-matter exclude` を付けます。

入力は 1 回につきローカルの JTD 1 件（最大 64 MiB）です。既存の出力ファイルを保護するため、再実行するときは新しい出力先を指定してください。

## 画像と変換レポートも保存する

```bash
node ./miku-jtd2md.mjs ./sample.jtd --out ./result/sample.md --assets-dir ./result/images --summary-out ./result/summary.txt
```

| 出力先 | 内容 |
| --- | --- |
| `result/sample.md` | 本文と、画像の参照位置に挿入した相対リンク |
| `result/images/` | 取り出せた JPEG・PNG・GIF と、格納元・ファイル名・形式・バイト数を記載した `manifest.json` |
| `result/summary.txt` | Markdown のバイト数、警告件数、注意事項、個別の警告 |

`--assets-dir` には新しいディレクトリを指定します。画像リンクは Markdown ファイルの位置が基準なので、画像と一緒に共有するときは `result/` ごと渡せます。

## どこまで復元できるか

保存形式や文書の作り方によって、読み取れる要素が変わります。

| 一太郎の文書にあるもの | Markdown での表現 |
| --- | --- |
| 本文と段落 | テキストと改行。段落情報から見出しやリストを一部復元 |
| 文字装飾 | 太字・斜体・下線・取り消し線を一部復元 |
| ルビ | 親文字と読みを HTML の `<ruby>` 要素で出力 |
| 外部リンクとコメント | 対応する形式を Markdown リンクと脚注に変換 |
| 文字枠が格子を作る表、罫線で区切った表 | 読み取れた行と列を Markdown の表に変換。位置を特定できた表は本文中に、特定できない表は末尾に配置 |
| 結合セル | 左のセルとの結合を `←M←`、上のセルとの結合を `↑M↑` で表示 |

たとえば、先頭行の「連絡先」が 2 列にまたがる表は、次のように表現します。

```markdown
| 連絡先 | ←M← |
| --- | --- |
| 電話 | メール |
```

変換中に検出した問題は `Warning:` として表示されます。表の位置や画像、文字の並びが重要な文書では、変換結果を元文書と照合してください。

[CLI の使い方と対応範囲](./docs/usage.md) に、対応する保存形式や図形の扱いをまとめています。

## 検索や自動処理に使う

`--out` を省略すると、UTF-8 の Markdown が標準出力に流れます。たとえば、次のコマンドで「研究課題」を含む行を探せます。

```bash
node ./miku-jtd2md.mjs ./sample.jtd --front-matter exclude | grep '研究課題'
```

注意・警告・エラーは標準エラー出力に出ます。`--verbose` を付けると、処理状況と所要時間も確認できます。`--summary` は標準出力に集計を追加するため、本文だけを次のコマンドに渡す場合は `--summary-out` で集計を別ファイルに保存してください。

終了コードは成功時に `0`、引数・ファイル・変換のエラー時に `1` です。オプション一覧は `--help`、版数は `--version` をそれぞれ単独で指定して確認できます。

## JavaScript から使う

Node.js のプログラムに組み込む場合は、[GitHub Releases](https://github.com/igapyon/miku-jtd2md/releases) の `miku-jtd2md-runtime-<version>.mjs` を `miku-jtd2md-runtime.mjs` として保存します。次の例を同じディレクトリに `convert.mjs` として保存し、`node ./convert.mjs` で実行します。

```js
import { readFile } from 'node:fs/promises';
import { convertJtd } from './miku-jtd2md-runtime.mjs';

const input = await readFile('./sample.jtd');
const { markdown, notices, warnings } = convertJtd(input);

process.stdout.write(markdown);
for (const notice of notices) console.error('Notice:', notice);
for (const warning of warnings) console.error('Warning:', warning);
```

`convertJtd()` は `Uint8Array` を受け取り、Markdown 本文、注意事項、警告、画像の配列を返します。画像も抽出するには、第 2 引数の `imagePath` に画像リンクのパスを返す関数を指定し、呼び出し側で `images` の各画像を保存します。製品名とバージョンは `metadata` から取得できます。

## ソースからビルドする

Node.js 22 以降と npm を使い、リポジトリのルートで実行します。

```bash
npm ci
npm run build
npm run cli -- ./sample.jtd --out ./sample.md
```

JTD のコンテナの読み取りには [cfb](https://www.npmjs.com/package/cfb)（Apache-2.0）を使います。`npm ci` でこのライブラリと開発用の依存関係をインストールします。

### テストと配布物の作成

```bash
npm test
npm run build:bundle
npm run smoke:bundle
```

`bundle/` に CLI、JavaScript runtime、ソースアーカイブの 3 点を生成します。ソースアーカイブにはビルド時の Git `HEAD` の内容が入ります。GitHub Release を公開すると、ワークフローが対象タグから配布物をビルド・検証し、版数を付けて添付します。[リリース手順](./docs/release.md)

ローカル作業には `workplace/` を使い、Git で管理するのは `workplace/.gitkeep` のみです。`.DS_Store` と `.codex/skills/` も Git の管理対象外です。

## ライセンスと参考資料

miku-jtd2md は [Apache License 2.0](./LICENSE) で配布しています。

JTD 形式の解析には、独立した調査に基づく [EZPZ File JTD format specification](https://github.com/ezpzfile/ezpzfile-jtd/blob/main/docs/spec/JTD-FORMAT.md) を参考にしています。ジャストシステムの公式仕様ではありません。

[OpenJTD](https://github.com/OpenJTD) も、一太郎文書形式の調査と検証の参考資料です。[仕様 RFC](https://github.com/OpenJTD/spec) のうち、[RFC 0007](https://github.com/OpenJTD/spec/blob/main/rfc/0007-records-and-ruled-flow.md) は本文レコードと罫線で区切られた区間の解釈を扱います。[検証資料集](https://github.com/OpenJTD/corpus) には、ルビの有無や読みの長さを変えた JTD サンプルと、期待される観測結果があります。

次に参照する資料と照合対象は [OpenJTD 調査チェックリスト](./docs/openjtd-checklist.md) にまとめています。
