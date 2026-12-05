// 専用の窓（WebView2）で開けることと、外への通信・移動を止めることを確かめる。
// Windows で desktop/ をビルドしてあるときだけ動く。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WINDOW_EXE, openWindow } from '../src/window.mjs';
import { collectInputs, modelFromInputs, renderHTML } from '../src/build.mjs';

const skip = process.platform !== 'win32' || !existsSync(WINDOW_EXE) ? '専用の窓がビルドされていない' : false;

test('窓で開いて、エラーも外への通信も無い', { skip, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-win-'));
  try {
    const page = join(dir, 'demo.html');
    writeFileSync(page, renderHTML(modelFromInputs(collectInputs(['examples/demo']))), 'utf8');
    const code = await openWindow(page, { check: join(dir, 'out') });
    const report = JSON.parse(readFileSync(join(dir, 'out', 'report.json'), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.blockedRequests, []);
    // 出ているタブごと（中身の無いタブと、開いたときだけ出す入力・チェック結果は出ていない。そちらは pane.test.mjs で開く）
    assert.equal(report.screenshots.length, 6, 'タブごとに写真');
    assert.equal(code, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CSP の無いページでも、窓が外への通信・移動・新しい窓を止める', { skip, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-win-'));
  try {
    const page = join(dir, 'leak.html');
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>t</title><img src="https://example.com/i.png"><script>
fetch('https://example.com/leak').catch(()=>{});window.open('https://example.com/w');setTimeout(()=>{location.href='https://example.com/nav'},200);</script>`, 'utf8');
    const code = await openWindow(page, { check: join(dir, 'out') });
    const report = JSON.parse(readFileSync(join(dir, 'out', 'report.json'), 'utf8'));
    assert.equal(code, 1);
    for (const u of ['https://example.com/i.png', 'https://example.com/leak']) assert.ok(report.blockedRequests.includes(u), u);
    for (const u of ['https://example.com/w', 'https://example.com/nav']) assert.ok(report.blockedNavigations.includes(u), u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
