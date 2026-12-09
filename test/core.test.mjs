import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeText, normalizeValue, detectKind } from '../core/normalize.js';
import { collectInputs } from '../src/build.mjs';
import { buildModel, reach } from '../core/model.js';
import { parseMermaid } from '../core/mermaid.js';
import { modelToMarkdown } from '../core/markdown.js';
import { weakerConf, condText } from '../core/util.js';
import { placeInOrder, layoutGraph } from '../viewer/layout.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 例のフォルダを、画面と同じ読み方（解説が指す図も読む）で読む
const ex = (dir) => collectInputs([join(ROOT, 'examples', dir)]).map((inp, i) => normalizeText(`d${i}`, inp.name, inp.text, { assets: inp.assets }));

test('入力の種類を欄で見分ける', () => {
  const kinds = Object.fromEntries(ex('demo').map((d) => [d.name, d.kind]));
  assert.equal(kinds['status.json'], 'status');
  assert.equal(kinds['path-main-commit.json'], 'paths');
  assert.equal(kinds['callers-commit.json'], 'callers');
  assert.equal(kinds['context-run.json'], 'context');
  assert.equal(kinds['callees-helper.json'], 'callees');
  assert.equal(kinds['callers-commit.mmd'], 'mermaid');
  assert.equal(kinds['investigation.json'], 'investigation');
  const pg = Object.fromEntries(ex('postgres').map((d) => [d.name, d.kind]));
  assert.equal(pg['structure-access.json'], 'structure');
  assert.equal(pg['refs-rd_tableam.json'], 'refs');
  assert.equal(detectKind({ member: 'read', targets: [] }), 'targets');
  assert.equal(detectKind({ text: 'x', hits: [], pieces: [] }), 'logsite');
  assert.equal(detectKind({ foo: 1 }), 'unknown');
});

test('包んだ入力からコマンドを残す', () => {
  const d = normalizeValue('d0', 'x.json', { agentfindings: 'input/1', command: 'cli path a b --json', result: { from: 'a', to: 'b', found: true, path: [{ func: 'a', file: 'a.c', call_line: 3, confidence: 'high' }, { func: 'b' }], hops: 1, visited: 1 } });
  assert.equal(d.kind, 'path');
  assert.equal(d.command, 'cli path a b --json');
  assert.equal(d.edges.length, 1);
  assert.equal(d.edges[0].confidence, 'high');
});

test('空のファイルと壊れた JSON は誤りとして出す', () => {
  assert.equal(normalizeText('d0', 'e.json', '   ').notices[0].level, 'error');
  assert.equal(normalizeText('d0', 'b.json', '{ "a": ').notices[0].level, 'error');
});

test('callers の stop を、切った所と先を見ていない所に分ける', () => {
  const d = normalizeValue('d0', 'c.json', {
    word: 'f',
    depth: 2,
    callers: [
      { func: 'a', file: 'a.c', line: 1, call_line: 2, callers: [{ func: 'top', file: 't.c', line: 1, call_line: 5, stop: 'depth' }] },
      { func: 'b', file: 'b.c', line: 1, call_line: 2, stop: 'fanout' },
      { func: 'c', file: 'c.c', line: 1, call_line: 2, stop: 'no_callers' },
      { func: 'v', file: 'v.c', line: 1, call_line: 2, stop: 'visited' },
    ],
  });
  const byName = (n) => d.cuts.filter((c) => c.at && c.at.name === n);
  assert.equal(byName('top')[0].type, 'frontier');
  assert.equal(byName('b')[0].type, 'cut');
  assert.equal(byName('c').length, 0);
  assert.ok(d.nodes.some((n) => n.name === 'c' && n.entryGuess));
  assert.equal(byName('v').length, 0);
  assert.ok(d.edges.every((e) => e.confidence === null), 'callers に確かさは作らない');
});

test('同じ名前の定義が複数あり決まらないときは、1 つにまとめない', () => {
  const m = buildModel(ex('demo'));
  const commits = m.nodes.filter((n) => n.name === 'commit');
  assert.ok(commits.some((n) => n.file === 'lib/store.c'));
  assert.ok(commits.some((n) => n.file === 'lib/store2.c'));
  const amb = commits.find((n) => n.ambiguous);
  assert.ok(amb, '届く先の書かれていない commit は「どれか不明」になる');
  assert.deepEqual(amb.candidates, ['lib/store.c', 'lib/store2.c']);
});

test('確かさは弱いほうを取り、未評価で強くならない', () => {
  assert.equal(weakerConf('high', 'low'), 'low');
  assert.equal(weakerConf(null, 'medium'), 'medium');
  assert.equal(weakerConf('high', null), 'high');
  const mk = (id, conf) => normalizeValue(id, `${id}.json`, { from: 'a', to: 'b', found: true, path: [{ func: 'a', file: 'a.c', call_line: 3, confidence: conf }, { func: 'b' }], hops: 1, visited: 1 });
  const m = buildModel([mk('d0', 'high'), mk('d1', 'low')]);
  assert.equal(m.edges.length, 1);
  assert.equal(m.edges[0].confidence, 'low');
  assert.equal(m.edges[0].disagree, true);
  const c = normalizeValue('d2', 'c.json', { word: 'b', depth: 1, callers: [{ func: 'a', file: 'a.c', line: 1, call_line: 3 }] });
  const m2 = buildModel([c, mk('d3', 'medium')]);
  assert.equal(m2.edges.find((e) => e.kind === 'call').confidence, 'medium');
  const m3 = buildModel([c]);
  assert.equal(m3.edges[0].rated, false);
  assert.equal(m3.trust.unrated, 1);
});

test('ほかの入力が先を聞いていれば「未調査」は消え、「切った」は消えない', () => {
  const callers = normalizeValue('d0', 'c.json', { word: 'f', depth: 1, truncated: true, callers: [{ func: 'a', file: 'a.c', line: 1, call_line: 2 }] });
  const up = normalizeValue('d1', 'u.json', { word: 'a', depth: 1, callers: [{ func: 'main', file: 'm.c', line: 1, call_line: 9 }] });
  const m1 = buildModel([callers]);
  assert.ok(m1.cuts.some((c) => c.type === 'frontier' && m1.nodes.find((n) => n.id === c.node).name === 'a'));
  const m2 = buildModel([callers, up]);
  assert.ok(!m2.cuts.some((c) => c.type === 'frontier' && m2.nodes.find((n) => n.id === c.node).name === 'a'));
  assert.ok(m2.cuts.some((c) => c.type === 'cut'), '切った所は残る');
});

test('調査の記録を確かめる', () => {
  const m = buildModel(ex('demo'));
  const codes = m.lint.map((l) => `${l.code}:${l.ref && l.ref.claim ? l.ref.claim : ''}`);
  assert.ok(codes.includes('verified-without-evidence:c5'), '確かめ方の無い「確かめた」');
  assert.ok(codes.includes('evidence-not-in-output:c5'), 'ツールの答えに無い根拠');
  assert.ok(!codes.includes('verified-without-evidence:c1'));
  assert.ok(!codes.includes('evidence-not-in-output:c1'));
  assert.ok(codes.includes('stale-index:'));
  assert.equal(m.freshness.state, 'stale');
  assert.ok(m.nodes.every((n) => n.flags.stale), '古い索引の印はすべてのノードに付く');
});

test('索引の新しさが分からないときは、そう言う', () => {
  const m = buildModel([normalizeValue('d0', 'c.json', { word: 'f', depth: 1, callers: [] })]);
  assert.equal(m.freshness.state, 'unknown');
  assert.ok(m.lint.some((l) => l.code === 'no-status'));
});

test('結論は経路より強く言えない', () => {
  const p = normalizeValue('d0', 'p.json', { from: 'a', to: 'b', found: true, confidence: 'low', path: [{ func: 'a', file: 'a.c', call_line: 3, confidence: 'low' }, { func: 'b' }], hops: 1, visited: 1 });
  const inv = normalizeValue('d1', 'i.json', { agentfindings: 'investigation/1', title: 't', conclusion: { text: 'x', status: 'likely', confidence: 'high' } });
  const m = buildModel([p, inv]);
  assert.ok(m.lint.some((l) => l.code === 'conclusion-stronger-than-route'));
});

test('postgres の例: 関数ポインタの段は low のまま', () => {
  const m = buildModel(ex('postgres'));
  assert.equal(m.freshness.state, 'fresh');
  const low = m.edges.filter((e) => e.rated && e.confidence === 'low');
  assert.equal(low.length, 2);
  assert.ok(low.every((e) => e.kind === 'pointer'));
  assert.ok(m.routes.every((r) => r.confidence === 'low'));
  assert.equal(m.lint.filter((l) => l.level !== 'info').length, 0);
});

test('Mermaid を読む（確かさは未評価）', () => {
  const g = parseMermaid('---\ntitle: "x"\n---\nflowchart LR\n  a["a<br/>a.c"]\n  b[/"tbl<br/>t.c"/]\n  a -->|"#35;if X"| c\n  b -.->|"table"| a\n%% warning: stale index\n');
  assert.equal(g.title, 'x');
  assert.equal(g.edges[0].label, '#if X');
  assert.equal(g.edges[1].dashed, true);
  assert.equal(g.nodes.get('b').shape, 'table');
  const d = normalizeText('d0', 'g.mmd', '---\ntitle: "x"\n---\nflowchart LR\n  a["a<br/>a.c"] --> b["b<br/>b.c"]\n%% warning: the index is stale\n');
  assert.equal(d.stale, true);
  assert.ok(d.edges.every((e) => e.confidence === null));
});

test('上流・下流は矢印を辿るだけ', () => {
  const m = buildModel(ex('demo'));
  const helper = m.nodes.find((n) => n.name === 'helper');
  const up = reach(m, helper.id, 'up');
  const names = up.nodes.map((id) => m.nodes.find((n) => n.id === id).name);
  assert.ok(names.includes('run'));
  assert.ok(names.includes('main'));
  assert.ok(up.maxHops >= 2);
});

test('Markdown のまとめにも確かさと注意が残る', () => {
  const md = modelToMarkdown(buildModel(ex('demo')));
  assert.match(md, /索引が古い/);
  assert.match(md, /根拠不足（確かめた、とあるが根拠が足りない）/);
  assert.match(md, /high/);
  assert.match(md, /まだ分からないこと/);
});

test('#if の文に「たぶん」を落とさない', () => {
  assert.match(condText({ if: ['USE_FAST'], unset: ['USE_FAST'], likely: 'off' }), /たぶん無効/);
  assert.match(condText({ if: ['X'], built: 'no' }), /ビルドの設定で無効/);
});

test('配置: 順と間隔を守る', () => {
  const y = placeInOrder([0, 0, 0], [0, 10, 10]);
  assert.deepEqual(y, [-10, 0, 10]);
  const nodes = ['a', 'b', 'c', 'd'].map((id) => ({ id, w: 80, h: 30 }));
  const edges = [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd'], ['d', 'a']].map(([f, t], i) => ({ id: `e${i}`, from: f, to: t }));
  const r = layoutGraph(nodes, edges);
  const ps = [...r.nodes.values()];
  for (let i = 0; i < ps.length; i++)
    for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i];
      const b = ps[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.ok(!overlap, 'ノードが重ならない');
    }
  assert.equal(r.edges.size, 5, '輪があっても全部の辺に道がある');
});

test('自分で確かめたほうがいい所を重い順に出す', () => {
  const pg = buildModel(ex('postgres'));
  const texts = pg.attention.map((a) => a.text);
  assert.match(texts[0], /c4/, '結論が仮説に頼っていることが先頭');
  assert.ok(texts.some((t) => /2 段目.*low/.test(t)));
  assert.equal(new Set(texts).size, texts.length, '同じ文を重ねない');
  const demo = buildModel(ex('demo'));
  assert.match(demo.attention[0].text, /索引が古い/);
  const review = normalizeValue('dr', 'agentfindings.review.json', { agentfindings: 'review/1', claims: { c1: { verdict: 'wrong', comment: 'store2 のほう' } } });
  const withReview = buildModel([...ex('demo'), review]);
  assert.ok(withReview.attention.some((a) => /人が「違う」と付けた主張 c1/.test(a.text)));
});

test('フォルダの帯: 関数を帯の中に並べ、早く出る帯を先に。帯をまたぐ長い線の曲がり点も帯から出ない', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e', 'x'].map((id) => ({ id, w: 120, h: 40 }));
  const edges = [['a', 'b'], ['b', 'c'], ['c', 'd'], ['a', 'e'], ['e', 'd'], ['a', 'd'], ['x', 'd']].map(([from, to], i) => ({ id: `e${i}`, from, to }));
  const lanes = new Map([['a', 'ssl'], ['b', 'ssl'], ['c', 'ssl/record'], ['d', 'crypto/bio'], ['e', 'ssl/record'], ['x', '']]);
  for (const dir of ['LR', 'TB']) {
    const r = layoutGraph(nodes, edges, { dir, lanes });
    assert.deepEqual(r.lanes.map((l) => l.key), ['ssl', 'ssl/record', 'crypto/bio', ''], `${dir}: 入口の帯が先、場所の分からない帯は最後`);
    const span = (p) => (dir === 'LR' ? [p.y, p.y + p.h] : [p.x, p.x + p.w]);
    for (const [id, p] of r.nodes) {
      const l = r.lanes.find((x) => x.key === lanes.get(id));
      const [a, b] = span(p);
      assert.ok(a >= l.start && b <= l.start + l.size, `${dir}: ${id} は自分の帯の中`);
    }
    for (const [, p] of r.edges) for (const q of p.points) assert.ok(q[dir === 'LR' ? 1 : 0] >= 0 && q[dir === 'LR' ? 1 : 0] <= (dir === 'LR' ? r.height : r.width), `${dir}: 線は帯の並びの外へ出ない`);
  }
  assert.deepEqual(layoutGraph(nodes, edges, { lanes: new Map(nodes.map((n) => [n.id, 'one'])) }).lanes, [], '帯が 1 つなら帯にしない');
});

test('targets: by_position の場所（ファイルと行の並び）を線の根拠にし、メンバーはそのフォルダの帯に置く', async () => {
  const { laneKeys } = await import('../viewer/graph.js');
  const d = normalizeValue('t', 'targets.json', {
    member: 'ssl_read', struct: 'ssl_method_st',
    targets: [{ func: 'ssl3_read', def: { file: 'ssl/s3_lib.c', line: 4498 }, by_position: [{ file: 'ssl/ssl_local.h', line: 2126 }, { file: 'ssl/ssl_local.h', line: 2163 }], places: 2 }],
  });
  const e = d.edges.find((x) => x.label === 'set');
  assert.equal(e.ev.file, 'ssl/ssl_local.h');
  assert.equal(e.ev.line, 2126, '入れている所を根拠にする（前は空だった）');
  const m = buildModel([d, normalizeValue('c', 'c.json', { caller: 'x', file: 'lib/x.c', line: 1, callees: [{ name: 'memmove', call_line: 3, defs: 0, text: 'memmove(a, b, n);' }] })]);
  const lanes = laneKeys(m.nodes, 12, m.edges);
  const byName = (n) => lanes.get(m.nodes.find((x) => x.name === n || x.name.endsWith(n)).id);
  assert.equal(byName('.ssl_read'), 'ssl', 'メンバーは、関数を入れている所のフォルダ');
  assert.equal(byName('ssl3_read'), 'ssl');
  assert.equal(byName('memmove'), '', '定義の見つからない関数は「場所が分からない」のまま（根拠の行は呼ぶ側のファイル）');
});

test('自分で確かめたほうがいい所の「見た」は文から作るキーで覚え、Markdown にも [x] で残る', async () => {
  const { attentionKey } = await import('../core/lint.js');
  const demo = buildModel(ex('demo'));
  const first = demo.attention[0];
  assert.equal(attentionKey(first), attentionKey({ text: first.text }), '同じ文なら同じキー');
  assert.notEqual(attentionKey(first), attentionKey({ text: `${first.text}（変わった）` }), '文が変われば別のキー（見ていないに戻る）');
  const review = normalizeValue('dr', 'agentfindings.review.json', { agentfindings: 'review/1', checked: { [attentionKey(first)]: { text: first.text, at: '2026-12-08' }, bogus: { text: 'x' } } });
  const md = modelToMarkdown(buildModel([...ex('demo'), review]));
  assert.ok(md.includes(`- [x] ${first.text}`), '見た項目は [x]');
  assert.ok(md.includes(`人が見た: 1 / `));
  assert.ok(/- \[ \] /.test(md), '見ていない項目は [ ]');
});

test('コードの行への人のメモは、人の判断のファイルから読み、Markdown のまとめに出す', () => {
  const review = normalizeValue('dr', 'agentfindings.review.json', { agentfindings: 'review/1', lines: {
    k1: { file: 'src/main.c', line: 5, code: 'return fast_path(argc);', text: 'USE_FAST のときだけ\n通る', at: 'x' },
    bad: { file: '', line: 0, text: 'x' },
  } });
  const m = buildModel([...ex('demo'), review]);
  assert.deepEqual(Object.keys(m.review.lines), ['k1'], '場所の無いメモは読まない');
  const md = modelToMarkdown(m);
  assert.ok(md.includes('## コードの行への人のメモ'));
  assert.ok(md.includes('- src/main.c:5 `return fast_path(argc);` — USE_FAST のときだけ 通る'), md.split('\n').filter((l) => l.includes('main.c:5')).join('\n'));
});

test('結論を信じるか（人の判断）を読み、Markdown に出す', () => {
  const review = normalizeValue('dr', 'agentfindings.review.json', { agentfindings: 'review/1', verdict: { value: 'caveats', comment: 'USE_FAST を定義しないビルドに限る', at: 'x' } });
  const md = modelToMarkdown(buildModel([...ex('demo'), review]));
  assert.ok(md.includes('- 人の判断（結論）: 条件付きで信じる — USE_FAST を定義しないビルドに限る'));
  const bad = normalizeValue('dr', 'agentfindings.review.json', { agentfindings: 'review/1', verdict: { value: 'maybe' } });
  assert.equal(buildModel([...ex('demo'), bad]).review.verdict, undefined, '知らない値は読まない');
});

test('人が判断を付けたあとで主張の文が書き換わったら、見直す所に出す', () => {
  const demo = buildModel(ex('demo'));
  const c1 = demo.investigation.claims.find((c) => c.id === 'c1');
  const same = normalizeValue('dr', 'agentfindings.review.json', { agentfindings: 'review/1', claims: { c1: { verdict: 'agree', text: c1.text } } });
  assert.ok(!buildModel([...ex('demo'), same]).attention.some((a) => /書き換わった/.test(a.text)), '同じ文なら出さない');
  const old = normalizeValue('dr', 'agentfindings.review.json', { agentfindings: 'review/1', claims: { c1: { verdict: 'agree', text: '前の文' } } });
  const m = buildModel([...ex('demo'), old]);
  assert.ok(m.attention.some((a) => /人が「同意」を付けた主張 c1 は、そのあとで文が書き換わった/.test(a.text)));
  assert.ok(modelToMarkdown(m).includes('判断のあとで主張の文が書き換わった'));
});

test('セッション: 見ていた状態をファイルの形にして戻し、知らない値は捨てる', async () => {
  const { stateToPlain, plainToState, cleanSession, sameFolderKey, sessionFileName } = await import('../core/session.js');
  const st = { tab: 'explain', tabOpts: { route: 'r1' }, sel: { type: 'node', id: 'n1' }, hiddenDocs: new Set(['d2']), coreOnly: false, hideTrivial: true, showCuts: true, showFrontier: false, labels: false, dir: 'TB', view: { k: 0.8, tx: -10, ty: 5, fitted: false }, code: { file: 'a/b.c', line: 12 }, explainPos: { i: 0, s: 1, step: 2 }, codeRoot: 'C:/x' };
  const back = plainToState(JSON.parse(JSON.stringify(stateToPlain(st))));
  assert.equal(back.tab, 'explain');
  assert.deepEqual(back.tabOpts, { route: 'r1' });
  assert.deepEqual([...back.hiddenDocs], ['d2']);
  assert.deepEqual(back.explainPos, { i: 0, s: 1, step: 2 });
  assert.deepEqual(back.code, { file: 'a/b.c', line: 12 });
  assert.equal(back.dir, 'TB');
  const s = cleanSession({ agentfindings: 'session/1', folder: 'C:\\w\\inv', inv: 'q1', states: { q1: { tab: 'nope', sel: { type: 'evil', id: 'x' }, code: { file: 'f.c', line: -3 } } }, layout: { v: 2 }, marks: { lineMarks: [{ uri: 'f.c', line: 3 }, 'bad'] } });
  assert.equal(s.states.q1.tab, 'summary', '知らないタブは概要');
  assert.equal(s.states.q1.sel, null, '知らない選び方は捨てる');
  assert.equal(s.states.q1.code.line, 1);
  assert.deepEqual(s.marks.lineMarks, [{ uri: 'f.c', line: 3 }]);
  assert.equal(cleanSession({ agentfindings: 'review/1' }), null, 'ほかの形は読まない');
  assert.equal(sameFolderKey('C:\\w\\inv\\'), sameFolderKey('c:/w/inv'));
  assert.equal(sessionFileName('C:/work/openssl-work'), 'openssl-work.afsession.json');
  // ネットワークの場所は、開いただけでそのサーバーへサインインしに行くので捨てる
  const net = cleanSession({ agentfindings: 'session/1', folder: '\\\\evil\\s', root: '//evil/r', states: { a: { codeRoot: '\\\\?\\C:\\x' } } });
  assert.deepEqual([net.folder, net.root, net.states.a.codeRoot], ['', '', '']);
  assert.equal(cleanSession({ agentfindings: 'session/1', folder: 'C:\\work\\inv' }).folder, 'C:\\work\\inv');
});

test('1 行に JSON が 1 つずつ並ぶ入力は、その形だと言い、根拠の書き場所を案内する', () => {
  const d = normalizeText('d0', 'rg.jsonl', '{"type":"begin"}\n{"type":"match","data":{}}\n{"type":"end"}\n');
  assert.equal(d.notices[0].level, 'error');
  assert.match(d.notices[0].text, /1 行に JSON が 1 つずつ/);
  assert.match(d.notices[0].text, /evidence/);
  // ただ壊れた JSON は、これまでどおり位置を言う
  assert.match(normalizeText('d0', 'x.json', '{"a": 1,,}').notices[0].text, /JSON として読めない/);
});

test('ひな形の書き方の例は、残っていれば check が知らせ、例の主張は確かめたとは出ない', async () => {
  const { investigationSkeleton, exampleFieldsLeft } = await import('../core/investigation.js');
  assert.deepEqual(exampleFieldsLeft(investigationSkeleton('t', 'q')), []);
  const ex1 = investigationSkeleton('t', 'q', { example: true });
  assert.ok(ex1.claims.every((c) => c.status !== 'verified'));
  const m = buildModel([normalizeValue('d0', 'i.json', ex1)]);
  const l = m.lint.find((x) => x.code === 'example-left');
  assert.ok(l);
  assert.match(l.text, /claims/);
  const done = { ...ex1, claims: [{ ...ex1.claims[0], text: 'A は B を呼ぶ' }] };
  assert.ok(!exampleFieldsLeft(done).includes('claims'));
});
