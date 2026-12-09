// 左の欄の「シンボル」: 関数・型・マクロなどを名前で探して、コードの欄で開く。
//   - 何も打っていないときは、コードの欄で開いているファイルの記号（アウトライン）
//   - 打つと、コードのフォルダ全体から探す（索引: tags か GTAGS。サーバーの /symbols）
//   - 「探す場所」でフォルダを選ぶと、その下の定義だけから探す（全文検索と同じ選び方）
//   - 図にある関数には「図」の印。押すと図で選ぶ
// コードのフォルダが無いとき（1 枚の HTML）は、図にある関数だけから探す。

import { h, clearEl } from './dom.js';
import { symbolIcon, FolderScope, MESSAGES_JA } from '../reader/src/index.js';

export const SYM_KIND_JA = { function: '関数', func: '関数', struct: '構造体', union: '共用体', typedef: '型', type: '型', enum: '列挙', enumerator: '列挙子', macro: 'マクロ', define: 'マクロ', variable: '変数', var: '変数', member: 'メンバー', prototype: '宣言', class: 'クラス', method: 'メソッド' };
// 絞り込みのまとまり（サーバーの symbolGroup と同じ分け方）
const SYM_GROUPS = [['', 'すべて'], ['func', '関数'], ['type', '型'], ['macro', 'マクロ'], ['var', '変数'], ['other', 'その他']];
function symGroup(kind) {
  const k = String(kind || '');
  if (k === 'function' || k === 'func' || k === '関数' || k === 'method') return 'func';
  if (['struct', 'union', 'typedef', 'enum', 'type', 'class', '構造体', '型'].includes(k)) return 'type';
  if (k === 'macro' || k === 'define' || k === 'マクロ') return 'macro';
  if (k === 'variable' || k === 'extern' || k === 'var' || k === '変数') return 'var';
  return 'other';
}
const SYM_KIND_MARK = { 関数: 'ƒ', 構造体: 'S', 共用体: 'U', 型: 'T', 列挙: 'E', 列挙子: 'e', マクロ: 'M', 変数: 'V', メンバー: 'm', 宣言: 'p', クラス: 'C', メソッド: 'ƒ' };

export class SymbolPane {
  constructor(app, el) {
    this.app = app;
    this.el = el;
    this.seq = 0;
    this.items = [];
    this.index = -1;
    this.input = h('input', { type: 'search', class: 'sym-input', placeholder: '関数・型・マクロを名前で探す', 'aria-label': '関数・型・マクロを名前で探す' });
    this.info = h('div', { class: 'sym-info small dim' });
    // 種類で絞る（1 つ選ぶ。選んだものは覚える）
    this.group = localStorage.getItem('agentfindings.symGroup') || '';
    this.chips = h('div', { class: 'sym-chips', role: 'radiogroup', 'aria-label': '種類で絞る' },
      ...SYM_GROUPS.map(([g, label]) => h('button', { class: 'sym-chip', role: 'radio', 'data-group': g, 'aria-checked': g === this.group ? 'true' : 'false', onclick: () => this.setGroup(g) }, label)));
    this.list = h('div', { class: 'sym-list', role: 'listbox', 'aria-label': 'シンボル' });
    // 探す場所（コードのフォルダがあるときだけ）
    this.scope = new FolderScope({ dirs: () => app.codeView.dirs(), messages: MESSAGES_JA, theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark', onClose: () => this.input.focus() });
    this.scope.root.classList.add('sym-scope');
    this.scope.on('change', () => this.refresh());
    el.append(h('div', { class: 'sym-head' }, this.input), this.scope.root, this.chips, this.info, this.list);
    let t = 0;
    this.input.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => this.refresh(), 180);
    });
    this.input.addEventListener('keydown', (ev) => this.key(ev));
    this.list.addEventListener('keydown', (ev) => this.key(ev));
  }

  setGroup(g) {
    this.group = g;
    try {
      localStorage.setItem('agentfindings.symGroup', g);
    } catch {
      /* 覚えられなくても絞る */
    }
    for (const c of this.chips.children) c.setAttribute('aria-checked', c.dataset.group === g ? 'true' : 'false');
    this.refresh();
  }

  setTheme(theme) {
    this.scope.setTheme(theme);
  }

  focus() {
    this.input.focus();
    this.input.select();
  }

  // 開いているファイルが変わったら（打っていなければ）アウトラインを出し直す
  fileChanged() {
    if (!this.input.value.trim()) this.refresh();
  }

  async refresh() {
    const q = this.input.value.trim();
    const my = ++this.seq;
    const live = !!(this.app.codeView && this.app.codeView.live);
    this.scope.root.hidden = !live;
    const paths = live ? this.scope.paths : [];
    const where = paths.length ? `選んだフォルダ（${paths.join('、')}）` : 'すべてのファイル';
    let rows = [];
    let note = '';
    if (!q) {
      const r = this.app.codeView && this.app.codeView.reader;
      const doc = r && r.doc;
      if (doc) {
        rows = this.app.codeView.symbolsFor({ doc }).map((s) => ({ name: s.name, kind: s.kind, file: doc.uri, line: s.line, detail: s.detail }));
        if (this.group) rows = rows.filter((s) => symGroup(s.kind) === this.group);
        note = rows.length ? `${doc.uri.split('/').pop()} の記号 ${rows.length}（名前を打つと、${where}から探す）` : `${doc.uri.split('/').pop()} の記号は索引に無い（名前を打つと、${where}から探す）`;
      } else note = `名前を打つと、${where}から探す。コードの欄でファイルを開くと、そのファイルの記号が出る`;
    } else if (live) {
      try {
        rows = (await this.app.codeView.workspaceSymbols({ query: q, kinds: this.group ? [this.group] : [], paths })).map((s) => ({ name: s.name, kind: s.kind, file: s.uri, line: s.line, detail: s.static ? 'static' : '' }));
      } catch (e) {
        note = `探せなかった: ${e && e.message ? e.message : e}`;
      }
      if (my !== this.seq) return;
      if (!note) note = (paths.length ? `${where}から ` : '') + (rows.length ? `${rows.length} 件${rows.length >= 100 ? '（上から 100 件まで）' : ''}` : '見つからない（索引にある名前から探している）');
    } else {
      // コードのフォルダが無い: 図にある関数から
      const lq = q.toLowerCase();
      rows = (this.app.model ? this.app.model.nodes : []).filter((n) => n.name && n.name.toLowerCase().includes(lq) && (!this.group || symGroup(n.kind) === this.group)).slice(0, 100).map((n) => ({ name: n.name, kind: n.kind, file: n.file, line: n.line }));
      note = `図にある関数から ${rows.length} 件（コードのフォルダを --root で渡すと、すべてのファイルから探せる）`;
    }
    if (my !== this.seq) return;
    this.info.textContent = note;
    this.render(rows, q);
  }

  render(rows, q) {
    clearEl(this.list);
    this.items = [];
    this.index = -1;
    const nodes = this.app.model ? this.app.model.nodes : [];
    const lq = q.toLowerCase();
    rows.forEach((s, i) => {
      const kind = SYM_KIND_JA[s.kind] || s.kind || '';
      const node = nodes.find((n) => !n.ambiguous && n.name === s.name && (!s.file || !n.file || n.file === s.file));
      const at = lq ? s.name.toLowerCase().indexOf(lq) : -1;
      const name = at >= 0 ? [s.name.slice(0, at), h('mark', null, s.name.slice(at, at + lq.length)), s.name.slice(at + lq.length)] : [s.name];
      const row = h('div', { class: 'sym-row', role: 'option', tabindex: '-1', 'aria-selected': 'false', title: `${kind} ${s.name}\n${s.file || ''}${s.line ? `:${s.line}` : ''}${s.detail ? `（${s.detail}）` : ''}`, onclick: () => this.open(i) },
        // 関数は、呼び出し階層と同じ SVG の印（ƒ の文字は字体によって 6 のように見える）
        kind === '関数' || kind === 'メソッド' ? h('span', { class: 'sym-kind k-fn', title: kind }, symbolIcon('call')) : h('span', { class: `sym-kind k-${(SYM_KIND_MARK[kind] || '?').toLowerCase()}`, title: kind }, SYM_KIND_MARK[kind] || '·'),
        h('span', { class: 'sym-name' }, ...name),
        node ? h('button', { class: 'sym-graph', title: '図にある関数。押すと図で選ぶ', onclick: (ev) => { ev.stopPropagation(); this.app.gotoNode(node.id); } }, '図') : null,
        h('span', { class: 'sym-loc' }, s.file ? `${s.file.split('/').pop()}${s.line ? `:${s.line}` : ''}` : ''));
      this.items.push({ row, s });
      this.list.appendChild(row);
    });
  }

  select(i) {
    if (!this.items.length) return;
    this.index = Math.max(0, Math.min(this.items.length - 1, i));
    this.items.forEach((x, k) => x.row.setAttribute('aria-selected', k === this.index ? 'true' : 'false'));
    this.items[this.index].row.scrollIntoView({ block: 'nearest' });
  }

  open(i) {
    const it = this.items[i];
    if (!it || !it.s.file) return;
    this.select(i);
    this.app.openCodeFor({ type: 'loc', file: it.s.file, line: it.s.line || 1 });
  }

  key(ev) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      this.select(this.index + 1);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (this.index <= 0) this.input.focus();
      else this.select(this.index - 1);
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      this.open(this.index >= 0 ? this.index : 0);
    } else if (ev.key === 'Escape' && this.input.value) {
      ev.preventDefault();
      this.input.value = '';
      this.refresh();
    }
  }
}
