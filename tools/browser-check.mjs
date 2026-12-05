// 書き出した HTML を、手元の Chrome か Edge で開いて確かめる（開発用）。
//   - スクリプトのエラーが出ないこと
//   - file: / data: / blob: 以外への通信が 1 つも無いこと
//   - 各タブを開いて写真を撮る
// 外のパッケージは使わない（Node の WebSocket で DevTools の決まりを話す）。
//
// 使い方: node tools/browser-check.mjs <page.html> [写真を置くフォルダ] [--wide]

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BROWSERS = [
  process.env.AGENTFINDINGS_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function browserCheck(page, opts = {}) {
  const bin = BROWSERS.find((b) => existsSync(b));
  if (!bin) throw new Error('Chrome か Edge が見つからない（AGENTFINDINGS_BROWSER で場所を渡せる）');
  const profile = mkdtempSync(join(tmpdir(), 'agentfindings-check-'));
  const port = 9300 + Math.floor(Math.random() * 500);
  const width = opts.width || 1440;
  const height = opts.height || 900;
  const proc = spawn(bin, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore' });
  const result = { errors: [], console: [], requests: [], external: [], shots: [], evals: {} };
  try {
    let targets;
    for (let i = 0; i < 50; i++) {
      try {
        targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        if (targets.some((t) => t.type === 'page')) break;
      } catch {
        /* まだ起きていない */
      }
      await sleep(200);
    }
    const target = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => {
      ws.onopen = r;
      ws.onerror = j;
    });
    let seq = 0;
    const pending = new Map();
    const waiters = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') result.errors.push(msg.params.exceptionDetails.exception ? msg.params.exceptionDetails.exception.description : msg.params.exceptionDetails.text);
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args.map((a) => a.value ?? a.description).join(' ');
        result.console.push(`${msg.params.type}: ${text}`);
        if (msg.params.type === 'error') result.errors.push(text);
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') result.errors.push(`${msg.params.entry.source}: ${msg.params.entry.text}`);
      if (msg.method === 'Network.requestWillBeSent') {
        const u = msg.params.request.url;
        result.requests.push(u);
        if (!/^(file|data|blob|about|devtools):/.test(u) && !(opts.allowOrigin && u.startsWith(opts.allowOrigin))) result.external.push(u);
      }
      for (const w of [...waiters]) if (w.method === msg.method) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(msg);
      }
    };
    const send = (method, params = {}) =>
      new Promise((r) => {
        const id = ++seq;
        pending.set(id, r);
        ws.send(JSON.stringify({ id, method, params }));
      });
    const waitFor = (method, ms = 10000) => Promise.race([new Promise((r) => waiters.push({ method, resolve: r })), sleep(ms)]);
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Network.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    if (opts.theme) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: opts.theme }] });
    const url = /^https?:/.test(page) ? page : pathToFileURL(resolve(page)).href;
    const loaded = waitFor('Page.loadEventFired');
    await send('Page.navigate', { url });
    await loaded;
    await sleep(500);
    const evaluate = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.result && r.result.exceptionDetails) {
        result.errors.push(`evaluate: ${r.result.exceptionDetails.exception ? r.result.exceptionDetails.exception.description : r.result.exceptionDetails.text}`);
        return undefined;
      }
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    const shot = async (name) => {
      if (!opts.outDir) return;
      const r = await send('Page.captureScreenshot', { format: 'png' });
      const file = join(opts.outDir, `${name}.png`);
      writeFileSync(file, Buffer.from(r.result.data, 'base64'));
      result.shots.push(file);
    };
    if (opts.outDir) mkdirSync(opts.outDir, { recursive: true });
    for (const step of opts.steps || defaultSteps()) {
      if (step.eval) result.evals[step.name] = await evaluate(step.eval);
      await sleep(step.wait ?? 350);
      if (step.shot !== false) await shot(step.name);
    }
    ws.close();
  } finally {
    proc.kill();
    await sleep(300);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* 後で消える */
    }
  }
  return result;
}

export function defaultSteps() {
  const tab = (id) => `window.agentfindings && window.agentfindings.model ? (window.agentfindings.setTab('${id}'), document.querySelectorAll('.view *').length) : -1`;
  return [
    { name: '1-summary', eval: tab('summary') },
    { name: '2-graph', eval: tab('graph'), wait: 700 },
    { name: '2b-graph-node', eval: `(() => { const a = window.agentfindings; const n = a.model.nodes.find((x) => x.roles.includes('subject')) || a.model.nodes[0]; if (n) a.select({ type: 'node', id: n.id }); return n ? n.name : ''; })()`, wait: 500 },
    { name: '2c-graph-reach', eval: `(() => { const a = window.agentfindings; const n = a.model.nodes.find((x) => x.roles.includes('subject')) || a.model.nodes[0]; if (n) a.showReach(n.id, 'up'); return a.reachState ? a.reachState.nodes.size : 0; })()`, wait: 500 },
    { name: '2d-graph-edge', eval: `(() => { const a = window.agentfindings; const e = a.model.edges.find((x) => x.rated && x.confidence === 'low') || a.model.edges[0]; if (e) a.select({ type: 'edge', id: e.id }); return e ? e.id : ''; })()`, wait: 400 },
    { name: '3-routes', eval: tab('routes') },
    { name: '4-structure', eval: tab('structure'), wait: 700 },
    { name: '5-coverage', eval: tab('coverage') },
    { name: '6-sources', eval: tab('sources') },
    { name: '7-checks', eval: tab('checks') },
    { name: '8-export', eval: `(() => { const a = window.agentfindings; a.setTab('graph'); const svg = a.graphView ? a.graphView.exportSVG(a.exportHeader()) : ''; const md = (typeof modelToMarkdown === 'function') ? '' : ''; return { svgBytes: svg.length, hasLegend: svg.includes('未評価'), hasStale: svg.includes('索引') }; })()`, shot: false },
    { name: '9-light', eval: `(() => { window.agentfindings.toggleTheme(); window.agentfindings.setTab('graph'); return document.documentElement.dataset.theme; })()`, wait: 700 },
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [page, outDir] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!page) {
    console.error('使い方: node tools/browser-check.mjs <page.html> [写真を置くフォルダ]');
    process.exit(2);
  }
  const r = await browserCheck(page, { outDir, width: process.argv.includes('--wide') ? 1800 : 1440 });
  console.log(JSON.stringify({ errors: r.errors, external: r.external, requests: r.requests.length, evals: r.evals, shots: r.shots.length, console: r.console.slice(0, 20) }, null, 2));
  process.exit(r.errors.length || r.external.length ? 1 : 0);
}
