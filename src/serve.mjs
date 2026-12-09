// フォルダを見張って、変わったら画面を読み直させる小さなサーバー。
// フォルダの 1 段下に入力の入ったフォルダがあれば、それぞれを 1 つの調査（画面のタブ）として扱う。
// 開いたフォルダ自体に入力があれば、それも 1 つの調査。
// 127.0.0.1 でだけ待ち受ける。外へは何も送らない。
// 書くのは、画面で付けた人の判断（<フォルダ>/agentfindings.review.json）だけ。
// コードの木（--root）の中のファイルは、読むだけで返す（src/source.mjs）。

import { createServer } from 'node:http';
import { watch, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, basename, extname, isAbsolute } from 'node:path';
import { collectInputs, modelFromInputs, renderHTML, INPUT_EXT } from './build.mjs';
import { formatOf } from '../core/util.js';
import { SourceRoot, SourceError, SYMBOL_GROUPS } from './source.mjs';
import { grep, safePaths } from './grep.mjs';
import { CallIndex } from './calls.mjs';

export const REVIEW_FILE = 'agentfindings.review.json';
// 専用の窓（open）で使うポート。画面の設定（並び・タブ・文字の大きさなど）はページの出どころ（ポート）ごとに
// 覚えるので、開くたびにポートを変えると、毎回忘れる。決まった順に試し、ふさがっていれば次へ
export const OPEN_PORTS = [4320, 4321, 4322, 4323, 4324, 4325, 4326, 4327, 4328, 4329];
const MAX_BODY = 2 * 1024 * 1024;

export function startServer(dir, opts = {}) {
  dir = resolve(dir);
  const port = opts.port ?? 4319;
  const host = '127.0.0.1';
  const clients = new Set();
  const log = opts.log || ((m) => process.stderr.write(m + '\n'));
  const send = (event, data) => {
    for (const c of clients) c.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  };

  // 調査の一覧。id は開いたフォルダから見た 1 段下のフォルダ名（開いたフォルダ自体は '.'）
  const invs = new Map();
  // コードの木は、調査ごと。決め方（上が先）:
  //   1. 画面の「コードのフォルダを開く」で選んだフォルダ（この serve の間だけ）
  //   2. 調査の記録・status の出力に書かれたフォルダ（この PC にあれば）
  //   3. --root
  const picked = new Map(); // 調査の id -> 画面で選んだフォルダ
  const srcCache = new Map(); // フォルダ -> SourceRoot
  const callsCache = new Map(); // SourceRoot -> CallIndex
  const isDir = (p) => {
    try {
      return !!p && statSync(p).isDirectory();
    } catch {
      return false;
    }
  };
  function rootOf(inv) {
    const p = inv && picked.get(inv.id);
    if (p && isDir(p)) return { path: resolve(p), from: 'picked' };
    // 記録の root は、絶対の場所か、調査のフォルダから見た場所（例: "tree"）
    const rec = inv && inv.recordedRoot ? (isAbsolute(inv.recordedRoot) ? inv.recordedRoot : resolve(inv.dir, inv.recordedRoot)) : '';
    if (rec && isDir(rec)) return { path: resolve(rec), from: 'record' };
    if (opts.root && isDir(opts.root)) return { path: resolve(opts.root), from: 'option' };
    return { path: '', from: '' };
  }
  const invFor = (id) => (id && invs.get(id)) || [...invs.values()][0] || null;
  const sourceRoot = (id) => {
    const r = rootOf(invFor(id));
    if (!srcCache.has(r.path)) srcCache.set(r.path, new SourceRoot(r.path));
    return srcCache.get(r.path);
  };
  const callsFor = (src) => {
    if (!callsCache.has(src)) callsCache.set(src, new CallIndex(src));
    return callsCache.get(src);
  };
  // 画面に渡す、いまのコードのフォルダ
  const rootInfo = (id) => {
    const inv = invFor(id);
    const r = rootOf(inv);
    const src = sourceRoot(id);
    return { ok: src.ok, path: src.ok ? src.real.replace(/\\/g, '/') : '', name: src.ok ? basename(src.real) : '', from: r.from, index: src.ok ? src.indexInfo().kind : '', recorded: (inv && inv.recordedRoot) || '', recordedHere: r.from === 'record', option: opts.root || '' };
  };

  const isInput = (f) => INPUT_EXT.has(extname(f).toLowerCase()) && f !== REVIEW_FILE && !f.endsWith('.model.json') && f !== 'package.json' && f !== 'package-lock.json';
  const hasInputs = (d) => {
    try {
      return readdirSync(d).some((f) => isInput(f) && statSync(join(d, f)).isFile());
    } catch {
      return false;
    }
  };
  const scan = () => {
    const found = [];
    if (hasInputs(dir)) found.push({ id: '.', dir, born: 0 });
    let subs = [];
    try {
      subs = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules');
    } catch {
      subs = [];
    }
    for (const e of subs) {
      const d = join(dir, e.name);
      if (!hasInputs(d)) continue;
      let born = 0;
      try {
        const st = statSync(d);
        born = st.birthtimeMs || st.ctimeMs || 0;
      } catch {
        /* 消えた */
      }
      found.push({ id: e.name, dir: d, born });
    }
    // 古い調査を左に、新しいものを右に並べる
    found.sort((a, b) => (a.id === '.' ? -1 : b.id === '.' ? 1 : a.born - b.born || a.id.localeCompare(b.id)));
    return found;
  };
  const buildOne = (inv) => {
    try {
      const inputs = collectInputs([inv.dir], { base: inv.dir });
      // --title は調査が 1 つのときだけ使う（全部に同じ題を付けない）
      inv.model = modelFromInputs(inputs, { title: invs.size <= 1 ? opts.title : undefined });
      // 記録（調査の記録・status の出力）に書かれたコードのフォルダ。実際に使うフォルダは rootOf が決める
      inv.recordedRoot = inv.model.root || '';
      inv.model.root = rootOf(inv).path || inv.recordedRoot;
      inv.error = '';
      return true;
    } catch (e) {
      inv.error = String(e && e.message ? e.message : e);
      log(`読み直せなかった（${inv.id}）: ${inv.error}`);
      return false;
    }
  };
  // 一覧を取り直す。増えた・減ったなら true
  const refreshList = () => {
    const found = scan();
    const before = [...invs.keys()].join('\n');
    for (const id of [...invs.keys()]) if (!found.some((f) => f.id === id)) invs.delete(id);
    const next = new Map();
    for (const f of found) next.set(f.id, invs.get(f.id) || { id: f.id, dir: f.dir, model: null, error: '', lastReviewWritten: '' });
    invs.clear();
    for (const [k, v] of next) invs.set(k, v);
    for (const inv of invs.values()) if (!inv.model && !inv.error) buildOne(inv);
    return before !== [...invs.keys()].join('\n');
  };
  const rebuild = () => {
    refreshList();
    let ok = true;
    for (const inv of invs.values()) ok = buildOne(inv) && ok;
    return ok;
  };
  rebuild();
  const pick = (id) => (id && invs.get(id)) || invs.values().next().value || null;
  const listInfo = () => [...invs.values()].map((v) => ({
    id: v.id,
    name: v.id === '.' ? basename(dir) : v.id,
    title: v.model ? v.model.title : v.id,
    question: v.model && v.model.investigation ? v.model.investigation.question || '' : '',
    error: v.error,
  }));

  const allowedHosts = () => new Set([`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`]);

  const server = createServer((req, res) => {
    // 別のサイトから名前を差し替えて入ってくるのを防ぐ（Host を確かめる）
    if (!allowedHosts().has(String(req.headers.host || ''))) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('forbidden');
      return;
    }
    const url = new URL(req.url, `http://${req.headers.host}`);
    const common = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const inv = pick(url.searchParams.get('inv'));
      // folder: 開いたフォルダ（見ていた状態をフォルダごとに覚えるため）。session: agentfindings open で渡したセッション
      const html = renderHTML(inv && !inv.error ? inv.model : null, { live: true, editor: opts.editor || '', source: sourceRoot(inv ? inv.id : '').ok, sourceName: sourceRoot(inv ? inv.id : '').ok ? basename(sourceRoot(inv ? inv.id : '').real) : '', investigations: listInfo(), inv: inv ? inv.id : '', folder: dir, rootOption: opts.root ? resolve(opts.root) : '', session: opts.session || null });
      res.writeHead(200, { ...common, 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/model.json') {
      const inv = pick(url.searchParams.get('inv'));
      const ok = inv && inv.model && !inv.error;
      res.writeHead(ok ? 200 : inv ? 500 : 404, { ...common, 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(ok ? inv.model : { error: inv ? inv.error : '調査が無い' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/investigations') {
      res.writeHead(200, { ...common, 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ investigations: listInfo() }));
      return;
    }
    if (req.method === 'GET' && ['/source', '/defs', '/refs', '/list', '/files', '/dirs'].includes(url.pathname)) {
      const json = (status, v) => {
        res.writeHead(status, { ...common, 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(v));
      };
      try {
        const src = sourceRoot(url.searchParams.get('inv'));
        if (url.pathname === '/source') json(200, src.read(url.searchParams.get('path')));
        else if (url.pathname === '/list') json(200, { path: url.searchParams.get('path') || '', entries: src.list(url.searchParams.get('path') || '') });
        else if (url.pathname === '/files') json(200, src.ok ? src.files() : { files: [], capped: false });
        else if (url.pathname === '/dirs') json(200, src.ok ? src.dirs() : { dirs: [], capped: false });
        else if (url.pathname === '/refs') json(200, { name: url.searchParams.get('name'), ...(src.ok ? src.refs(url.searchParams.get('name')) : { how: '', refs: [], capped: false }) });
        else json(200, { name: url.searchParams.get('name'), index: src.indexInfo(), defs: src.ok ? src.defs(url.searchParams.get('name'), url.searchParams.get('from') || '', { members: url.searchParams.get('member') === '1' }) : [] });
      } catch (e) {
        // コードのフォルダに無いファイルは、失敗ではなく「無い」という答え（画面は入力の行を出す）
        if (e instanceof SourceError && e.status === 404 && url.pathname === '/source') json(200, { missing: true, error: String(e.message) });
        else json(e instanceof SourceError ? e.status : 500, { error: String(e && e.message ? e.message : e) });
      }
      return;
    }
    // 呼び出し階層の 1 段。?name=&file=&line=&dir=in|out
    if (req.method === 'GET' && url.pathname === '/calls') {
      res.writeHead(200, { ...common, 'content-type': 'application/json; charset=utf-8' });
      try {
        const src = sourceRoot(url.searchParams.get('inv'));
        if (!src.ok) throw new Error('ルートが分からない（--root でコードのフォルダを渡す）');
        const calls = callsFor(src);
        const p = url.searchParams;
        const root = calls.resolve(p.get('name') || '', p.get('file') || '', Number(p.get('line')) || 0);
        if (!root) {
          res.end(JSON.stringify({ root: null, items: [], notes: [`「${p.get('name')}」の関数の定義が索引に無い`] }));
          return;
        }
        res.end(JSON.stringify({ root, ...(p.get('dir') === 'out' ? calls.outgoing(root) : calls.incoming(root)) }));
      } catch (e) {
        res.end(JSON.stringify({ root: null, items: [], error: String(e && e.message ? e.message : e) }));
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/symbols') {
      res.writeHead(200, { ...common, 'content-type': 'application/json; charset=utf-8' });
      try {
        const src = sourceRoot(url.searchParams.get('inv'));
        res.end(JSON.stringify(src.ok ? src.symbols(url.searchParams.get('q'), { limit: Math.min(200, Number(url.searchParams.get('limit')) || 100), kinds: (url.searchParams.get('kinds') || '').split(',').filter((k) => SYMBOL_GROUPS.includes(k)), paths: safePaths(src.real, url.searchParams.getAll('path')) }) : { symbols: [], how: '' }));
      } catch (e) {
        res.end(JSON.stringify({ symbols: [], error: String(e && e.message ? e.message : e) }));
      }
      return;
    }
    // フォルダ全体を探す。見つけたそばからファイルごとに 1 行の JSON で流す。最後に { type: 'done' }
    if (req.method === 'GET' && url.pathname === '/grep') {
      const src = sourceRoot(url.searchParams.get('inv'));
      res.writeHead(200, { ...common, 'content-type': 'application/x-ndjson; charset=utf-8' });
      if (!src.ok) {
        res.end(JSON.stringify({ type: 'done', error: 'ルートが分からない（--root でコードのフォルダを渡す）' }) + '\n');
        return;
      }
      const p = url.searchParams;
      const ac = new AbortController();
      req.on('close', () => ac.abort());
      const list = (k) => (p.get(k) || '').split(',').map((x) => x.trim()).filter(Boolean);
      grep(src.real, {
        query: p.get('q') || '',
        regex: p.get('regex') === '1',
        caseSensitive: p.get('case') === '1',
        wholeWord: p.get('word') === '1',
        include: list('include'),
        exclude: list('exclude'),
        encoding: p.get('encoding') || 'auto',
        paths: p.getAll('path'),
        maxMatches: Math.min(20000, Number(p.get('max')) || 5000),
      }, (file) => {
        if (!res.writableEnded) res.write(JSON.stringify({ type: 'file', ...file }) + '\n');
      }, ac.signal).then((r) => {
        if (!res.writableEnded) res.end(JSON.stringify({ type: 'done', ...r }) + '\n');
      }).catch((e) => {
        if (!res.writableEnded) res.end(JSON.stringify({ type: 'done', error: String(e && e.message ? e.message : e) }) + '\n');
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, { ...common, 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    // いまのコードのフォルダ（調査ごと）
    if (req.method === 'GET' && url.pathname === '/root') {
      res.writeHead(200, { ...common, 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(rootInfo(url.searchParams.get('inv'))));
      return;
    }
    // 画面でコードのフォルダを選ぶ（この serve の間だけ。ファイルには書かない）。{ path } が空なら選んだのをやめる。
    // 守り方は /review と同じ: 同じサーバーの画面から、JSON でだけ受ける
    if (req.method === 'POST' && url.pathname === '/root') {
      const origin = req.headers.origin;
      if ((origin && !allowedHosts().has(origin.replace(/^https?:\/\//, ''))) || !/^application\/json/.test(String(req.headers['content-type'] || ''))) {
        res.writeHead(403, common);
        res.end();
        return;
      }
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > 64 * 1024) req.destroy();
        else chunks.push(c);
      });
      req.on('end', () => {
        let v;
        try {
          v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          v = null;
        }
        const inv = invFor(url.searchParams.get('inv'));
        const p = v && typeof v.path === 'string' ? v.path.trim() : null;
        const send = (code, body) => {
          res.writeHead(code, { ...common, 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(body));
        };
        if (!inv || p === null) return send(400, { error: '調査か path が無い' });
        if (p && !isDir(p)) return send(400, { error: `フォルダが無い: ${p}` });
        if (p) picked.set(inv.id, resolve(p));
        else picked.delete(inv.id);
        if (inv.model) inv.model.root = rootOf(inv).path || inv.recordedRoot;
        log(`コードのフォルダ（${inv.id}）: ${rootOf(inv).path || '（無し）'}`);
        send(200, rootInfo(inv.id));
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/review') {
      const origin = req.headers.origin;
      if (origin && !allowedHosts().has(origin.replace(/^https?:\/\//, ''))) {
        res.writeHead(403, common);
        res.end();
        return;
      }
      if (!/^application\/json/.test(String(req.headers['content-type'] || ''))) {
        res.writeHead(415, common);
        res.end();
        return;
      }
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) req.destroy();
        else chunks.push(c);
      });
      req.on('end', () => {
        let v;
        try {
          v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          res.writeHead(400, common);
          res.end();
          return;
        }
        if (!v || typeof v !== 'object' || formatOf(v) !== 'review/1') {
          res.writeHead(400, common);
          res.end();
          return;
        }
        const inv = pick(url.searchParams.get('inv'));
        if (!inv) {
          res.writeHead(404, common);
          res.end();
          return;
        }
        const text = JSON.stringify(v, null, 2) + '\n';
        inv.lastReviewWritten = text;
        writeFileSync(join(inv.dir, REVIEW_FILE), text, 'utf8');
        res.writeHead(204, common);
        res.end();
      });
      return;
    }
    res.writeHead(404, { ...common, 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
  });

  // 変わった調査だけを読み直す。フォルダが増えた・減ったときは一覧を送る
  const timers = new Map();
  const changed = (rel) => {
    const parts = String(rel || '').split(/[\\/]/).filter(Boolean);
    const id = parts.length > 1 ? parts[0] : '.';
    const file = parts[parts.length - 1] || '';
    const inv = invs.get(id);
    if (inv && file === REVIEW_FILE) {
      try {
        const cur = existsSync(join(inv.dir, REVIEW_FILE)) ? readFileSync(join(inv.dir, REVIEW_FILE), 'utf8') : '';
        if (cur === inv.lastReviewWritten) return; // 自分で書いたもの
      } catch {
        /* 読めなければ読み直す */
      }
    }
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      if (refreshList()) {
        send('list', { investigations: listInfo() });
        log(`調査の一覧が変わった（${invs.size} 個）`);
      }
      const cur = invs.get(id);
      if (!cur) return;
      if (buildOne(cur)) {
        send('model', { inv: id, at: Date.now() });
        send('list', { investigations: listInfo() });
        log(`読み直した: ${id}（${new Date().toLocaleTimeString()}）`);
      } else {
        // 古い画面のまま「読み直した」と見せない
        send('builderror', { inv: id, error: cur.error.replace(/[\r\n]+/g, ' ') });
      }
    }, 250));
  };
  let listTimer = null;
  const watcher = watch(dir, { recursive: true }, (ev, file) => {
    const rel = String(file || '');
    const parts = rel.split(/[\\/]/).filter(Boolean);
    // 2 段より深い所は見ない（調査は 1 段下まで）
    if (parts.length > 2) return;
    // 1 段下のフォルダそのものが増えた・消えた（中のファイルの知らせは、そのあと別に来る）
    if (parts.length === 1 && !extname(rel)) {
      clearTimeout(listTimer);
      listTimer = setTimeout(() => {
        if (refreshList()) send('list', { investigations: listInfo() });
      }, 250);
      return;
    }
    if (!rel || /\.(json|mmd|mermaid|svg|html?)$/i.test(rel)) changed(rel);
  });
  const ping = setInterval(() => {
    for (const c of clients) c.write(': ping\n\n');
  }, 25000);

  return new Promise((resolveP, rejectP) => {
    // ポートを取れない（ふさがっている）ときは、見張りを止めて失敗を返す
    server.once('error', (e) => {
      clearInterval(ping);
      watcher.close();
      rejectP(e);
    });
    server.listen(port, host, () => {
      const addr = server.address();
      resolveP({
        url: `http://${host}:${addr.port}/`,
        port: addr.port,
        close: () => {
          clearInterval(ping);
          watcher.close();
          for (const c of clients) c.end();
          server.close();
        },
        rebuild,
      });
    });
  });
}

// 決まったポートの並びで開く。どれもふさがっていれば、空いているポートで開く（設定は、そのとき限り）
export async function startServerOnPorts(dir, opts = {}, ports = OPEN_PORTS) {
  for (const port of ports) {
    try {
      return await startServer(dir, { ...opts, port });
    } catch (e) {
      if (!e || e.code !== 'EADDRINUSE') throw e;
    }
  }
  return startServer(dir, { ...opts, port: 0 });
}
