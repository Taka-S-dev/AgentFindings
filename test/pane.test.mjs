// 解説を別の窓に出す: 押した箱は元の窓のコードの欄で開き、戻すと見ていた場面に戻る。
// 手元に Chrome か Edge が無ければ飛ばす。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/serve.mjs';
import { findBrowser } from '../src/shot.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = '';
try {
  browser = findBrowser();
} catch {
  browser = '';
}

function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  };
  const ready = new Promise((r) => (ws.onopen = r));
  const ev = async (expression, userGesture = false) => {
    await ready;
    const id = ++seq;
    const p = new Promise((r) => pending.set(id, r));
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture } }));
    const m = await p;
    if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text);
    return m.result.result.value;
  };
  return { ev, close: () => ws.close() };
}

async function until(fn, ms = 8000) {
  for (let t = 0; t < ms; t += 150) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(150);
  }
  return null;
}

test('置き場所: ビューを分割・左右・下・別の窓に動かし、押した箱は元の窓で開き、戻せる', { skip: !browser && 'Chrome か Edge が無い', timeout: 120000 }, async () => {
  const server = await startServer(join(ROOT, 'examples', 'postgres'), { port: 0, log: () => {} });
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-pane-test-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', `${server.url}#tab=explain`], { stdio: 'ignore' });
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const shown = `JSON.stringify([...agentfindings.wb.views.values()].filter((v) => v.shown).map((v) => v.id).sort())`;
  try {
    const first = await until(async () => (await list()).find((t) => t.type === 'page'));
    const main = connect(first);
    assert.ok(await until(() => main.ev('!!(window.agentfindings && agentfindings.explainView)')), '元の窓に解説が出る');
    assert.equal(await main.ev(`agentfindings.wb.regionOf('explain')`), 'center');

    // 解説を別の窓に出す（タブの置き場所の一覧から）
    await main.ev('agentfindings.explainView.go(0, 2, 1), 1');
    await main.ev(`(() => { const t = document.querySelector('.wb-tab[data-view="explain"]'); t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 120 })); [...document.querySelectorAll('.ex-menu button')].find((b) => b.textContent.startsWith('別の窓')).click(); return 1; })()`, true);
    const popT = await until(async () => (await list()).find((t) => t.type === 'page' && t.url.includes('pane=explain')));
    assert.ok(popT, '別の窓が開く');
    assert.equal(await main.ev(`agentfindings.isShown('explain')`), false, '元の窓からは消える');
    assert.equal(await main.ev(`document.querySelector('.wb-tab[data-view="explain"]')`), null, 'タブも消える');
    const pop = connect(popT);
    assert.ok(await until(() => pop.ev('!!(window.agentfindings && agentfindings.explainView)')));
    assert.equal(await pop.ev(`document.body.classList.contains('wb-solo-page')`), true);
    assert.deepEqual(JSON.parse(await pop.ev('JSON.stringify(agentfindings.explainView.pos())')), { i: 0, s: 2, step: 1 }, '同じ場面から');

    // 別の窓で、図の関数に結んだ箱を押す → 元の窓で選ばれ、コードの欄で開く
    await pop.ev(`document.querySelector('.ex-box.on-graph').dispatchEvent(new MouseEvent('click', { bubbles: true })), 1`);
    assert.ok(await until(() => main.ev('agentfindings.codeView.cur && agentfindings.codeView.cur.file')), '元の窓のコードの欄で開く');
    assert.equal(JSON.parse(await main.ev('JSON.stringify(agentfindings.sel)')).type, 'node');

    // 進めてから「右に分割して戻す」→ 別の窓は閉じ、元の窓の真ん中の右に、進めた場面のまま
    await pop.ev('agentfindings.explainView.step(1), 1');
    await sleep(300);
    await pop.ev(`agentfindings.dockView('explain', 'center2', 'row'), 1`);
    assert.ok(await until(async () => !(await list()).some((t) => t.type === 'page' && t.url.includes('pane=explain'))), '別の窓が閉じる');
    assert.ok(await until(() => main.ev(`agentfindings.wb.regionOf('explain') === 'center2' && agentfindings.isShown('explain')`)), '右に分割して戻る');
    assert.equal(await main.ev(`agentfindings.wb.state.split`), 'row');
    assert.deepEqual(JSON.parse(await main.ev('JSON.stringify(agentfindings.explainView.pos())')), { i: 0, s: 2, step: 2 });
    assert.ok(JSON.parse(await main.ev(shown)).includes('graph'), '左には図が並ぶ');

    // 分割の解説の中では → で送れる
    await main.ev(`agentfindings.viewEls.explain.focus(), window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })), 1`);
    assert.deepEqual(JSON.parse(await main.ev('JSON.stringify(agentfindings.explainView.pos())')), { i: 0, s: 2, step: 3 });

    // ドラッグ: タブをつまむと置ける場所が出る。「右の欄に置く」で離すと、右の欄（詳細のとなり）へ
    const drag = (id, zone) => `(() => {
      const t = document.querySelector('.wb-tab[data-view="${id}"]');
      const dt = new DataTransfer();
      t.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
      agentfindings.wb.showDrop();
      const z = document.querySelector('.wb-zone[data-zone="${zone}"]');
      if (!z) return 'no zone ' + [...document.querySelectorAll('.wb-zone')].map((x) => x.dataset.zone).join(',');
      z.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      t.dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true }));
      return 1;
    })()`;
    assert.equal(await main.ev(drag('code', 'right')), 1);
    assert.ok(await until(() => main.ev(`agentfindings.wb.regionOf('code') === 'right' && agentfindings.isShown('code')`)), 'コードを右の欄へ');
    assert.equal(await main.ev(`document.querySelector('.wb-drop').hidden`), true, '離したら置ける場所は消える');
    assert.equal(await main.ev(drag('explain', 'split:col')), 1);
    assert.ok(await until(() => main.ev(`agentfindings.wb.regionOf('explain') === 'center2' && agentfindings.wb.state.split === 'col'`)), '下に分割');
    // 並びは覚える
    const saved = JSON.parse(await main.ev(`localStorage.getItem('agentfindings.layout')`));
    assert.equal(saved.place.code, 'right');
    assert.equal(saved.split, 'col');

    // 窓の外で離すと別の窓。閉じると、出す前の場所に戻る
    await main.ev(`(() => {
      const t = document.querySelector('.wb-tab[data-view="code"]');
      const dt = new DataTransfer();
      t.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
      t.dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true, screenX: -2000, screenY: 100 }));
      return 1;
    })()`, true);
    const codeT = await until(async () => (await list()).find((t) => t.type === 'page' && t.url.includes('pane=code')));
    assert.ok(codeT, 'コードも別の窓に出せる');
    const cw = connect(codeT);
    assert.ok(await until(() => cw.ev('!!(window.agentfindings && agentfindings.codeView)')));
    // 元の窓で関数を選ぶと、別の窓のコードがそこを開く
    await main.ev(`agentfindings.openCodeFor({ type: 'node', id: agentfindings.model.nodes.find((n) => n.name === 'heap_insert').id }), 1`);
    assert.ok(await until(() => cw.ev(`agentfindings.codeView.cur && agentfindings.codeView.cur.file`)), '別の窓のコードで開く');
    await main.ev(`agentfindings.popups.get('code').win.close(), 1`);
    assert.ok(await until(() => main.ev(`agentfindings.wb.regionOf('code') === 'right' && agentfindings.isShown('code')`)), '閉じると右の欄に戻る');

    // 並びを最初に戻す
    await main.ev('agentfindings.wb.reset(), 1');
    assert.equal(await main.ev(`agentfindings.wb.regionOf('explain') + ',' + agentfindings.wb.regionOf('code')`), 'center,bottom');

    // 真ん中をしまうとコードが上まで広がり、真ん中のタブを選ぶと戻る。詳細はふだんしまったまま
    await main.ev(`agentfindings.reveal('code'), agentfindings.toggleRegion('center'), 1`);
    assert.equal(await main.ev(`document.querySelector('.wb-center').hidden && agentfindings.isShown('code')`), true, '真ん中をしまう');
    await main.ev(`agentfindings.setTab('graph'), 1`);
    assert.equal(await main.ev(`!document.querySelector('.wb-center').hidden`), true, '真ん中のタブを選ぶと戻る');
    await main.ev(`agentfindings.select({ type: 'node', id: agentfindings.model.nodes[0].id }), 1`);
    assert.equal(await main.ev(`document.querySelector('.wb-right').hidden`), true, '選んでも詳細は勝手に開かない');
    main.close();
  } finally {
    proc.kill();
    server.close();
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
});

test('場面を隠す・名前を変える・意図と違うと付ける。エージェントのファイルは変えず、人の判断のファイルに残す', { skip: !browser && 'Chrome か Edge が無い', timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-scenes-test-'));
  cpSync(join(ROOT, 'examples', 'postgres'), dir, { recursive: true });
  const explainBefore = readFileSync(join(dir, 'explain.json'), 'utf8');
  const server = await startServer(dir, { port: 0, log: () => {} });
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-scenes-prof-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', `${server.url}#tab=explain`], { stdio: 'ignore' });
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const reviewFile = () => {
    try {
      return JSON.parse(readFileSync(join(dir, 'agentfindings.review.json'), 'utf8')).scenes || {};
    } catch {
      return {};
    }
  };
  const pills = `[...document.querySelectorAll('.ex-pills .ex-pill:not(.ex-hidden-n)')].map((b) => b.textContent).join(',')`;
  try {
    const page = connect(await until(async () => (await list()).find((t) => t.type === 'page')));
    assert.ok(await until(() => page.ev('!!(window.agentfindings && agentfindings.explainView)')));
    // 6 番目の場面を、意図と違うと付けて隠す（番号の右クリックから）
    await page.ev('agentfindings.explainView.go(0, 5, 1), 1');
    await page.ev(`[...document.querySelectorAll('.ex-pill')].find((b) => b.textContent === '6').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 })), 1`);
    await page.ev(`[...document.querySelectorAll('.ex-menu button')].find((b) => b.textContent.startsWith('意図と違う')).click(), 1`);
    await page.ev(`(() => { const box = document.querySelector('.ex-judge'); box.querySelector('textarea').value = '表を先に見せたい'; box.querySelector('input[type=checkbox]').checked = true; [...box.querySelectorAll('button')].find((b) => b.textContent === '付ける').click(); return 1; })()`);
    assert.equal(await page.ev(pills), '1,2,3,4,5,7', '隠した場面は番号から外れる');
    assert.match(await page.ev(`document.querySelector('.ex-hidden-n').textContent`), /隠した 1/);
    assert.deepEqual(JSON.parse(await page.ev('JSON.stringify(agentfindings.explainView.pos())')).s, 6, '隠した場面から近くの（次の）場面へ移る');
    assert.ok(await until(async () => reviewFile()['explain.json#branch']?.hidden), '人の判断のファイルに残る');
    const b = reviewFile()['explain.json#branch'];
    assert.equal(b.verdict, 'wrong');
    assert.equal(b.comment, '表を先に見せたい');

    // 1 番目の名前を変える（題のダブルクリック）
    await page.ev('agentfindings.explainView.go(0, 0, 1), 1');
    await page.ev(`document.querySelector('.ex-title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })), 1`);
    await page.ev(`(() => { const i = document.querySelector('.ex-rename'); i.value = '全体の流れ'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1; })()`);
    assert.equal(await page.ev(`document.querySelector('.ex-title').textContent`), '全体の流れ');
    assert.match(await page.ev(`document.querySelector('.ex-orig').textContent`), /元の題: 全体の道/, 'エージェントの題も残す');
    assert.ok(await until(async () => reviewFile()['explain.json#overview']?.title === '全体の流れ'));

    // 隠した場面を戻す → 番号に戻り、「意図と違う」は残る
    await page.ev(`document.querySelector('.ex-hidden-n').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 100 })), 1`);
    await page.ev(`document.querySelector('.ex-menu button').click(), 1`);
    assert.equal(await page.ev(pills), '1,2,3,4,5,6,7');
    assert.ok(await until(async () => !reviewFile()['explain.json#branch']?.hidden && reviewFile()['explain.json#branch']?.verdict === 'wrong'));

    // 読み直しても残る。場面の上に「意図と違う」が出る
    await page.ev('location.reload(), 1');
    await sleep(1500);
    assert.ok(await until(() => page.ev('!!(window.agentfindings && agentfindings.explainView)')));
    await page.ev('agentfindings.explainView.go(0, 5, 1), 1');
    assert.match(await page.ev(`document.querySelector('.ex-judged').textContent`), /意図と違う — 表を先に見せたい/);
    assert.equal(readFileSync(join(dir, 'explain.json'), 'utf8'), explainBefore, 'エージェントのファイルは変えない');
    page.close();
  } finally {
    proc.kill();
    server.close();
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
});

test('コードの吹き出し: 場面と手順に合わせてコードの欄に出し、別の窓からも元の窓のコードの欄に出す', { skip: !browser && 'Chrome か Edge が無い', timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-callout-test-'));
  writeFileSync(join(dir, 'a.c'), ['// a', 'int f(void) {', '  return g();', '}', 'int g(void) {', '  return 0;', '}', ''].join('\n'));
  writeFileSync(join(dir, 'explain.json'), JSON.stringify({ agentfindings: 'explain/1', title: 'T', scenes: [
    { id: 's1', title: '1', items: [{ id: 'x', text: 'x' }], callouts: [
      { id: 'one', file: 'a.c', lines: '2-3', text: '**f** は g を呼ぶ' },
      { id: 'two', file: 'a.c', lines: 6, quote: 'return 1;', text: 'g は 0 を返す', step: 2 },
    ] },
    { id: 's2', title: '2', items: [{ id: 'y', text: 'y' }] },
  ] }));
  const server = await startServer(dir, { port: 0, root: dir, log: () => {} });
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-callout-prof-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', `${server.url}#tab=explain`], { stdio: 'ignore' });
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const callouts = `JSON.stringify([...document.querySelectorAll('.cr-zone .av-callout')].map((n) => n.textContent))`;
  try {
    const page = connect(await until(async () => (await list()).find((t) => t.type === 'page')));
    assert.ok(await until(() => page.ev('!!(window.agentfindings && agentfindings.explainView)')));
    // 手順 1: 1 つ目だけ。コードの欄は a.c を開き、2-3 行に色、下に吹き出し
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 1), '吹き出しが 1 つ出る');
    assert.match(JSON.parse(await page.ev(callouts))[0], /✎ 説明（確かめていない）.*f は g を呼ぶ/);
    assert.equal(await page.ev('agentfindings.codeView.reader.uri'), 'a.c');
    assert.equal(await page.ev(`document.querySelectorAll('.cr-line.av-callout-line').length >= 2`), true, '範囲の行に色');
    // 手順 2: 2 つ目が増え、写した行と違うので「行ずれ」
    await page.ev('agentfindings.explainView.step(1), 1');
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 2));
    assert.match(JSON.parse(await page.ev(callouts))[1], /行ずれ/);
    // 開閉: ▾ でたたむと、行の右に札だけ残る。札を押すと開く
    const chips = `document.querySelectorAll('.av-callout-chip').length`;
    await page.ev(`document.querySelector('.cr-zone .av-callout-fold').click(), 1`);
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 1 && (await page.ev(chips)) === 1), 'たたむと札になる');
    // コードの欄は、押した位置（mousedown）で行の印を見分ける
    await page.ev(`(() => { const c = document.querySelector('.av-callout-chip'); const b = c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 })); return 1; })()`);
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 2 && (await page.ev(chips)) === 0), '札を押すと開く');
    // 一括: 帯のボタンで場面の吹き出しをすべてたたむ・すべて開く
    await page.ev(`document.querySelector('.av-callout-all').click(), 1`);
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 0 && (await page.ev(chips)) === 2), 'すべてたたむ');
    assert.match(await page.ev(`document.querySelector('.av-callout-all').textContent`), /すべて開く/);
    assert.equal(await page.ev(`JSON.parse(localStorage.getItem('agentfindings.calloutsClosed')).length`), 2, '開閉を覚える');
    // 「コードの吹き出し」（c）で移った先は、たたんでいても開く
    await page.ev('agentfindings.explainView.nextCallout(), 1');
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 1));
    await page.ev(`document.querySelector('.av-callout-all').click(), 1`);
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 2), 'すべて開く');
    // 吹き出しの無い場面へ → 消える
    await page.ev('agentfindings.explainView.step(1), 1');
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 0), '場面を変えると付け替える');
    // 別の窓で吹き出しのある場面を出す → 元の窓のコードの欄に出る
    await page.ev('agentfindings.explainView.go(0, 0, 1), 1');
    await page.ev(`agentfindings.popView('explain'), 1`, true);
    const popT = await until(async () => (await list()).find((t) => t.type === 'page' && t.url.includes('pane=explain')));
    const pop = connect(popT);
    assert.ok(await until(() => pop.ev('!!(window.agentfindings && agentfindings.explainView)')));
    await pop.ev('agentfindings.explainView.step(1), 1');
    assert.ok(await until(async () => JSON.parse(await page.ev(callouts)).length === 2), '別の窓の場面の吹き出しが、元の窓のコードの欄に出る');
    assert.equal(await page.ev(`agentfindings.isShown('code')`), true, 'コードの欄が出ている');
    page.close();
  } finally {
    proc.kill();
    server.close();
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
});

test('固定したコード: ピークから横・別の窓に固定し、コードの欄が移っても変わらず、戻す・閉じると消える。Ctrl + ホイールはコードの文字だけ', { skip: !browser && 'Chrome か Edge が無い', timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-pin-test-'));
  const lines = ['int g(void);', 'int f(void) {', '  return g();', '}'];
  for (let i = 0; i < 60; i++) lines.push(`int v${i} = ${i};`);
  lines.push('int g(void) {', '  return 0;', '}', '');
  writeFileSync(join(dir, 'a.c'), lines.join('\n'));
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ word: 'g', depth: 1, callers: [{ func: 'f', file: 'a.c', line: 2, call_line: 3 }] }));
  const server = await startServer(dir, { port: 0, root: dir, log: () => {} });
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-pin-prof-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', server.url], { stdio: 'ignore' });
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const tabs = `[...document.querySelectorAll('.wb-tab')].map((t) => t.textContent).join('|')`;
  try {
    const page = connect(await until(async () => (await list()).find((t) => t.type === 'page')));
    assert.ok(await until(() => page.ev('!!(window.agentfindings && agentfindings.model)')));
    await page.ev(`agentfindings.reveal('code'), agentfindings.codeView.open('a.c', 3), 1`);
    assert.ok(await until(() => page.ev(`!!(agentfindings.codeView.reader && agentfindings.codeView.reader.doc)`)));
    // ピークの上に「横に固定」「別窓に固定」が出る。Ctrl+Enter で横に固定
    await page.ev(`agentfindings.codeView.reader.peek({ line: 3, ch: 0 }, [{ uri: 'a.c', line: 65 }], { title: 'g', kind: 'definitions' }), 1`);
    assert.ok(await until(async () => /横に固定.*別窓に固定.*開く/.test(await page.ev(`[...document.querySelectorAll('.cr-peek-head button')].map((b) => b.textContent).join(' ')`))));
    await page.ev(`agentfindings.codeView.reader.peekWidget.child.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })), 1`);
    assert.ok(await until(async () => (await page.ev('agentfindings.pins.size')) === 1), 'Ctrl+Enter で固定');
    assert.equal(await page.ev('!!agentfindings.codeView.reader.peekWidget'), false, '固定したらピークは閉じる');
    const id = await page.ev('[...agentfindings.pins.keys()][0]');
    assert.ok(await until(async () => (await page.ev(`(agentfindings.pins.get('${id}').reader || {}).uri || ''`)) === 'a.c'));
    assert.match(await page.ev(tabs), /g — a\.c/, 'タブに関数とファイル');
    assert.equal(await page.ev(`agentfindings.isShown('code') && agentfindings.isShown('${id}')`), true, 'コードの欄と同時に見える');
    // コードの欄で別の所へ移っても、固定した欄は動かない
    await page.ev(`agentfindings.codeView.open('a.c', 30), 1`);
    await sleep(300);
    assert.equal(await page.ev(`agentfindings.pins.get('${id}').reader.getCursor().line`), 65);
    // コードの上の Ctrl + ホイールは、コードの文字だけ（固定した欄も同じ大きさ）。外では窓の拡大のまま
    const wheel = (sel) => `(() => { const e = new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, bubbles: true, cancelable: true }); document.querySelector('${sel}').dispatchEvent(e); return e.defaultPrevented; })()`;
    assert.equal(await page.ev(wheel('.code-pane .cr-line')), true);
    assert.equal(await page.ev(`getComputedStyle(agentfindings.codeView.reader.root).fontSize + ' ' + getComputedStyle(agentfindings.pins.get('${id}').reader.root).fontSize`), '14px 14px');
    assert.equal(await page.ev(wheel('.wb-tab')), false, 'コードの外では止めない');
    await page.ev('agentfindings.setCodeFont(0), 1');
    // 別の窓に出し、窓の中で移ってから戻すと、移った所から続ける
    await page.ev(`agentfindings.popView('${id}'), 1`, true);
    const pop = connect(await until(async () => (await list()).find((t) => t.type === 'page' && t.url.includes(`pane=${id}`))));
    assert.ok(await until(() => pop.ev(`!!(window.agentfindings && agentfindings.pins.get('${id}') && agentfindings.pins.get('${id}').reader && agentfindings.pins.get('${id}').reader.doc)`)));
    await pop.ev(`agentfindings.pins.get('${id}').reader.navigate({ uri: 'a.c', line: 10, ch: 0 }), 1`);
    assert.ok(await until(async () => (await page.ev(`agentfindings.pins.get('${id}').place.line`)) === 10), '元の窓が移った所を覚える');
    await pop.ev(`agentfindings.dockView('${id}', 'center2', 'row'), 1`);
    assert.ok(await until(async () => (await page.ev(`!agentfindings.wb.popped.has('${id}') && agentfindings.isShown('${id}')`)) === true), '戻る');
    assert.ok(await until(async () => (await page.ev(`agentfindings.pins.get('${id}').reader.getCursor().line`)) === 10));
    // 別の窓を閉じる（戻すのではない）と消える
    await page.ev(`agentfindings.popView('${id}'), 1`, true);
    await until(async () => (await list()).some((t) => t.type === 'page' && t.url.includes(`pane=${id}`)));
    await page.ev(`agentfindings.popups.get('${id}').win.close(), 1`);
    assert.ok(await until(async () => (await page.ev('agentfindings.pins.size')) === 0), '窓を閉じると消える');
    // タブの × で閉じる
    await page.ev(`agentfindings.pinCode({ uri: 'a.c', line: 2, name: 'f' }, 'side'), 1`);
    assert.ok(await until(async () => (await page.ev(`document.querySelectorAll('.wb-tab-x').length`)) === 1));
    await page.ev(`document.querySelector('.wb-tab-x').click(), 1`);
    assert.ok(await until(async () => (await page.ev('agentfindings.pins.size')) === 0 && !/— a\.c/.test(await page.ev(tabs))), '× で消える');

    // ピークの中のコードを押すとピークにフォーカスが入り、Esc で閉じる（外のコードの挟み込み欄と取り違えない）
    const R = 'agentfindings.codeView.reader';
    const openPeek = `${R}.peek({ line: 3, ch: 0 }, [{ uri: 'a.c', line: 65 }], { title: 'g', kind: 'definitions' }), 1`;
    const inPeek = `!!(document.activeElement && document.activeElement.closest('.cr-peek'))`;
    const press = (sel) => `(() => { const e = document.querySelector('${sel}'); const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: r.left + 20, clientY: r.top + r.height / 2 })); return 1; })()`;
    const escOn = (target) => `${target}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), 1`;
    await page.ev(openPeek);
    assert.ok(await until(() => page.ev(`!!document.querySelector('.cr-peek .cr-line .cr-code')`)), 'ピークの中身が出る');
    await page.ev(`${R}.focus(), 1`);
    await page.ev(press('.cr-peek .cr-line .cr-code'));
    assert.equal(await page.ev(inPeek), true, 'ピークの中のコードを押すとピークにフォーカス');
    await page.ev(escOn('document.activeElement'));
    assert.equal(await page.ev(`!!${R}.peekWidget`), false, 'Esc で閉じる');
    // 見出しを押してもピークにフォーカスが残る
    await page.ev(openPeek);
    assert.ok(await until(() => page.ev(`!!document.querySelector('.cr-peek-title')`)));
    await page.ev(`${R}.focus(), 1`);
    await page.ev(press('.cr-peek-title'));
    assert.equal(await page.ev(inPeek), true, '見出しを押してもピークにフォーカス');
    // フォーカスがどこにも無くても、Esc で開いているピークを閉じる
    await page.ev('document.activeElement.blur(), 1');
    await page.ev(escOn('document.body'));
    assert.equal(await page.ev(`!!${R}.peekWidget`), false, 'フォーカスが外でも Esc で閉じる');
    // コードの中の Esc で、画面がコードのフォーカスを外さない
    await page.ev(openPeek);
    assert.ok(await until(() => page.ev(`!!${R}.peekWidget`)));
    await page.ev(`${R}.focus(), 1`);
    await page.ev(escOn('document.activeElement'));
    assert.equal(await page.ev(`!!${R}.peekWidget`), false);
    assert.equal(await page.ev(`!!(document.activeElement && document.activeElement.closest('.cr-root'))`), true, 'コードにフォーカスが残る');

    // 呼び出し階層: 関数名を打って Enter で、その関数を出す。印は SVG（字体で形が変わる文字を使わない）
    await page.ev(`agentfindings.setSide('calls'), 1`);
    assert.ok(await until(() => page.ev(`!!document.querySelector('.cr-c-query')`)), '名前を打つ欄がある');
    await page.ev(`(() => { const q = document.querySelector('.cr-c-query'); q.focus(); q.value = 'g'; q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1; })()`);
    assert.ok(await until(async () => /^g/.test(await page.ev(`(document.querySelector('.cr-c-root') || {}).textContent || ''`))), '打った名前の関数が出る');
    // このフォルダには索引が無いので、呼ぶ側の代わりに理由が出る（黙って空にしない）
    assert.ok(await until(async () => /索引に無い/.test(await page.ev(`document.querySelector('.cr-calls').innerText`))), '見つからない理由が出る');
    assert.equal(await page.ev(`!!document.querySelector('.cr-c-root .cr-sym-icon svg')`), true, '印は SVG');
    assert.equal(await page.ev(`/ƒ/.test(document.querySelector('.cr-calls').textContent)`), false, '字体で形が変わる文字を使わない');
    page.close();
  } finally {
    proc.kill();
    server.close();
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
});

test('タブ: 中身の無いタブと入力・チェック結果は隠し、開くと出て × で隠す。チェック結果は下の端の知らせにまとまる', { skip: !browser && 'Chrome か Edge が無い', timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-tabs-test-'));
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ word: 'g', depth: 1, callers: [{ func: 'f', file: 'a.c', line: 2, call_line: 3 }] }));
  const server = await startServer(dir, { port: 0, log: () => {} });
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-tabs-prof-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', server.url], { stdio: 'ignore' });
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const tabs = `[...document.querySelectorAll('.wb-center .wb-tab')].map((t) => t.dataset.view).join(',')`;
  try {
    const page = connect(await until(async () => (await list()).find((t) => t.type === 'page')));
    assert.ok(await until(() => page.ev('!!(window.agentfindings && agentfindings.model)')));
    // 概要と図はいつも。経路などは中身が無いので出ない。入力・チェック結果は開いたときだけ
    assert.equal(await page.ev(tabs), 'summary,graph');
    // 知らせ: いちばん左の札。チェック結果の注意も入る
    assert.ok(await page.ev(`(agentfindings.notices().some((n) => n.where === 'チェック') || agentfindings.model.lint.length === 0)`));
    await page.ev(`document.querySelector('.chip-notice').click(), 1`);
    assert.ok(await until(() => page.ev(`!!document.querySelector('.notice-panel')`)), '押すと一覧');
    // 一覧から「チェック結果を開く」→ タブが出て、エラー無く描ける
    await page.ev(`[...document.querySelectorAll('.notice-foot button')].find((b) => b.textContent.includes('チェック結果')).click(), 1`);
    assert.ok(await until(async () => (await page.ev(tabs)).includes('checks') && (await page.ev(`agentfindings.isShown('checks')`))), '開くと出る');
    assert.equal(await page.ev(`!!document.querySelector('.notice-panel')`), false, '一覧は閉じる');
    await page.ev(`agentfindings.setTab('sources'), 1`);
    assert.ok(await until(async () => (await page.ev(tabs)) === 'summary,graph,sources,checks'));
    // × で隠す（図と概要には × が無い）
    assert.equal(await page.ev(`document.querySelectorAll('.wb-center .wb-tab-x').length`), 2);
    await page.ev(`document.querySelector('.wb-center .wb-tab[data-view="checks"] .wb-tab-x').click(), 1`);
    assert.ok(await until(async () => (await page.ev(tabs)) === 'summary,graph,sources'));
    // 表示のメニューに並び、そこから出せる
    assert.ok(await page.ev(`agentfindings.tabMenuItems().some((x) => /チェック結果/.test(x.label) && x.checked === false)`));
    // 経路を隠すと覚える。中身が無くても、表示のメニューで出せば出る
    await page.ev(`agentfindings.tabMenuItems().find((x) => /経路/.test(x.label)).run(), 1`);
    assert.ok(await until(async () => (await page.ev(tabs)).includes('routes')));
    page.close();
  } finally {
    proc.kill();
    server.close();
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
});

test('上の検索欄: ファイル・シンボル・図の関数をまとめて探して開く。調査が空なら次にすることを案内し、0 の札を並べない', { skip: !browser && 'Chrome か Edge が無い', timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-find-test-'));
  const code = join(dir, 'code');
  const work = join(dir, 'work');
  cpSync(join(ROOT, 'examples', 'demo', 'tree'), code, { recursive: true });
  // 空の調査（コードのフォルダだけ）
  const inv = join(work, 'empty');
  mkdirSync(inv, { recursive: true });
  writeFileSync(join(inv, 'investigation.json'), JSON.stringify({ agentfindings: 'investigation/1', title: 'empty', root: code }));
  const server = await startServer(inv, { port: 0, log: () => {} });
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-find-prof-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  // プレビューは広い窓のときだけ出すので、広い窓で開く
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', '--window-size=1400,900', server.url], { stdio: 'ignore' });
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  try {
    const page = connect(await until(async () => (await list()).find((t) => t.type === 'page')));
    assert.ok(await until(() => page.ev('!!(window.agentfindings && agentfindings.model && agentfindings.rootInfo)')));
    // 空の調査: タブは概要と図、図には案内とボタン、下の端に 0 の札が無い
    assert.equal(await page.ev(`[...document.querySelectorAll('.wb-center .wb-tab')].map((t) => t.dataset.view).join(',')`), 'summary,graph');
    assert.ok(await until(async () => /ファイル・関数を探す/.test(await page.ev(`(document.querySelector('.canvas-msg') || {}).textContent || ''`))), '次にすることの案内');
    assert.equal(await page.ev(`[...document.querySelectorAll('.statusbar .chip')].some((c) => /high|打ち切り|確かめた/.test(c.textContent))`), false, '0 の札を並べない');
    // 検索欄: 打つと種類ごとに並ぶ。ファイルを選ぶとコードの欄で開く
    const type = (q) => page.ev(`(() => { const i = document.querySelector('.search input'); i.focus(); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); return 1; })()`);
    const heads = `[...document.querySelectorAll('.search-results .find-head')].map((e) => e.textContent).join(',')`;
    const first = (await page.ev(`agentfindings.codeView.allFiles()`))[0];
    const name = first.split('/').pop().replace(/\.[^.]+$/, '');
    await type(name);
    assert.ok(await until(async () => (await page.ev(heads)).includes('ファイル')), 'ファイルが出る');
    // 選んでいる候補のコードが右に出る（フォーカスは検索欄のまま）
    assert.ok(await until(async () => (await page.ev(`(() => { const p = document.querySelector('.find-preview'); return !!p && !p.hidden && !!agentfindings.finder.preview && !!agentfindings.finder.preview.doc; })()`)) === true), 'プレビューが出る');
    assert.equal(await page.ev(`document.activeElement === document.querySelector('.search input')`), true, 'フォーカスは検索欄');
    await page.ev(`document.querySelector('.search input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), 1`);
    assert.ok(await until(async () => (await page.ev(`(agentfindings.codeView.reader && agentfindings.codeView.reader.uri) || ''`)).endsWith(first.split('/').pop())), 'Enter で開く');
    // 開いたファイルは、左のファイルの木で選ばれ、見える所にある（描き直しても動かない）
    const inView = `(() => { const l = document.querySelector('.cr-ex-list'); const r = l && [...l.querySelectorAll('.cr-ex-row.cr-ex-active')].find((x) => x.dataset.key === 't:' + agentfindings.codeView.reader.uri); if (!r) return false; const a = l.getBoundingClientRect(); const b = r.getBoundingClientRect(); return b.top >= a.top && b.bottom <= a.bottom; })()`;
    assert.ok(await until(() => page.ev(inView)), 'ファイルの木で見える');
    await page.ev('agentfindings.codeView.explorer.render(), 1');
    assert.equal(await page.ev(inView), true, '描き直しても見えたまま');
    // :行 → 開いているファイルのその行
    await type(':3');
    assert.ok(await until(async () => (await page.ev(heads)) === '行へ'));
    await page.ev(`document.querySelector('.search input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), 1`);
    assert.ok(await until(async () => (await page.ev(`agentfindings.codeView.reader.getCursor().line`)) === 3));
    // Ctrl+P で開く（コードの外）
    await page.ev(`document.querySelector('.search input').blur(), document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true })), 1`);
    assert.equal(await page.ev(`document.activeElement === document.querySelector('.search input')`), true, 'Ctrl+P で検索欄');
    page.close();
  } finally {
    proc.kill();
    server.close();
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
});

test('図の関数に定義の行が無い（path の段など）ときは、索引でそのファイルの定義を探して開く', { skip: !browser && 'Chrome か Edge が無い', timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-nodeline-test-'));
  writeFileSync(join(dir, 'b.c'), ['// b', 'int h(void) {', '  return g();', '}', 'int g(void) { return 0; }', ''].join('\n'));
  writeFileSync(join(dir, 'tags'), ['!_TAG_FILE_FORMAT\t2\t/extended format/', 'g\tb.c\t/^int g(void) { return 0; }$/;"\tf\tline:5', 'h\tb.c\t/^int h(void) {$/;"\tf\tline:2', ''].join('\n'));
  // path の段には、呼んでいる行（call_line）しか無い。h の定義の行は出力に無い
  writeFileSync(join(dir, 'p.json'), JSON.stringify({ from: 'h', to: 'g', found: true, path: [{ func: 'h', file: 'b.c', call_line: 3, text: 'return g();', confidence: 'high' }, { func: 'g' }] }));
  const server = await startServer(dir, { port: 0, root: dir, log: () => {} });
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-nodeline-prof-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', server.url], { stdio: 'ignore' });
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  try {
    const page = connect(await until(async () => (await list()).find((t) => t.type === 'page')));
    assert.ok(await until(() => page.ev('!!(window.agentfindings && agentfindings.model)')));
    assert.equal(await page.ev(`agentfindings.model.nodes.find((n) => n.name === 'h').line || 0`), 0, '出力に定義の行が無い');
    await page.ev(`(() => { const n = agentfindings.model.nodes.find((x) => x.name === 'h'); agentfindings.openCodeFor({ type: 'node', id: n.id }); return 1; })()`);
    const at = await until(async () => {
      const v = await page.ev(`(() => { const r = agentfindings.codeView.reader; return r && r.doc ? r.uri + ':' + r.getCursor().line : ''; })()`);
      return v === 'b.c:2' ? v : null;
    });
    assert.equal(at, 'b.c:2', 'ファイルの頭でなく、h の定義で開く');
    page.close();
  } finally {
    proc.kill();
    server.close();
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
});
