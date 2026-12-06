// agentfindings shot: 写真と置き方の数字。手元に Chrome か Edge が無ければ飛ばす。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findBrowser, shootExplain, parseList } from '../src/shot.mjs';

let browser = '';
try {
  browser = findBrowser();
} catch {
  browser = '';
}

test('番号の書き方', () => {
  assert.deepEqual(parseList('2'), [2]);
  assert.deepEqual(parseList('1,3-4'), [1, 3, 4]);
  assert.equal(parseList('all'), null);
  assert.throws(() => parseList('a'));
});

test('置き方の注意を数字で返し、写真を撮る', { skip: !browser && 'Chrome か Edge が無い', timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-shot-test-'));
  try {
    writeFileSync(join(dir, 'explain.json'), JSON.stringify({
      agentfindings: 'explain/1',
      title: '置き方の確かめ',
      scenes: [
        {
          title: 'わざと崩した場面',
          items: [
            { id: 'a', text: 'A', at: [0, 0] },
            { id: 'b', text: 'B', at: [0.5, 0.2] },
            { id: 'c', text: 'C', at: [6, 0] },
            { id: 'mid', text: '真ん中', at: [3, 0] },
            { kind: 'arrow', from: 'a', to: 'c', text: 'A から C' },
            { id: 'n', kind: 'note', text: '長い説明。'.repeat(12), size: [2, 0.4], at: [0, 2] },
            { id: 'f', kind: 'frame', at: [5.5, -0.5], size: [1, 1], text: '枠' },
          ],
        },
        { title: '広すぎる場面', items: [{ id: 'l', text: '左', at: [0, 0] }, { id: 'r', text: '右', at: [40, 0] }] },
        { title: '手順のある場面', items: [{ id: 'x', text: 'X', at: [0, 0] }, { id: 'y', text: 'Y', at: [3, 0], step: 2 }, { kind: 'arrow', from: 'x', to: 'y', step: 2 }] },
        { title: '配列の場面', items: [
          { id: 'buf', kind: 'array', at: [0, 0], cells: [1, 2, 3, 4, 'とても長い値が入っている'], cell: [0.5, 0.4], marks: [{ at: 0, text: 'head' }] },
          { kind: 'note', to: 'buf[1]', at: [5, 0.1], text: '右から 2 番目を指す（ほかの箱を横切る）' },
        ] },
        { title: '図の場面', point: '言いたいこと', drawio: 'fig.drawio.svg' },
        { title: 'コードの吹き出しの場面', items: [{ id: 'f', text: 'f', ref: 'f' }], callouts: [
          { id: 'ok', file: 'src/a.c', lines: '2', quote: 'int f(void) {', text: '正しい行' },
          { id: 'moved', file: 'src/a.c', lines: 3, quote: 'return 1;', text: '写した行と違う' },
          { id: 'far', file: 'src/a.c', lines: '40-41', text: 'ファイルに無い行' },
          { id: 'none', file: 'src/nope.c', lines: '1', text: '無いファイル' },
        ] },
      ],
    }));
    // draw.io の書き出しに似せた図。スクリプト・イベント・外へのリンクを混ぜて、外すことを見る
    const content = '<mxfile><diagram id="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
      '<object id="k" label="K" ref="no_such_function"><mxCell vertex="1" parent="1"><mxGeometry x="10" y="10" width="80" height="40" as="geometry"/></mxCell></object>' +
      '<mxCell id="e" edge="1" parent="1" source="k" target="k"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>';
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    writeFileSync(join(dir, 'fig.drawio.svg'), `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200px" height="100px" viewBox="0 0 200 100" content="${esc(content)}">` +
      '<script>window.__figRan = 1</script><style>body { display: none }</style>' +
      '<g data-cell-id="0"><g data-cell-id="1"><g data-cell-id="k" onclick="window.__figRan = 2"><rect x="10" y="10" width="80" height="40" fill="#dae8fc" stroke="#6c8ebf"/>' +
      '<switch><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="--p: fi\\78 ed; position: var(--p); inset: 0; background: red"><iframe src="http://example.invalid/"></iframe>K</div></foreignObject><text x="50" y="35">K</text></switch></g>' +
      '<g data-cell-id="e" style="position:/**/fi\\78 ed; color: red"><path d="M 90 30 L 150 30 L 150 80" fill="none" stroke="#000"/></g></g></g>' +
      '<a xlink:href="javascript:alert(1)"><text x="0" y="95">link</text></a><image href="http://example.invalid/x.png" width="1" height="1"/></svg>');
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'a.c'), ['// a', 'int f(void) {', '  return 0;', '}', ''].join('\n'));
    const r = await shootExplain(dir, { steps: 'all', out: join(dir, 'shots'), root: dir });
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.blockedRequests, []);
    assert.equal(r.shots.length, 7, '場面 1・2・4・5・6 と、場面 3 の手順 1・2');
    for (const s of r.shots) assert.ok(existsSync(s.image) && readFileSync(s.image).length > 1000, s.image);

    const kinds = (s) => s.problems.map((p) => p.kind);
    const s1 = r.shots[0];
    assert.ok(kinds(s1).includes('overlap'), '重なり');
    const ov = s1.problems.find((p) => p.kind === 'overlap');
    assert.deepEqual(ov.ids, ['a', 'b']);
    assert.equal(ov.move.id, 'b');
    assert.ok(s1.problems.some((p) => p.kind === 'cross' && p.ids[1] === 'mid'), '線が真ん中の箱を横切る');
    assert.ok(s1.problems.some((p) => p.kind === 'overflow' && p.ids[0] === 'n' && p.move.size[1] > 0.4), 'はみ出しと、要る高さ');
    assert.ok(s1.problems.some((p) => p.kind === 'frame-edge'), '枠の縁');
    const item = s1.items.find((x) => x.id === 'a');
    assert.deepEqual(item.at, [0, 0]);
    assert.ok(item.size[0] > 1, '大きさは at と同じ単位');

    assert.ok(kinds(r.shots[1]).includes('small'), '広すぎると文字が小さい');
    assert.ok(r.shots[1].scale < 0.75);

    assert.equal(r.shots[2].step, 1);
    assert.equal(r.shots[2].items.length, 1, '手順 1 では Y は出ていない');
    assert.equal(r.shots[3].arrows.length, 1);
    assert.equal(r.shots[2].scale, r.shots[3].scale, '手順を進めても大きさは変わらない');

    const s4 = r.shots[4];
    assert.ok(s4.problems.some((p) => p.kind === 'cross' && /配列「buf」のほかの箱 \[2\]/.test(p.text)), '同じ配列のほかの箱を横切る');
    assert.ok(s4.problems.some((p) => p.kind === 'overflow' && /\[4\] の値/.test(p.text) && p.move.cell[0] > 0.5), '値が箱に収まらず、要る幅を返す');
    const buf = s4.items.find((x) => x.id === 'buf');
    assert.equal(buf.kind, 'array');

    const s5 = r.shots[5];
    assert.equal(s5.figure, 'fig.drawio.svg');
    // スクリプト・onclick・iframe・外の画像・--p・var() の position・エスケープとコメントの position の 7 つ
    // （<style> も外すが、draw.io がいつも入れるので数えない）
    assert.ok(s5.problems.some((p) => /7 個外した/.test(p.text)), 'スクリプト・イベント・外へのリンクを外し、数を出す');
    assert.ok(s5.items.find((x) => x.id === 'k'), '<style> で画面を隠されない（部品が測れる）');
    assert.ok(s5.problems.some((p) => /「k」.*結べない/.test(p.text)), '結べない ref を言う');
    const k = s5.items.find((x) => x.id === 'k');
    assert.deepEqual(k.at, [0.1, 0.1], '部品の四角は形から取る（文の foreignObject の大きさを使わない）');
    assert.deepEqual(k.size, [0.8, 0.4]);
    assert.equal(s5.arrows.length, 1);
    assert.equal(s5.arrows[0].grounded, false);

    // コードの吹き出し: 今のファイルと比べて、行ずれ・無い行・読めないファイルを言う
    const s6 = r.shots[6];
    assert.deepEqual(s6.callouts.map((c) => c.id), ['ok', 'moved', 'far', 'none']);
    const co = s6.problems.filter((p) => p.kind === 'callout');
    assert.deepEqual(co.map((p) => p.ids[0]).sort(), ['far', 'moved', 'none']);
    assert.match(co.find((p) => p.ids[0] === 'moved').text, /3 行は「return 0;」で、写した行「return 1;」と違う/);
    assert.match(co.find((p) => p.ids[0] === 'far').text, /40 行が無い（src\/a\.c は 4 行）/);

    const saved = JSON.parse(readFileSync(r.layoutFile, 'utf8'));
    assert.equal(saved.agentfindings, 'shots/1');
    assert.equal(saved.problems, r.problems);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTML の図: 枠の中は外とつながらず、エラー・はみ出し・結べない印を言う', { skip: !browser && 'Chrome か Edge が無い', timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-shot-page-'));
  try {
    writeFileSync(join(dir, 'explain.json'), JSON.stringify({
      agentfindings: 'explain/1',
      scenes: [{ title: 'HTML の場面', html: 'page.html' }],
    }));
    writeFileSync(join(dir, 'page.html'), `<!doctype html><html><head><base href="http://example.invalid/"></head><body>
<div data-ref="no_such_function" style="width:120px">A</div>
<div data-claim="c9" data-step="2">B</div>
<div style="width:3000px">広すぎる</div>
<img src="http://example.invalid/x.png">
<script>
  fetch('http://example.invalid/leak').catch(() => {});
  const late = document.createElement('span');
  late.setAttribute('data-ref', 'made_later');
  late.textContent = 'later';
  document.body.appendChild(late);
  parent.document.title = 'x';
</script></body></html>`);
    const r = await shootExplain(dir, { steps: 'all', out: join(dir, 'shots') });
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.blockedRequests, [], '枠の中からの通信は、ブラウザに出る前に止まる');
    assert.equal(r.shots.length, 2, 'data-step="2" で手順が 2 つ');
    const [s1, s2] = r.shots;
    assert.equal(s1.page, 'page.html');
    assert.ok(s1.problems.some((p) => p.kind === 'script' && /HTML の中でエラー/.test(p.text)), '画面に触ろうとしたエラーを言う');
    assert.ok(s1.problems.some((p) => p.kind === 'overflow' && /枠に収まらない/.test(p.text)), 'はみ出し');
    assert.ok(s1.problems.some((p) => /「no_such_function」を図の関数に結べない/.test(p.text)), '結べない data-ref');
    assert.ok(s1.problems.some((p) => /「made_later」は HTML に直接書かれていない/.test(p.text)), '後から作った要素は結ばない');
    assert.ok(!s1.items.some((x) => x.claim === 'c9'), '手順 1 では data-step="2" の要素は出ていない');
    assert.ok(s2.items.some((x) => x.claim === 'c9'), '手順 2 で出る');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
