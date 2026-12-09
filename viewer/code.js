// コードの欄。読む部分は reader/（コードを読むための部品）を使い、ここではエージェントの答えを
// その上に重ねる。
//
// - 本文は serve / open のサーバーから読む（ルートの中だけ、読むだけ）。1 枚の HTML で開いたときは、
//   入力に入っている行だけを出す
// - 行の横に、入力の矢印の確かさ・主張の根拠・読んだ範囲・「ずれ」を出す
// - 名前に乗せると、図のノード・この行の矢印の確かさ・主張・索引の定義をまとめて出す
// - 定義・使っている所は、図にあるものと木の索引から引いたものを合わせる。索引から引いたものは
//   エージェントの答えではないので、そう書いて区別する

import { h, sv, clearEl, toast, uiIcon } from './dom.js';
import { CLAIM_STATUS } from '../core/investigation.js';
import { claimLabel } from './views.js';
import { richText } from './explain.js';
import { CodeReader, FileExplorer, SearchView, CallTree, MESSAGES_JA, WordHighlights, ColumnRulers, LineMarks } from '../reader/src/index.js';

// 色で固定した単語。画面のすべてのコードの欄（ピーク・固定したコード・探す欄のプレビューも）で 1 つを共有し、
// 覚えておく。別の窓で変えたら、こちらにも映す
const HIGHLIGHTS_KEY = 'agentfindings.highlights';
export function wordHighlightsFor(app) {
  if (app.wordHighlights) return app.wordHighlights;
  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(HIGHLIGHTS_KEY) || '[]');
    } catch {
      return [];
    }
  };
  const words = new WordHighlights(load());
  words.on('change', () => {
    const v = JSON.stringify(words.items);
    if (localStorage.getItem(HIGHLIGHTS_KEY) !== v) localStorage.setItem(HIGHLIGHTS_KEY, v);
  });
  window.addEventListener('storage', (e) => {
    if (e.key === HIGHLIGHTS_KEY) words.set(load());
  });
  app.wordHighlights = words;
  return words;
}

// 字下げの段に引いた縦線。色の固定と同じく、すべてのコードの欄で共有して覚える
const RULERS_KEY = 'agentfindings.rulers';
export function columnRulersFor(app) {
  if (app.columnRulers) return app.columnRulers;
  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(RULERS_KEY) || '[]');
    } catch {
      return [];
    }
  };
  const rulers = new ColumnRulers(load());
  rulers.on('change', () => {
    const v = JSON.stringify(rulers.items);
    if (localStorage.getItem(RULERS_KEY) !== v) localStorage.setItem(RULERS_KEY, v);
  });
  window.addEventListener('storage', (e) => {
    if (e.key === RULERS_KEY) rulers.set(load());
  });
  app.columnRulers = rulers;
  return rulers;
}

// 行の印（雑に付けるブックマーク）。すべてのファイルの印を 1 つで共有し、覚える。ずれて付け直したときも覚える
const MARKS_KEY = 'agentfindings.lineMarks';
export function lineMarksFor(app) {
  if (app.lineMarks) return app.lineMarks;
  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(MARKS_KEY) || '[]');
    } catch {
      return [];
    }
  };
  const marks = new LineMarks(load());
  const save = () => {
    const v = JSON.stringify(marks.items);
    if (localStorage.getItem(MARKS_KEY) !== v) localStorage.setItem(MARKS_KEY, v);
  };
  marks.on('change', save);
  marks.on('moved', save);
  window.addEventListener('storage', (e) => {
    if (e.key === MARKS_KEY) marks.set(load());
  });
  app.lineMarks = marks;
  return marks;
}

const CONF_SHORT = { high: 'high', medium: 'medium', low: 'low' };
const CONF_RANK = { low: 0, unrated: 1, medium: 2, high: 3 };
const EDGE_KIND_JA = { call: '直接の呼び出し', pointer: '関数ポインタを通した呼び出し', table: '関数ポインタの表への登録', callback: '引数で渡された関数の呼び出し', macro: 'マクロを通した呼び出し', uses: '使っている', prints: 'このログを出しうる', dep: '依存' };
const normLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// たたんだ吹き出しの札に出す、説明の頭（記号を外して短く）
const calloutShort = (s) => {
  const t = String(s || '').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
  return t.length > 24 ? `${t.slice(0, 24)}…` : t || '説明';
};

async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-store' });
  const v = await r.json().catch(() => ({ error: `読めなかった（${r.status}）` }));
  if (!r.ok || v.error) throw new Error(v.error || `読めなかった（${r.status}）`);
  return v;
}

// ツールの答えに出た文と今の行を比べる。違えば近くを探す（{ moved: 行 } か { moved: 0 }）
export function driftOf(lines, ev) {
  if (!ev || !ev.text || !ev.line) return null;
  const want = normLine(ev.text);
  if (!want) return null;
  const got = normLine(lines[ev.line - 1]);
  if (got === want || got.includes(want) || (got.length > 8 && want.includes(got))) return null;
  for (let d = 1; d <= 300; d++) {
    for (const k of [ev.line - d, ev.line + d]) if (k >= 1 && k <= lines.length && normLine(lines[k - 1]) === want) return { moved: k };
  }
  return { moved: 0 };
}

// コードの文字の大きさ（px）。0 は既定（13px）。Ctrl + ホイールで変え、すべてのコードの欄・別の窓で同じにする
export const CODE_FONT = { min: 9, max: 28, base: 13, key: 'agentfindings.codeFont' };
export function codeFontSize() {
  const n = Number(localStorage.getItem(CODE_FONT.key) || 0);
  return n >= CODE_FONT.min && n <= CODE_FONT.max ? n : 0;
}

export class CodeView {
  constructor(app) {
    this.app = app;
    this.el = h('section', { class: 'code-pane', 'aria-label': 'コード' });
    this.bar = h('div', { class: 'code-bar' });
    this.host = h('div', { class: 'code-host' });
    this.fallback = h('div', { class: 'code-body', hidden: true });
    this.body = h('div', { class: 'code-main' }, this.host, this.fallback);
    this.el.append(this.bar, this.body);
    // ファイルの欄は窓の左の横の欄に置く（mountExplorer）
    this.exHost = null;
    this.explorer = null;
    this.reader = null;
    this.cur = null;
    this.defsCache = new Map();
    this.vs = null;
  }

  get live() {
    return !!(this.app.config && this.app.config.live);
  }

  // サーバーへの問い合わせに、いまの調査を付ける（コードのフォルダは調査ごと）
  inv(url) {
    const id = this.app.inv;
    return id ? `${url}${url.includes('?') ? '&' : '?'}inv=${encodeURIComponent(id)}` : url;
  }

  // コードのフォルダが変わった: 覚えていた中身・一覧・定義を捨てて、作り直す
  rootChanged() {
    if (this.app.finder) this.app.finder.rootChanged();
    // 固定した欄は前のフォルダのファイルを指すので閉じる（固定した欄だけの別の窓では、その窓自身なので閉じない）
    if (!this.app.solo) this.app.closeAllPins();
    this.defsCache.clear();
    this._answer = null;
    if (this.reader) {
      this.reader.docCache.clear();
      this.cur = null;
      this.showEmpty();
      this.host.hidden = false;
    }
    if (this.explorer) {
      const host = this.exHost;
      this.explorer = null;
      this.exHost = null;
      if (host) this.mountExplorer(host);
    }
    if (this.app.symbolPane) this.app.symbolPane.refresh();
  }

  // ---- 読む部分

  ensureReader() {
    // 入力の行だけを出していた欄から、本物のファイルの表示へ戻す
    if (this.live && this.fallback && !this.fallback.hidden) {
      this.fallback.hidden = true;
      this.host.hidden = false;
    }
    if (this.reader) return this.reader;
    const r = new CodeReader(this.host, {
      theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
      messages: MESSAGES_JA,
      navigateOnClick: 'mod',
      // 定義が複数あっても Ctrl+クリック・F12 は近いほうへ飛ぶ（ほかの数は知らせる。一覧は Alt+F12）
      multipleDefinitions: 'goto',
      ariaLabel: 'コード',
      wordHighlights: wordHighlightsFor(this.app),
      columnRulers: columnRulersFor(this.app),
      lineMarks: lineMarksFor(this.app),
      // 前に開いたファイル（Vim の Space f r）。コードのフォルダごとに覚える
      recentFiles: this.loadRecent(),
      // Vim の操作（hjkl・gg・/・s で一気に飛ぶ など）。既定で有効、帯のボタンで切り替え
      keymap: localStorage.getItem('agentfindings.keymap') || 'vim',
      fontSize: codeFontSize(),
      // ピークの「横に固定」「別窓に固定」（pinned.js）
      peekActions: this.app.pinPeekActions(),
      providers: {
        document: (ctx) => this.loadSource(ctx.uri),
        definition: (ctx) => this.definitions(ctx),
        references: (ctx) => this.references(ctx),
        hover: (ctx) => this.hoverFor(ctx),
        symbols: (ctx) => this.symbolsFor(ctx),
        decorations: (ctx) => this.decorationsFor(ctx.doc),
        files: () => this.allFiles(),
        workspaceSymbols: (ctx) => this.workspaceSymbols(ctx),
        // 打つたびに探す一覧（Vim の Space s g）。打ったとおりの文字で、文字コードは自動
        // この関数を呼ぶ関数（Vim の Space j c）。呼び出し階層の欄と同じ索引から
        callers: this.live ? (ctx) => this.callsOf({ item: { name: ctx.name, uri: ctx.uri, line: ctx.line }, direction: 'incoming', signal: ctx.signal }).then((v) => (v.items || []).filter((x) => x.uri).map((x) => ({ name: x.name || '（関数の外）', uri: x.uri, line: x.line, calls: x.calls || [], note: x.kind === 'reference' ? '呼ばずに名前を使う所（関数ポインタなど）' : '' }))) : null,
        textSearch: this.live ? (ctx) => this.grep({ query: ctx.query, regex: false, caseSensitive: !!ctx.caseSensitive, wholeWord: false, include: [], exclude: [], paths: [], encoding: 'auto', max: ctx.max, signal: ctx.signal, onFile: ctx.onFile }) : null,
      },
    });
    r.on('documentChange', () => this.saveRecent(r.recentFiles));
    // すべてのファイルから探す（Ctrl+Shift+F）は横の欄で
    r.commands.register('agentfindings.search', () => this.app.openSearch());
    r.keymap.add('Mod+Shift+F', 'agentfindings.search');
    // Ctrl+P は上の検索欄（ファイルだけでなく、シンボル・図の関数・主張も）
    if (this.live) {
      r.commands.register('agentfindings.find', () => this.app.finder.open());
      r.keymap.add('Mod+P', 'agentfindings.find', { priority: 5 });
    }
    // 呼び出し階層（Shift+Alt+H・右クリック）は横の欄で
    r.on('callHierarchy', (ev) => {
      const fn = [...ev.scopes].reverse().find((s) => s.kind === 'function');
      const onHeader = fn && fn.name === ev.word;
      this.app.openCalls({ name: ev.word, file: ev.uri, line: onHeader ? fn.start : 0 });
    });
    r.on('contextMenu', (ev) => {
      // 言葉について調べる操作のまとまりに入れる（並びはメニューがまとまりの順に並べる）
      if (this.live && ev.word) ev.items.push({ label: `「${ev.word}」をすべてのファイルから探す`, group: 'navigation', run: () => this.app.openSearch(ev.word) });
      this.app.pinMenuItems(ev, r);
      // コードの行への人のメモ（人の判断のファイルに残り、次のエージェントが読む）
      if (r.doc && ev.pos) {
        const has = this.noteAt(r.doc.uri, ev.pos.line);
        ev.items.push({ label: has ? 'この行のメモを直す…' : 'この行にメモを書く…', group: 'mark', run: () => this.editNote(ev.pos.line) });
      }
    });
    r.commands.register('agentfindings.note', () => r.doc && this.editNote(r.getCursor().line));
    // 経路をコードで順に見ている間: Alt+↓ / Alt+↑（Vim のキーなら ] r / [ r）で次・前の段
    const walking = () => !!this.app.walk;
    r.commands.register('agentfindings.walkNext', () => this.app.walk && this.app.walkTo(this.app.walk.j + 1));
    r.commands.register('agentfindings.walkPrev', () => this.app.walk && this.app.walkTo(this.app.walk.j - 1));
    r.keymap.add('Alt+ArrowDown', 'agentfindings.walkNext', { when: walking });
    r.keymap.add('Alt+ArrowUp', 'agentfindings.walkPrev', { when: walking });
    r.keymap.add('] r', 'agentfindings.walkNext', { when: () => walking() && r.options.keymap === 'vim' });
    r.keymap.add('[ r', 'agentfindings.walkPrev', { when: () => walking() && r.options.keymap === 'vim' });
    r.keymap.add('Mod+K Mod+N', 'agentfindings.note');
    // Vim のキーのときだけ Space m（ふつうのキーでは Space を待たせない）
    r.keymap.add('Space m', 'agentfindings.note', { when: () => r.options.keymap === 'vim' });
    r.on('decorationClick', (ev) => {
      const data = ev.item && ev.item.data;
      if (!data) return;
      ev.preventDefault();
      if (data.type === 'callout') this.toggleCallout(data.key, true);
      else if (data.type === 'note') this.editNote(data.line);
      else if (data.type === 'walk') this.app.walkTo(data.j);
      else if (data.type === 'drift') {
        if (data.moved) r.navigate({ line: data.moved, ch: 0 }, { reason: 'drift' });
        else toast('近くにも同じ文の行が無い。索引のあとで書き換わったかもしれない');
      } else this.app.selectFromCode({ type: data.type, id: data.id });
    });
    // 関数の中へ移ったら、図にあるならそのノードを選ぶ
    r.on('scopeChange', (ev) => {
      // 矢印や主張の根拠の行を開いた直後は、選んだもの（矢印・主張）を関数に置き換えない
      if (this.app.keepSelUntil && Date.now() < this.app.keepSelUntil) return;
      const fn = [...ev.scopes].reverse().find((s) => s.kind === 'function');
      if (!fn) return;
      const n = this.app.model.nodes.find((x) => !x.ambiguous && x.name === fn.name && x.file === r.uri);
      const sel = this.app.sel;
      if (n && !(sel && sel.type === 'node' && sel.id === n.id)) this.app.selectFromCode({ type: 'node', id: n.id });
    });
    r.on('documentChange', (ev) => {
      this.applyNotes();
      this.applyWalk();
      this.renderBar();
      this.applyCallouts(this.pendingFocus);
      this.pendingFocus = null;
      if (this.app.symbolPane && this.app.isShown('symbols')) this.app.symbolPane.fileChanged();
      if (this.explorer) this.explorer.reveal(ev.uri);
    });
    r.on('navigated', () => {
      this.cur = { file: r.uri, line: r.getCursor().line };
    });
    r.on('scroll', () => {
      this.vs = r.saveViewState();
    });
    // コードのフォルダに無いファイルは、欄に知らせて入力の行を出すので、エラーとして記録しない
    r.on('error', (ev) => {
      if (!/ファイルが無い/.test(String(ev.error && ev.error.message))) console.error(ev.error);
    });
    this.reader = r;
    return r;
  }

  // ---- ファイルの欄

  // 窓の左の横の欄にファイルの木を置く。1 枚の HTML のときは案内だけ
  mountExplorer(host) {
    if (this.exHost === host) return;
    this.exHost = host;
    clearEl(host);
    if (!this.live) {
      host.appendChild(h('div', { class: 'muted small pad' }, 'ファイルの一覧は、agentfindings open <フォルダ> --root <コードのフォルダ> で開いたときに使える。'));
      return;
    }
    this.ensureExplorer();
  }

  ensureExplorer() {
    if (this.explorer || !this.live || !this.exHost) return;
    const ex = new FileExplorer(this.exHost, {
      theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
      messages: MESSAGES_JA,
      rootLabel: (this.app.config && this.app.config.sourceName) || 'ファイル',
      list: async (dir) => (await getJSON(this.inv(`/list?path=${encodeURIComponent(dir)}`))).entries,
    });
    ex.on('open', (ev) => {
      ev.preventDefault();
      // どのタブにいても、図のタブのコードの欄で開く
      const app = this.app;
      if (app.tab !== 'graph') app.setTab('graph');
      if (!app.codeShown) app.toggleCode(true);
      this.open(ev.path, ev.line || 1);
    });
    this.explorer = ex;
    this.updateAnswerFiles();
    if (this.reader && this.reader.uri) ex.reveal(this.reader.uri);
  }

  // 答えに出てきたファイルを、確かめたほうがいい順に（low・high でない矢印の多い順）
  answerFiles() {
    const m = this.app.model;
    const files = new Map();
    const at = (file) => {
      if (!files.has(file)) files.set(file, { path: file, edges: 0, weak: 0, low: 0, unrated: 0, claims: 0, read: false, line: 0 });
      return files.get(file);
    };
    const first = (f, line) => {
      if (line && (!f.line || line < f.line)) f.line = line;
    };
    for (const e of m.edges) {
      for (const ev of e.evidence) {
        if (!ev.file) continue;
        const f = at(ev.file);
        f.edges++;
        const c = e.rated ? e.confidence : 'unrated';
        if (c === 'low') f.low++;
        if (c === 'unrated') f.unrated++;
        if (c !== 'high') f.weak++;
        first(f, ev.line);
      }
    }
    for (const n of m.nodes) if (n.file && !n.ambiguous) first(at(n.file), n.line);
    const inv = m.investigation;
    if (inv) {
      for (const c of inv.claims) {
        for (const ev of [...c.evidence, ...(c.against || [])]) {
          if (!ev.file) continue;
          const f = at(ev.file);
          f.claims++;
          first(f, ev.line);
        }
      }
      for (const r of inv.reads) {
        if (!r.file) continue;
        const f = at(r.file);
        f.read = true;
        first(f, r.start);
      }
    }
    return [...files.values()].sort((a, b) => b.low - a.low || b.weak - a.weak || b.claims - a.claims || b.edges - a.edges || a.path.localeCompare(b.path));
  }

  updateAnswerFiles() {
    if (!this.explorer) return;
    const items = this.answerFiles().map((f) => ({
      path: f.path,
      line: f.line || 1,
      title: `${f.path}\n矢印 ${f.edges}（low ${f.low}・未評価 ${f.unrated}）・主張の根拠 ${f.claims}${f.read ? '・読んだ範囲あり' : ''}`,
      // 札は一番気にしたい 1 つだけ（low → 未評価 → 主張の順）。全部の数は乗せたときの説明に出す（札が多いとファイル名が切れる）
      badges: [
        f.low ? { text: `low ${f.low}`, className: 'b-low', title: '確かさ low の矢印の数' } : f.unrated ? { text: `未評価 ${f.unrated}`, className: 'b-unrated', title: '確かさが入力に書かれていない矢印の数' } : f.claims ? { text: `主張 ${f.claims}`, className: 'b-verified', title: '主張の根拠になっている行の数' } : null,
      ].filter(Boolean),
    }));
    this.explorer.setGroup('answer', { title: '関係するファイル（確かめたい順）', hint: 'ツールの出力や調査の記録に出てくるファイル。low・未評価の矢印が多い順（確かめたほうがいい順）', items, empty: '関係するファイルは無い' });
  }

  // ---- すべてのファイルから探す

  mountSearch(host) {
    if (this.searchHost === host && this.search) return;
    this.searchHost = host;
    clearEl(host);
    if (!this.live) {
      host.appendChild(h('div', { class: 'muted small pad' }, 'すべてのファイルから探すのは、agentfindings open <フォルダ> --root <コードのフォルダ> で開いたときに使える。'));
      return;
    }
    const sv = new SearchView(host, {
      theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
      messages: MESSAGES_JA,
      search: (q) => this.grep(q),
      dirs: () => this.dirs(),
      // 結果の行に、エージェントの調査との関係を出す
      marks: (f, m) => {
        const a = this.answerIndex();
        const out = [];
        if (a.evidence.has(`${f.path}:${m.line}`)) out.push({ text: '根拠', className: 'b-verified', title: 'ツールの出力や主張の根拠に出てくる行' });
        if (a.inRead(f.path, m.line)) out.push({ text: '読んだ', className: 'b-read', title: 'エージェントが読んだと書いた範囲の中' });
        return out;
      },
      toggles: [
        { id: 'unseen', label: 'エージェント未読だけ', title: 'エージェントが読んだ範囲にも、ツールの出力にも無い一致だけ（見落としの候補）', test: (m, f) => {
          const a = this.answerIndex();
          return !a.evidence.has(`${f.path}:${m.line}`) && !a.inRead(f.path, m.line);
        } },
        { id: 'answerFiles', label: '関係するファイルだけ', title: 'ツールの出力や調査の記録に出てくるファイルの中だけ', test: (m, f) => this.answerIndex().files.has(f.path) },
      ],
    });
    sv.on('open', (ev) => {
      const app = this.app;
      if (app.tab !== 'graph') app.setTab('graph');
      if (!app.codeShown) app.toggleCode(true);
      this.cur = { file: ev.path, line: ev.line };
      const r = this.ensureReader();
      const opts = ev.scope ? { line: ev.line, name: ev.name, reason: 'search' } : { line: ev.line, ch: ev.ch, endCh: ev.endCh, select: ev.endCh != null, reason: 'search' };
      r.navigate({ uri: ev.path, ...opts }, { reason: 'search' }).then(() => {
        // 開いた先でも、探した文字を強調する（探す欄は出さない）
        if (ev.query) r.find.setQuery(ev.query, { caseSensitive: ev.flags.caseSensitive, wholeWord: ev.flags.wholeWord, regex: ev.flags.regex, show: false });
        this.renderBar();
      });
    });
    this.search = sv;
  }

  // ---- 呼び出し階層

  mountCalls(host) {
    if (this.callsHost === host && this.calls) return;
    this.callsHost = host;
    clearEl(host);
    if (!this.live) {
      host.appendChild(h('div', { class: 'muted small pad' }, '呼び出し階層は、agentfindings open <フォルダ> --root <コードのフォルダ> で開いたときに使える。'));
      return;
    }
    const ct = new CallTree(host, {
      theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
      messages: { ...MESSAGES_JA, callTreeEmpty: '上に関数名を入れるか、図で関数を選ぶと、ここにその呼ぶ側・呼ばれる側が出る。コードでは関数の名前にカーソルを置いて Shift+Alt+H' },
      provider: (q) => this.callsOf(q),
      // 関数名を打って調べる。候補は手元の索引の関数から
      query: true,
      suggest: async (text, signal) => {
        const r = await fetch(this.inv(`/symbols?q=${encodeURIComponent(text)}&limit=50&kinds=func`), { signal, cache: 'no-store' });
        const v = await r.json();
        return (v.symbols || []).map((s) => ({ name: s.name, uri: s.file, line: s.line, detail: `${s.file.split('/').pop()}:${s.line}${s.static ? ' static' : ''}` }));
      },
      // 各段に、エージェントの答えにある矢印かどうか
      // 答えに出てくる関数につながるのに、その矢印が答えに無い段だけに「出力外」を付ける（見落としの候補）。
      // 答えに出てこない関数どうしの段は、索引だけでたどった所なので印を付けない（上の注意書きで分かる）
      marks: (item, parent, dir) => {
        if (!parent || item.outside || item.kind === 'external' || item.kind === 'pointer') return [];
        const e = this.answerEdge(dir === 'incoming' ? item : parent, dir === 'incoming' ? parent : item);
        if (!e && !this.inAnswer(item) && !this.inAnswer(parent)) return [];
        if (!e) return [{ text: '出力外', className: 'av-idx', title: '手元の索引と文字から見つけた。ツールの出力には無い（確かさは付けない）' }];
        const c = e.rated ? e.confidence : 'unrated';
        return [{ text: e.rated ? c : '未評価', className: `b-${c}`, title: `ツールの出力にある矢印（確かさ ${e.rated ? c : '記載なし'}）` }];
      },
    });
    // 打った名前（か選んだ候補）の関数で出す。場所が分からなければ索引で探す
    ct.on('query', async (q) => {
      let fn = q.uri ? { name: q.name, file: q.uri, line: q.line } : null;
      if (!fn) {
        const defs = await this.indexDefs(q.name, '');
        const d = defs.find((x) => x.kind === 'function') || defs[0];
        const node = this.app.model.nodes.find((n) => n.name === q.name && !n.ambiguous);
        // 場所が分からなくても名前で聞く（索引が無ければサーバーが文字で探す。無ければ理由が欄に出る）
        fn = d ? { name: q.name, file: d.file, line: d.line } : { name: q.name, file: (node && node.file) || '', line: (node && node.line) || 0 };
      }
      this.showCalls(fn, q.direction);
    });
    ct.on('open', (ev) => {
      const app = this.app;
      if (app.tab !== 'graph') app.setTab('graph');
      if (!app.codeShown) app.toggleCode(true);
      const r = this.ensureReader();
      const loc = ev.definition ? { uri: ev.uri, line: ev.line, name: ev.name } : { uri: ev.uri, line: ev.line, ch: ev.ch, endCh: ev.endCh };
      // キーで移っているだけの間は、戻る・進むの履歴に積まない
      r.navigate(loc, { reason: 'callHierarchy', history: !ev.preview, tag: !!ev.definition && !ev.preview }).then(() => this.renderBar());
    });
    this.calls = ct;
    if (this.pendingCalls) {
      const p = this.pendingCalls;
      this.pendingCalls = null;
      this.showCalls(p.fn, p.direction);
    }
  }

  showCalls(fn, direction) {
    if (!this.calls) {
      this.pendingCalls = { fn, direction };
      return;
    }
    this.callsShown = true;
    this.calls.show({ name: fn.name, uri: fn.file, line: fn.line || 0 }, direction || this.calls.direction);
  }

  // 前に開いたファイルは、コードのフォルダごとに 100 件まで覚える
  loadRecent() {
    try {
      const all = JSON.parse(localStorage.getItem('agentfindings.recentFiles') || '{}');
      const key = this.recentKey();
      return key && Array.isArray(all[key]) ? all[key] : [];
    } catch {
      return [];
    }
  }

  // フォルダの書き方（\ と /、ドライブの大文字・小文字）が違っても同じフォルダとして覚える
  recentKey() {
    const root = this.app.model && this.app.model.root;
    return root ? root.replace(/\\/g, '/').replace(/^[A-Z]:/, (d) => d.toLowerCase()) : '';
  }

  saveRecent(list) {
    const root = this.recentKey();
    if (!root) return;
    try {
      const all = JSON.parse(localStorage.getItem('agentfindings.recentFiles') || '{}');
      all[root] = list.slice(0, 100);
      localStorage.setItem('agentfindings.recentFiles', JSON.stringify(all));
    } catch {
      /* 覚えられなくても開くのには困らない */
    }
  }

  async callsOf({ item, direction, signal }) {
    const p = new URLSearchParams({ name: item.name, file: item.uri || '', line: String(item.line || 0), dir: direction === 'outgoing' ? 'out' : 'in' });
    const r = await fetch(this.inv(`/calls?${p}`), { signal, cache: 'no-store' });
    const v = await r.json();
    if (v.error) return { items: [], error: v.error };
    const items = (v.items || []).map((x) => ({ ...x, uri: x.file }));
    const notes = [...(v.notes || [])];
    // 答えに無い呼ぶ側の数（見落としの候補）
    if (v.root && direction === 'incoming') {
      const rootItem = { name: v.root.name, uri: v.root.file };
      const missing = this.inAnswer(rootItem) ? items.filter((x) => !x.outside && x.kind === 'call' && !this.answerEdge(x, rootItem)).length : 0;
      if (missing) notes.unshift(`ツールの出力に無い呼ぶ側が ${missing} 個（「出力外」の印）`);
    }
    if (v.root && !this.inAnswer({ name: v.root.name, uri: v.root.file })) {
      notes.unshift('この関数は調査の答え（図）に出てこない。下は手元の索引だけでたどったもの（確かさは付けない）');
    }
    return { items, notes, root: v.root ? { name: v.root.name, uri: v.root.file, line: v.root.line } : null };
  }

  // その関数が答え（図）に出てくるか
  inAnswer(it) {
    return !!it && this.app.model.nodes.some((n) => n.name === it.name && (!n.file || !it.uri || n.file === it.uri || n.ambiguous));
  }

  // 答えの中の、from の関数から to の関数への矢印（名前で合わせ、ファイルが分かれば合わせる）
  answerEdge(from, to) {
    const m = this.app.model;
    const fit = (n, it) => n && n.name === it.name && (!n.file || !it.uri || n.file === it.uri || n.ambiguous);
    for (const e of m.edges) {
      const a = m.nodes.find((x) => x.id === e.from);
      const b = m.nodes.find((x) => x.id === e.to);
      if (fit(a, from) && fit(b, to)) return e;
    }
    return null;
  }

  focusSearch(query) {
    if (!this.search) return;
    let q = query;
    if (q == null && this.reader && this.reader.doc) {
      const w = this.reader.wordAt(this.reader.getCursor());
      const sel = this.reader.getSelectedText();
      q = sel && !sel.includes('\n') ? sel : w ? w.text : undefined;
    }
    this.search.focus(q, !!q);
  }

  // 探した結果を、見つけたそばからファイルごとに受け取る
  async grep(q) {
    const p = new URLSearchParams({ q: q.query, regex: q.regex ? '1' : '0', case: q.caseSensitive ? '1' : '0', word: q.wholeWord ? '1' : '0', include: q.include.join(','), exclude: q.exclude.join(','), encoding: q.encoding || 'auto' });
    if (q.max) p.set('max', String(q.max));
    for (const d of q.paths || []) p.append('path', d);
    const res = await fetch(this.inv(`/grep?${p}`), { signal: q.signal, cache: 'no-store' });
    const body = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let done = {};
    for (;;) {
      const { value, done: end } = await body.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      let k;
      while ((k = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, k);
        buf = buf.slice(k + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.type === 'file') q.onFile({ path: msg.path, matches: msg.matches, encoding: msg.encoding || '' });
        else if (msg.type === 'done') done = msg;
      }
    }
    return done;
  }

  // 答えに出てくる行・ファイルと、読んだ範囲（検索の結果に印を付けるため）。入力が変わるまで覚えておく
  answerIndex() {
    const m = this.app.model;
    if (this._answer && this._answer.model === m) return this._answer;
    const evidence = new Set();
    const files = new Set();
    for (const e of m.edges) for (const ev of e.evidence) if (ev.file) {
      files.add(ev.file);
      if (ev.line) evidence.add(`${ev.file}:${ev.line}`);
    }
    for (const n of m.nodes) if (n.file && !n.ambiguous) files.add(n.file);
    const reads = new Map();
    const inv = m.investigation;
    if (inv) {
      for (const c of inv.claims) for (const ev of [...c.evidence, ...(c.against || [])]) if (ev.file) {
        files.add(ev.file);
        if (ev.line) evidence.add(`${ev.file}:${ev.line}`);
      }
      for (const r of inv.reads) if (r.file && r.start) {
        files.add(r.file);
        if (!reads.has(r.file)) reads.set(r.file, []);
        reads.get(r.file).push([r.start, r.end || r.start]);
      }
    }
    const inRead = (file, line) => (reads.get(file) || []).some(([a, b]) => line >= a && line <= b);
    this._answer = { model: m, evidence, files, inRead };
    return this._answer;
  }

  // コードのフォルダの下のフォルダ（探す場所を選ぶため）
  async dirs() {
    if (!this.live) return [];
    return (await getJSON(this.inv('/dirs'))).dirs || [];
  }

  // ctx.paths: 探すフォルダ（無ければすべて）
  async workspaceSymbols(ctx) {
    if (!this.live) return [];
    const p = new URLSearchParams({ q: ctx.query, limit: '100' });
    if (ctx.kinds && ctx.kinds.length) p.set('kinds', ctx.kinds.join(','));
    for (const d of ctx.paths || []) p.append('path', d);
    const v = await getJSON(this.inv(`/symbols?${p}`));
    if (v.error) throw new Error(v.error);
    return (v.symbols || []).map((s) => ({ name: s.name, kind: s.kind, uri: s.file, line: s.line, static: s.static, detail: s.text }));
  }

  async allFiles() {
    if (!this.live) return [];
    const v = await getJSON(this.inv('/files'));
    if (v.capped) toast('ファイルが多いので、名前で開く一覧は途中まで');
    return v.files || [];
  }

  async loadSource(uri) {
    const v = await getJSON(this.inv(`/source?path=${encodeURIComponent(uri)}`));
    return { text: v.text, meta: { encoding: v.encoding, newerThanIndex: v.newerThanIndex, index: v.index, defs: v.defs || [], size: v.size } };
  }

  async indexDefs(name, from, member = false) {
    const key = `${name}\n${from}\n${member ? 1 : 0}`;
    if (!this.defsCache.has(key)) {
      const p = getJSON(this.inv(`/defs?name=${encodeURIComponent(name)}&from=${encodeURIComponent(from || '')}${member ? '&member=1' : ''}`)).then((v) => v.defs || []).catch(() => []);
      this.defsCache.set(key, p);
    }
    return this.defsCache.get(key);
  }

  async definitions(ctx) {
    const m = this.app.model;
    const out = [];
    for (const n of m.nodes) if (n.name === ctx.word && !n.ambiguous && n.file) out.push({ uri: n.file, line: n.line || 1, name: ctx.word, from: 'graph' });
    if (this.live) {
      // s->x・s.x の x は、構造体のメンバーの宣言へ（同じ名前の関数やマクロへは行かない）
      const before = ctx.wordRange ? String(ctx.lineText || '').slice(0, ctx.wordRange.start) : '';
      const member = /(->|\.)\s*$/.test(before);
      let defs = member ? await this.indexDefs(ctx.word, ctx.uri, true) : [];
      if (!defs.length) defs = await this.indexDefs(ctx.word, ctx.uri);
      for (const d of defs) out.push({ uri: d.file, line: d.line || 1, name: ctx.word, static: d.static, kind: d.kind, from: 'index' });
    }
    // C の決まり: 同じファイルの static があれば、それが呼ばれる
    const same = out.filter((o) => o.uri === ctx.uri && o.static);
    if (same.length === 1) return same;
    return out;
  }

  async references(ctx) {
    if (!this.live) return [];
    const v = await getJSON(this.inv(`/refs?name=${encodeURIComponent(ctx.word)}`));
    if (v.how === 'text') toast(`使っている所は、索引に無いので文字の一致で探した（同じ名前の別物も入る）${v.capped ? '。多いので途中まで' : ''}`);
    else if (v.how === 'symbol') toast(`「${ctx.word}」は定義の無い名前（構造体のメンバー・ローカル変数など）なので、索引のほかの名前から探した（同じ名前の別物も入る）${v.capped ? '。多いので途中まで' : ''}`);
    else if (v.capped) toast('使っている所が多いので途中まで');
    return (v.refs || []).map((x) => ({ uri: x.file, line: x.line, ch: Math.max(0, String(x.text || '').indexOf(ctx.word)), preview: x.text }));
  }

  symbolsFor(ctx) {
    const defs = (ctx.doc && ctx.doc.meta && ctx.doc.meta.defs) || [];
    return defs.filter((d) => d.line && d.kind !== 'prototype').map((d) => ({ name: d.name, kind: d.kind === 'function' ? '関数' : d.kind || '', line: d.line, detail: d.static ? 'static' : '' }));
  }

  // ---- 名前に乗せたときのカード

  async hoverFor(ctx) {
    const app = this.app;
    const m = app.model;
    const word = ctx.word;
    const line = ctx.pos.line;
    const uri = ctx.uri;
    if (ctx.token && /^(comment|string|number)/.test(ctx.token.type || '')) return null;
    const parts = [];
    const actions = [];
    // この行の矢印（呼び出しの確かさ）
    const edges = m.edges.filter((e) => e.evidence.some((ev) => ev.file === uri && ev.line === line)).filter((e) => {
      const a = m.nodes.find((x) => x.id === e.from);
      const b = m.nodes.find((x) => x.id === e.to);
      return (b && b.name === word) || (a && a.name === word);
    });
    for (const e of edges.slice(0, 3)) {
      const a = m.nodes.find((x) => x.id === e.from);
      const b = m.nodes.find((x) => x.id === e.to);
      const c = e.rated ? e.confidence : 'unrated';
      parts.push(h('div', { class: 'av-hover-row' },
        h('span', { class: `badge b-${c}` }, e.rated ? CONF_SHORT[c] || c : '未評価'), ' ',
        h('b', null, `${a ? a.name : '?'} → ${b ? b.name : '?'}`),
        h('div', { class: 'small dim' }, `この行の呼び出し（ツールの出力）: ${EDGE_KIND_JA[e.kind] || e.kind}${e.rated ? '' : '。確かさの記載なし'}`),
        e.conditions && e.conditions.length ? h('div', { class: 'small dim mono' }, e.conditions.join(' / ')) : null));
      actions.push({ label: 'この呼び出しの根拠を右に', run: () => app.selectFromCode({ type: 'edge', id: e.id }) });
    }
    // 図のノード
    const nodes = m.nodes.filter((n) => n.name === word);
    const node = nodes.find((n) => n.file === uri && !n.ambiguous) || nodes.find((n) => !n.ambiguous) || nodes[0];
    if (node) {
      const inE = m.edges.filter((e) => e.to === node.id);
      const outE = m.edges.filter((e) => e.from === node.id);
      const count = (list) => {
        const c = { high: 0, medium: 0, low: 0, unrated: 0 };
        for (const e of list) c[e.rated ? e.confidence : 'unrated']++;
        return ['high', 'medium', 'low', 'unrated'].filter((k) => c[k]).map((k) => `${k === 'unrated' ? '未評価' : CONF_SHORT[k]} ${c[k]}`).join('・');
      };
      const cuts = m.cuts.filter((c) => c.node === node.id);
      parts.push(h('div', { class: 'av-hover-row' },
        h('div', null, h('span', { class: 'badge b-subject' }, '図にある'), ' ', h('b', { class: 'mono' }, node.name), node.ambiguous ? h('span', { class: 'badge b-ambiguous' }, `定義が不明（候補 ${node.candidates.length}）`) : null),
        h('div', { class: 'small' }, `呼ぶ側 ${inE.length}${inE.length ? `（${count(inE)}）` : ''}・呼ばれる側 ${outE.length}${outE.length ? `（${count(outE)}）` : ''}`),
        cuts.length ? h('div', { class: 'small warnline' }, cuts.map((c) => `${c.type === 'cut' ? '✂ 打ち切り' : '未調査'}（${c.dir === 'up' ? '呼ぶ側' : c.dir === 'down' ? '呼ばれる側' : ''}）`).join('、')) : null,
        ...node.notes.slice(0, 2).map((n) => h('div', { class: 'small' }, `${n.by === 'agent' ? 'エージェントのメモ' : 'メモ'}: ${n.text}`))));
      actions.push({ label: '図で選んで詳細を右に', run: () => app.selectFromCode({ type: 'node', id: node.id }) });
    }
    // この行を根拠にした主張
    const inv = m.investigation;
    if (inv) {
      for (const c of inv.claims) {
        if (!c.evidence.some((ev) => ev.file === uri && ev.line === line)) continue;
        const lab = claimLabel(m, c);
        parts.push(h('div', { class: 'av-hover-row' }, h('span', { class: `badge ${lab.cls || ''}` }, `${c.id} ${lab.text}`), ' ', c.text));
      }
    }
    // 索引の定義（エージェントの答えではない）
    let indexPart = null;
    if (this.live) {
      // s->x・s.x の x はメンバーとして探す（同じ名前の関数やマクロと取り違えない）
      const before = ctx.wordRange ? String(ctx.lineText || '').slice(0, ctx.wordRange.start) : '';
      const member = /(->|\.)\s*$/.test(before);
      const defs = await this.indexDefs(word, uri, member);
      if (ctx.signal && ctx.signal.aborted) return null;
      if (defs.length && member) {
        const d = defs[0];
        const others = [...new Set(defs.slice(1).map((x) => x.scope).filter((x) => x && x !== d.scope))];
        indexPart = [
          { code: d.snippet ? d.snippet.text : String(d.text || '').trim(), language: ctx.doc ? ctx.doc.language : 'c' },
          { meta: `手元の索引から: ${d.scope ? `${d.scope} のメンバー。` : 'メンバー。'}${d.file}:${d.line}${others.length ? `（同じ名前のメンバーがほかに ${others.length} 個: ${others.slice(0, 3).join('・')}${others.length > 3 ? ' など' : ''}。どれかは型で決まる）` : ''}（ツールの出力ではない）` },
        ];
      } else if (defs.length) {
        const d = defs[0];
        // 定義のまとまり（コメント・マクロの値・構造体の中身）。無ければ索引の 1 行
        indexPart = [{ code: d.snippet ? d.snippet.text : String(d.text || '').trim(), language: ctx.doc ? ctx.doc.language : 'c' }, { meta: `手元の索引から: ${d.file}:${d.line}${defs.length > 1 ? `（ほか ${defs.length - 1} 個）` : ''}（ツールの出力ではない）` }];
      }
    }
    if (!parts.length && !indexPart) return null;
    const contents = [];
    if (parts.length) contents.push(h('div', { class: 'av-hover' }, ...parts));
    if (indexPart) contents.push(...indexPart);
    return { contents, actions };
  }

  // ---- 行の印（入力から作る）

  decorationsFor(doc) {
    const m = this.app.model;
    if (!doc || !m) return [];
    const path = doc.uri;
    const lines = doc.lines;
    const byLine = new Map();
    const at = (line) => {
      if (!byLine.has(line)) byLine.set(line, { line, after: [], confs: [], node: null, className: '' });
      return byLine.get(line);
    };
    for (const e of m.edges) {
      for (const ev of e.evidence) {
        if (ev.file !== path || !ev.line) continue;
        const to = m.nodes.find((n) => n.id === e.to);
        const c = e.rated ? e.confidence : 'unrated';
        const d = at(ev.line);
        d.confs.push(c);
        d.after.push({ text: `${e.rated ? CONF_SHORT[c] || c : '未評価'} → ${to ? to.name : '?'}`, className: `badge b-${c}`, title: `ツールの出力にある呼び出し（${EDGE_KIND_JA[e.kind] || e.kind}）。押すと根拠`, data: { type: 'edge', id: e.id } });
        const dr = driftOf(lines, ev);
        if (dr) d.after.push({ text: dr.moved ? `行ずれ → ${dr.moved} 行目?` : '行ずれ', className: 'badge b-low', hover: { markdown: `ツールの出力に出た行と、今のファイルのこの行が違う。\n\nツールの出力: \`${String(ev.text).trim()}\`\n\n今: \`${String(lines[ev.line - 1] || '').trim()}\`${dr.moved ? `\n\n同じ文は ${dr.moved} 行目にある（押すと移る）` : ''}` }, data: { type: 'drift', moved: dr.moved } });
      }
    }
    const inv = m.investigation;
    if (inv) {
      for (const c of inv.claims) {
        const mark = (ev, against) => {
          if (ev.file !== path || !ev.line) return;
          const lab = claimLabel(m, c);
          const st = c.status;
          const cls = against ? 'b-refuted' : lab.cls || `b-${st === 'verified' ? 'verified' : st === 'refuted' ? 'refuted' : st === 'hypothesis' ? 'hypothesis' : 'open'}`;
          at(ev.line).after.push({ text: `${c.id} ${against ? '反する根拠' : lab.text || CLAIM_STATUS[st] || st}`, className: `badge ${cls}`, hover: c.text, data: { type: 'claim', id: c.id } });
        };
        for (const ev of c.evidence) mark(ev, false);
        for (const ev of c.against || []) mark(ev, true);
      }
    }
    for (const n of m.nodes) {
      if (n.ambiguous || n.file !== path || !n.line) continue;
      at(n.line).after.unshift({ text: `◆ ${n.name}`, className: 'av-node-mark', title: '図のノード。押すと図で選ぶ', data: { type: 'node', id: n.id } });
    }
    const out = [];
    for (const d of byLine.values()) {
      const weakest = d.confs.sort((a, b) => CONF_RANK[a] - CONF_RANK[b])[0];
      // 同じ矢印を複数の入力が言っていれば、印は 1 つにして数を出す
      const merged = new Map();
      for (const a of d.after) {
        const k = `${a.className}\n${a.text}`;
        const cur = merged.get(k);
        if (cur) cur.n++;
        else merged.set(k, { a, n: 1 });
      }
      const after = [...merged.values()].map(({ a, n }) => (n > 1 ? { ...a, text: `${a.text} ×${n}`, title: `${a.title || ''}（${n} 個の入力が同じことを言っている）` } : a));
      out.push({
        line: d.line,
        gutterClassName: weakest ? `av-g-${weakest}` : '',
        after,
        overview: weakest ? { color: weakest === 'low' ? '#f2788a' : weakest === 'medium' ? '#e5b350' : weakest === 'unrated' ? '#8e939b' : '#ebe9e3', lane: 'left' } : undefined,
      });
    }
    if (inv) for (const r of inv.reads) if (r.file === path && r.start) out.push({ line: r.start, endLine: r.end || r.start, className: 'av-read', overview: { color: 'rgba(110, 168, 240, 0.55)', lane: 'full', under: true } });
    return out;
  }

  driftCount(doc) {
    let n = 0;
    for (const e of this.app.model.edges) for (const ev of e.evidence) if (ev.file === doc.uri && driftOf(doc.lines, ev)) n++;
    return n;
  }

  // 開いているファイルについての知らせ（app.notices がまとめて、下の端の「知らせ」に出す）
  fileNotices() {
    const doc = this.reader && this.reader.doc;
    if (!doc || !this.app.model || (this.fallback && !this.fallback.hidden)) return [];
    const meta = doc.meta || {};
    const where = doc.uri.split('/').pop();
    const out = [];
    if (meta.newerThanIndex) out.push({ level: 'warn', where, text: '手元の索引より新しい', detail: '索引を作ったあとに書き換わっている。索引を作り直すと定義へ正しく移れる。' });
    if (meta.index && !meta.index.kind) out.push({ level: 'warn', where, text: '手元に索引（tags・GTAGS）が無い', detail: '定義へ移れるのは図にある関数だけ。ctags か gtags で作ると使える。' });
    const drift = this.driftCount(doc);
    if (drift) out.push({ level: 'warn', where, text: `ツールの出力に出た行のうち ${drift} 行が今のファイルと違う（行ずれ）`, detail: '行の横の「行ずれ」を押すと、近くの同じ文の行へ移れる。' });
    if (meta.encoding && meta.encoding !== 'utf-8') out.push({ level: 'info', where, text: `文字コード ${meta.encoding}`, detail: 'UTF-8 で読めなかったので、この文字コードで読んでいる。' });
    return out;
  }

  // ---- 上の帯（知らせのアイコンと、吹き出しのボタン）

  renderBar() {
    clearEl(this.bar);
    // 注意は文で並べず、アイコンと数だけ（押すと知らせの一覧。中身はマウスを乗せても出る）
    const notes = this.fileNotices();
    if (notes.length) {
      const worst = notes.some((n) => n.level === 'warn') ? 'warn' : 'info';
      this.bar.appendChild(h('button', { class: `code-notice n-${worst}`, title: `${notes.map((n) => n.text).join('\n')}\n押すと知らせの一覧`, 'aria-label': `このファイルの知らせ ${notes.length} 件`, onclick: () => this.app.toggleNotices() }, uiIcon(worst === 'warn' ? 'warn' : 'info', 13), String(notes.length)));
    }
    if (this.app.renderNotices) this.app.renderNotices();
    // 経路をコードで順に見ている間は、どの経路の何段目かと、次・前・やめるのボタン
    const w = this.app.walk;
    const route = w && this.app.model && this.app.model.routes.find((x) => x.id === w.routeId);
    if (route) {
      const s = route.steps[w.j];
      const hops = route.steps.length - 1;
      this.bar.appendChild(h('div', { class: 'av-walk-bar', role: 'group', 'aria-label': '経路を順に見る' },
        h('span', { class: 'av-walk-title', title: `経路 ${route.from} → ${route.to}` }, `経路 ${w.j + 1}/${hops} 段: ${s.func} → ${route.steps[w.j + 1].func}`),
        h('span', { class: `badge b-${s.confidence || 'unrated'}` }, s.confidence || '未評価'),
        route.weakest === w.j + 1 ? h('span', { class: 'small av-walk-weak' }, '一番弱い段') : null,
        h('button', { class: 'btn small', disabled: w.j === 0, title: '前の段（Alt+↑・Vim は [ r）', onclick: () => this.app.walkTo(w.j - 1) }, '↑'),
        h('button', { class: 'btn small', disabled: w.j >= hops - 1, title: '次の段（Alt+↓・Vim は ] r）', onclick: () => this.app.walkTo(w.j + 1) }, '↓'),
        h('button', { class: 'btn small', title: '順に見るのをやめる', 'aria-label': 'やめる', onclick: () => this.app.stopRouteWalk() }, '×')));
    }
    // 操作の説明は ? にまとめた。帯は、知らせとボタンだけにして、残りはつまみ
    this.bar.appendChild(h('span', { class: 'code-grip' }));
    // いまの場面にコードの吹き出しがあれば、まとめて開く・たたむ（1 つでもたたんでいれば「開く」）
    const all = this.callouts || [];
    if (all.length) {
      const anyClosed = all.some((c) => this.closedCallouts().has(c.key));
      this.bar.appendChild(h('button', { class: 'btn small av-callout-all', title: 'この場面のコードの吹き出しを、まとめて開く・たたむ（Shift+C）', onclick: () => this.toggleAllCallouts() }, anyClosed ? `吹き出し ${all.length} をすべて開く` : `吹き出し ${all.length} をすべてたたむ`));
    }
    // Vim のキーの切り替えは、下の端の札と「表示」のメニューで（VS Code と同じく、帯には出さない）
    // 大きくする・閉じるは、置き場所の帯（workbench.js）で
  }

  // コードのキー操作: 'vim' か 'default'。すべてのコードの欄（固定した欄も）で同じにし、覚える
  get keymapName() {
    return (localStorage.getItem('agentfindings.keymap') || 'vim') === 'vim' ? 'vim' : 'default';
  }

  toggleKeymap() {
    const next = this.keymapName === 'vim' ? 'default' : 'vim';
    localStorage.setItem('agentfindings.keymap', next);
    if (this.reader) this.reader.setKeymap(next);
    for (const pin of this.app.pins.values()) pin.setKeymap(next);
    this.app.renderTrust();
    return next;
  }

  // ---- 図から開く

  open(file, line) {
    if (!file) return;
    this.cur = { file, line };
    if (!this.live) {
      this.showFallback(file, line);
      return;
    }
    this.fallback.hidden = true;
    this.host.hidden = false;
    const r = this.ensureReader();
    r.open(file, { line: line || 1, ch: 0, reason: 'graph' }).then((ok) => {
      // コードのフォルダに無いファイル（別のコードを調べた調査など）は、前のファイルを出したままにせず、入力に入っている行を出す
      if (ok === false && this.cur && this.cur.file === file) this.showFallback(file, line, `${file} はコードのフォルダに無い。ツールの出力に入っている行だけを出す（この調査が別のコードを調べたなら、--root をそのフォルダにして開く）。`);
      else this.renderBar();
    });
  }

  // ---- コードの吹き出し（解説の場面が付ける説明）
  // 場面を出すと、その行の範囲に色を付け、すぐ下に吹き出しを挟む。場面を変えると付け替える。
  // 吹き出しの確かさは解説の決まりと同じ: 主張に結べばその状態、結ばなければ「確かめていない説明」。
  // エージェントが写した行（quote）があれば、今のファイルの行と比べて「行ずれ」を出す。

  // list: [{ key, file, range, text, claim, claimStatus, claimMissing, copied, label }]。focus: 開いて見せる吹き出し
  setCallouts(list, focus) {
    this.callouts = list || [];
    if (focus && focus.open && this.closedCallouts().delete(focus.key)) {
      try {
        localStorage.setItem('agentfindings.calloutsClosed', JSON.stringify([...this.closedCallouts()]));
      } catch {
        /* 覚えられなくても開く */
      }
    }
    if (focus) {
      if (!this.app.codeShown) this.app.toggleCode(true);
      // 同じファイルなら開き直さずに付け替える。別のファイルなら、開いたあと（documentChange）に付く
      if (this.reader && this.reader.uri === focus.file) {
        this.cur = { file: focus.file, line: focus.range[0] };
        this.applyCallouts(focus);
      } else {
        this.pendingFocus = focus;
        this.open(focus.file, focus.range[0]);
      }
    } else this.applyCallouts();
  }

  // ---- 経路をコードで順に見る（app.walk） ----

  applyWalk() {
    const r = this.reader;
    if (!r || !r.doc) return;
    const app = this.app;
    const w = app.walk;
    const route = w && app.model.routes.find((x) => x.id === w.routeId);
    const decos = [];
    if (route) {
      route.steps.slice(0, -1).forEach((s, j) => {
        if (s.file !== r.doc.uri || !s.line) return;
        const conf = s.confidence || 'unrated';
        const cur = j === w.j;
        decos.push({
          line: s.line,
          className: cur ? 'av-walk-line' : '',
          after: [{ text: `${'①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'[j] || `(${j + 1})`} ${s.func} → ${route.steps[j + 1].func}（${s.confidence || '未評価'}）`, className: `av-walk-chip b-${conf}${cur ? ' av-walk-cur' : ''}`, title: `経路の ${j + 1} 段目。押すとこの段へ`, data: { type: 'walk', j } }],
          overview: { color: '#3794ff', lane: 'right' },
        });
      });
    }
    r.setDecorations('agentfindings:walk', decos, { uri: r.doc.uri });
  }

  // ---- コードの行への人のメモ ----
  // 人の判断のファイルの lines に { file, line, code（その行の文）, text } で残す。ファイルが書き換わって
  // 行がずれたら、近くの同じ文の行に出す（見つからなければ元の行に「ずれ?」と出す）

  noteAt(file, line) {
    return this.placedNotes(file).find((n) => n.at === line) || null;
  }

  placedNotes(file) {
    const r = this.reader;
    const lines = r && r.doc && r.doc.uri === file ? r.doc.lines : null;
    const out = [];
    for (const [key, n] of Object.entries(this.app.review.lines || {})) {
      if (n.file !== file) continue;
      let at = n.line;
      let moved = false;
      let lost = false;
      if (lines && n.code && String(lines[n.line - 1] || '').trim() !== n.code) {
        lost = true;
        for (let d = 1; d <= 300 && lost; d++) {
          for (const l of [n.line - d, n.line + d]) {
            if (l >= 1 && l <= lines.length && String(lines[l - 1]).trim() === n.code) {
              at = l;
              moved = true;
              lost = false;
              break;
            }
          }
        }
      }
      out.push({ key, note: n, at, moved, lost });
    }
    return out;
  }

  applyNotes() {
    const r = this.reader;
    if (!r || !r.doc) return;
    const decos = this.placedNotes(r.doc.uri).map((p) => ({
      line: Math.min(p.at, r.doc.lineCount),
      gutterClassName: 'av-g-note',
      after: [{ text: `✎ ${calloutShort(p.note.text)}${p.lost ? '（ずれ?）' : ''}`, className: 'av-note-chip', hover: { markdown: `**人のメモ**${p.moved ? `（書いたときは ${p.note.line} 行目）` : ''}${p.lost ? '（書いたときの行の文が見つからない。ファイルが変わったかもしれない）' : ''}

${p.note.text}

押すと直す・消す` }, data: { type: 'note', line: p.at } }],
      overview: { color: '#d7ba7d', lane: 'left' },
    }));
    r.setDecorations('agentfindings:notes', decos, { uri: r.doc.uri });
  }

  // 行の下に欄を挟んで書く。Ctrl+Enter で残す、Esc でやめる。空にして残すと消える
  editNote(line) {
    const r = this.reader;
    if (!r || !r.doc) return;
    if (this.noteZone) this.noteZone.close();
    const file = r.doc.uri;
    const cur = this.noteAt(file, line);
    const ta = h('textarea', { class: 'av-note-input', rows: 3, placeholder: 'この行について気づいたこと（例: ここは USE_FAST のときだけ通る。エージェントの主張 c3 と食い違う）', 'aria-label': 'この行へのメモ' });
    ta.value = cur ? cur.note.text : '';
    const close = () => {
      if (this.noteZone !== handle) return;
      this.noteZone = null;
      zone.dispose();
      r.focus();
    };
    const save = () => {
      const text = ta.value.trim();
      const key = cur ? cur.key : `${file}:${line}:${Date.now().toString(36)}`;
      this.app.setLineNote(key, text ? { file, line, code: String(r.doc.getLine(line) || '').trim(), text } : null);
      close();
      this.applyNotes();
      toast(text ? 'メモを残した（人の判断のファイルの lines。次のエージェントが読む）' : 'メモを消した');
    };
    const node = h('div', { class: 'av-note-editor' },
      h('div', { class: 'av-note-head' }, `${file}:${line} へのメモ`, h('span', { class: 'small dim' }, '  Ctrl+Enter で残す・Esc でやめる・空にして残すと消える')),
      ta,
      h('div', { class: 'av-note-actions' },
        h('button', { class: 'btn small primary', onclick: save }, '残す'),
        cur ? h('button', { class: 'btn small', onclick: () => { ta.value = ''; save(); } }, '消す') : null,
        h('button', { class: 'btn small', onclick: close }, 'やめる')));
    ta.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        save();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        close();
      }
    });
    node.style.marginLeft = `${r.gutterWidth() + 6}px`;
    const zone = r.addZone({ afterLine: line, height: 120, node, className: 'av-note-zone' });
    const handle = { close };
    this.noteZone = handle;
    const fit = () => zone.setHeight(node.offsetHeight + 10);
    requestAnimationFrame(() => {
      fit();
      ta.focus();
    });
    if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(node);
  }

  applyCallouts(focus) {
    const r = this.reader;
    for (const z of this.calloutZones || []) z.dispose();
    this.calloutZones = [];
    if (!r) return;
    const doc = r.doc;
    const mine = doc ? (this.callouts || []).filter((c) => c.file === doc.uri) : [];
    const closed = this.closedCallouts();
    const decos = mine.map((c) => ({ line: c.range[0], endLine: Math.min(c.range[1], doc.lineCount), className: 'av-callout-line', gutterClassName: 'av-g-callout' }));
    // たたんだ吹き出しは、行の右に小さな札だけ残す（押すと開く）
    for (const c of mine.filter((x) => closed.has(x.key))) {
      decos.push({ line: Math.min(c.range[0], doc.lineCount), after: { text: `▸ ${calloutShort(c.text)}`, className: 'av-callout-chip', title: `${c.text}
押すと吹き出しを開く`, data: { type: 'callout', key: c.key } } });
    }
    r.setDecorations('agentfindings:callouts', decos, doc ? { uri: doc.uri } : {});
    this.renderBar();
    for (const c of mine) {
      if (closed.has(c.key)) continue;
      const node = this.calloutNode(c, doc);
      node.style.marginLeft = `${r.gutterWidth() + 6}px`;
      const z = r.addZone({ afterLine: Math.min(c.range[1], doc.lineCount), height: 72, node, className: 'av-callout-zone' });
      this.calloutZones.push(z);
      // 吹き出しの高さは中身で決まる（幅が変わると折り返しも変わる）
      const fit = () => z.setHeight(node.offsetHeight + 10);
      requestAnimationFrame(fit);
      if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(node);
    }
    // 見せたい吹き出しの行を、上の方に出す（吹き出しまで画面に入るように）
    const f = focus && mine.find((c) => c.key === focus.key);
    if (f) requestAnimationFrame(() => r.reveal(f.range[0], { align: 'top' }));
  }

  // たたんだ吹き出し（場所と説明の組。窓を閉じても覚えている）
  closedCallouts() {
    if (!this._closedCallouts) {
      try {
        this._closedCallouts = new Set(JSON.parse(localStorage.getItem('agentfindings.calloutsClosed') || '[]'));
      } catch {
        this._closedCallouts = new Set();
      }
    }
    return this._closedCallouts;
  }

  // open: true で開く、false でたたむ、無ければ入れ替える
  toggleCallout(key, open) {
    const s = this.closedCallouts();
    const toOpen = open === undefined ? s.has(key) : open;
    if (toOpen) s.delete(key);
    else s.add(key);
    try {
      localStorage.setItem('agentfindings.calloutsClosed', JSON.stringify([...s].slice(-500)));
    } catch {
      /* 覚えられなくても開閉はする */
    }
    this.applyCallouts();
  }

  // いまの場面の吹き出しを（ほかのファイルの分も）、すべて開く・すべてたたむ
  toggleAllCallouts() {
    const mine = this.callouts || [];
    const s = this.closedCallouts();
    const open = mine.some((c) => s.has(c.key));
    for (const c of mine) {
      if (open) s.delete(c.key);
      else s.add(c.key);
    }
    this.toggleCallout('', true);
  }

  calloutNode(c, doc) {
    const over = c.range[0] > doc.lineCount;
    let drift = false;
    // 今のファイルを読めているときだけ、写した行と比べる
    for (let i = 0; !doc.noCompare && i < c.copied.length; i++) {
      const a = normLine(c.copied[i]);
      if (a && a !== normLine(doc.getLine(c.range[0] + i))) drift = true;
    }
    const st = c.claimStatus;
    const head = st ? `${st === 'verified' ? '✓ ' : ''}${CLAIM_STATUS[st] || st}（${c.claim}）` : c.claimMissing ? `主張 ${c.claim} が記録に無い` : '✎ 説明（確かめていない）';
    const where = `${c.range[0]}${c.range[1] > c.range[0] ? `-${c.range[1]}` : ''} 行`;
    const node = h('div', { class: `av-callout${st ? ' st-' + st : ' plain'}${drift || over ? ' drift' : ''}` },
      h('div', { class: 'av-callout-head' },
        c.key ? h('button', { class: 'av-callout-fold', title: '吹き出しをたたむ（行の右に札だけ残す）', 'aria-label': '吹き出しをたたむ', onclick: () => this.toggleCallout(c.key, false) }, uiIcon('down', 12)) : null,
        st || c.claimMissing ? h('button', { class: 'av-callout-st', title: st ? '押すと主張の詳細' : '', onclick: () => st && this.app.selectFromCode({ type: 'claim', id: c.claim }) }, head) : h('span', { class: 'av-callout-st' }, head),
        h('span', { class: 'av-callout-where' }, c.label ? `${c.label} · ${where}` : where),
        drift ? h('span', { class: 'badge b-low', title: `エージェントが写した行と、今のファイルの行が違う。
写した行: ${c.copied.join(' / ')}` }, '行ずれ') : null,
        over ? h('span', { class: 'badge b-low' }, `ファイルは ${doc.lineCount} 行まで`) : null),
      h('div', { class: 'av-callout-text' }, ...richText(c.text)));
    node.addEventListener('mousedown', (ev) => ev.stopPropagation());
    return node;
  }

  // 1 枚の HTML のとき（ファイルを読めないとき）は、入力に入っている行だけを出す
  showFallback(file, line, why) {
    this.host.hidden = true;
    this.fallback.hidden = false;
    clearEl(this.fallback);
    clearEl(this.bar);
    this.bar.appendChild(h('span', { class: 'code-path' }, `${file}:${line || ''}`));
    this.bar.appendChild(h('span', { class: 'spacer' }));
    const snip = this.app.snippetAt(file, line);
    const bodies = this.app.model.bodies.filter((b) => b.file === file);
    if (bodies.length) for (const b of bodies) this.fallback.appendChild(this.app.codeChunks(b.chunks, new Set([line]), line));
    else if (snip) this.fallback.appendChild(snip);
    else this.fallback.appendChild(h('div', { class: 'empty small pad' }, 'この場所の文は入力に無い。'));
    // コードの吹き出しは、ファイルを読めなくても文だけは出す
    for (const c of (this.callouts || []).filter((x) => x.file === file)) {
      this.fallback.appendChild(this.calloutNode(c, { lineCount: Infinity, getLine: () => '' , noCompare: true }));
    }
    this.fallback.appendChild(h('div', { class: 'small dim pad' }, why || 'ファイルの全文と関数への移動は、agentfindings open <フォルダ> --root <コードのフォルダ> で開いたときに使える。'));
  }

  showEmpty() {
    clearEl(this.bar);
    this.bar.appendChild(h('span', { class: 'muted small' }, '図のノード・矢印を押すと、その場所のコードがここに出る。名前に乗せると説明、Ctrl+クリックで定義へ。'));
    this.bar.appendChild(h('span', { class: 'spacer' }));
  }

  back() {
    if (this.reader) this.reader.goBack();
  }

  forward() {
    if (this.reader) this.reader.goForward();
  }

  setTheme(theme) {
    if (this.reader) this.reader.setTheme(theme === 'light' ? 'light' : 'dark');
    if (this.explorer) this.explorer.setTheme(theme === 'light' ? 'light' : 'dark');
    if (this.search) this.search.setTheme(theme === 'light' ? 'light' : 'dark');
    if (this.calls) this.calls.setTheme(theme === 'light' ? 'light' : 'dark');
  }

  // 入力を読み直したら、ファイルと印も読み直す
  reset() {
    this.defsCache.clear();
    this.updateAnswerFiles();
    if (this.explorer) this.explorer.refresh();
    if (!this.reader || !this.reader.doc) return;
    const r = this.reader;
    r.docCache.clear();
    const at = r.getCursor();
    r.open(r.uri, { line: at.line, ch: at.ch, reload: true, history: false, flash: false, reason: 'reload' }).then(() => this.renderBar());
  }

  // 図のタブを描き直して欄が付け直されたあと
  mounted() {
    if (!this.reader) return;
    const vs = this.vs;
    requestAnimationFrame(() => {
      this.reader.layoutChanged();
      if (vs && this.reader.doc && vs.uri === this.reader.uri) this.reader.restoreViewState(vs);
    });
  }
}
