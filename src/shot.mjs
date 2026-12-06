// 解説（図解）を場面ごとに写真にし、置き方の数字（layout.json）を書く。
// エージェントが座標を直す → 撮る → 数字と写真で確かめる、を繰り返すためのもの。
//
// 撮るのは手元の Chrome か Edge を、画面を出さずに（headless）動かして行う:
//   - 使い捨てのプロファイルで、拡張機能を入れない（終わったら消す）
//   - 127.0.0.1 の自分のサーバー以外への通信は止め、止めた先を書き出す
// 外のパッケージは使わない（Node の WebSocket で DevTools の決まりを話す）。

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { startServer } from './serve.mjs';

const BROWSERS = [
  process.env.AGENTFINDINGS_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/microsoft-edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findBrowser() {
  const bin = BROWSERS.find((b) => existsSync(b));
  if (!bin) throw new Error('Chrome か Edge が見つからない（AGENTFINDINGS_BROWSER で場所を渡せる）');
  return bin;
}

// "1,3-4" → [1, 3, 4]
export function parseList(s) {
  if (s === undefined || s === null || s === '' || s === 'all') return null;
  const out = [];
  for (const part of String(s).split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) throw new Error(`番号の書き方が違う: ${s}（例: 2 / 1,3 / 2-4）`);
    const a = Number(m[1]);
    const b = Number(m[2] || m[1]);
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i);
  }
  return [...new Set(out)];
}

async function devtools(bin, width, height) {
  if (typeof WebSocket !== 'function') throw new Error('Node 22 以上が要る（WebSocket を使う）');
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-shot-'));
  const port = 9400 + Math.floor(Math.random() * 500);
  const proc = spawn(bin, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--hide-scrollbars', `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore' });
  let targets = [];
  for (let i = 0; i < 75; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      if (targets.some((t) => t.type === 'page')) break;
    } catch {
      /* まだ起きていない */
    }
    await sleep(200);
  }
  const target = targets.find((t) => t.type === 'page');
  if (!target) {
    proc.kill();
    throw new Error('ブラウザを動かせなかった');
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = () => j(new Error('ブラウザにつながらなかった'));
  });
  let seq = 0;
  const pending = new Map();
  const handlers = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
      return;
    }
    for (const h of handlers) h(msg);
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const close = async () => {
    try {
      ws.close();
    } catch {
      /* もう閉じている */
    }
    proc.kill();
    // プロファイルは、ブラウザが手放してから消す
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  };
  return { send, on: (h) => handlers.push(h), close };
}

// opts: { inv, explain, scenes, steps ('last' | 'all' | [n]), out, width, height, theme, scale, root, title, log }
export async function shootExplain(dir, opts = {}) {
  const log = opts.log || (() => {});
  const width = opts.width || 1400;
  const height = opts.height || 900;
  const bin = findBrowser();
  const server = await startServer(dir, { port: 0, root: opts.root, title: opts.title, log: () => {} });
  const origin = new URL(server.url).origin;
  const cdp = await devtools(bin, width, height);
  const errors = [];
  const blocked = [];
  try {
    cdp.on((msg) => {
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push(d.exception ? d.exception.description : d.text);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      } else if (msg.method === 'Fetch.requestPaused') {
        const { requestId, request } = msg.params;
        const ok = request.url.startsWith(origin + '/') || /^(data|blob|about):/.test(request.url);
        if (!ok) blocked.push(request.url);
        cdp.send(ok ? 'Fetch.continueRequest' : 'Fetch.failRequest', ok ? { requestId } : { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      }
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: opts.scale || 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${server.url.replace(/\/$/, '')}/#tab=explain` });

    const evaluate = async (expr) => {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
      return r.result.value;
    };
    let state = null;
    for (let i = 0; i < 100; i++) {
      state = await evaluate('window.agentfindingsExplain ? window.agentfindingsExplain.state() : null').catch(() => null);
      if (state && state.ready) break;
      await sleep(100);
    }
    if (!state || !state.ready) throw new Error(`画面が開かなかった${errors.length ? `: ${errors[0]}` : ''}`);

    // 調査を選ぶ（指定が無ければ、解説のある最初の調査）
    const invs = state.invs.length ? state.invs : [state.inv];
    let inv = opts.inv || '';
    if (inv && state.invs.length && !state.invs.includes(inv)) throw new Error(`調査 ${inv} が無い（あるのは ${state.invs.join(', ')}）`);
    if (inv) state = await evaluate(`window.agentfindingsExplain.open(${JSON.stringify(inv)})`);
    else {
      for (const id of invs) {
        if (id && id !== state.inv) state = await evaluate(`window.agentfindingsExplain.open(${JSON.stringify(id)})`);
        if (state.explains.length) break;
      }
      inv = state.inv;
    }
    if (!state.explains.length) throw new Error('解説（"agentfindings": "explain/1" のファイル）が見つからない');

    // 解説を選ぶ（番号は 1 から、ファイル名でもよい）
    let ei = 0;
    if (opts.explain) {
      const n = Number(opts.explain);
      ei = Number.isInteger(n) && n >= 1 ? n - 1 : state.explains.findIndex((x) => x.file === opts.explain || basename(x.file) === opts.explain);
      if (ei < 0 || ei >= state.explains.length) throw new Error(`解説 ${opts.explain} が無い（${state.explains.map((x, i) => `${i + 1}: ${x.file}`).join('、')}）`);
    }
    const ex = state.explains[ei];
    const sceneNos = opts.scenes || ex.scenes.map((_, i) => i + 1);
    for (const n of sceneNos) if (n < 1 || n > ex.scenes.length) throw new Error(`場面 ${n} は無い（1〜${ex.scenes.length}）`);

    const outDir = resolve(opts.out || join(tmpdir(), 'agentfindings-shots', `${basename(resolve(dir))}${inv ? '-' + inv : ''}`));
    mkdirSync(outDir, { recursive: true });
    const base = basename(ex.file).replace(/\.json$/i, '');
    const shots = [];
    for (const n of sceneNos) {
      const sc = ex.scenes[n - 1];
      const stepList = opts.steps === 'all' ? Array.from({ length: sc.steps }, (_, k) => k + 1) : Array.isArray(opts.steps) ? opts.steps.filter((k) => k >= 1 && k <= sc.steps) : [sc.steps];
      for (const step of stepList) {
        const rep = await evaluate(`window.agentfindingsExplain.show(${ei}, ${n - 1}, ${step}, ${JSON.stringify({ theme: opts.theme || '' })})`);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        const name = `${base}-s${String(n).padStart(2, '0')}${sc.steps > 1 ? `-step${step}` : ''}.png`;
        const file = join(outDir, name);
        writeFileSync(file, Buffer.from(shot.data, 'base64'));
        shots.push({ ...rep, image: file });
        log(`${name}: ${rep.problems.length ? `注意 ${rep.problems.length}` : '注意なし'}${rep.page ? '（HTML の図）' : `（${rep.scale ?? '?'} 倍）`}`);
        for (const p of rep.problems.slice(0, 8)) log(`  - ${p.text}`);
        if (rep.problems.length > 8) log(`  - ほか ${rep.problems.length - 8} 件（layout.json）`);
      }
    }
    const report = {
      agentfindings: 'shots/1',
      folder: resolve(dir),
      inv,
      explain: ex.file,
      viewport: [width, height],
      unit: '1 = 100px（at・size と同じ）',
      shots,
      problems: shots.reduce((n, s) => n + s.problems.length, 0),
      errors,
      blockedRequests: blocked,
    };
    const layoutFile = join(outDir, 'layout.json');
    writeFileSync(layoutFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
    return { ...report, outDir, layoutFile };
  } finally {
    await cdp.close();
    server.close();
  }
}
