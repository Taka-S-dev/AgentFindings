// 固定したコード（VS Code の「横に開く」）。
//
// ピークの「横に固定」「別窓に固定」や右クリックで、その場所を、ほかで移っても変わらない欄に残す。
// 定義を見ながら、コードの欄では別の場所を読むためのもの。固定した欄の中でも、定義へ移る・ピーク・探すはできる。
// 欄はいくつでも作れ、タブとして並び、ドラッグで付け外しできる（別の窓にも出せる）。閉じたら消える（覚えない）。
// 中身を読む役（ファイル・定義・参照・説明）は、コードの欄（code.js）と同じものを使う。

import { h, uiIcon } from './dom.js';
import { CodeReader, MESSAGES_JA } from '../reader/src/index.js';
import { wordHighlightsFor, columnRulersFor, lineMarksFor } from './code.js';
import { codeFontSize } from './code.js';

const baseName = (uri) => String(uri || '').split('/').pop();

export class PinnedCode {
  // place: { uri, line, ch, name }
  constructor(app, id, place) {
    this.app = app;
    this.id = id;
    this.place = { uri: place.uri, line: place.line || 1, ch: place.ch || 0, name: place.name || '' };
    this.host = h('div', { class: 'code-host' });
    this.el = h('section', { class: 'code-pane pin-pane', 'aria-label': '固定したコード' }, h('div', { class: 'code-main' }, this.host));
    // 帯の右: コードの欄で開く
    this.tools = h('span', { class: 'pin-tools' },
      h('button', { class: 'btn small', title: 'いまの場所を、ふだんのコードの欄で開く', onclick: () => this.openInCode() }, 'コードの欄で開く'));
    this.reader = null;
  }

  // タブの文: 関数の名前とファイル（名前が無ければファイルだけ）
  get label() {
    const f = baseName(this.place.uri);
    return this.place.name ? `${this.place.name} — ${f}` : f;
  }

  get tip() {
    return `固定: ${this.place.uri}:${this.place.line}（ほかで移っても変わらない。× で閉じる）`;
  }

  // 見えるようになった: 初めてなら作って開く。もう作っていれば大きさを合わせ直す
  mounted() {
    if (!this.reader) {
      this.reader = this.makeReader();
      this.reader.open(this.place.uri, { line: this.place.line, ch: this.place.ch, reason: 'pin', align: 'top' });
      return;
    }
    const vs = this.vs;
    requestAnimationFrame(() => {
      if (!this.reader) return;
      this.reader.layoutChanged();
      if (vs && this.reader.doc && vs.uri === this.reader.uri) this.reader.restoreViewState(vs);
    });
  }

  makeReader() {
    const cv = this.app.codeView;
    const r = new CodeReader(this.host, {
      theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
      messages: MESSAGES_JA,
      navigateOnClick: 'mod',
      // 定義が複数あっても Ctrl+クリック・F12 は近いほうへ飛ぶ（ほかの数は知らせる。一覧は Alt+F12）
      multipleDefinitions: 'goto',
      ariaLabel: `固定したコード ${this.label}`,
      wordHighlights: wordHighlightsFor(this.app),
      columnRulers: columnRulersFor(this.app),
      lineMarks: lineMarksFor(this.app),
      keymap: localStorage.getItem('agentfindings.keymap') || 'vim',
      fontSize: codeFontSize(),
      peekActions: this.app.pinPeekActions(),
      providers: {
        document: (ctx) => cv.loadSource(ctx.uri),
        definition: (ctx) => cv.definitions(ctx),
        references: (ctx) => cv.references(ctx),
        hover: (ctx) => cv.hoverFor(ctx),
        symbols: (ctx) => cv.symbolsFor(ctx),
        decorations: (ctx) => cv.decorationsFor(ctx.doc),
        files: () => cv.allFiles(),
        workspaceSymbols: (ctx) => cv.workspaceSymbols(ctx),
      },
    });
    r.commands.register('agentfindings.search', () => this.app.openSearch());
    r.keymap.add('Mod+Shift+F', 'agentfindings.search');
    r.commands.register('agentfindings.find', () => this.app.finder.open());
    r.keymap.add('Mod+P', 'agentfindings.find', { priority: 5 });
    r.on('callHierarchy', (ev) => {
      const fn = [...ev.scopes].reverse().find((s) => s.kind === 'function');
      this.app.openCalls({ name: ev.word, file: ev.uri, line: fn && fn.name === ev.word ? fn.start : 0 });
    });
    r.on('contextMenu', (ev) => this.app.pinMenuItems(ev, r));
    // 固定した欄の中で移ったら、タブの文と、別の窓なら元の窓が覚える場所を変える（図の選択は動かさない）
    r.on('navigated', () => this.moved({ uri: r.uri, line: r.getCursor().line, ch: 0 }));
    r.on('scopeChange', (ev) => {
      const fn = [...ev.scopes].reverse().find((s) => s.kind === 'function');
      const name = fn ? fn.name : '';
      if (name !== this.place.name && r.uri === this.place.uri) {
        this.place.name = name;
        this.app.pinChanged(this);
      }
    });
    r.on('documentChange', (ev) => {
      if (this.app.codeView.explorer && !this.app.solo) this.app.codeView.explorer.reveal(ev.uri);
    });
    r.on('scroll', () => {
      this.vs = r.saveViewState();
    });
    r.on('error', (ev) => {
      if (!/ファイルが無い/.test(String(ev.error && ev.error.message))) console.error(ev.error);
    });
    return r;
  }

  moved(at) {
    if (at.uri === this.place.uri && at.line === this.place.line) return;
    const sameFile = at.uri === this.place.uri;
    this.place = { ...this.place, ...at, name: sameFile ? this.place.name : '' };
    this.app.pinChanged(this);
  }

  // 別の窓で移った場所を受け取る（戻したとき、その場所から続ける）
  moveTo(place) {
    this.place = { uri: place.uri, line: place.line || 1, ch: place.ch || 0, name: place.name || '' };
    this.vs = null;
    if (this.reader) this.reader.open(this.place.uri, { line: this.place.line, ch: this.place.ch, reason: 'pin', align: 'top', history: false });
  }

  openInCode() {
    const at = this.reader ? { uri: this.reader.uri, line: this.reader.getCursor().line } : this.place;
    this.app.openCodeAt(at.uri, at.line);
  }

  setTheme(theme) {
    if (this.reader) this.reader.setTheme(theme === 'light' ? 'light' : 'dark');
  }

  setKeymap(k) {
    if (this.reader) this.reader.setKeymap(k);
  }

  dispose() {
    if (this.reader) this.reader.dispose();
    this.reader = null;
  }
}

// タブの印（固定）
export function pinIcon() {
  return uiIcon('pin', 12);
}
