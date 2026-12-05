// レビューで見つかった不具合が戻らないことを確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeValue } from '../core/normalize.js';
import { buildModel } from '../core/model.js';
import { collectInputs } from '../src/build.mjs';

const callers = (id, word, rows, depth = 1) => normalizeValue(id, `${id}.json`, { word, depth, callers: rows });
const callees = (id, caller, file, list) => normalizeValue(id, `${id}.json`, { caller, file, line: 1, depth: 1, callees: list });
const frontierOf = (m, name, dir) => m.cuts.filter((c) => c.type === 'frontier' && c.dir === dir && m.nodes.find((n) => n.id === c.node).name === name);

test('context の呼び出し先・呼び出し元で、ほかの入力の「未調査」を消さない', () => {
  const a = callers('d0', 'foo', [{ func: 'bar', file: 'b.c', line: 1, call_line: 2 }]);
  const ctx = normalizeValue('d1', 'ctx.json', { func: 'baz', def: { file: 'z.c', line: 1, kind: 'func' }, body: [], callees: [{ name: 'bar', call_line: 3, def: { file: 'b.c', line: 1 }, defs: 1, confidence: 'high' }], callers: [], sections: [] });
  assert.equal(frontierOf(buildModel([a, ctx]), 'bar', 'up').length, 1, 'bar の上は誰も聞いていない');
  const b = callees('d2', 'qux', 'q.c', [{ name: 'leaf', call_line: 2, def: { file: 'l.c', line: 1 }, defs: 1, confidence: 'high', follow: true }]);
  const ctx2 = normalizeValue('d3', 'ctx2.json', { func: 'other', def: { file: 'o.c', line: 1, kind: 'func' }, body: [], callees: [], callers: [{ func: 'leaf', file: 'l.c', line: 1, call_line: 5 }], sections: [] });
  assert.equal(frontierOf(buildModel([b, ctx2]), 'leaf', 'down').length, 1, 'leaf の下は誰も聞いていない');
  const ctxLeaf = normalizeValue('d4', 'ctx3.json', { func: 'leaf', def: { file: 'l.c', line: 1, kind: 'func' }, body: [], callees: [], callers: [], sections: [] });
  assert.equal(frontierOf(buildModel([b, ctxLeaf]), 'leaf', 'down').length, 0, 'leaf の context なら下を聞いた');
});

test('近さで選んだだけのファイルを、同じ名前を見分ける決め手にしない', () => {
  const m = buildModel([callers('d0', 'foo', [{ func: 'a', file: 'x/a.c', line: 1, call_line: 2, reaches: 'x/foo.c?' }, { func: 'b', file: 'y/b.c', line: 1, call_line: 2, reaches: 'y/foo.c?' }])]);
  const foos = m.nodes.filter((n) => n.name === 'foo');
  assert.equal(foos.length, 1, '推測のファイルで分けない');
  assert.equal(foos[0].file, '', 'ファイルは決めない');
  assert.equal(m.edges.filter((e) => e.to === foos[0].id).length, 2, '呼び出し元が分かれない');
});

test('記録の inputs から、フォルダの外や入力でないファイルを読まない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-'));
  try {
    mkdirSync(join(dir, 'inv'));
    writeFileSync(join(dir, 'secret.json'), '{"key":"x"}');
    writeFileSync(join(dir, 'inv', 'id_rsa'), 'PRIVATE');
    writeFileSync(join(dir, 'inv', 'ok.json'), JSON.stringify({ word: 'f', depth: 1, callers: [] }));
    writeFileSync(join(dir, 'inv', 'r.json'), JSON.stringify({ agentfindings: 'investigation/1', inputs: ['../secret.json', 'id_rsa', 'ok.json', join(dir, 'secret.json')] }));
    const names = collectInputs([join(dir, 'inv', 'r.json')]).map((i) => i.name).sort();
    assert.deepEqual(names, ['ok.json', 'r.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('gtags の索引が無ければ「新しい」と言わない', () => {
  const st = normalizeValue('d0', 's.json', { root: '/r', gtags: { installed: true, indexed: false }, ctags: { indexed: true, freshness: 'fresh' }, rg: true });
  const m = buildModel([st]);
  assert.equal(m.freshness.state, 'unknown');
  assert.ok(m.lint.some((l) => l.code === 'index-missing' && l.level === 'warn'));
});

test('知らない確かさの値は未評価にする', () => {
  const d = callees('d0', 'f', 'f.c', [{ name: 'g', call_line: 2, def: { file: 'g.c', line: 1 }, defs: 1, confidence: 'HIGH' }, { name: 'h', call_line: 3, def: { file: 'h.c', line: 1 }, defs: 1, confidence: 'sure' }]);
  const m = buildModel([d]);
  assert.equal(m.edges.find((e) => m.nodes.find((n) => n.id === e.to).name === 'g').confidence, 'high');
  assert.equal(m.edges.find((e) => m.nodes.find((n) => n.id === e.to).name === 'h').rated, false);
  assert.ok(d.notices.some((n) => /知らない確かさ/.test(n.text)));
  assert.ok(!Number.isNaN(m.trust.high));
});

test('別の関数の同じ名前の引数をまとめない', () => {
  const m = buildModel([
    callees('d0', 'f1', 'x.c', [{ name: 'cb', call_line: 2, param: 1, defs: 0, confidence: 'low' }]),
    callees('d1', 'f2', 'y.c', [{ name: 'cb', call_line: 2, param: 1, defs: 0, confidence: 'low' }]),
  ]);
  assert.equal(m.nodes.filter((n) => n.kind === 'param').length, 2);
});

test('impact の via は、同じ名前が複数あれば決めない', () => {
  const d = normalizeValue('d0', 'i.json', {
    word: 'w',
    kind: 'func',
    defs: [{ file: 'w.c', line: 1 }],
    levels: [
      { depth: 1, funcs: [{ func: 's', file: 'a.c', line: 1, via: 'w' }, { func: 's', file: 'b.c', line: 1, via: 'w' }] },
      { depth: 2, funcs: [{ func: 'top', file: 't.c', line: 1, via: 's' }] },
    ],
    total_funcs: 3,
  });
  const m = buildModel([d]);
  const top = m.nodes.find((n) => n.name === 'top');
  const target = m.nodes.find((n) => n.id === m.edges.find((e) => e.from === top.id).to);
  assert.equal(target.ambiguous, true, 'top → s は、どちらの s か決めない');
});

test('行の無い根拠・空の根拠では「確かめた」にしない', () => {
  const inv = normalizeValue('d0', 'i.json', { agentfindings: 'investigation/1', claims: [{ id: 'c1', text: 't', status: 'verified', how: 'x', evidence: [{ file: 'nothere.c' }] }, { id: 'c2', text: 't', status: 'verified', how: 'x', evidence: [{}, ''] }] });
  const m = buildModel([inv]);
  const codes = m.lint.map((l) => `${l.code}:${l.ref ? l.ref.claim : ''}`);
  assert.ok(codes.includes('verified-without-evidence:c1'));
  assert.ok(codes.includes('evidence-without-line:c1'));
  assert.ok(codes.includes('verified-without-evidence:c2'));
});

test('根拠の位置はパスが全部合うときだけ「ツールの答えにある」とする', () => {
  const c = callers('d0', 'f', [{ func: 'a', file: 'src/x/a.c', line: 1, call_line: 10 }]);
  const inv = normalizeValue('d1', 'i.json', { agentfindings: 'investigation/1', claims: [{ id: 'c1', text: 't', status: 'read', evidence: ['a.c:10'] }, { id: 'c2', text: 't', status: 'read', evidence: ['src/x/a.c:10'] }] });
  const codes = buildModel([c, inv]).lint.map((l) => `${l.code}:${l.ref ? l.ref.claim : ''}`);
  assert.ok(codes.includes('evidence-not-in-output:c1'));
  assert.ok(!codes.includes('evidence-not-in-output:c2'));
});

test('名前だけのメモや読んだ範囲を、同じ名前の別の関数に付けない', () => {
  const c = callers('d0', 'x', [{ func: 'foo', file: 'a.c', line: 1, call_line: 2 }, { func: 'foo', file: 'b.c', line: 1, call_line: 3 }]);
  const inv = normalizeValue('d1', 'i.json', { agentfindings: 'investigation/1', notes: [{ target: { func: 'foo' }, text: 'メモ' }], reads: [{ file: '', func: 'foo', start: 1, end: 5 }] });
  const m = buildModel([c, inv]);
  assert.ok(m.nodes.filter((n) => n.name === 'foo').every((n) => !n.notes.length && !n.reads.length));
  assert.ok(m.lint.some((l) => l.code === 'note-unplaced'));
});

test('ほかの入力が先を聞いて消した「未調査」は、どの入力が聞いたかを残す', () => {
  const a = callers('d0', 'f', [{ func: 'a', file: 'a.c', line: 1, call_line: 2 }]);
  const b = callers('d1', 'a', [{ func: 'main', file: 'm.c', line: 1, call_line: 9 }]);
  const m = buildModel([a, b]);
  const cov = m.coveredFrontier.find((c) => m.nodes.find((n) => n.id === c.node).name === 'a');
  assert.deepEqual(cov.coveredBy, ['d1']);
});

test('切った所の数が多くても遅くならない', () => {
  const rows = Array.from({ length: 20000 }, (_, i) => ({ func: `f${i}`, file: `f${i % 50}.c`, line: i + 1, call_line: i + 2, stop: 'fanout' }));
  const t0 = Date.now();
  buildModel([callers('d0', 'big', rows, 2)]);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0}ms`);
});
