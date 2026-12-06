// 上の検索欄: ファイル・シンボル・図の関数・主張を 1 つの欄で探す（VS Code の Ctrl+P、nvim の Telescope と同じ入口）。
//
// 打った文字で、図の関数・ファイル・シンボル（手元の索引）・主張をまとめて探し、種類ごとに見出しを付けて並べる。
// 先頭の 1 文字で絞れる: # シンボルだけ、: いま開いているファイルの行へ（:120）。file.c:120 と貼るとその行で開く。
// ファイルとシンボルは serve で開いたときだけ（1 枚の HTML では図の関数と主張だけ）。
// 選ぶと、ファイル・シンボルはコードの欄で、図の関数は図で、主張は詳細で開く。
// 選んでいる候補のコードは、一覧の右に出す（nvim の Telescope と同じ。広い窓のときだけ）。プレビューはコードの欄と
// 同じ表示部品を 1 つ使い回す（色付け・関数の頭を残す表示も同じ。読むだけで、フォーカスは検索欄のまま）。

import { h, clearEl, toast } from './dom.js';
import { fuzzyFilter, fuzzyMatch, parseFileLine, CodeReader, MESSAGES_JA } from '../reader/src/index.js';
import { wordHighlightsFor } from './code.js';
import { codeFontSize } from './code.js';
import { locText, clip } from '../core/util.js';
import { SYM_KIND_JA } from './symbols.js';

const FIND_LIMIT = { node: 6, file: 8, symbol: 8, claim: 4 };

export class Finder {
  constructor(app, input, list) {
    this.app = app;
    this.input = input;
    // 候補の一覧と、右のプレビュー
    this.box = list;
    this.list = h('div', { class: 'find-items' });
    this.previewEl = h('div', { class: 'find-preview', hidden: true });
    this.previewHead = h('div', { class: 'find-preview-head' });
    this.previewHost = h('div', { class: 'find-preview-code' });
    this.previewEl.append(this.previewHead, this.previewHost);
    list.append(this.list, this.previewEl);
    this.preview = null;
    this.previewTimer = 0;
    this.items = [];
    this.idx = 0;
    this.files = null; // ファイルの一覧（初めて探すときに読む。コードのフォルダが変わったら捨てる）
    this.seq = 0;
    this.symTimer = 0;
    input.addEventListener('input', () => this.run());
    input.addEventListener('focus', () => this.run());
    input.addEventListener('keydown', (ev) => this.key(ev));
  }

  get live() {
    return !!(this.app.config && this.app.config.live);
  }

  placeholder() {
    return this.live ? 'ファイル・関数を探す（Ctrl+P）' : '図の関数・主張を探す（/）';
  }

  // 検索欄へ（Ctrl+P・/）。prefix を入れて開くこともできる（# でシンボルだけ）
  open(prefix = '') {
    if (prefix && !this.input.value.startsWith(prefix)) this.input.value = prefix;
    this.input.focus();
    if (!prefix) this.input.select();
    this.run();
  }

  close() {
    this.box.hidden = true;
    clearTimeout(this.symTimer);
    clearTimeout(this.previewTimer);
  }

  rootChanged() {
    this.files = null;
  }

  async fileList() {
    if (!this.live) return [];
    if (!this.files) {
      try {
        this.files = await this.app.codeView.allFiles();
      } catch {
        this.files = [];
      }
    }
    return this.files;
  }

  // 打った文字から、出すものを作る。シンボルは少し待ってからサーバーに聞く（打っている間は聞かない）
  async run() {
    const raw = this.input.value;
    const seq = ++this.seq;
    clearTimeout(this.symTimer);
    const q = raw.trim();
    if (!q) {
      this.render([], { hint: true });
      return;
    }
    const app = this.app;
    const m = app.model;
    // :120 → いま開いているファイルの行へ
    const lineOnly = /^:(\d+)$/.exec(q);
    if (lineOnly) {
      const r = app.codeView.reader;
      const uri = r && r.doc ? r.uri : '';
      this.render(uri ? [{ group: '行へ', label: `${uri.split('/').pop()} の ${lineOnly[1]} 行`, sub: uri, loc: { uri, line: Number(lineOnly[1]) }, act: () => app.openCodeAt(uri, Number(lineOnly[1])) }] : [], { empty: 'コードの欄でファイルを開いていない' });
      return;
    }
    const symOnly = q.startsWith('#');
    const word = symOnly ? q.slice(1).trim() : q;
    const groups = [];
    if (!symOnly && m) {
      // 図の関数
      const nodes = fuzzyFilter(word, m.nodes, (n) => n.name, FIND_LIMIT.node);
      for (const x of nodes) {
        const n = x.item;
        groups.push({ group: '図', label: n.name, marks: x.positions, sub: n.ambiguous ? `定義が不明（候補 ${n.candidates.length}）` : locText(n.file, n.line), loc: n.ambiguous || !n.file ? null : { uri: n.file, line: n.line || 1 }, act: () => app.gotoNode(n.id) });
      }
      // ファイル（file.c:120 と貼ればその行で）
      if (this.live) {
        const fl = parseFileLine(word);
        const files = await this.fileList();
        if (seq !== this.seq) return;
        // 「/」を含まなければファイル名だけで当てる（パスのあちこちの文字を拾わない）
        const byName = !fl.path.includes('/');
        for (const x of fuzzyFilter(fl.path, files, (f) => (byName ? f.split('/').pop() : f), FIND_LIMIT.file)) {
          const f = x.item;
          const name = f.split('/').pop();
          groups.push({ group: 'ファイル', label: fl.line ? `${name}:${fl.line}` : name, marks: byName && !fl.line ? x.positions : null, sub: f, loc: { uri: f, line: fl.line || 1 }, act: () => app.openCodeAt(f, fl.line || 1) });
        }
      }
      // 主張
      if (m.investigation) {
        const claims = fuzzyFilter(word, m.investigation.claims, (c) => `${c.id} ${c.text}`, FIND_LIMIT.claim);
        for (const x of claims) {
          const ev = (x.item.evidence || []).find((e) => e.file && e.line);
          groups.push({ group: '主張', label: `${x.item.id}: ${clip(x.item.text, 60)}`, sub: '調査の記録の主張', loc: ev ? { uri: ev.file, line: ev.line } : null, act: () => app.select({ type: 'claim', id: x.item.id }) });
        }
      }
    }
    this.render(groups, { pending: this.live && word.length >= 2 });
    // シンボル（手元の索引から。打ち終わるのを少し待つ）
    if (this.live && word.length >= (symOnly ? 1 : 2)) {
      this.symTimer = setTimeout(async () => {
        let syms = [];
        try {
          syms = await app.codeView.workspaceSymbols({ query: word });
        } catch {
          syms = [];
        }
        if (seq !== this.seq) return;
        const limit = symOnly ? 40 : FIND_LIMIT.symbol;
        const rows = syms.filter((s) => fuzzyMatch(word, s.name)).slice(0, limit).map((s) => ({
          group: 'シンボル', label: s.name, kind: SYM_KIND_JA[s.kind] || s.kind || '', sub: locText(s.uri, s.line), loc: { uri: s.uri, line: s.line || 1 }, act: () => app.openCodeAt(s.uri, s.line),
        }));
        // 図の後・ファイルの後に入れる（主張より前）
        const at = groups.findIndex((g) => g.group === '主張');
        const all = at < 0 ? [...groups, ...rows] : [...groups.slice(0, at), ...rows, ...groups.slice(at)];
        this.render(all, {});
      }, 140);
    }
  }

  render(items, opts) {
    const keep = this.items[this.idx];
    this.items = items;
    // 選んでいたものが残っていれば、選んだまま
    const again = keep ? items.findIndex((x) => x.group === keep.group && x.label === keep.label) : -1;
    this.idx = again >= 0 ? again : 0;
    const list = this.list;
    clearEl(list);
    if (opts.hint) {
      list.appendChild(h('div', { class: 'find-hint' },
        h('div', null, this.live ? '名前を打つと、図の関数・ファイル・シンボル・主張をまとめて探す' : '名前を打つと、図の関数と主張を探す'),
        this.live ? h('div', null, h('kbd', null, '#'), ' シンボルだけ　', h('kbd', null, ':120'), ' 開いているファイルの行へ　', h('kbd', null, 'file.c:120'), ' その行で開く') : null,
        h('div', null, h('kbd', null, '↑↓'), ' 選ぶ　', h('kbd', null, 'Enter'), ' 開く　', h('kbd', null, 'Esc'), ' 閉じる')));
      this.box.hidden = false;
      this.showPreview();
      return;
    }
    let last = '';
    items.forEach((x, i) => {
      if (x.group !== last) {
        last = x.group;
        list.appendChild(h('div', { class: 'find-head' }, x.group));
      }
      list.appendChild(h('button', { class: i === this.idx ? 'active' : '', 'data-i': String(i), onmousedown: (ev) => ev.preventDefault(), onclick: () => this.pick(i) },
        h('span', { class: 'find-label' }, ...findMarked(x.label, x.marks)), x.kind ? h('span', { class: 'find-kind' }, x.kind) : null, h('span', { class: 'sub' }, x.sub)));
    });
    if (!items.length) list.appendChild(h('div', { class: 'find-hint' }, opts.pending ? '探している…' : opts.empty || '見つからない'));
    else if (opts.pending) list.appendChild(h('div', { class: 'find-more' }, 'シンボルを探している…'));
    this.box.hidden = false;
    this.showPreview();
  }

  // 選んでいる候補のコードを右に出す。場所の無い候補・狭い窓・1 枚の HTML（ファイルを読めない）では出さない
  showPreview() {
    clearTimeout(this.previewTimer);
    const x = this.items[this.idx];
    const loc = x && !this.box.hidden ? x.loc : null;
    if (!loc || !loc.uri || !this.live || window.innerWidth < 1100) {
      this.previewEl.hidden = true;
      this.box.classList.remove('has-preview');
      return;
    }
    // 矢印キーを押し続けている間は読まない（止まった所だけ）
    this.previewTimer = setTimeout(() => {
      this.box.classList.add('has-preview');
      this.previewEl.hidden = false;
      this.previewHead.textContent = locText(loc.uri, loc.line);
      const r = this.ensurePreview();
      const line = loc.line || 1;
      r.open(loc.uri, { line, ch: 0, history: false, reason: 'preview', flash: false }).then((ok) => {
        if (ok === false || this.box.hidden) return;
        r.setDecorations('find', [{ line, className: 'cr-peek-hit cr-peek-current' }]);
        requestAnimationFrame(() => {
          r.layoutChanged();
          r.reveal(line, { align: 'center' });
        });
      });
    }, 60);
  }

  // プレビューの表示部品（初めて使うときに作り、使い回す）。読むだけ: ホバー・メニュー・キーは切る
  ensurePreview() {
    if (this.preview) return this.preview;
    const cv = this.app.codeView;
    this.preview = new CodeReader(this.previewHost, {
      theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
      messages: MESSAGES_JA,
      wordHighlights: wordHighlightsFor(this.app),
      keymap: false,
      hover: { enabled: false },
      contextMenu: false,
      breadcrumbs: false,
      navigateOnClick: false,
      stickyMax: 2,
      fontSize: codeFontSize(),
      ariaLabel: '選んでいる候補のプレビュー',
      providers: {
        document: (ctx) => cv.loadSource(ctx.uri),
        decorations: (ctx) => cv.decorationsFor(ctx.doc),
      },
    });
    return this.preview;
  }

  pick(i) {
    const x = this.items[i];
    if (!x) return;
    this.close();
    this.input.blur();
    try {
      x.act();
    } catch (e) {
      toast(`開けなかった: ${e.message || e}`);
    }
  }

  move(d) {
    if (!this.items.length) return;
    this.idx = (this.idx + d + this.items.length) % this.items.length;
    for (const b of this.list.querySelectorAll('button')) b.classList.toggle('active', Number(b.dataset.i) === this.idx);
    const cur = this.list.querySelector(`button[data-i="${this.idx}"]`);
    if (cur) cur.scrollIntoView({ block: 'nearest' });
    this.showPreview();
  }

  key(ev) {
    const k = ev.key;
    const ctrl = ev.ctrlKey && !ev.altKey && !ev.metaKey;
    if (k === 'ArrowDown' || (ctrl && (k === 'n' || k === 'N'))) {
      ev.preventDefault();
      this.move(1);
    } else if (k === 'ArrowUp' || (ctrl && (k === 'p' || k === 'P') && this.input.value)) {
      ev.preventDefault();
      this.move(-1);
    } else if (k === 'Enter') {
      ev.preventDefault();
      this.pick(this.idx);
    } else if (k === 'Escape') {
      ev.preventDefault();
      this.close();
      this.input.blur();
    }
  }
}

// 当たった文字を太くする
function findMarked(text, positions) {
  if (!positions || !positions.length) return [text];
  const set = new Set(positions);
  const out = [];
  let run = '';
  let on = false;
  for (let i = 0; i < text.length; i++) {
    const hit = set.has(i);
    if (hit !== on && run) {
      out.push(on ? h('b', null, run) : run);
      run = '';
    }
    on = hit;
    run += text[i];
  }
  if (run) out.push(on ? h('b', null, run) : run);
  return out;
}
