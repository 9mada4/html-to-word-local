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
  const part = n => execFileSync('unzip', ['-p', p, n], { encoding: 'utf8', maxBuffer: 1e8 });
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
  async '空のファイル'() { await convert(write('empty.html', '')); }
};
let failed = 0;
for (const [name, fn] of Object.entries(tests)) try { await fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n', e.message); }
try { assert.deepEqual(errors, []); assert.deepEqual(requests, []); console.log('ok   ページのエラーと外部への通信がない'); } catch (e) { failed++; console.log('FAIL', e.message); }
await browser.close();
process.exit(failed ? 1 : 0);
