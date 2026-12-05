import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { startServer, startServerOnPorts, REVIEW_FILE } from '../src/serve.mjs';

function req(port, path, { method = 'GET', host, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path, method, headers: { host: host || `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

test('serve: 127.0.0.1 で動き、Host を確かめ、人の判断だけを書く', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-serve-'));
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ word: 'f', depth: 1, callers: [{ func: 'a', file: 'a.c', line: 1, call_line: 2 }] }));
  const s = await startServer(dir, { port: 0, log: () => {} });
  try {
    const page = await req(s.port, '/');
    assert.equal(page.status, 200);
    assert.match(page.body, /"live":true/);
    const model = JSON.parse((await req(s.port, '/model.json')).body);
    assert.equal(model.nodes.length, 2);
    assert.equal((await req(s.port, '/', { host: 'evil.example:80' })).status, 403, '別の名前で来たら断る');
    const bad = await req(s.port, '/review', { method: 'POST', body: '{"x":1}', headers: { 'content-type': 'application/json' } });
    assert.equal(bad.status, 400);
    const cross = await req(s.port, '/review', { method: 'POST', body: '{"agentfindings":"review/1"}', headers: { 'content-type': 'application/json', origin: 'https://evil.example' } });
    assert.equal(cross.status, 403);
    const ok = await req(s.port, '/review', { method: 'POST', body: JSON.stringify({ agentfindings: 'review/1', claims: { c1: { verdict: 'agree' } } }), headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}` } });
    assert.equal(ok.status, 204);
    assert.ok(existsSync(join(dir, REVIEW_FILE)));
    assert.equal(JSON.parse(readFileSync(join(dir, REVIEW_FILE), 'utf8')).claims.c1.verdict, 'agree');
    s.rebuild();
    const m2 = JSON.parse((await req(s.port, '/model.json')).body);
    assert.equal(m2.review.claims.c1.verdict, 'agree', '保存した判断は次の画面に入る');
    assert.equal((await req(s.port, '/../../etc/passwd')).status, 404);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('serve: ふさがったポートでは失敗を返し、決まった並びの次のポートで開く（開くたびにポートを変えない）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-ports-'));
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ word: 'f', depth: 1, callers: [{ func: 'a', file: 'a.c', line: 1, call_line: 2 }] }));
  const a = await startServer(dir, { port: 0, log: () => {} });
  let b = null;
  let c = null;
  try {
    await assert.rejects(startServer(dir, { port: a.port, log: () => {} }), (e) => e.code === 'EADDRINUSE', 'ふさがっていれば失敗を返す（止まらない）');
    // 並びの最初がふさがっていれば次へ。次が空いていれば、毎回そのポート
    const free = await startServer(dir, { port: 0, log: () => {} });
    const next = free.port;
    free.close();
    await new Promise((r) => setTimeout(r, 100));
    b = await startServerOnPorts(dir, { log: () => {} }, [a.port, next]);
    assert.equal(b.port, next);
    // どれもふさがっていれば、空いているポートで開く
    c = await startServerOnPorts(dir, { log: () => {} }, [a.port, b.port]);
    assert.ok(c.port && c.port !== a.port && c.port !== b.port);
  } finally {
    a.close();
    if (b) b.close();
    if (c) c.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('serve: 1 段下のフォルダを、それぞれ別の調査として出す', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-invs-'));
  const sub = (name, word) => {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'c.json'), JSON.stringify({ word, depth: 1, callers: [{ func: 'a', file: 'a.c', line: 1, call_line: 2 }] }));
  };
  sub('first', 'f1');
  sub('second', 'f2');
  mkdirSync(join(dir, 'empty'));
  const s = await startServer(dir, { port: 0, log: () => {} });
  try {
    const list = JSON.parse((await req(s.port, '/investigations')).body).investigations;
    assert.deepEqual(list.map((x) => x.id).sort(), ['first', 'second'], '入力の無いフォルダは調査にしない');
    const m2 = JSON.parse((await req(s.port, '/model.json?inv=second')).body);
    assert.ok(m2.nodes.some((n) => n.name === 'f2'));
    assert.ok(!m2.nodes.some((n) => n.name === 'f1'), '別の調査の図を混ぜない');
    const page = await req(s.port, '/?inv=second');
    assert.match(page.body, /"inv":"second"/);
    const ok = await req(s.port, '/review?inv=second', { method: 'POST', body: JSON.stringify({ agentfindings: 'review/1', claims: {} }), headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}` } });
    assert.equal(ok.status, 204);
    assert.ok(existsSync(join(dir, 'second', REVIEW_FILE)), '人の判断はその調査のフォルダに書く');
    assert.ok(!existsSync(join(dir, REVIEW_FILE)));
    // 調査が増えたら一覧に入る（前の調査はそのまま）
    sub('third', 'f3');
    s.rebuild();
    const list2 = JSON.parse((await req(s.port, '/investigations')).body).investigations;
    assert.deepEqual(list2.map((x) => x.id).sort(), ['first', 'second', 'third']);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('serve: コードのフォルダは調査ごと。記録に書かれたもの（この PC にあれば）→ --root、画面で選び直せる', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-roots-'));
  const codeA = join(dir, 'codeA');
  const codeB = join(dir, 'codeB');
  for (const [d, text] of [[codeA, 'int a(void);\n'], [codeB, 'int b(void);\n']]) {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'x.c'), text);
  }
  const work = join(dir, 'work');
  mkdirSync(join(work, 'invA'), { recursive: true });
  mkdirSync(join(work, 'invB'), { recursive: true });
  // invA はコードのフォルダを記録している。invB は記録していない（--root を使う）
  writeFileSync(join(work, 'invA', 'investigation.json'), JSON.stringify({ agentfindings: 'investigation/1', title: 'A', root: codeA }));
  writeFileSync(join(work, 'invB', 'investigation.json'), JSON.stringify({ agentfindings: 'investigation/1', title: 'B' }));
  // invC は、調査のフォルダから見た場所で書いている
  mkdirSync(join(work, 'invC', 'tree'), { recursive: true });
  writeFileSync(join(work, 'invC', 'tree', 'x.c'), 'int c(void);\n');
  writeFileSync(join(work, 'invC', 'investigation.json'), JSON.stringify({ agentfindings: 'investigation/1', title: 'C', root: 'tree' }));
  const s = await startServer(work, { port: 0, root: codeB, log: () => {} });
  try {
    const root = async (inv) => JSON.parse((await req(s.port, `/root?inv=${inv}`)).body);
    const src = async (inv) => JSON.parse((await req(s.port, `/source?path=x.c&inv=${inv}`)).body).text;
    assert.equal((await root('invA')).from, 'record');
    assert.equal((await root('invB')).from, 'option');
    assert.equal(await src('invA'), 'int a(void);\n', '調査 A は記録のフォルダを読む');
    assert.equal(await src('invB'), 'int b(void);\n', '調査 B は --root を読む');
    assert.equal((await root('invC')).from, 'record');
    assert.equal(await src('invC'), 'int c(void);\n', '記録の root は、調査のフォルダから見た場所でもよい');
    // 画面で選び直す（JSON でだけ受ける。無いフォルダは断る）
    const post = (inv, body, headers = { 'content-type': 'application/json' }) => req(s.port, `/root?inv=${inv}`, { method: 'POST', body: JSON.stringify(body), headers });
    assert.equal((await post('invA', { path: codeB }, { 'content-type': 'text/plain' })).status, 403);
    assert.equal((await post('invA', { path: join(dir, 'nope') })).status, 400);
    const r = await post('invA', { path: codeB });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.body).from, 'picked');
    assert.equal(await src('invA'), 'int b(void);\n', '選んだフォルダを読む');
    assert.equal(await src('invB'), 'int b(void);\n', 'ほかの調査は変わらない');
    // 選んだのをやめると、記録のフォルダに戻る
    await post('invA', { path: '' });
    assert.equal(await src('invA'), 'int a(void);\n');
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
