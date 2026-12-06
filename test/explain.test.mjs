import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeText, normalizeValue } from '../core/normalize.js';
import { collectInputs } from '../src/build.mjs';
import { buildModel } from '../core/model.js';
import { modelToMarkdown } from '../core/markdown.js';
import { parseRef, explainCounts, splitTarget, cellIndex, parseDrawio, parseHtmlPage } from '../core/explain.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 画面と同じ読み方（解説が指す draw.io の図も読む）
const pg = () => collectInputs([join(ROOT, 'examples', 'postgres')]).map((inp, i) => normalizeText(`d${i}`, inp.name, inp.text, { assets: inp.assets }));

const explain = (scenes, extra = {}) => normalizeValue('x', 'explain.json', { agentfindings: 'explain/1', title: 'T', scenes, ...extra });

test('解説の形を見分けて読む', () => {
  const d = explain([{ title: 'S', items: [{ id: 'a', text: 'A' }, { from: 'a', to: 'a' }, { kind: 'code', file: 'x.c', lines: '3-5', mark: [4], text: 'int x;' }] }]);
  assert.equal(d.kind, 'explain');
  const items = d.explain.scenes[0].items;
  assert.deepEqual(items.map((it) => it.kind), ['box', 'arrow', 'code']);
  assert.deepEqual(items[2].range, [3, 5]);
  assert.deepEqual(items[2].copied, ['int x;']);
  assert.deepEqual(d.explain.problems, []);
});

test('ref の書き方', () => {
  assert.deepEqual(parseRef('heap_insert'), { func: 'heap_insert', file: '', line: 0 });
  assert.deepEqual(parseRef('f@src/a.c'), { func: 'f', file: 'src/a.c', line: 0 });
  assert.deepEqual(parseRef('src/a.c:12'), { func: '', file: 'src/a.c', line: 12 });
  assert.equal(parseRef(''), null);
});

test('指す先が無い・id が重なる・知らない種類は、黙らずに言う', () => {
  const d = explain([{ title: 'S', items: [{ id: 'a' }, { id: 'a' }, { kind: 'arrow', from: 'a', to: 'nope' }, { kind: 'star' }, { kind: 'code', file: 'x.c' }] }]);
  const p = d.explain.problems.join('\n');
  assert.match(p, /重なっている/);
  assert.match(p, /「nope」がこの場面に無い/);
  assert.match(p, /知らない種類「star」/);
  assert.match(p, /file と lines が要る/);
  assert.equal(d.explain.scenes[0].items.find((it) => it.kind === 'arrow').broken, true);
});

test('postgres の例: 入力の矢印に当たる線だけが確かさを持ち、ほかは描いた線になる', () => {
  const m = buildModel(pg());
  assert.equal(m.explains.length, 1);
  const ex = m.explains[0];
  assert.deepEqual(ex.problems, []);
  // draw.io の図の場面は下の別のテストで見る
  const arrows = ex.scenes.filter((s) => !s.figure).flatMap((s) => s.items.filter((it) => it.kind === 'arrow'));
  const pointer = arrows.find((a) => a.from === 'tti' && a.to === 'hti');
  assert.ok(pointer.edge, '関数ポインタの段は入力の矢印に当たる');
  assert.equal(pointer.confidence, 'low', '確かさは入力のまま（low を強くしない）');
  const drawn = arrows.filter((a) => !a.edge);
  assert.equal(drawn.length, 1, '入力に無い線は 1 本（rd_tableam が指す表）');
  assert.equal(drawn[0].to, 'tbl');
  const c = explainCounts({ ...ex, scenes: ex.scenes.filter((s) => !s.figure) });
  assert.equal(c.drawn, 1);
  assert.equal(c.grounded, arrows.length - 1);
  // 吹き出しは主張の状態を持つ
  const notes = ex.scenes.flatMap((s) => s.items.filter((it) => it.kind === 'note'));
  assert.ok(notes.some((n) => n.claim === 'c4' && n.claimStatus === 'hypothesis'));
  assert.ok(notes.some((n) => !n.claim && !n.claimStatus), '主張に結ばない吹き出しもある');
  // 描いた線はチェック結果にも数で出る（図の場面の線も含めて）
  const all = explainCounts(ex);
  assert.ok(m.lint.some((l) => l.code === 'explain-drawn' && new RegExp(`${all.drawn} 本`).test(l.text)));
});

test('同じ名前の関数に結ぶ箱は、勝手に選ばない', () => {
  const docs = [...pg(), explain([{ title: 'S', items: [{ id: 'a', ref: 'no_such_function_here' }] }])];
  const m = buildModel(docs);
  const box = m.explains.find((x) => x.doc === 'x').scenes[0].items[0];
  assert.equal(box.node, null);
  assert.match(box.refNote, /図に無い/);
});

test('記録に無い主張を指す吹き出しはチェック結果に出る', () => {
  const docs = [...pg(), explain([{ title: 'S', items: [{ id: 'a' }, { kind: 'note', to: 'a', claim: 'c99', text: 't' }] }])];
  const m = buildModel(docs);
  assert.ok(m.lint.some((l) => l.code === 'explain-problem' && /c99/.test(l.text)));
});

test('Markdown に場面と吹き出しの確かさを書く', () => {
  const md = modelToMarkdown(buildModel(pg()));
  assert.match(md, /## 解説: INSERT が heap にタプルを書くまで/);
  assert.match(md, /\[仮説 c4\]/);
  assert.match(md, /\[説明・確かめていない\]/);
  assert.match(md, /描いた線（ツールの出力に無い）が 1 本/);
});

test('配列: 値・名前・添字・目印と、箱を「id[添字]」で指す', () => {
  const d = explain([{ title: 'S', items: [
    { id: 'buf', kind: 'array', cells: [3, { v: 4, name: 'len', tone: 'accent' }, '0x1'], marks: [{ at: 1, text: 'head' }, { at: 7, text: 'x' }] },
    { id: 'st', kind: 'array', cells: [1, 2], index: ['+0', '+4'], names: ['a', 'b'], widths: [1, 2], dir: 'col' },
    { kind: 'note', to: 'buf[2]', text: 'n' },
    { kind: 'note', to: 'st[+4]', text: 'n' },
    { kind: 'arrow', from: 'buf[len]', to: 'st[a]' },
    { kind: 'arrow', from: 'buf[9]', to: 'st' },
  ] }]);
  const [buf, st] = d.explain.scenes[0].items;
  assert.deepEqual(buf.cells.map((c) => c.v), ['3', '4', '0x1']);
  assert.deepEqual(buf.indexLabels, ['0', '1', '2']);
  assert.deepEqual(buf.marks, [{ cell: 1, text: 'head', tone: '' }]);
  assert.equal(st.dir, 'col');
  assert.deepEqual(st.cells.map((c) => [c.name, c.w]), [['a', 1], ['b', 2]]);
  assert.equal(cellIndex(st, '+4'), 1);
  assert.equal(cellIndex(buf, 'len'), 1);
  assert.deepEqual(splitTarget('buf[len]'), { base: 'buf', key: 'len' });
  const p = d.explain.problems.join('\n');
  assert.match(p, /目印「x」の指す \[7\] が無い/);
  assert.match(p, /「buf\[9\]」がこの場面に無い/);
  assert.equal(d.explain.problems.length, 2, '正しく指したものは問題にしない');
});

test('postgres の例: 表の欄から関数への線は、入力の「表への登録」の矢印に当たる', () => {
  const m = buildModel(pg());
  const scene = m.explains[0].scenes.find((s) => s.id === 'table');
  const tbl = scene.items.find((it) => it.id === 'tbl');
  assert.ok(tbl.node, '配列は ref で表のノードに結ぶ');
  const ar = scene.items.find((it) => it.kind === 'arrow');
  assert.equal(ar.from, 'tbl[.tuple_insert]');
  assert.ok(ar.edge, '欄から出る線は、表のノードから出る矢印として見る');
  assert.equal(ar.rated, false, '表への登録は確かさ未評価のまま');
});

test('draw.io の図: 部品の ref と claim を結び、線は両端が結んだ部品で入力の矢印があるときだけ確かさを持つ', () => {
  const m = buildModel(pg());
  const scene = m.explains[0].scenes.find((s) => s.id === 'branch');
  assert.equal(scene.figure.file, 'branch.drawio.svg');
  assert.ok(scene.figure.svg.length > 1000);
  assert.equal(scene.point.length > 0, true, '言いたいことを 1 行で出す');
  const boxes = scene.items.filter((it) => it.kind === 'box');
  assert.deepEqual(boxes.map((b) => b.id).sort(), ['exec', 'hi', 'hti', 'tti']);
  assert.ok(boxes.every((b) => b.node), '関数の部品は図の関数に結ぶ');
  const ars = scene.items.filter((it) => it.kind === 'arrow');
  assert.deepEqual(ars.filter((a) => a.edge).map((a) => a.id).sort(), ['e1', 'e5'], '入力の矢印に当たる線');
  assert.ok(ars.find((a) => a.id === 'e2' && !a.edge), 'ひし形へ描いた線は描いた線');
  const note = scene.items.find((it) => it.kind === 'note');
  assert.equal(note.claim, 'c4');
  assert.equal(note.claimStatus, 'hypothesis');
  assert.match(modelToMarkdown(m), /図: `branch\.drawio\.svg`（draw\.io）/);
});

test('draw.io の図: 読めない・図が入っていない・圧縮・ページが多いは、黙らずに言う', () => {
  const svg = (content) => `<svg xmlns="http://www.w3.org/2000/svg" content="${content.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"><g/></svg>`;
  assert.match(parseDrawio('not svg').problems[0], /SVG として読めない/);
  assert.match(parseDrawio('<svg></svg>').problems[0], /図が入っていない/);
  assert.match(parseDrawio(svg('<mxfile><diagram>7ZXBbq</diagram></mxfile>')).problems[0], /圧縮/);
  const two = parseDrawio(svg('<mxfile><diagram><mxGraphModel><root><object id="a" label="&lt;b&gt;f&lt;/b&gt;" ref="f@a.c"><mxCell vertex="1"/></object></root></mxGraphModel></diagram><diagram><mxGraphModel/></diagram></mxfile>'));
  assert.match(two.problems[0], /ページが 2 枚/);
  assert.deepEqual(two.cells, [{ id: 'a', label: 'f', vertex: true, edge: false, source: '', target: '', ref: 'f@a.c', claim: '' }]);
  const d = explain([{ title: 'S', drawio: 'nope.svg', items: [{ id: 'x' }] }]);
  const p = d.explain.problems.join('\n');
  assert.match(p, /items を描かない/);
  assert.match(p, /「nope\.svg」を読めない/);
});

test('人が場面に付けたこと（隠す・名前・意図と違う）を読み、まとめに出す。空のものは捨てる', () => {
  const review = normalizeValue('dr', 'agentfindings.review.json', {
    agentfindings: 'review/1',
    scenes: {
      'explain.json#branch': { verdict: 'wrong', comment: '表を先に見せたい', title: '表で決まる', hidden: true, at: 't' },
      'explain.json#heap': { at: 't' },
      'explain.json#table': { verdict: 'maybe', hidden: 'yes' },
    },
  });
  assert.deepEqual(Object.keys(review.review.scenes), ['explain.json#branch'], '空・知らない値は捨てる');
  const m = buildModel([...pg(), review]);
  const md = modelToMarkdown(m);
  assert.match(md, /\*\*人の判断: 意図と違う\*\* — 表を先に見せたい/);
  assert.match(md, /人が付けた題: 表で決まる/);
  assert.match(md, /人が画面で隠した/);
});

test('図のファイルは、解説のフォルダの中だけから読む（外を指すリンクはたどらない）', (t) => {
  const outside = mkdtempSync(join(tmpdir(), 'agentfindings-outside-'));
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-link-'));
  try {
    writeFileSync(join(outside, 'secret.svg'), '<svg>secret</svg>');
    writeFileSync(join(dir, 'inside.svg'), '<svg>inside</svg>');
    // ファイルへのリンクと、フォルダへのリンク（Windows では権限の要らない junction）の両方を試す
    let links = 0;
    try {
      symlinkSync(join(outside, 'secret.svg'), join(dir, 'link.svg'), 'file');
      links++;
    } catch {
      /* Windows で権限が無い */
    }
    try {
      symlinkSync(outside, join(dir, 'sub'), 'junction');
      links++;
    } catch {
      /* 作れない */
    }
    if (!links) {
      t.skip('リンクを作れない');
      return;
    }
    writeFileSync(join(dir, 'explain.json'), JSON.stringify({ agentfindings: 'explain/1', scenes: [{ drawio: 'inside.svg' }, { drawio: 'link.svg' }, { drawio: 'sub/secret.svg' }, { drawio: '../x.svg' }] }));
    const [inp] = collectInputs([dir]);
    assert.deepEqual(Object.keys(inp.assets), ['inside.svg']);
  } finally {
    rmSync(outside, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('コードの吹き出し: 場所と主張を読み、手順を数え、まとめに出す', () => {
  const m = buildModel(pg());
  const sc = m.explains[0].scenes.find((s) => s.id === 'heap');
  assert.deepEqual(sc.callouts.map((c) => [c.id, c.range, c.step]), [['fetch', [257, 257], 1], ['call', [263, 264], 2], ['page', [2179, 2182], 3]]);
  assert.equal(sc.steps, 3, '吹き出しの手順も場面の手順に入る');
  assert.equal(sc.callouts[1].claimStatus, 'verified', '主張に結んだ吹き出しは、その状態を持つ');
  assert.equal(sc.callouts[0].claimStatus, undefined);
  assert.equal(sc.callouts[1].copied.length, 2, '写した行');
  const c = explainCounts(m.explains[0]);
  assert.equal(c.callouts, 3);
  assert.equal(c.calloutsOnClaims, 1);
  assert.match(modelToMarkdown(m), /`src\/backend\/access\/heap\/heapam_handler\.c:263-264` \[確かめた c2\] ここで/);
  const bad = explain([{ title: 'S', callouts: [{ id: 'x', text: 't' }, { file: 'a.c', lines: '3-1', text: 'u' }] }]);
  assert.match(bad.explain.problems.join('\n'), /吹き出し「x」に file と lines が要る/);
  assert.deepEqual(bad.explain.scenes[0].callouts[0].range, [3, 3], '逆さの範囲は始まりの行だけ');
});

test('HTML の図: data-ref・data-claim・data-step を拾い、スクリプトとコメントの中は見ない', () => {
  const pg1 = parseHtmlPage(`<div data-ref="heap_insert" data-step='3'>a</div><span data-claim=c4>b</span>
<p data-ref="f@a.c" DATA-STEP="2" title="x > y"></p><div data-ref="heap_insert"></div>
<!-- <div data-ref="in_comment"></div> --><script>el.innerHTML = '<div data-ref="in_script" data-step="9">'</script>
<style>[data-ref="in_style"]{}</style><div data-ref="&amp;amp" data-step="x"></div>`);
  assert.deepEqual(pg1.refs, ['heap_insert', 'f@a.c', '&amp']);
  assert.deepEqual(pg1.claims, ['c4']);
  assert.equal(pg1.steps, 3);

  const m = buildModel(pg());
  const sc = m.explains[0].scenes.find((s) => s.id === 'flow');
  assert.equal(sc.page.file, 'flow.html');
  assert.equal(sc.steps, 4);
  assert.deepEqual(sc.items.filter((it) => it.kind === 'box').map((it) => [it.key, !!it.node]), [['ExecInsert', true], ['table_tuple_insert', true], ['heapam_tuple_insert', true], ['heap_insert', true]]);
  assert.equal(sc.items.find((it) => it.kind === 'note').claimStatus, 'hypothesis', 'data-claim は主張の状態を持つ');
  assert.match(modelToMarkdown(m), /図: `flow.html`（HTML。図の中は描いたもので、確かめていない）/);

  const d = explain([{ title: 'S', html: 'nope.html', drawio: 'x.svg', items: [{ id: 'x' }], seconds: 5 }]);
  const p = d.explain.problems.join('\n');
  assert.match(p, /HTML の中に描く/);
  assert.match(p, /どちらか 1 つ/);
  assert.match(p, /「nope.html」を読めない/);
  assert.equal(d.explain.scenes[0].seconds, 5);
});

test('HTML の図のファイルは、解説のフォルダの中の .html だけを読む', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-page-'));
  try {
    writeFileSync(join(dir, 'a.html'), '<p data-ref="f">a</p>');
    writeFileSync(join(dir, 'b.txt'), 'secret');
    writeFileSync(join(dir, 'explain.json'), JSON.stringify({ agentfindings: 'explain/1', scenes: [{ html: 'a.html' }, { html: 'b.txt' }, { html: '../x.html' }] }));
    const [inp] = collectInputs([dir]);
    assert.deepEqual(Object.keys(inp.assets), ['a.html']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
