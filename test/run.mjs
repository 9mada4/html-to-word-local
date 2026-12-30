// 使い方: npm install && npm test （出力は test/out/）
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'test/out');
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
const errors = [], requests = [];
page.on('pageerror', e => errors.push(String(e)));
// CSPで止められた要求はネットワークに出ていないので数えない
const outside = r => /^(https?|wss?):/.test(r.url());
page.on('requestfinished', r => { if (outside(r)) requests.push(r.url()); });
page.on('requestfailed', r => { if (outside(r) && r.failure().errorText !== 'csp') requests.push(r.url()); });
await page.goto('file://' + path.join(root, 'index.html'));

const write = (name, data) => { const p = path.join(out, name); writeFileSync(p, data); return p; };
async function convert(...files) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.setInputFiles('#files', files)]);
  const p = path.join(out, dl.suggestedFilename()); await dl.saveAs(p);
  // Windowsにはunzipがないので、標準のtarを使う
  const [cmd, args] = process.platform === 'win32' ? [path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-xOf', p]] : ['unzip', ['-p', p]];
  const part = n => execFileSync(cmd, [...args, n], { encoding: 'utf8', maxBuffer: 1e8 });
  // 全部品が正しいXMLであること
  const bad = await page.evaluate(xs => xs.filter(x => new DOMParser().parseFromString(x, 'text/xml').querySelector('parsererror')).length, ['word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml'].map(part));
  assert.equal(bad, 0, 'XMLが壊れている');
  const doc = part('word/document.xml');
  return { doc, part, text: doc.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, ''), note: await page.textContent('#results') };
}
const tests = {
  async 'サンプル文書'() {
    const e = f => path.join(root, 'examples', f), r = await convert(e('sample.html'), e('sample.css'), e('figure.svg'));
    assert.match(r.text, /途中で改行しても余分な空白/); assert.match(r.text, /English words keep/);
    assert.doesNotMatch(r.text, /表示されません/);
    for (const s of ['<w:ruby>', '<m:nary>', '<m:rad>', '<w:tblHeader/>', 'w:vMerge w:val="restart"', '<w:gridSpan w:val="2"/>', 'w:anchor="bm1"', 'w:val="Heading2"', 'w:firstLineChars="100"', 'r:embed=']) assert.ok(r.doc.includes(s), s);
    assert.match(r.part('word/numbering.xml'), /<w:start w:val="3"\/>/);
    assert.doesNotMatch(r.note, /取り込めず|見つからず/);
  },
  async '文字コード（宣言なしのShift_JIS）'() {
    const sjis = Buffer.from([0x3c, 0x70, 0x3e, 0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x3c, 0x2f, 0x70, 0x3e]);
    assert.match((await convert(write('sjis.html', sjis))).text, /日本語/);
  },
  async '通信とスクリプトの遮断'() {
    const r = await convert(write('net.html', `<meta charset=utf-8><meta http-equiv=refresh content="0;url=https://example.com/m"><link rel=stylesheet href="https://example.com/a.css"><style>@import "https://example.com/b.css";body{background:url(https://example.com/bg.png)}</style><script>document.write("NG")</scr` + `ipt><p onclick="x">本文</p><img src="https://example.com/x.png" alt="外の画像" onerror="document.body.innerHTML='NG'"><iframe src="https://example.com/"></iframe><a href="javascript:alert(1)">js</a> <a href="file:///Users/someone/x">local</a>`));
    assert.doesNotMatch(r.text, /NG/); assert.match(r.text, /外の画像/); assert.match(r.note, /画像1点/);
    assert.doesNotMatch(r.part('word/_rels/document.xml.rels'), /javascript|file:/);
  },
  async '崩れたHTMLと特殊な文字'() {
    const r = await convert(write('odd.html', `<meta charset=utf-8><title>A&B "x"</title><p>&lt;tag&gt; &amp; \u0001\u000b 😀<table><tr><td rowspan=9>a<td colspan=3>b<tr><td><table><tr><td>入れ子</table><tr></table><table><tr><td>隣の表</table><ul><li><table><tr><td>x</table></ul><p><br></p><h1></h1>`));
    assert.match(r.text, /<tag>|&lt;tag&gt;/); assert.match(r.text, /😀/); assert.match(r.text, /入れ子/);
    assert.doesNotMatch(r.doc, /<\/w:tbl><w:tbl>/); assert.doesNotMatch(r.doc, /<\/w:tbl><\/w:tc>/);
  },
  async '濃色テーマの文字が消えない'() {
    const r = await convert(write('dark.html', `<meta charset=utf-8><style>body{background:#111;color:#eee}h1{color:#fff}</style><h1>見出し</h1><p>本文</p>`));
    assert.doesNotMatch(r.doc + r.part('word/styles.xml'), /w:val="(EEEEEE|FFFFFF)"/);
  },
  async 'フォームの入力欄'() {
    const r = await convert(write('form.html', `<meta charset=utf-8><style>.tall{height:150px}h2{font-size:30px}.big{font-size:28px}</style><form><h2>アンケート</h2><dl><dt class=big>ご意見をお書きください</dt><dd><div><textarea name="comment" cols="60" rows="5" class="tall"></textarea></div></dd></dl><p>氏名 <input name=n size=20> 年齢 <input type=number value=20></p><p>学年 <select><option>1年<option selected>2年<option>2年<option></select> <label><input type=radio name=q checked>はい</label> <label><input type=radio name=q>いいえ</label></p><textarea>一行目\n二行目</textarea><textarea rows=2></textarea><ul><li><textarea></textarea></ul><table border=1><tr><td>備考<td><textarea rows=3></textarea></table></form>`));
    assert.equal((r.doc.match(/<w:trHeight /g) || []).length, 5); assert.match(r.doc, /<w:trHeight w:val="2[23]\d\d"/);
    assert.equal((r.doc.match(/<w:listItem /g) || []).length, 2); assert.match(r.text, /氏名 \u3000{5,}/); assert.match(r.text, /●はい/);
    assert.match(r.text, /一行目\n二行目/);
    assert.doesNotMatch(r.doc, /<w:sz /);                       // 本文の文字サイズはそろう
    assert.doesNotMatch(r.doc, /<\/w:tbl><w:tbl>|<\/w:tbl><\/w:tc>/);
  },
  async 'ボタン'() {
    const r = await convert(write('button.html', `<meta charset=utf-8><style>.w{background:#036;color:#fff}.icon{display:inline-block;width:80px;height:24px;background:url(b.png)}</style><form><p><input type=button value="下書き" class=w onclick="a()"><input type=submit value="次へ"><input type=submit><button type=button><b>計算</b>する</button><input type=image src=x.png alt="検索"></p><p><a href="#" class=icon title="ヘルプ"></a> <span onclick="b()" class=icon aria-label="閉じる"></span> <button></button><input type=hidden value="隠し値"></p><p><button><img src=y.png alt="印刷"></button></p></form>`));
    for (const t of ['下書き', '次へ', '送信', '計算する', '検索', 'ヘルプ', '閉じる', '印刷']) assert.ok(r.text.includes(`\u00a0${t}\u00a0`), t);
    assert.equal((r.doc.match(/<w:bdr /g) || []).length, 8); assert.doesNotMatch(r.text, /隠し値/); assert.doesNotMatch(r.doc, /w:val="FFFFFF"/);
  },
  async '空の入力欄の枠が行末でも残る'() {
    const r = await convert(write('blank.html', `<meta charset=utf-8><p>名前 <input></p><table><tr><td><input type=date></table><p>区分 <select><option></option><option>甲</option></select></p>`));
    // Wordは行末の空白に枠を描かないので、改行しない空白で終わらせる
    assert.equal((r.doc.match(/<w:bdr [^>]*\/>(?:(?!<w:t ).)*<w:t [^>]*>\u3000+\u00a0<\/w:t>/g) || []).length, 3);
  },
  async 'CSSで付けた文字と番号'() {
    const r = await convert(write('pseudo.html', `<!DOCTYPE html><html lang=ja><meta charset=utf-8><style>.must::after{content:"【必須】";color:#fff;background:#c00}.note::before{content:"※ "}.doc{counter-reset:ch}.doc h2{counter-increment:ch;counter-reset:se}.doc h2::before{content:"第" counter(ch) "章 "}.doc h3::before{counter-increment:se;content:counter(ch) "." counter(se) " "}ol.n,ol.n ol{list-style:none;counter-reset:i}ol.n li::before{counter-increment:i;content:counters(i,"-") "） "}.unit::after{content:attr(data-u)}.k::before{content:counter(k,upper-roman)}.k{counter-increment:k 4}.icon::before{content:"\\e001"}.off::before{content:"隠れた字";display:none}.alt::before{content:"→" / "矢印の説明"}.clear::after{content:"";display:table}.line::before{content:"独立行";display:block}.mk::before{content:"◆";position:absolute}</style><p class=must>名前</p><p class=note>注意</p><div class=doc><h2>あ</h2><h3>い</h3><h3>う</h3><h2>え</h2><h3>お</h3></div><ol class=n><li>親<ol><li>子<li>子2</ol><li>親2</ol><p class=unit data-u=円>100</p><p class=k>ローマ</p><p class=icon>絵</p><p class=off>表</p><p class=alt>次</p><p class=clear>終</p><p class=line>続き</p><div class=mk><p>印の段落</p></div><div class=mk></div><p><q>引用<q>内側</q></q></p>`));
    for (const t of ['名前【必須】', '※ 注意', '第1章 あ', '1.1 い', '1.2 う', '第2章 え', '2.1 お', '1） 親', '1-1） 子', '1-2） 子2', '2） 親2', '100円', 'IVローマ', '\n絵', '\n表', '→次', '独立行\n続き', '\n◆印の段落\n◆\n', '「引用『内側』」']) assert.ok(r.text.includes(t), t);
    assert.doesNotMatch(r.text, /矢印の説明|隠れた字/); assert.match(r.doc, /w:fill="CC0000"/);
  },
  async '埋め込みの目印と警告'() {
    const r = await convert(write('embed.html', `<meta charset=utf-8><style>.hide{display:none}</style><video title="手順" width=300 height=100><source src="https://example.com/a.mp4"></video><iframe src="https://example.com/map" title="地図"></iframe><canvas></canvas><audio controls></audio><iframe src="https://example.com/t" width=1 height=1 title="計測"></iframe><iframe src="https://example.com/h" class=hide title="非表示"></iframe><iframe title="空"></iframe><audio title="無音"></audio>`));
    for (const t of ['［動画：手順］', '［埋め込み：地図］', '［図］', '［音声］']) assert.ok(r.text.includes(t), t);
    assert.doesNotMatch(r.text, /計測|非表示|空|無音/); assert.match(r.note, /グラフなど4点/);
    assert.match(r.part('word/_rels/document.xml.rels'), /example\.com\/map/);
  },
  async 'PCの画面幅での表示'() {
    const r = await convert(write('wide.html', `<meta charset=utf-8><style>.sp{display:none}@media(max-width:800px){.pc{display:none}.sp{display:block}}@supports(display:block){@media(min-width:1000px){.nest{display:none}}}@media print{.pc{display:none}}</style><style media="(max-width:700px)">.pc{display:none}</style><p class=pc>広い画面の文</p><p class=sp>狭い画面の文</p><p class=nest>入れ子の文</p>`));
    assert.match(r.text, /広い画面の文/); assert.doesNotMatch(r.text, /狭い画面の文|入れ子の文/);
  },
  async '見えないメニューのアイコンと文字を残さない'() {
    const r = await convert(write('hidden.html', '<meta charset=utf-8><p>見える文</p><div style="visibility:hidden;background:#000"><a href="https://example.com/"><svg width=16 height=16><path d="M0 0h16v16z"/></svg></a><div>隠れた文<b>隠れた太字</b></div><p style="visibility:visible">中で見える文</p></div>'));
    assert.match(r.text, /見える文/); assert.match(r.text, /中で見える文/); assert.doesNotMatch(r.text, /隠れた/); assert.doesNotMatch(r.doc, /<w:drawing>/);
  },
  async '空のファイル'() { await convert(write('empty.html', '')); }
};
let failed = 0;
for (const [name, fn] of Object.entries(tests)) try { await fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n', e.message); }
try { assert.deepEqual(errors, []); assert.deepEqual(requests, []); console.log('ok   ページのエラーと外部への通信がない'); } catch (e) { failed++; console.log('FAIL', e.message); }
await browser.close();
process.exit(failed ? 1 : 0);
