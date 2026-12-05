import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectInputs, modelFromInputs, renderHTML, bundleScript } from '../src/build.mjs';
import { main } from '../src/cli.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const demo = join(ROOT, 'examples', 'demo');

function html() {
  return renderHTML(modelFromInputs(collectInputs([demo])), {});
}

test('画面のスクリプトは 1 つにつながり、構文が正しい', () => {
  const js = bundleScript();
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!/\bimport\s.*from\s/.test(js), 'import が残っていない');
  assert.ok(!/<\/script/i.test(js));
});

test('書き出す HTML は外へ通信しない', () => {
  const h = html();
  assert.match(h, /Content-Security-Policy" content="default-src 'none'/);
  assert.ok(!/<(script|link|img|iframe)[^>]+(src|href)=["']?https?:/i.test(h), '外の資源を読まない');
  assert.ok(!/@import\s+url\(\s*['"]?https?:/i.test(h));
  assert.ok(!/fetch\(\s*['"]https?:/.test(h));
  assert.ok(!/new WebSocket\(/.test(h));
  assert.ok(!/sendBeacon/.test(h));
});

test('入力の文字に </script> があっても切れない', () => {
  const inputs = [{ path: 'x', name: 'x.json', text: JSON.stringify({ word: '</script><script>alert(1)</script>', depth: 1, callers: [] }) }];
  const h = renderHTML(modelFromInputs(inputs), {});
  const scripts = h.match(/<script/gi).length;
  assert.equal(scripts, 3, 'script の要素の数が変わらない');
  const m = /<script id="av-model" type="application\/json">([\s\S]*?)<\/script>/.exec(h);
  const model = JSON.parse(m[1]);
  assert.equal(model.nodes[0].name, '</script><script>alert(1)</script>');
});

test('記録が挙げている入力も読む', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-'));
  try {
    writeFileSync(join(dir, 'c.json'), JSON.stringify({ word: 'f', depth: 1, callers: [] }));
    writeFileSync(join(dir, 'inv.json'), JSON.stringify({ agentfindings: 'investigation/1', title: 't', inputs: ['c.json'] }));
    const inputs = collectInputs([join(dir, 'inv.json')]);
    assert.deepEqual(inputs.map((i) => i.name).sort(), ['c.json', 'inv.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: build・check・summary・new', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-'));
  const out = [];
  const io = { out: (s) => out.push(s), err: () => {} };
  try {
    assert.equal(await main(['build', demo, '-o', join(dir, 'a.html')], io), 0);
    assert.ok(readFileSync(join(dir, 'a.html'), 'utf8').includes('av-model'));
    assert.equal(await main(['build', '-o', join(dir, 'empty.html')], io), 0, '入力なしは空の画面');
    assert.equal(await main(['check', demo], io), 1, '索引が古いので要注意');
    assert.equal(await main(['check', join(ROOT, 'examples', 'postgres')], io), 0);
    assert.equal(await main(['check', join(ROOT, 'examples', 'postgres'), '--strict'], io), 0);
    out.length = 0;
    assert.equal(await main(['summary', demo], io), 0);
    assert.match(out.join('\n'), /^# 関数 main から関数 commit\(\)/m);
    assert.equal(await main(['new', join(dir, 'inv.json'), '--title', 'T'], io), 0);
    assert.equal(JSON.parse(readFileSync(join(dir, 'inv.json'), 'utf8')).agentfindings, 'investigation/1');
    assert.equal(await main(['new', join(dir, 'inv.json')], io), 1, '既にあれば書かない');
    assert.equal(await main(['nope'], io), 2);
    assert.equal(await main(['check'], io), 1);
    assert.ok(existsSync(join(dir, 'a.html')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
