# html-to-word-local

HTMLファイルをWord文書（.docx）に変換する、手元で完結するツールです。`index.html` をブラウザで開くだけで使えます。インストールもネット接続も要りません。

*A single-file, offline HTML → Word (.docx) converter that runs in your browser. No install, no dependencies, no network access. The UI is in Japanese.*

## 使い方

1. 右上の「Code」→「Download ZIP」でダウンロードして展開し、`index.html` をブラウザで開きます。
2. HTMLファイルをドロップします。画像やCSSが別ファイルなら、一緒に、またはフォルダごと入れます。
3. 変換された .docx がダウンロードされます。

`examples/` をフォルダごとドロップすると、変換例を試せます。

## 引き継ぐもの

- 見出し（Wordの見出しスタイル）、段落、箇条書き、番号付きリスト
- 表（セルの結合、罫線、背景色、見出し行の繰り返し）
- 画像（PNG、JPEG、GIFはそのまま。SVGやWebPなどはPNGに変換）
- 太字、色、背景、配置、字下げ、リンク、引用、コード
- CSSの `::before` や `::after` で付けた文字と番号（「※」や「第1章」など）
- フォームの入力欄（テキスト欄は書き込める枠、選択欄はWordのドロップダウン。ボタンは動きませんが、灰色の枠と名前で残ります）
- ふりがな（Wordのルビ）と数式（MathML、KaTeX、MathJaxの出力をWordの数式に変換）

日本語向けに、文字コード（UTF-8、Shift_JIS、EUC-JP、ISO-2022-JP）の判別、游明朝や游ゴシックなどの指定、日本語の途中の改行を空白にしない処理をしています。

文字サイズは、本文を選んだサイズにそろえ、見出しだけ少し大きくします。設定でHTMLの大小の違いを引き継ぐこともできます。

画面の幅で表示が変わるページは、PCの画面で見たときの内容を変換します。

## 通信について

ページにはContent Security Policyで通信を禁止する指定が入っています。変換するHTMLの中のスクリプトは動かず、そこに書かれた外部の画像やCSSも読み込みません。取り込めなかったものは件数を表示します。

## できないこと

- 段組み、横並び（flexやgrid）、回り込みの再現。上から順に並べます。
- スクリプトで表示される内容の取り込み。ブラウザで表示してから「Webページ、完全」で保存したものを使ってください。
- 動画、音声、地図などの埋め込みと、スクリプトで描いたグラフの取り込み。位置だけを「［動画］」のような文字で残し、件数を表示します。
- CSSの背景画像やアイコン用フォントの取り込み
- .mhtml や .webarchive の読み込み

構造だけを変換できればよい場合や、コマンドで大量に処理したい場合は [Pandoc](https://pandoc.org/) が向いています。

## 開発

本体は `index.html` の1ファイルで、外部ライブラリは使っていません。テストにはNode.js、`unzip`、[Playwright](https://playwright.dev/) を使います。

```sh
npm install
npx playwright install chromium
npm test
```

## ライセンス

[MIT](LICENSE)
