#!/usr/bin/env node
// Opens demo/index.html in a local headless Chrome or Edge (DevTools protocol, Node's built-in
// WebSocket) and drives it with real mouse moves and key presses: hover, Ctrl+hover, F12,
// back, peek, references, find, go to symbol, folding, the context menu, a 30,000-line file.
// Fails on script errors, failed checks, or any request that leaves the page's own server.
//
//   node tools/check.mjs [outDir]

import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join, dirname, extname, resolve, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BROWSERS = [
  process.env.CODE_READER_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function serve() {
  const server = createServer((req, res) => {
    const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[/\\]+/, '');
    const file = join(ROOT, p);
    if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': (TYPES[extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

export async function run(outDir) {
  const bin = BROWSERS.find((b) => existsSync(b));
  if (!bin) throw new Error('no Chrome or Edge found (set CODE_READER_BROWSER)');
  if (outDir) mkdirSync(outDir, { recursive: true });
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profile = mkdtempSync(join(tmpdir(), 'code-reader-check-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  const proc = spawn(bin, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
  const result = { errors: [], console: [], external: [], checks: [], shots: [] };
  try {
    let targets = [];
    for (let i = 0; i < 60; i++) {
      try {
        targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        if (targets.some((t) => t.type === 'page')) break;
      } catch {
        /* starting */
      }
      await sleep(200);
    }
    const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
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
      if (msg.method === 'Runtime.exceptionThrown') result.errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args.map((a) => a.value ?? a.description).join(' ');
        result.console.push(`${msg.params.type}: ${text}`);
        if (msg.params.type === 'error') result.errors.push(`console: ${text}`);
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') result.errors.push(`log: ${msg.params.entry.text}`);
      if (msg.method === 'Network.requestWillBeSent') {
        const u = msg.params.request.url;
        if (!u.startsWith(origin) && !/^(data|blob|about):/.test(u)) result.external.push(u);
      }
      for (const w of waiters) if (w.method === msg.method) w.resolve(msg);
    };
    const send = (method, params = {}) => new Promise((r) => {
      const id = ++seq;
      pending.set(id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
    const waitFor = (method, ms = 10000) => Promise.race([new Promise((r) => waiters.push({ method, resolve: r })), sleep(ms)]);
    const evaluate = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.result.exceptionDetails) throw new Error(`${expr.slice(0, 80)}: ${r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text}`);
      return r.result.result.value;
    };
    const mouse = async (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
    const click = async (x, y, mods = 0) => {
      await mouse('mouseMoved', x, y, { modifiers: mods });
      await mouse('mousePressed', x, y, { button: 'left', clickCount: 1, modifiers: mods });
      await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1, modifiers: mods });
    };
    const KEYS = { F12: 123, Escape: 27, Enter: 13, Backspace: 8, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38, F3: 114, Control: 17 };
    const key = async (k, mods = 0) => {
      const code = KEYS[k] || k.toUpperCase().charCodeAt(0);
      const text = k.length === 1 && !(mods & 2) ? k : undefined;
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: code, modifiers: mods });
      if (text) await send('Input.dispatchKeyEvent', { type: 'char', text, modifiers: mods });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: code, modifiers: mods });
    };
    const shot = async (name) => {
      if (!outDir) return;
      const r = await send('Page.captureScreenshot', { format: 'png' });
      const f = join(outDir, `${name}.png`);
      writeFileSync(f, Buffer.from(r.result.data, 'base64'));
      result.shots.push(f);
    };
    const check = (name, ok, detail) => {
      result.checks.push({ name, ok: !!ok, detail });
    };
    // Center of a word on screen: line, word text
    const wordAt = async (line, word, nth = 0) => {
      const p = await evaluate(`(() => {
      const r = window.reader; if (!r || !r.doc) return { error: 'no document' };
      r.reveal(${line}, { align: 'center' }); r.render();
      const t = r.doc.getLine(${line}); let i = -1; for (let k = 0; k <= ${nth}; k++) i = t.indexOf(${JSON.stringify(word)}, i + 1);
      if (i < 0) return { error: 'word not on line: ' + t };
      const rect = r.rangeRect(${line}, i, i + ${word.length});
      return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { error: 'line not drawn', rows: r.rows.size, h: r.scroller.clientHeight, uri: r.uri }; })()`);
      if (!p || p.error) throw new Error(`cannot find ${word} on line ${line}: ${JSON.stringify(p)} errors=${JSON.stringify(result.errors)}`);
      await sleep(80); // let the scroll from reveal() settle (scrolling closes a pending hover)
      return p;
    };

    await send('Runtime.enable');
    await send('Log.enable');
    await send('Network.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    const loaded = waitFor('Page.loadEventFired');
    await send('Page.navigate', { url: `${origin}/demo/index.html` });
    await loaded;
    await sleep(600);

    check('opened', (await evaluate('window.reader && window.reader.uri')) === 'src/main.c');
    await shot('01-open');

    // Hover: 300 ms delay, then a card with the provider's code and comment
    let p = await wordAt(39, 'store_put');
    await mouse('mouseMoved', p.x, p.y);
    await sleep(120);
    check('hover waits for the delay', !(await evaluate('!!document.querySelector(".cr-hover")')));
    await sleep(450);
    const hov = await evaluate('(() => { const c = document.querySelector(".cr-hover"); return c ? c.innerText : ""; })()');
    check('hover shows the definition', /store_put/.test(hov) && /void store_put/.test(hov), hov.slice(0, 120));
    check('hover has actions', /Go to Definition/.test(hov) && /Find References/.test(hov));
    await shot('02-hover');
    // Moving to the next name swaps quickly
    p = await wordAt(39, 'run');
    await mouse('mouseMoved', p.x, p.y);
    await sleep(220);
    const hov2 = await evaluate('(() => { const c = document.querySelector(".cr-hover"); return c ? c.innerText : ""; })()');
    check('hover switches fast to the next name', /int run\(/.test(hov2), hov2.slice(0, 80));
    // Moving into the card keeps it
    const card = await evaluate('(() => { const r = document.querySelector(".cr-hover").getBoundingClientRect(); return { x: r.left + 20, y: r.top + 10 }; })()');
    await mouse('mouseMoved', card.x, card.y);
    await sleep(500);
    check('pointer can move into the card', await evaluate('!!document.querySelector(".cr-hover")'));
    await mouse('mouseMoved', 700, 860);
    await sleep(500);
    check('card closes after leaving', !(await evaluate('!!document.querySelector(".cr-hover")')));

    // Ctrl+hover: link underline and the definition source
    p = await wordAt(36, 'log_msg');
    await mouse('mouseMoved', p.x, p.y, { modifiers: 2 });
    await sleep(700);
    const ctrlHover = await evaluate('(() => ({ link: !!document.querySelector(".cr-link"), text: (document.querySelector(".cr-hover") || {}).innerText || "" }))()');
    check('Ctrl+hover underlines the name', ctrlHover.link);
    check('Ctrl+hover shows the definition source', /static void log_msg/.test(ctrlHover.text) && /printf/.test(ctrlHover.text), ctrlHover.text.slice(0, 160));
    await shot('03-ctrl-hover');
    // Ctrl+click goes there; Alt+Left comes back
    await click(p.x, p.y, 2);
    await sleep(400);
    check('Ctrl+click goes to the definition', (await evaluate('window.reader.getCursor().line')) === 14);
    check('Ctrl+click closes the Ctrl-hover card', !(await evaluate('!!document.querySelector(".cr-hover")')));
    await key('ArrowLeft', 1);
    await sleep(300);
    check('Alt+Left goes back', (await evaluate('window.reader.getCursor().line')) === 36);

    // F12 to another file and back
    p = await wordAt(39, 'store_put');
    await click(p.x, p.y);
    await key('F12');
    await sleep(500);
    check('F12 opens the other file', (await evaluate('window.reader.uri + ":" + window.reader.getCursor().line')) === 'src/store.c:29');
    await shot('04-f12');
    await key('ArrowLeft', 1);
    await sleep(400);
    check('back returns to the first file', (await evaluate('window.reader.uri + ":" + window.reader.getCursor().line')) === 'src/main.c:39');

    // Peek definition (Alt+F12) and Escape
    p = await wordAt(39, 'store_put');
    await click(p.x, p.y);
    await key('F12', 1);
    await sleep(700);
    const peek = await evaluate('(() => { const pk = document.querySelector(".cr-peek"); return pk ? { title: pk.querySelector(".cr-peek-title").textContent, meta: pk.querySelector(".cr-peek-meta").textContent, lines: pk.querySelectorAll(".cr-line").length } : null; })()');
    // The heading names what is peeked; the place is beside it
    check('peek opens inside the text', peek && peek.title === 'store_put' && peek.meta.startsWith('store.c:29') && peek.lines > 5, JSON.stringify(peek));
    await shot('05-peek');
    await key('Escape');
    await sleep(300);
    check('Escape closes the peek', !(await evaluate('!!document.querySelector(".cr-peek")')));

    // The host's own peek buttons (peekActions): a button before Open, its key hands over the place and closes
    await evaluate('window.__kept = null; window.reader.options.peekActions = [{ label: "Keep", title: "Keep it", key: "Ctrl+Enter", run: (p) => { window.__kept = p; } }]');
    p = await wordAt(39, 'store_put');
    await click(p.x, p.y);
    await key('F12', 1);
    await sleep(700);
    const heads = await evaluate('[...document.querySelectorAll(".cr-peek-head button")].map((b) => b.textContent).join(" ")');
    check('a peek action is a button before Open', /^Keep 開く|^Keep Open/.test(heads), heads);
    await key('Enter', 2);
    await sleep(400);
    const kept = await evaluate('window.__kept && (window.__kept.uri + ":" + window.__kept.line + ":" + window.__kept.name)');
    check('its key hands over the place and closes the peek', kept === 'src/store.c:29:store_put' && !(await evaluate('!!document.querySelector(".cr-peek")')), String(kept));
    await evaluate('window.reader.options.peekActions = []');

    // Text size: the line height follows, and 0 goes back to the stylesheet's
    await evaluate('window.reader.setFontSize(18)');
    await sleep(200);
    const sized = await evaluate('getComputedStyle(window.reader.root).fontSize + " " + window.reader.lineHeight');
    await evaluate('window.reader.setFontSize(0)');
    await sleep(200);
    const unsized = await evaluate('getComputedStyle(window.reader.root).fontSize + " " + window.reader.lineHeight');
    check('setFontSize changes the text and line height, 0 goes back', sized === '18px 28' && unsized === '13px 20', `${sized} / ${unsized}`);

    // References (Shift+F12): a list grouped by file
    p = await wordAt(24, 'helper');
    await click(p.x, p.y);
    await key('F12', 8);
    await sleep(900);
    const refs = await evaluate('(() => { const pk = document.querySelector(".cr-peek"); return pk ? { files: pk.querySelectorAll(".cr-peek-file").length, items: pk.querySelectorAll(".cr-peek-item").length } : null; })()');
    check('references list groups by file', refs && refs.files >= 3 && refs.items >= 5, JSON.stringify(refs));
    await shot('06-references');
    await key('ArrowDown');
    await sleep(400);
    // Vim keys in the panel: j k in the list, Tab to the preview, F4 steps, q closes
    await evaluate('window.reader.setKeymap("vim")');
    const peekSel = 'document.querySelector(".cr-peek-meta").textContent';
    const pk1 = await evaluate(peekSel);
    await key('j');
    await sleep(400);
    const pk2 = await evaluate(peekSel);
    await key('k');
    await sleep(400);
    check('j and k move in the peek list', pk1 !== pk2 && (await evaluate(peekSel)) === pk1, `${pk1} ${pk2}`);
    await key('Tab');
    await sleep(200);
    check('Tab moves to the peek preview', await evaluate('!!document.activeElement.closest(".cr-peek-preview")'));
    await key('F4');
    await sleep(400);
    check('F4 steps from the preview', (await evaluate(peekSel)) === pk2, await evaluate(peekSel));
    await key('p', 2);
    await sleep(400);
    check('Ctrl+P steps back from the preview', (await evaluate(peekSel)) === pk1, await evaluate(peekSel));
    await key('w', 2);
    await key('w', 2);
    await sleep(200);
    check('Ctrl+W Ctrl+W moves to the peek list', await evaluate('!!document.activeElement.closest(".cr-peek-list")'));
    await key('n', 2);
    await sleep(400);
    check('Ctrl+N steps in the peek list', (await evaluate(peekSel)) === pk2, await evaluate(peekSel));
    await key('w', 2);
    await key('h');
    await sleep(200);
    check('Ctrl+W h moves back to the preview', await evaluate('!!document.activeElement.closest(".cr-peek-preview")'));
    await key('q');
    await sleep(300);
    check('q closes the peek (vim)', !(await evaluate('!!document.querySelector(".cr-peek")')));
    // Double-clicking the code outside the peek closes it
    p = await wordAt(24, 'helper');
    await click(p.x, p.y);
    await key('F12', 8);
    await sleep(900);
    const reopened = await evaluate('!!document.querySelector(".cr-peek")');
    p = await wordAt(24, 'helper');
    for (const n of [1, 2]) {
      await mouse('mousePressed', p.x, p.y, { button: 'left', clickCount: n });
      await mouse('mouseReleased', p.x, p.y, { button: 'left', clickCount: n });
    }
    await sleep(300);
    check('double-click in the code closes the peek', reopened && !(await evaluate('!!document.querySelector(".cr-peek")')), String(reopened));

    // A right-click inside a peek opens only the peek's menu (not also the outer reader's)
    const menus = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      r.peek({ line: 5, ch: 0 }, [{ uri: r.uri, line: 20 }], { title: 'x', kind: 'definitions' });
      await wait(400);
      const code = document.querySelector('.cr-peek .cr-line .cr-code');
      const rc = code.getBoundingClientRect();
      code.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: rc.left + 10, clientY: rc.top + rc.height / 2 }));
      await wait(200);
      const n = document.querySelectorAll('.cr-menu').length;
      const inPeek = !!(document.querySelector('.cr-menu') && r.peekWidget && r.peekWidget.child.menu.isOpen());
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      for (const m of document.querySelectorAll('.cr-menu')) m.remove();
      r.closePeek();
      await wait(100);
      return { n, inPeek };
    })()`);
    check('a right-click inside a peek opens one menu, the one of the peek', menus.n === 1 && menus.inPeek, JSON.stringify(menus));

    // The right-click menu: items by group with a line between groups, host items placed by group,
    // and what does not depend on the place in a submenu opened with ArrowRight and left with ArrowLeft
    const grouped = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      const off = r.on('contextMenu', (ev) => ev.items.push({ label: 'HOST', group: 'navigation', run: () => {} }));
      r.setSelection({ line: 5, ch: 0 });
      r.runCommand('contextMenu');
      await wait(150);
      const box = document.querySelector('.cr-menu');
      const parts = [...box.children].map((c) => (c.tagName === 'HR' ? '|' : c.querySelector('span').textContent));
      const more = [...box.querySelectorAll('button')].find((b) => b.getAttribute('aria-haspopup'));
      more.focus();
      more.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await wait(100);
      const sub = document.querySelector('.cr-submenu');
      const subItems = sub ? [...sub.querySelectorAll('button')].length : 0;
      const inSub = !!(sub && sub.contains(document.activeElement));
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      await wait(100);
      const back = !document.querySelector('.cr-submenu') && document.activeElement === more;
      const inLayer = !r.root.contains(box);
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      off.dispose();
      return { parts, last: parts[parts.length - 1], hostIdx: parts.indexOf('HOST'), firstSep: parts.indexOf('|'), subItems, inSub, back, inLayer };
    })()`);
    check('the right-click menu is grouped with lines, host items go to their group, and the submenu opens and closes with the arrow keys', grouped.hostIdx >= 0 && grouped.hostIdx < grouped.firstSep && grouped.subItems >= 5 && grouped.inSub && grouped.back && grouped.inLayer, JSON.stringify(grouped));

    // Column rulers (Ctrl+K Ctrl+V): a line at the indent level of the cursor, on every drawn line
    const ruler = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      const ts = r.options.tabSize;
      let line = 1;
      for (let l = 1; l <= r.doc.lineCount; l++) if (r.doc.indentOf(l, ts) >= ts) { line = l; break; }
      const lead = r.doc.getLine(line).length - r.doc.getLine(line).trimStart().length;
      const want = Math.floor(r.doc.indentOf(line, ts) / ts);
      // Cursor on the line's text: the line's own indent level
      r.setSelection({ line, ch: lead + 1 });
      const level = r.rulerLevelAt();
      r.runCommand('toggleColumnRuler');
      await wait(150);
      const rows = document.querySelectorAll('.cr-root:not(.cr-peek *) .cr-lines .cr-line').length;
      const lines = document.querySelectorAll('.cr-lines .cr-ruler').length;
      r.runCommand('toggleColumnRuler');
      await wait(150);
      return { level, want, rows, lines, after: document.querySelectorAll('.cr-ruler').length };
    })()`);
    check('Ctrl+K Ctrl+V draws a vertical line at the indent level of the line on every drawn line, and removes it again', ruler.level === ruler.want && ruler.want >= 1 && ruler.lines >= ruler.rows && ruler.rows > 5 && ruler.after === 0, JSON.stringify(ruler));

    // Line marks (Ctrl+K Ctrl+M, Alt+click on the gutter): tinted rows, F2 steps, the list removes them
    const lmarks = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      r.lineMarks.clear();
      for (const l of [3, 8]) {
        r.setSelection({ line: l, ch: 0 });
        r.runCommand('toggleLineMark');
      }
      await wait(150);
      const rows = [...document.querySelectorAll('.cr-line.cr-line-marked')].map((x) => Number(x.dataset.line));
      r.setSelection({ line: 1, ch: 0 });
      r.runCommand('nextLineMark');
      const first = r.getCursor().line;
      r.runCommand('nextLineMark');
      const second = r.getCursor().line;
      r.manageLineMarks();
      await wait(150);
      const listed = document.querySelectorAll('.cr-quick li .cr-qremove').length;
      document.querySelector('.cr-quick input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      await wait(150);
      const left = r.lineMarks.size;
      document.querySelector('.cr-quick input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      r.lineMarks.clear();
      await wait(100);
      return { rows, first, second, listed, left, cleared: document.querySelectorAll('.cr-line-marked').length };
    })()`);
    check('Ctrl+K Ctrl+M marks lines, F2 steps through them, and the list removes one with Delete', lmarks.rows.join() === '3,8' && lmarks.first === 3 && lmarks.second === 8 && lmarks.listed === 2 && lmarks.left === 1 && lmarks.cleared === 0, JSON.stringify(lmarks));
    await evaluate('window.reader.setKeymap("default")');

    // Occurrences of the word at the cursor
    p = await wordAt(32, 'verbose');
    await click(p.x, p.y);
    await sleep(300);
    check('occurrences are highlighted', (await evaluate('document.querySelectorAll(".cr-occ").length')) >= 3);

    // Pinned word highlight (Ctrl+K Ctrl+H): stays when the cursor moves away, and the same key removes it
    await key('k', 2);
    await key('h', 2);
    await sleep(200);
    const pinOn = await evaluate('document.querySelectorAll(".cr-pin").length');
    const pinAll = await evaluate('window.reader.pinMatches.length');
    await evaluate('(() => { const r = window.reader; r.setSelection({ line: 1, ch: 0 }); return 1; })()');
    await sleep(300);
    // 画面に出ている行だけを描くので、動いたあとはファイル全体の一致の数で比べる
    const pinKept = await evaluate('window.reader.pinMatches.length');
    await evaluate('(() => { const r = window.reader; r.toggleWordHighlight("verbose"); return 1; })()');
    await sleep(200);
    const pinOff = await evaluate('document.querySelectorAll(".cr-pin").length');
    check('Ctrl+K Ctrl+H pins a word color that stays after the cursor moves, and toggling removes it', pinOn >= 3 && pinAll >= 3 && pinKept === pinAll && pinOff === 0, JSON.stringify({ pinOn, pinAll, pinKept, pinOff }));

    // The list of highlighted words: type a word to add it, the breadcrumb chip opens the list, Delete removes
    const mng = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      const input = () => document.querySelector('.cr-quick input');
      const key = (k) => input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      r.manageHighlights();
      await wait(100);
      input().value = 'verbose';
      input().dispatchEvent(new Event('input'));
      await wait(100);
      const offer = document.querySelector('.cr-quick li').textContent;
      key('Enter');
      await wait(200);
      const chip = (document.querySelector('.cr-pins-chip') || {}).textContent || '';
      document.querySelector('.cr-pins-chip').click();
      await wait(150);
      const listed = [...document.querySelectorAll('.cr-quick li .cr-qname')].map((x) => x.textContent);
      key('Delete');
      await wait(150);
      const after = r.wordHighlights.size;
      key('Escape');
      await wait(100);
      return { offer, chip, listed, after, chipGone: !document.querySelector('.cr-pins-chip') };
    })()`);
    check('the highlight list adds a typed word, the breadcrumb chip opens it, and Delete removes it', /verbose/.test(mng.offer) && mng.chip === '1' && mng.listed[0] === 'verbose' && mng.after === 0 && mng.chipGone, JSON.stringify(mng));

    // Next / previous highlighted place: F8 and the breadcrumb arrows, with "n/total"
    const nav = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      r.wordHighlights.add('verbose');
      await wait(100);
      r.setSelection({ line: 1, ch: 0 });
      r.runCommand('nextHighlight');
      await wait(100);
      const first = r.getSelectedText() + '@' + r.getCursor().line;
      const msg1 = [...document.querySelectorAll('.cr-message')].map((m) => m.textContent).pop() || '';
      document.querySelectorAll('.cr-pins-step')[1].click();
      await wait(100);
      const second = r.getCursor().line;
      document.querySelectorAll('.cr-pins-step')[0].click();
      await wait(100);
      const back = r.getCursor().line;
      r.wordHighlights.clear();
      return { first, msg1, second, back, firstLine: Number(first.split('@')[1]) };
    })()`);
    check('F8 and the breadcrumb arrows step through a highlighted word and say which one of how many', /^verbose@/.test(nav.first) && /verbose\s+1\/\d+/.test(nav.msg1) && nav.second > nav.firstLine && nav.back === nav.firstLine, JSON.stringify(nav));

    // The arrows on a row of the highlight list step through that word without closing the list
    const rowNav = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      r.wordHighlights.add('verbose');
      r.setSelection({ line: 1, ch: 0 });
      r.manageHighlights();
      await wait(150);
      const down = () => [...document.querySelectorAll('.cr-quick li .cr-qbtn')].find((b) => b.textContent === '↓').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      down();
      await wait(150);
      const first = r.getCursor().line;
      down();
      await wait(150);
      const second = r.getCursor().line;
      const open = !!document.querySelector('.cr-quick');
      const detail = (document.querySelector('.cr-quick li .cr-qdetail') || {}).textContent || '';
      document.querySelector('.cr-quick input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(150);
      const kept = r.getCursor().line;
      r.wordHighlights.clear();
      return { first, second, open, detail, kept };
    })()`);
    check('the arrows on a row of the highlight list step through the word, keep the list open, and Escape keeps the place', rowNav.open && rowNav.second > rowNav.first && /^2\/\d+/.test(rowNav.detail) && rowNav.kept === rowNav.second, JSON.stringify(rowNav));

    // Find (Ctrl+F) with a count
    await key('f', 2);
    await sleep(200);
    await evaluate('(() => { const i = document.querySelector(".cr-findw input"); i.value = "store_"; i.dispatchEvent(new Event("input")); })()');
    await sleep(300);
    const count = await evaluate('document.querySelector(".cr-findw .cr-count").textContent');
    check('find counts matches', /of 5/.test(count), count);
    await shot('07-find');
    await evaluate('document.querySelector(".cr-findw input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    await sleep(200);

    // Go to symbol (Ctrl+Shift+O), fuzzy
    await key('o', 2 | 8);
    await sleep(300);
    await evaluate('(() => { const i = document.querySelector(".cr-quick input"); i.value = "lgm"; i.dispatchEvent(new Event("input")); })()');
    await sleep(200);
    const first = await evaluate('(document.querySelector(".cr-quick li .cr-qname") || {}).textContent');
    check('go to symbol finds log_msg from "lgm"', first === 'log_msg', first);
    await shot('08-symbols');
    await evaluate('document.querySelector(".cr-quick input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))');
    await sleep(300);
    check('go to symbol moves there', (await evaluate('window.reader.getCursor().line')) === 14);

    // Folding and sticky scroll
    await evaluate('window.reader.fold(31)');
    await sleep(200);
    check('fold hides lines', await evaluate('window.reader.layout.isHidden(40) && !!document.querySelector(".cr-fold-ph")'));
    await evaluate('window.reader.unfoldAll()');
    await evaluate('(() => { const r = window.reader; r.scroller.scrollTop = r.layout.lineTop(41) - 10; })()');
    await sleep(250);
    const sticky = await evaluate('[...document.querySelectorAll(".cr-sticky .cr-line")].map((l) => l.textContent.trim())');
    check('sticky scroll shows the enclosing function', sticky.some((t) => /int main/.test(t)), JSON.stringify(sticky));
    await shot('09-sticky');

    // Context menu: host item added through the event
    p = await wordAt(39, 'store_put');
    await mouse('mouseMoved', p.x, p.y);
    // Let the hover card open first: the menu must close it, and no card opens while the menu is up
    await sleep(550);
    const hoverBefore = await evaluate('!!document.querySelector(".cr-hover")');
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'right', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'right', clickCount: 1 });
    await sleep(300);
    const menu = await evaluate('(document.querySelector(".cr-menu") || {}).innerText || ""');
    check('context menu has built-in and host items', /Go to Definition/.test(menu) && /Log word to the page/.test(menu), menu.slice(0, 100));
    await mouse('mouseMoved', p.x + 3, p.y);
    await sleep(550);
    check('the menu closes the hover card and keeps it closed', hoverBefore && !(await evaluate('!!document.querySelector(".cr-hover")')), `before ${hoverBefore}`);
    // Only one item is highlighted: moving the pointer onto an item moves the selection there
    const third = await evaluate('(() => { const b = document.querySelectorAll(".cr-menu button:not(:disabled)")[2]; const r = b.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2, text: b.textContent }; })()');
    await mouse('mouseMoved', third.x, third.y);
    await sleep(150);
    check('the pointer moves the menu selection (one highlight)', (await evaluate('(document.activeElement && document.activeElement.textContent) || ""')) === third.text, third.text);
    await shot('10-menu');
    await key('Escape');

    // Decoration hover
    const deco = await evaluate('(() => { const r = window.reader; r.reveal(23, { align: "center" }); r.render(); const e = document.querySelector(".cr-after .demo-low"); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + 5, y: b.top + b.height / 2 }; })()');
    if (deco) {
      await sleep(120);
      await mouse('mouseMoved', deco.x, deco.y);
      await sleep(400);
    }
    const dh = await evaluate('(document.querySelector(".cr-hover") || {}).innerText || ""');
    check('decorations can carry a hover', /function pointer/.test(dh), dh.slice(0, 80));
    await shot('11-deco-hover');

    // A 30,000-line file: open, jump to the end, render time
    const t0 = await evaluate('performance.now()');
    await evaluate('window.reader.open("gen/steps.c", { line: 26000 })');
    await sleep(100);
    const t1 = await evaluate('performance.now()');
    const big = await evaluate('({ lines: window.reader.doc.lineCount, rows: document.querySelectorAll(".cr-lines .cr-line").length })');
    check('a 30,000-line file opens fast and draws only what is visible', big.lines > 27000 && big.rows < 150 && t1 - t0 < 1500, JSON.stringify({ ...big, ms: Math.round(t1 - t0) }));
    await sleep(1500);
    check('structure finishes in the background', await evaluate('window.reader.structure.done && window.reader.structure.folds.length > 2000'));
    await shot('12-big');

    // Light theme and Japanese messages
    await evaluate('document.getElementById("theme").click(); document.getElementById("lang").click(); window.reader.open("src/main.c", { line: 39 })');
    await sleep(500);
    p = await wordAt(39, 'store_put');
    await mouse('mouseMoved', p.x + 1, p.y);
    await sleep(700);
    const ja = await evaluate('(document.querySelector(".cr-hover") || {}).innerText || ""');
    check('messages switch to Japanese', /定義へ移る/.test(ja), ja.slice(0, 80));
    await shot('13-light-ja');

    // Selection and copy text
    const sel = await evaluate('(() => { const r = window.reader; r.setSelection({ line: 14, ch: 0 }, { line: 15, ch: 1 }); return r.getSelectedText(); })()');
    check('selected text spans lines', sel === 'static void log_msg(const char *fmt, int value)\n{', JSON.stringify(sel));

    // Pin: a pinned card stays when the pointer leaves
    await mouse('mouseMoved', 700, 880);
    await sleep(500);
    p = await wordAt(39, 'store_put');
    await mouse('mouseMoved', p.x, p.y);
    await sleep(600);
    await evaluate('document.querySelector(".cr-hover .cr-pin").click()');
    await mouse('mouseMoved', 700, 880);
    await sleep(600);
    check('a pinned card stays open', await evaluate('!!document.querySelector(".cr-hover.cr-pinned")'));
    await key('Escape');
    await sleep(200);
    check('Escape closes a pinned card', !(await evaluate('!!document.querySelector(".cr-hover")')));

    // Keyboard hover: Ctrl+K Ctrl+I at the cursor
    await evaluate('(() => { const r = window.reader; r.setSelection({ line: 39, ch: 3 }); r.focus(); })()');
    await key('k', 2);
    await key('i', 2);
    await sleep(500);
    check('Ctrl+K Ctrl+I shows the card at the cursor', /store_put/.test(await evaluate('(document.querySelector(".cr-hover") || {}).innerText || ""')));
    await key('Escape');
    await sleep(150);

    // Go to line with preview
    await key('g', 2);
    await sleep(200);
    await evaluate('(() => { const i = document.querySelector(".cr-quick input"); i.value = "20"; i.dispatchEvent(new Event("input")); })()');
    await sleep(200);
    await evaluate('document.querySelector(".cr-quick input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))');
    await sleep(200);
    check('Ctrl+G goes to the line', (await evaluate('window.reader.getCursor().line')) === 20);

    // Vim keys: j, g g, G, g d
    await evaluate('(() => { const r = window.reader; r.setOptions({ keymap: "vim" }); for (const [k, c] of Object.entries(CodeReaderLib.VIM_KEYS)) r.keymap.add(k, c); r.setSelection({ line: 20, ch: 0 }); r.focus(); })()');
    await key('j');
    await key('j');
    check('vim j moves down', (await evaluate('window.reader.getCursor().line')) === 22);
    await key('g');
    await key('g');
    check('vim g g goes to the top', (await evaluate('window.reader.getCursor().line')) === 1);
    await key('G', 8);
    check('vim G goes to the bottom', (await evaluate('window.reader.getCursor().line')) === (await evaluate('window.reader.doc.lineCount')));

    // Space keys: a hint lists what can follow, Space s b lists the lines, Ctrl+J moves, Space s R opens it again
    await evaluate('window.reader.setSelection({ line: 20, ch: 0 }), window.reader.focus()');
    await key(' ');
    await sleep(450);
    const hint = await evaluate(`(() => { const h = document.querySelector('.cr-keyhint'); return h ? [...h.querySelectorAll('.cr-keyhint-row')].map((x) => x.textContent) : null; })()`);
    const head = `(() => { const h = document.querySelector('.cr-keyhint'); return h ? h.querySelector('.cr-keyhint-head').textContent : null; })()`;
    await key('s');
    await sleep(50);
    const hintS = await evaluate(head);
    await key('Backspace');
    await sleep(50);
    const hintBack = await evaluate(head);
    await key('s');
    await sleep(50);
    await key('b');
    await sleep(250);
    const picker = await evaluate(`(() => {
      const r = window.reader;
      const sel = () => [...document.querySelectorAll('.cr-quick li')].findIndex((x) => x.getAttribute('aria-selected') === 'true');
      const input = document.querySelector('.cr-quick input');
      const at = sel();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true }));
      const down = sel();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
      const up = sel();
      input.value = 'store';
      input.dispatchEvent(new Event('input'));
      return { hint: !!document.querySelector('.cr-keyhint'), at, down, up, line: r.doc.lineCount };
    })()`);
    await sleep(200);
    const resumed = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      const input = () => document.querySelector('.cr-quick input');
      input().dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true }));
      const row = [...document.querySelectorAll('.cr-quick li')].findIndex((x) => x.getAttribute('aria-selected') === 'true');
      input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(100);
      const closed = !document.querySelector('.cr-quick');
      await r.quick.resume();
      await wait(150);
      const again = { value: input() && input().value, row: [...document.querySelectorAll('.cr-quick li')].findIndex((x) => x.getAttribute('aria-selected') === 'true') };
      input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return { row, closed, again };
    })()`);
    check('Space shows the keys that can follow, Space s b lists the lines from the cursor, Ctrl+J / Ctrl+K move, and Space s R brings back the query and row',
      hint && hint.some((x) => /^s→\+/.test(x)) && hint[hint.length - 1].startsWith('y') && hintS === 'Space s' && hintBack === 'Space' && !picker.hint && picker.at > 0 && picker.down === picker.at + 1 && picker.up === picker.at
      && resumed.closed && resumed.again.value === 'store' && resumed.again.row === resumed.row && resumed.row === 1, JSON.stringify({ hint, hintS, hintBack, picker, resumed }));
    const palette = await evaluate(`(async () => {
      const r = window.reader;
      r.quick.commands();
      await new Promise((q) => setTimeout(q, 100));
      const rows = [...document.querySelectorAll('.cr-quick li')].map((x) => x.textContent);
      document.querySelector('.cr-quick input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const want = r.commandLabel('toggleLineMark');
      return { want, row: rows.find((x) => x.includes('Space h l')) || rows.slice(0, 3).join(' | ') };
    })()`);
    check('the command list names each command with its keys', !!palette.want && palette.row.startsWith(palette.want) && /Ctrl\+K Ctrl\+M/.test(palette.row), JSON.stringify(palette));

    // Several definitions with multipleDefinitions 'goto': jump to the one in the same file and say how many others
    const multi = await evaluate(`(async () => {
      const r = window.reader;
      await r.open('src/ops.c');
      r.options.multipleDefinitions = 'goto';
      const p = r.registerProvider('definition', () => [{ uri: 'lib/other.c', line: 3 }, { uri: 'src/ops.c', line: 2 }], { priority: 100 });
      let line = 1;
      while (line < r.doc.lineCount && !/[A-Za-z_]/.test(r.doc.getLine(line))) line++;
      const ch = r.doc.getLine(line).search(/[A-Za-z_]/);
      await r.goToDefinition({ line, ch });
      const out = { uri: r.uri, line: r.getCursor().line, peek: !!r.peekWidget, msg: (document.querySelector('.cr-message') || {}).textContent || '' };
      p.dispose();
      r.options.multipleDefinitions = 'peek';
      r.closePeek();
      return out; })()`);
    check('several definitions with goto jump to the same file and say so', multi.uri === 'src/ops.c' && !multi.peek && /ほかに 1 か所|1 more definition/.test(multi.msg), JSON.stringify(multi));

    // A slow open that finishes after a fast one does not win
    const race = await evaluate(`(async () => {
      const r = window.reader;
      const slow = r.registerProvider('document', ({ uri }) => uri === 'slow.c' ? new Promise((res) => setTimeout(() => res({ text: 'int slow;' }), 400)) : null, { priority: 10 });
      const a = r.open('slow.c');
      const b = r.open('src/ops.c');
      await Promise.all([a, b]);
      slow.dispose();
      return r.uri; })()`);
    check('the last open wins over a slower earlier one', race === 'src/ops.c', race);

    // Decorations set for one document do not show on the next
    const carried = await evaluate(`(async () => {
      const r = window.reader;
      await r.open('src/ops.c');
      r.setDecorations('note', [{ line: 3, className: 'carried' }], { uri: 'src/ops.c' });
      await r.open('src/store.c');
      return r.getDecorations('note').length; })()`);
    check('decorations for another document do not carry over', carried === 0, String(carried));

    // vim y copies through the copy command
    await evaluate(`(() => {
      const r = window.reader;
      window.__copied = null;
      window.__copyOff = r.on('copy', (ev) => { window.__copied = ev.text; ev.preventDefault(); });
      r.setSelection({ line: 1, ch: 0 }, { line: 1, ch: 8 });
      r.focus(); })()`);
    await key('y');
    await sleep(100);
    const copiedText = await evaluate('(() => { window.__copyOff.dispose(); return window.__copied; })()');
    check('vim y runs the copy command', copiedText === '#include', JSON.stringify(copiedText));

    // Inside a shadow root: hover and positions still work
    const shadow = await evaluate(`(async () => {
      const host = document.createElement('div');
      host.style.cssText = '';
      host.style.position = 'fixed'; host.style.left = '200px'; host.style.top = '100px'; host.style.width = '700px'; host.style.height = '300px'; host.style.zIndex = '99';
      document.body.appendChild(host);
      const sr = host.attachShadow({ mode: 'open' });
      const box = document.createElement('div'); box.style.height = '300px'; sr.appendChild(box);
      const r2 = new CodeReaderLib.CodeReader(box, { text: 'int main(void) { return helper(1); }', language: 'c' });
      await new Promise((q) => setTimeout(q, 200));
      r2.render();
      const rect = r2.rangeRect(1, 24, 30);
      const p = r2.posFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      window.__shadowReader = r2;
      return { ch: p.pos.ch, over: p.overText }; })()`);
    check('positions work inside a shadow root', shadow.ch >= 24 && shadow.ch <= 30 && shadow.over, JSON.stringify(shadow));
    await evaluate('(() => { const r2 = window.__shadowReader; const host = r2.host.getRootNode().host; r2.dispose(); host.remove(); })()');

    // Explorer: tree, groups, open, follows the open file; Ctrl+P opens by name
    const ex = await evaluate(`(async () => {
      const x = window.explorer;
      const rows = [...document.querySelectorAll('#files .cr-ex-row')].map((r) => r.textContent);
      const dirRow = [...document.querySelectorAll('#files .cr-ex-row')].find((r) => r.textContent.trim().endsWith('gen'));
      if (!dirRow) return { debug: rows };
      if (dirRow.getAttribute('aria-expanded') !== 'true') dirRow.click();
      await new Promise((q) => setTimeout(q, 50));
      const file = [...document.querySelectorAll('#files .cr-ex-row')].find((r) => r.textContent.includes('steps.c'));
      file.click();
      await new Promise((q) => setTimeout(q, 300));
      const uri = window.reader.uri;
      await window.reader.open('src/ops.c');
      await new Promise((q) => setTimeout(q, 100));
      const active = (document.querySelector('#files .cr-ex-active') || {}).textContent || '';
      return { rows: rows.length, group: rows.some((t) => t.includes('low 1')), uri, active }; })()`);
    check('explorer lists folders and a host group, opens files and follows the open one', ex.rows >= 4 && ex.group && ex.uri === 'gen/steps.c' && /ops\.c/.test(ex.active), JSON.stringify(ex));
    await shot('14-explorer');
    await evaluate('window.reader.focus()');
    await key('p', 2);
    await sleep(250);
    await evaluate('(() => { const i = document.querySelector(".cr-quick input"); i.value = "sth"; i.dispatchEvent(new Event("input")); })()');
    await sleep(200);
    const qo = await evaluate('(document.querySelector(".cr-quick li .cr-qname") || {}).textContent');
    check('Ctrl+P finds store.h from "sth"', qo === 'src/store.h', qo);
    await evaluate('document.querySelector(".cr-quick input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))');
    await sleep(300);
    check('Ctrl+P opens the file', (await evaluate('window.reader.uri')) === 'src/store.h');

    // Search in all files: results by file and function, filter, host toggle, open
    const sr = await evaluate(`(async () => {
      window.showPane('search');
      window.search.focus('helper', true);
      await new Promise((q) => setTimeout(q, 600));
      const rows = () => [...document.querySelectorAll('#search .cr-s-row')];
      const files = rows().filter((r) => r.classList.contains('cr-s-file')).length;
      const scopes = rows().filter((r) => r.classList.contains('cr-s-scope') && !r.classList.contains('cr-s-outside')).map((r) => r.textContent);
      const status = document.querySelector('#search .cr-s-status').textContent;
      const f = document.querySelector('#search .cr-s-filter');
      f.value = 'file:ops.c'; f.dispatchEvent(new Event('input'));
      const filtered = rows().filter((r) => r.classList.contains('cr-s-file')).map((r) => r.textContent);
      f.value = ''; f.dispatchEvent(new Event('input'));
      document.querySelector('#search .cr-s-chip').click();
      const calls = rows().filter((r) => r.classList.contains('cr-s-match')).length;
      document.querySelector('#search .cr-s-chip').click();
      const m = rows().find((r) => r.classList.contains('cr-s-match') && r.textContent.includes('return helper(x) + 1'));
      m.click();
      await new Promise((q) => setTimeout(q, 300));
      return { files, scopes, status, filtered, calls, uri: window.reader.uri, sel: window.reader.getSelectedText() }; })()`);
    check('search groups results by file and by function', sr.files >= 4 && sr.scopes.some((s) => /run/.test(s)) && /results|件/.test(sr.status), JSON.stringify(sr).slice(0, 300));
    check('the result filter and host toggles narrow the list', sr.filtered.length === 1 && /ops[.]c/.test(sr.filtered[0]) && sr.calls > 0, JSON.stringify({ f: sr.filtered, c: sr.calls }));
    check('opening a result selects the match', sr.uri === 'src/ops.c' && sr.sel === 'helper', JSON.stringify({ uri: sr.uri, sel: sr.sel }));
    await shot('15-search');

    // Where to search: a fzf-like folder picker; Enter applies and searches again
    const scope = await evaluate(`(async () => {
      document.querySelector('#search .cr-s-all').click();
      await new Promise((q) => setTimeout(q, 150));
      const i = document.querySelector('#search .cr-s-picker input');
      i.value = 'gn'; i.dispatchEvent(new Event('input'));
      await new Promise((q) => setTimeout(q, 50));
      const first = (document.querySelector('#search .cr-s-prow .cr-ex-name') || {}).textContent;
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise((q) => setTimeout(q, 600));
      const files = [...document.querySelectorAll('#search .cr-s-file .cr-ex-name')].map((e) => e.textContent);
      const chip = (document.querySelector('#search .cr-s-path-name') || {}).textContent;
      document.querySelector('#search .cr-s-path-x').click();
      await new Promise((q) => setTimeout(q, 400));
      const after = document.querySelectorAll('#search .cr-s-file').length;
      return { first, files, chip, after }; })()`);
    check('the folder picker narrows the search to the chosen folder', scope.first === 'gen' && scope.files.length === 1 && scope.files[0] === 'steps.c' && scope.chip === 'gen' && scope.after >= 4, JSON.stringify(scope));
    await shot('17-scope');

    // Call hierarchy (Shift+Alt+H): callers, open a level, recursion, callees, call site
    const ch = await evaluate(`(async () => {
      const r = window.reader;
      await r.open('src/ops.c', { line: 16 });
      r.setSelection({ line: 16, ch: 5 });
      r.focus();
      r.runCommand('showCallHierarchy');
      await new Promise((q) => setTimeout(q, 300));
      const names = () => [...document.querySelectorAll('#calls .cr-c-row .cr-c-name')].map((e) => e.textContent);
      const callers = names();
      const runRow = [...document.querySelectorAll('#calls .cr-c-row')].find((x) => x.textContent.includes('run'));
      runRow.querySelector('.cr-ex-chev').click();
      await new Promise((q) => setTimeout(q, 200));
      const level2 = names();
      [...document.querySelectorAll('#calls .cr-c-row')].find((x) => x.textContent.includes('run')).click();
      await new Promise((q) => setTimeout(q, 400));
      const at = r.uri + ':' + r.getCursor().line + ':' + r.getSelectedText();
      [...document.querySelectorAll('#calls .cr-c-dir')][1].click();
      await new Promise((q) => setTimeout(q, 200));
      const callees = names();
      return { callers, level2, at, callees }; })()`);
    check('call hierarchy shows callers and opens the next level', ch.callers.includes('run') && ch.callers.includes('file_read') === false && ch.level2.includes('main'), JSON.stringify(ch));
    check('a caller row opens its call site', ch.at === 'src/main.c:24:helper', ch.at);
    await shot('18-calls');

    // Pressing a closed row opens it and shows the call site; pressing again keeps it open;
    // Up/Down show the call site without opening and without adding to the history
    const press = await evaluate(`(async () => {
      const r = window.reader;
      [...document.querySelectorAll('#calls .cr-c-dir')][0].click();
      await new Promise((q) => setTimeout(q, 200));
      const row = () => [...document.querySelectorAll('#calls .cr-c-row')].find((x) => x.querySelector('.cr-c-name').textContent === 'run');
      const before = row().getAttribute('aria-expanded');
      row().click();
      await new Promise((q) => setTimeout(q, 300));
      const after1 = row().getAttribute('aria-expanded');
      const at1 = r.uri + ':' + r.getCursor().line;
      row().click();
      await new Promise((q) => setTimeout(q, 200));
      const after2 = row().getAttribute('aria-expanded');
      const back = r.back.length;
      const list = document.querySelector('#calls .cr-c-list');
      list.focus();
      list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await new Promise((q) => setTimeout(q, 300));
      const moved = r.uri + ':' + r.getCursor().line;
      const expandedRows = [...document.querySelectorAll('#calls .cr-c-row[aria-expanded="true"]')].length;
      return { before, after1, at1, after2, backSame: r.back.length === back, moved, expandedRows }; })()`);
    check('pressing a row opens it and shows the call site; pressing again keeps it open', press.before === 'false' && press.after1 === 'true' && press.after2 === 'true' && press.at1 === 'src/main.c:24', JSON.stringify(press));
    check('Up/Down show the call site without opening or adding history', press.backSame && press.moved !== press.at1 && press.expandedRows === 1, JSON.stringify(press));

    // A double-click is two steps, not a jump to the definition; the row's Definition button jumps
    const defc = await evaluate(`(async () => {
      const r = window.reader;
      const wait = (ms) => new Promise((q) => setTimeout(q, ms));
      const row = () => [...document.querySelectorAll('#calls .cr-c-row')].find((x) => x.querySelector('.cr-c-name').textContent === 'run');
      row().click();
      await wait(300);
      const at = r.uri + ':' + r.getCursor().line;
      row().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await wait(300);
      const afterDbl = r.uri + ':' + r.getCursor().line;
      const btn = row().querySelector('.cr-c-def');
      if (btn) btn.click();
      await wait(400);
      return { at, afterDbl, hasBtn: !!btn, def: r.uri + ':' + r.getCursor().line + ':' + r.getSelectedText() }; })()`);
    check('a double-click does not jump to the definition; the Definition button does', defc.afterDbl === defc.at && defc.hasBtn && /:run$/.test(defc.def), JSON.stringify(defc));

    // Symbols in all files (Ctrl+Shift+T): words in order, with a preview
    const tagsBefore = await evaluate('(window.reader.tagStack || []).length');
    await evaluate('window.reader.focus()');
    await key('T', 2 | 8);
    await sleep(250);
    await evaluate('(() => { const i = document.querySelector(".cr-quick input"); i.value = "st put"; i.dispatchEvent(new Event("input")); })()');
    await sleep(500);
    const wsym = await evaluate('({ first: (document.querySelector(".cr-quick li .cr-qname") || {}).textContent, preview: (document.querySelector(".cr-quick-preview") || {}).innerText || "" })');
    check('Ctrl+Shift+T finds store_put from "st put" and previews it', wsym.first === 'store_put' && /void store_put/.test(wsym.preview), JSON.stringify(wsym).slice(0, 200));
    await shot('16-symbols');
    await evaluate('document.querySelector(".cr-quick input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))');
    await sleep(400);
    check('the symbol opens at its definition with the name selected', (await evaluate('window.reader.uri + ":" + window.reader.getCursor().line + ":" + window.reader.getSelectedText()')) === 'src/store.c:29:store_put');

    // Tag stack (vim): definition jumps push, Ctrl+T pops back step by step
    const tagFrom = await evaluate('(async () => { const r = window.reader; await r.open("src/main.c", { line: 39 }); r.setSelection({ line: 39, ch: 18 }); r.focus(); return r.uri + ":" + r.getCursor().line + ":" + r.wordAt(r.getCursor()).text; })()');
    await key(']', 2);
    await sleep(400);
    const hop1 = await evaluate('window.reader.uri + ":" + window.reader.getCursor().line');
    await evaluate('(() => { const r = window.reader; r.setSelection({ line: 24, ch: 9 }); r.focus(); })()');
    await key('F12');
    await sleep(500);
    const hop2 = await evaluate('window.reader.uri + ":" + window.reader.getCursor().line');
    const crumb = await evaluate('(document.querySelector(".cr-tagstack") || {}).textContent || ""');
    await key('t', 2);
    await sleep(400);
    const back1 = await evaluate('window.reader.uri + ":" + window.reader.getCursor().line');
    await key('t', 2);
    await sleep(400);
    const back2 = await evaluate('window.reader.uri + ":" + window.reader.getCursor().line');
    check('Ctrl+] and F12 push the tag stack, Ctrl+T goes back one jump at a time', tagFrom === 'src/main.c:39:run' && hop1 === 'src/main.c:20' && hop2 === 'src/ops.c:16' && back1 === 'src/main.c:24' && back2 === 'src/main.c:39' && crumb === `⤒${tagsBefore + 3}`, JSON.stringify({ tagFrom, hop1, hop2, crumb, back1, back2, tagsBefore }));

    // Ctrl+P with a pasted file:line
    await key('p', 2);
    await sleep(250);
    await evaluate('(() => { const i = document.querySelector(".cr-quick input"); i.value = "demo/src/ops.c:16"; i.dispatchEvent(new Event("input")); })()');
    await sleep(250);
    await evaluate('document.querySelector(".cr-quick input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))');
    await sleep(400);
    check('Ctrl+P opens a pasted path:line (root name in front is dropped)', (await evaluate('window.reader.uri + ":" + window.reader.getCursor().line')) === 'src/ops.c:16');

    // Flash jump (Ctrl+; or s with vim keys): labels on visible matches, a label jumps there
    await evaluate('(async () => { const r = window.reader; await r.open("src/main.c", { line: 30 }); r.setSelection({ line: 30, ch: 0 }); r.focus(); })()');
    await sleep(300);
    await key(';', 2);
    await sleep(150);
    const flashOn = await evaluate('window.reader.flash.active && !!document.querySelector(".cr-flash-prompt")');
    await key('s');
    await key('t');
    await key('o');
    await sleep(250);
    const fl = await evaluate('({ n: window.reader.flash.matches.length, labels: document.querySelectorAll(".cr-flash-label").length, target: (() => { const m = window.reader.flash.matches.find((x) => window.reader.doc.getLine(x.line).slice(x.start).startsWith("store_close")); return m ? { label: m.label, line: m.line, ch: m.start } : null; })() })');
    await shot('19-flash');
    if (fl.target) await key(fl.target.label);
    await sleep(250);
    const landed = await evaluate('({ active: window.reader.flash.active, pos: window.reader.getCursor() })');
    check('flash jump labels the visible matches and a label jumps there', flashOn && fl.n >= 4 && fl.labels === fl.n && fl.target && !landed.active && landed.pos.line === fl.target.line && landed.pos.ch === fl.target.ch, JSON.stringify({ flashOn, fl, landed }));
    await key('ArrowLeft', 1);
    await sleep(250);
    check('Alt+Left comes back from a flash jump', (await evaluate('window.reader.getCursor().line')) === 30);
    await key(';', 2);
    await key('Escape');
    await sleep(100);
    check('Escape cancels flash jump', !(await evaluate('window.reader.flash.active || !!document.querySelector(".cr-flash-label")')));

    // Events: a host can cancel navigation
    const cancelled = await evaluate(`(async () => { const r = window.reader; const d = r.on('navigate', (ev) => ev.preventDefault()); const before = r.uri; const ok = await r.open('src/ops.c'); d.dispose(); return { ok, uri: r.uri, before }; })()`);
    check('a navigate handler can cancel', cancelled.ok === false && cancelled.uri === cancelled.before, JSON.stringify(cancelled));
    ws.close();
  } finally {
    proc.kill();
    server.close();
    await sleep(300);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* removed later */
    }
  }
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = process.argv[2] ? resolve(process.argv[2]) : null;
  run(out).then((r) => {
    for (const c of r.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok || !c.detail ? '' : `  — ${c.detail}`}`);
    if (r.errors.length) console.log('errors:\n  ' + r.errors.join('\n  '));
    if (r.external.length) console.log('external requests:\n  ' + r.external.join('\n  '));
    const bad = r.errors.length || r.external.length || r.checks.some((c) => !c.ok);
    console.log(bad ? 'FAILED' : `passed (${r.checks.length} checks)`);
    process.exit(bad ? 1 : 0);
  }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
