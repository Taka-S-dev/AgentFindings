// CodeReader: a read-only code viewer built for reading and navigating code.
//
//   const reader = new CodeReader(element, { providers: { document, hover, definition, references, symbols } });
//   reader.open('src/main.c', { line: 120 });
//   reader.on('click', (ev) => { ... });
//   reader.setDecorations('my-plugin', [{ line: 12, className: 'hit', after: { text: 'note' } }]);
//
// The reader never edits text. It knows nothing about where code comes from: every source
// of data is a provider the host registers.

import { Emitter, Disposable } from './events.js';
import { TextDocument, cmpPos, minPos, maxPos, samePos, isWordChar, nearestLocation } from './text.js';
import { tokenClass } from './monarch.js';
import { registerLanguage, getLanguage, detectLanguage, tokenizerFor, forgetTokenizer, languageIds } from './registry.js';
import { analyzeSteps, emptyStructure, scopesAt } from './structure.js';
import { Layout } from './layout.js';
import { Keymap, Commands, eventStroke } from './keymap.js';
import { el, clear, caretFromPoint } from './dom.js';
import { keyIcon } from './icons.js';
import { installStyles } from './styles.js';
import { MESSAGES_EN, format } from './i18n.js';
import { HoverController } from './hover.js';
import { FindWidget } from './find.js';
import { QuickPick } from './quick.js';
import { ContextMenu } from './menu.js';
import { PeekWidget } from './peek.js';
import { ScrollBar } from './scrollbar.js';
import { FlashJump } from './flash.js';
import { DEFAULT_KEYS, VIM_KEYS, KEY_GROUPS, registerDefaultCommands } from './commands.js';
import { WordHighlights, ColumnRulers, LineMarks, HIGHLIGHT_COLORS } from './highlights.js';

// Marks beside the keys in the hint after Space
const KEY_GROUP_ICONS = { 'Space f': 'file', 'Space s': 'search', 'Space h': 'mark', 'Space j': 'code', 'Space y': 'copy' };
const COMMAND_ICONS = {
  quickOpen: 'file', recentFiles: 'back', openFromClipboard: 'copy', showCallers: 'code', grep: 'search', grepWord: 'search', searchLines: 'list', goToSymbol: 'code', workspaceSymbols: 'code',
  jumpList: 'back', manageLineMarks: 'list', manageHighlights: 'list', commandList: 'list', resumePicker: 'back',
  toggleWordHighlight: 'mark', nextHighlight: 'jump', prevHighlight: 'jump', clearWordHighlights: 'mark',
  toggleLineMark: 'mark', nextLineMark: 'jump', prevLineMark: 'jump', clearLineMarks: 'mark',
  goToDefinition: 'code', peekDefinition: 'code', findReferences: 'search', showCallHierarchy: 'code', copyPathLine: 'copy',
};

const DEFAULTS = {
  theme: 'dark',
  tabSize: 4,
  lineNumbers: true,
  folding: true,
  indentGuides: true,
  bracketColors: true,
  bracketMatching: true,
  occurrences: true,
  stickyScroll: true,
  stickyMax: 5,
  breadcrumbs: true,
  scrollbar: true,
  contextMenu: true,
  keymap: 'default', // 'default' | 'vim' | false
  navigateOnClick: 'mod', // 'mod' (Ctrl/Cmd+click) | 'click' | false
  // Go to Definition (and the click) when a name has several definitions: 'peek' lists them,
  // 'goto' jumps to the nearest one (same file, then the closest folder) and says how many others
  multipleDefinitions: 'peek',
  hover: { enabled: true, delay: 300, switchDelay: 90, hidingDelay: 300, sticky: true, loadingDelay: 250 },
  overscan: 12,
  maxPreviewLines: 14,
  messages: MESSAGES_EN,
  historyLimit: 200,
  // Buttons the host adds to the peek panel: [{ label, title, key, run(place) }]. place is the
  // selected place { uri, line, ch, name, kind } (for example, to keep it open elsewhere)
  peekActions: [],
  // Size of the code text in px; 0 keeps the stylesheet's (--cr-font-size). See setFontSize()
  fontSize: 0,
  // Pinned word highlights (a WordHighlights). Readers given the same one share the colored words;
  // a peek panel uses its reader's. Without one, the reader keeps its own
  wordHighlights: null,
  // Vertical lines kept at chosen indent levels (a ColumnRulers), shared like wordHighlights
  columnRulers: null,
  // Lines marked quickly (a LineMarks), across files, shared like wordHighlights
  lineMarks: null,
  // Files opened before, newest first (the reader adds each file it shows; read it back from
  // reader.recentFiles to keep it, as on 'documentChange')
  recentFiles: [],
};

let readerSeq = 0;

export class CodeReader {
  constructor(host, options = {}) {
    if (!host) throw new Error('CodeReader needs a host element');
    this.id = ++readerSeq;
    this.host = host;
    this.parent = options.parent || null;
    this.options = { ...DEFAULTS, ...options, hover: { ...DEFAULTS.hover, ...(options.hover || {}) } };
    this.msg = { ...MESSAGES_EN, ...(this.options.messages || {}) };
    this.recentFiles = [...(this.options.recentFiles || [])];
    this.events = new Emitter((e) => this._error(e));
    this.commands = new Commands();
    this.keymap = new Keymap();
    this.keymap.onReset = () => this._hideKeyHint();
    this.providers = this.parent ? this.parent.providers : new Map();
    this.docCache = this.parent ? this.parent.docCache : new Map();
    this.disposables = [];
    this.decoOwners = new Map();
    this.zones = new Map();
    this.zoneSeq = 0;
    this.collapsed = new Map();
    this.layout = new Layout();
    this.structure = emptyStructure();
    this.doc = null;
    this.tok = null;
    this.sel = { anchor: { line: 1, ch: 0 }, head: { line: 1, ch: 0 } };
    this.goalCol = null;
    this.searchHits = { matches: [], current: -1 };
    this.occurrences = [];
    this.pinMatches = [];
    this.pinByLine = null;
    this.markedLines = new Set();
    this.bracketMatch = null;
    this.linkRange = null;
    this.activeGuide = null;
    this.renderVersion = 1;
    this.rows = new Map();
    this.maxWidth = 0;
    this.back = [];
    this.fwd = [];
    this.viewStates = new Map();
    this.lineHeight = 20;
    this.charWidth = 7.5;
    this.focused = false;
    this.disposed = false;

    installStyles(host.getRootNode && host.getRootNode() instanceof ShadowRoot ? host.getRootNode() : document);
    this._buildDom();
    if (this.options.fontSize) {
      this.root.style.setProperty('--cr-font-size', `${this.options.fontSize}px`);
      this.root.style.setProperty('--cr-line-height', `${Math.round(this.options.fontSize * 1.54)}px`);
    }
    this._measure();
    this.hover = new HoverController(this);
    this.find = new FindWidget(this);
    this.quick = new QuickPick(this);
    this.menu = new ContextMenu(this);
    this.flash = new FlashJump(this);
    this.peekWidget = null;
    this.scrollbar = this.options.scrollbar ? new ScrollBar(this) : null;
    registerDefaultCommands(this);
    if (this.options.keymap) this.keymap.addAll(DEFAULT_KEYS);
    if (this.options.keymap === 'vim') this._vimKeys = this.keymap.addAll(VIM_KEYS);
    if (options.providers && !this.parent) for (const [kind, fn] of Object.entries(options.providers)) if (fn) this.registerProvider(kind, fn);
    if (options.keys) this.keymap.addAll(options.keys);
    if (options.plugins) for (const p of options.plugins) this.use(p);
    this._resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.layoutChanged()) : null;
    if (this._resizeObs) this._resizeObs.observe(this.root);
    this.wordHighlights = this.options.wordHighlights || (this.parent && this.parent.wordHighlights) || new WordHighlights();
    this.disposables.push(this.wordHighlights.on('change', () => this._updatePins()));
    this.columnRulers = this.options.columnRulers || (this.parent && this.parent.columnRulers) || new ColumnRulers();
    this.disposables.push(this.columnRulers.on('change', () => this._bump()));
    this.lineMarks = this.options.lineMarks || (this.parent && this.parent.lineMarks) || new LineMarks();
    this.disposables.push(this.lineMarks.on('change', () => this._updateLineMarks()));
    if (options.text != null) this.setDocument(options.text, { uri: options.uri, language: options.language });
    else this._renderEmpty();
  }

  // ---------------------------------------------------------------- public API

  get document() {
    return this.doc;
  }

  get uri() {
    return this.doc ? this.doc.uri : '';
  }

  t(key, ...args) {
    return format(this.msg[key] ?? key, ...args);
  }

  on(type, fn, opts) {
    return this.events.on(type, fn, opts);
  }

  once(type, fn, opts) {
    return this.events.once(type, fn, opts);
  }

  emit(type, detail) {
    return this.events.emit(type, { reader: this, ...detail });
  }

  // A plugin is a function (reader, options) that may return a disposable or a function.
  use(plugin, opts) {
    const r = plugin(this, opts);
    const d = r && typeof r.dispose === 'function' ? r : typeof r === 'function' ? new Disposable(r) : new Disposable(null);
    this.disposables.push(d);
    return d;
  }

  registerProvider(kind, fn, opts = {}) {
    const list = this.providers.get(kind) || [];
    const entry = { fn, priority: opts.priority || 0, name: opts.name || '' };
    list.push(entry);
    list.sort((a, b) => b.priority - a.priority);
    this.providers.set(kind, list);
    if (kind === 'decorations' && this.doc) this._runDecorationProviders();
    return new Disposable(() => {
      const l = this.providers.get(kind);
      if (l) l.splice(l.indexOf(entry), 1);
    });
  }

  hasProvider(kind) {
    return !!(this.providers.get(kind) || []).length;
  }

  // Ask every provider of a kind; results are flattened. Errors are reported, not thrown.
  async ask(kind, ctx) {
    const list = this.providers.get(kind) || [];
    const out = [];
    await Promise.all(list.map(async (p) => {
      try {
        const r = await p.fn(ctx);
        if (r == null) return;
        if (Array.isArray(r)) out.push(...r.filter((x) => x != null));
        else out.push(r);
      } catch (e) {
        if (!(ctx && ctx.signal && ctx.signal.aborted)) this._error(e);
      }
    }));
    return out;
  }

  // A command's name for lists and hints ('' for one with no name, such as the cursor moves)
  commandLabel(id) {
    const own = this.msg[`cmd_${id}`];
    if (own != null) return own;
    return this.commands.has(id) && typeof this.msg[id] === 'string' ? this.msg[id] : '';
  }

  // Inside a chord of keys (after Space in Vim keys), a panel lists the keys that can follow, as
  // which-key does in Neovim; it waits longer for the next key while it is shown
  // Commands first, then groups; letters (a before A) before signs, Space last, as which-key orders them
  _showKeyHint(now) {
    clearTimeout(this._keyHintTimer);
    const open = now || !!this._keyHintEl;
    this._hideKeyHint(true);
    const seq = [...this.keymap.pending];
    const show = () => {
      if (this.keymap.pending.join(',') !== seq.join(',')) return;
      const next = this.keymap.continuations(seq, this._keyContext());
      if (!next.length) return;
      const head = this.keymap.label(seq);
      const rank = (k) => (/^[a-z]$/i.test(k) ? [0, k.toLowerCase(), k === k.toUpperCase() ? 1 : 0] : k.length === 1 ? [1, k, 0] : [2, k, 0]);
      const order = (a, b) => {
        const x = rank(a);
        const y = rank(b);
        return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || x[2] - y[2];
      };
      const rows = next.map((c) => {
        const group = !c.binding;
        const id = group ? `${head} ${c.label}` : c.binding.command;
        return {
          key: c.label === 'Space' ? '␣' : c.label,
          raw: c.label,
          group,
          icon: group ? KEY_GROUP_ICONS[id] : COMMAND_ICONS[id],
          // without the menu's trailing … (the hint names what the key does, not a menu entry)
          text: group ? `+${this.t(KEY_GROUPS[id] || '') || '…'}` : (this.commandLabel(id) || id).replace(/…$/, ''),
        };
      }).sort((a, b) => a.group - b.group || order(a.raw, b.raw));
      const box = el('div', { class: 'cr-widget cr-keyhint', role: 'status' },
        el('div', { class: 'cr-keyhint-head' }, head),
        el('div', { class: 'cr-keyhint-list' }, rows.map((x) => el('div', { class: `cr-keyhint-row${x.group ? ' cr-keyhint-group' : ''}` },
          el('kbd', null, x.key), el('span', { class: 'cr-keyhint-arrow' }, '→'), keyIcon(x.icon), el('span', { class: 'cr-keyhint-text' }, x.text)))),
        el('div', { class: 'cr-keyhint-foot' }, el('kbd', null, 'Esc'), ` ${this.t('keyHintClose')}`, seq.length > 1 ? el('kbd', null, '⌫') : null, seq.length > 1 ? ` ${this.t('keyHintBack')}` : null));
      // On the page's layer (as the menu), held to the code area's bottom right corner, so a short
      // pane does not cut it: it grows upward over what is above
      const m = this.main.getBoundingClientRect();
      box.style.position = 'fixed';
      // Two sizes above the code text, so it reads at a glance over the code
      const size = parseFloat(getComputedStyle(this.root).getPropertyValue('--cr-font-size')) || 13;
      box.style.fontSize = `${Math.max(15, Math.round(size) + 2)}px`;
      box.style.right = `${Math.max(4, window.innerWidth - m.right + 12)}px`;
      box.style.bottom = `${Math.max(4, window.innerHeight - m.bottom + 10)}px`;
      box.style.maxHeight = `${Math.max(160, m.bottom - 20)}px`;
      this.menu._layer().appendChild(box);
      this._keyHintEl = box;
      this.keymap.hold(15000);
    };
    // Once the panel is up, the next level shows at once
    if (open) show();
    else this._keyHintTimer = setTimeout(show, 300);
  }

  // Backspace inside a chord goes back one key, as in which-key
  _keyHintBack() {
    const seq = this.keymap.pending.slice(0, -1);
    if (!seq.length) {
      this.keymap.reset();
      return;
    }
    this.keymap.pending = seq;
    this.keymap.hold(15000);
    this._showKeyHint(true);
  }

  _hideKeyHint(keepTimer) {
    if (!keepTimer) clearTimeout(this._keyHintTimer);
    if (this._keyHintEl) this._keyHintEl.remove();
    this._keyHintEl = null;
  }

  runCommand(id, args) {
    const ev = this.emit('command', { id, args });
    if (ev.defaultPrevented) return undefined;
    return this.commands.run(id, args, this._keyContext());
  }

  // Show a document. `text` may be a string or a TextDocument.
  setDocument(text, opts = {}) {
    this._saveViewState();
    this.closePeek({ refocus: false });
    this._pendingFolds = null;
    const doc = text instanceof TextDocument ? text : new TextDocument(text, { uri: opts.uri || '', language: opts.language || detectLanguage(opts.uri), meta: opts.meta });
    if (opts.language && opts.language !== doc.language) {
      doc.language = opts.language;
      forgetTokenizer(doc);
    }
    this.doc = doc;
    this.tok = tokenizerFor(doc);
    // Decorations from providers, or set for another document, do not carry over
    for (const [owner, list] of [...this.decoOwners]) {
      if (owner.startsWith('provider:') || (list.uri && list.uri !== doc.uri)) this.decoOwners.delete(owner);
    }
    this._indexDecorations();
    this.structure = emptyStructure();
    this.collapsed = new Map();
    this.rows.forEach((r) => r.remove());
    this.rows.clear();
    this.maxWidth = 0;
    this.searchHits = { matches: [], current: -1 };
    this.occurrences = [];
    this._updatePins(true);
    this._updateLineMarks(true);
    this.bracketMatch = null;
    this.linkRange = null;
    this.hover.hide(true);
    this.lnDigits = String(doc.lineCount).length;
    this.root.style.setProperty('--cr-ln-w', `${Math.max(3, this.lnDigits)}ch`);
    this._relayout();
    const vs = opts.viewState || (opts.line == null ? this.viewStates.get(doc.uri) : null);
    const at = doc.clampPos({ line: opts.line || 1, ch: opts.ch || 0 });
    this.sel = { anchor: at, head: at };
    this._startStructure(vs);
    if (vs) this.restoreViewState(vs);
    else {
      this.scroller.scrollTop = 0;
      this.scroller.scrollLeft = 0;
      if (opts.line) this.reveal(at.line, { ch: at.ch, align: opts.align || 'center' });
    }
    this._bump();
    this.find.documentChanged();
    this._runDecorationProviders();
    this._updateCrumbs();
    this.recentFiles = [doc.uri, ...this.recentFiles.filter((u) => u !== doc.uri)].slice(0, 100);
    this.emit('documentChange', { doc, uri: doc.uri });
    return doc;
  }

  // Load a document through the 'document' providers (cached).
  async loadDocument(uri, opts = {}) {
    if (this.doc && this.doc.uri === uri && !opts.reload) return this.doc;
    const hit = this.docCache.get(uri);
    if (hit && !opts.reload) return hit;
    const list = this.providers.get('document') || [];
    if (!list.length) throw new Error('no document provider');
    const p = (async () => {
      let last;
      for (const prov of list) {
        try {
          // The load is shared through the cache, so one caller's cancel must not cancel it
          const r = await prov.fn({ uri, reader: this });
          if (r == null) continue;
          const v = typeof r === 'string' ? { text: r } : r;
          return new TextDocument(v.text, { uri, language: v.language || detectLanguage(uri), meta: v.meta || {} });
        } catch (e) {
          last = e;
        }
      }
      throw last || new Error(`no provider returned ${uri}`);
    })();
    this.docCache.set(uri, p);
    p.catch(() => this.docCache.delete(uri));
    if (this.docCache.size > 40) this.docCache.delete(this.docCache.keys().next().value);
    return p;
  }

  // Open a document (through providers) and reveal a position. Records history.
  async open(uri, opts = {}) {
    if (this.parent && opts.inParent !== false && uri !== this.uri) return this.parent.open(uri, opts);
    const to = { uri, line: opts.line, ch: opts.ch };
    const ev = this.emit('navigate', { from: this.location(), to, reason: opts.reason || 'open' });
    if (ev.defaultPrevented) return false;
    if (opts.history !== false && this.doc) this._pushHistory();
    const seq = (this._openSeq = (this._openSeq || 0) + 1);
    try {
      if (!this.doc || this.doc.uri !== uri || opts.reload) {
        this._showLoading(true);
        const doc = await this.loadDocument(uri, opts);
        // A later open() won: do not show this one
        if (this.disposed || seq !== this._openSeq) return false;
        this._showLoading(false);
        this.setDocument(doc, { line: opts.line, ch: opts.ch, align: opts.align });
      }
      if (opts.line && this.doc.uri === uri) this._revealAndSelect(opts);
    } catch (e) {
      if (this.disposed || seq !== this._openSeq) return false;
      this._showLoading(false);
      this.showMessage(this.t('openFailed', uri, e && e.message ? e.message : e));
      this._error(e);
      return false;
    }
    this.emit('navigated', { to: this.location(), reason: opts.reason || 'open' });
    return true;
  }

  _revealAndSelect(opts) {
    let ch = opts.ch;
    let endCh = opts.endCh;
    // A location may name the symbol instead of giving a column: select the name on the line
    if (ch == null && opts.name) {
      const i = this.doc.getLine(opts.line).indexOf(opts.name);
      if (i >= 0) {
        ch = i;
        if (endCh == null) endCh = i + opts.name.length;
      }
    }
    opts = { ...opts, ch, endCh, select: opts.select || endCh != null };
    const p = this.doc.clampPos({ line: opts.line, ch: opts.ch || 0 });
    if (this.layout.isHidden(p.line)) this._unfoldAround(p.line);
    if (opts.select && opts.endCh != null) this.setSelection(p, { line: p.line, ch: opts.endCh }, { reveal: false, reason: 'navigate' });
    else this.setSelection(p, p, { reveal: false, reason: 'navigate' });
    this.reveal(p.line, { ch: p.ch, align: opts.align || 'center' });
    if (opts.flash !== false) this.flashLine(p.line);
  }

  // Go to a location { uri, line, ch } — same document or another.
  // opts.tag: a jump to a definition; the place it starts from goes on the tag stack (Ctrl+T)
  navigate(loc, opts = {}) {
    if (!loc) return Promise.resolve(false);
    if (opts.tag) {
      const root = this.parent || this;
      const from = root.doc ? { ...root._historyEntry(), name: loc.name || '' } : null;
      return this.navigate(loc, { ...opts, tag: false }).then((ok) => {
        if (ok && from) root._pushTag(from);
        return ok;
      });
    }
    if (this.parent && loc.uri && loc.uri !== this.uri) return this.parent.navigate(loc, opts);
    if (!loc.uri || (this.doc && loc.uri === this.doc.uri)) {
      const ev = this.emit('navigate', { from: this.location(), to: { uri: this.uri, line: loc.line, ch: loc.ch }, reason: opts.reason || 'navigate' });
      if (ev.defaultPrevented) return Promise.resolve(false);
      if (opts.history !== false) this._pushHistory();
      this._revealAndSelect({ line: loc.line, ch: loc.ch, endCh: loc.endCh, name: loc.name, select: loc.endCh != null, align: opts.align });
      this.emit('navigated', { to: this.location(), reason: opts.reason || 'navigate' });
      return Promise.resolve(true);
    }
    return this.open(loc.uri, { line: loc.line, ch: loc.ch, endCh: loc.endCh, name: loc.name, select: loc.endCh != null, history: opts.history, reason: opts.reason || 'navigate', align: opts.align });
  }

  location() {
    if (!this.doc) return null;
    return { uri: this.doc.uri, line: this.sel.head.line, ch: this.sel.head.ch };
  }

  canGoBack() {
    return this.back.length > 0;
  }

  canGoForward() {
    return this.fwd.length > 0;
  }

  // ---- the tag stack (as in vim: Ctrl+] / F12 push, Ctrl+T pops)

  _pushTag(entry) {
    if (!this.tagStack) this.tagStack = [];
    this.tagStack.push(entry);
    if (this.tagStack.length > 100) this.tagStack.shift();
    this._updateCrumbs();
    this.emit('tagStack', { stack: [...this.tagStack] });
  }

  // Back to where the last definition jump started
  async popTag() {
    const e = this.tagStack && this.tagStack.pop();
    if (!e) {
      this.showMessage(this.t('tagStackEmpty'), this.sel.head);
      return false;
    }
    await this.navigate({ uri: e.uri, line: e.line, ch: e.ch }, { reason: 'tagPop', align: 'center' });
    if (this.doc && this.doc.uri === e.uri && e.scrollTop != null) this.scroller.scrollTop = e.scrollTop;
    this._updateCrumbs();
    this.emit('tagStack', { stack: [...this.tagStack] });
    return true;
  }

  async goBack() {
    const e = this.back.pop();
    if (!e) return false;
    this.fwd.push(this._historyEntry());
    await this._goHistory(e);
    return true;
  }

  async goForward() {
    const e = this.fwd.pop();
    if (!e) return false;
    this.back.push(this._historyEntry());
    await this._goHistory(e);
    return true;
  }

  async _goHistory(e) {
    if (!this.doc || e.uri !== this.doc.uri) await this.open(e.uri, { line: e.line, ch: e.ch, history: false, reason: 'history', flash: false });
    else {
      const ev = this.emit('navigate', { from: this.location(), to: { uri: e.uri, line: e.line, ch: e.ch }, reason: 'history' });
      if (ev.defaultPrevented) return;
      this.setSelection({ line: e.line, ch: e.ch }, null, { reveal: false, reason: 'history' });
      if (e.scrollTop != null) this.scroller.scrollTop = e.scrollTop;
      else this.reveal(e.line, { align: 'center' });
      this.emit('navigated', { to: this.location(), reason: 'history' });
    }
    this._updateCrumbs();
  }

  _historyEntry() {
    return { uri: this.doc.uri, line: this.sel.head.line, ch: this.sel.head.ch, scrollTop: this.scroller.scrollTop };
  }

  _pushHistory() {
    if (!this.doc) return;
    const e = this._historyEntry();
    const last = this.back[this.back.length - 1];
    if (last && last.uri === e.uri && last.line === e.line) return;
    this.back.push(e);
    if (this.back.length > this.options.historyLimit) this.back.shift();
    this.fwd = [];
    this._updateCrumbs();
  }

  saveViewState() {
    if (!this.doc) return null;
    return { uri: this.doc.uri, scrollTop: this.scroller.scrollTop, scrollLeft: this.scroller.scrollLeft, anchor: { ...this.sel.anchor }, head: { ...this.sel.head }, folds: [...this.collapsed.keys()] };
  }

  restoreViewState(vs) {
    if (!vs || !this.doc) return;
    this.sel = { anchor: this.doc.clampPos(vs.anchor || vs.head || { line: 1, ch: 0 }), head: this.doc.clampPos(vs.head || { line: 1, ch: 0 }) };
    this._pendingFolds = vs.folds || [];
    this._applyPendingFolds();
    this.scroller.scrollTop = vs.scrollTop || 0;
    this.scroller.scrollLeft = vs.scrollLeft || 0;
    this._bump();
  }

  _saveViewState() {
    const vs = this.saveViewState();
    if (vs && vs.uri) this.viewStates.set(vs.uri, vs);
  }

  getSelection() {
    return { anchor: { ...this.sel.anchor }, head: { ...this.sel.head }, from: minPos(this.sel.anchor, this.sel.head), to: maxPos(this.sel.anchor, this.sel.head), empty: samePos(this.sel.anchor, this.sel.head) };
  }

  getCursor() {
    return { ...this.sel.head };
  }

  getSelectedText() {
    if (!this.doc) return '';
    const s = this.getSelection();
    return s.empty ? '' : this.doc.getText(s.from, s.to);
  }

  setSelection(anchor, head, opts = {}) {
    if (!this.doc) return;
    const a = this.doc.clampPos(anchor);
    const b = this.doc.clampPos(head || anchor);
    const prev = this.sel;
    this.sel = { anchor: a, head: b };
    if (!opts.keepGoal) this.goalCol = null;
    if (samePos(prev.anchor, a) && samePos(prev.head, b)) return;
    this._bump();
    this._syncInput();
    if (opts.reveal !== false) this.revealPos(b);
    this._afterCursorMove(opts.reason || 'api');
  }

  // Scroll so that a line is visible. align: 'nearest' | 'center' | 'top'
  reveal(line, opts = {}) {
    if (!this.doc) return;
    const l = this.layout.shownLine(line);
    const top = this.layout.lineTop(l);
    const h = this.scroller.clientHeight;
    const sticky = this._stickyHeightFor(top);
    const st = this.scroller.scrollTop;
    const align = opts.align || 'nearest';
    let target = st;
    if (align === 'center') target = top - h / 2 + this.lineHeight;
    else if (align === 'top') target = top - sticky;
    else if (top < st + sticky) target = top - sticky;
    else if (top + this.lineHeight > st + h - 4) target = top + this.lineHeight - h + 4;
    this.scroller.scrollTop = Math.max(0, target);
    if (opts.ch != null) this._revealCh(l, opts.ch);
  }

  revealPos(pos) {
    this.reveal(pos.line, { ch: pos.ch });
  }

  _revealCh(line, ch) {
    const x = this._chX(line, ch);
    if (x == null) return;
    const sl = this.scroller.scrollLeft;
    const w = this.scroller.clientWidth - this.gutterWidth() - 30;
    if (x < sl) this.scroller.scrollLeft = Math.max(0, x - 20);
    else if (x > sl + w) this.scroller.scrollLeft = x - w + 40;
  }

  // Approximate x (inside the code column) of a character
  _chX(line, ch) {
    const t = this.doc.getLine(line).slice(0, ch);
    let col = 0;
    for (const c of t) col += c === '\t' ? this.options.tabSize - (col % this.options.tabSize) : c.charCodeAt(0) > 0x2e7f ? 2 : 1;
    return col * this.charWidth;
  }

  gutterWidth() {
    const g = this.linesEl.querySelector('.cr-gutter');
    return g ? g.offsetWidth : 60;
  }

  // ---- decorations

  // Replace all decorations of one owner. A decoration:
  // { line, endLine?, className?, gutterClassName?, lineNumberClassName?,
  //   glyph?: { text, className, title }, ranges?: [{ start, end, className, line? }],
  //   after?: { text, className, title, data } | [...], hover?: content, overview?: { color, lane }, data? }
  setDecorations(owner, decorations, opts = {}) {
    const list = (decorations || []).map((d, i) => normalizeDeco(d, owner, i)).filter(Boolean);
    if (opts.uri && this.doc && opts.uri !== this.doc.uri) return;
    // Remember which document they belong to (opts.uri, or the open one for provider results)
    list.uri = opts.uri || (owner.startsWith('provider:') && this.doc ? this.doc.uri : '');
    if (list.length) this.decoOwners.set(owner, list);
    else this.decoOwners.delete(owner);
    this._indexDecorations();
    this._bump();
    if (this.scrollbar) this.scrollbar.invalidate();
  }

  clearDecorations(owner) {
    this.setDecorations(owner, []);
  }

  getDecorations(owner) {
    return owner ? this.decoOwners.get(owner) || [] : [...this.decoOwners.values()].flat();
  }

  decorationsAt(line) {
    return this.lineDecos ? this.lineDecos.get(line) || [] : [];
  }

  _indexDecorations() {
    const lineDecos = new Map();
    const rangeDecos = new Map();
    for (const list of this.decoOwners.values()) {
      for (const d of list) {
        const end = Math.min(d.endLine, d.line + 20000);
        for (let l = d.line; l <= end; l++) {
          if (!lineDecos.has(l)) lineDecos.set(l, []);
          lineDecos.get(l).push(d);
        }
        for (const r of d.ranges) {
          if (!rangeDecos.has(r.line)) rangeDecos.set(r.line, []);
          rangeDecos.get(r.line).push({ ...r, deco: d });
        }
      }
    }
    this.lineDecos = lineDecos;
    this.rangeDecos = rangeDecos;
    const glyphs = [...lineDecos.values()].some((l) => l.some((d) => d.glyph));
    this.root.style.setProperty('--cr-glyph-w', glyphs ? '2.4ch' : '0px');
  }

  async _runDecorationProviders() {
    const list = this.providers.get('decorations') || [];
    if (!list.length || !this.doc) return;
    const doc = this.doc;
    for (let i = 0; i < list.length; i++) {
      try {
        const r = await list[i].fn({ doc, uri: doc.uri, reader: this });
        if (this.doc !== doc) return;
        this.setDecorations(`provider:${list[i].name || i}`, r || []);
      } catch (e) {
        this._error(e);
      }
    }
  }

  // ---- zones (blocks between lines)

  addZone(spec) {
    const id = `z${++this.zoneSeq}`;
    const zel = el('div', { class: `cr-zone ${spec.className || ''}` });
    if (spec.node) zel.appendChild(spec.node);
    const z = { id, afterLine: spec.afterLine | 0, height: spec.height | 0, el: zel };
    this.zones.set(id, z);
    this.zonesEl.appendChild(zel);
    this._relayout();
    this._scheduleRender(true);
    const api = {
      id,
      el: zel,
      setHeight: (h) => {
        z.height = h | 0;
        this._relayout();
        this._scheduleRender(true);
      },
      dispose: () => {
        if (!this.zones.has(id)) return;
        this.zones.delete(id);
        zel.remove();
        this._relayout();
        this._scheduleRender(true);
      },
    };
    return api;
  }

  // ---- folding

  foldRanges() {
    return this.structure.folds;
  }

  isFolded(line) {
    return this.collapsed.has(line);
  }

  fold(line) {
    const f = this._foldFor(line);
    if (!f || this.collapsed.has(f.start)) return false;
    const ev = this.emit('fold', { line: f.start, range: f, collapsed: true });
    if (ev.defaultPrevented) return false;
    this.collapsed.set(f.start, f);
    this._foldsChanged();
    return true;
  }

  unfold(line) {
    let changed = false;
    for (const [s, f] of this.collapsed) {
      if (s === line || (line > f.start && line < f.end)) {
        const ev = this.emit('fold', { line: s, range: f, collapsed: false });
        if (ev.defaultPrevented) continue;
        this.collapsed.delete(s);
        changed = true;
      }
    }
    if (changed) this._foldsChanged();
    return changed;
  }

  toggleFold(line) {
    const f = this._foldFor(line);
    if (!f) return false;
    return this.collapsed.has(f.start) ? this.unfold(f.start) : this.fold(f.start);
  }

  foldAll(kinds) {
    for (const f of this.structure.folds) if ((!kinds || kinds.includes(f.kind)) && f.end - f.start > 1) this.collapsed.set(f.start, f);
    this._foldsChanged();
  }

  unfoldAll() {
    this.collapsed.clear();
    this._foldsChanged();
  }

  _foldFor(line) {
    const exact = this.structure.folds.find((f) => f.start === line && f.end - f.start > 1);
    if (exact) return exact;
    let best = null;
    for (const f of this.structure.folds) if (f.start < line && f.end > line && f.end - f.start > 1 && (!best || f.start > best.start)) best = f;
    return best;
  }

  _unfoldAround(line) {
    for (const [s, f] of [...this.collapsed]) if (line > f.start && line < f.end) this.collapsed.delete(s);
    this._foldsChanged();
  }

  _foldsChanged() {
    const keepTop = this.layout.lineAtY(this.scroller.scrollTop);
    this._relayout();
    if (this.layout.isHidden(this.sel.head.line)) {
      const l = this.layout.shownLine(this.sel.head.line);
      this.sel = { anchor: { line: l, ch: 0 }, head: { line: l, ch: 0 } };
    }
    this.scroller.scrollTop = this.layout.lineTop(keepTop);
    this._bump();
    if (this.scrollbar) this.scrollbar.invalidate();
  }

  _applyPendingFolds() {
    if (!this._pendingFolds || !this.structure.done) return;
    for (const s of this._pendingFolds) {
      const f = this.structure.folds.find((x) => x.start === s);
      if (f) this.collapsed.set(s, f);
    }
    this._pendingFolds = null;
    this._foldsChanged();
  }

  // ---- words and tokens

  wordAt(pos) {
    if (!this.doc) return null;
    return this.doc.wordAt(pos);
  }

  tokenAt(pos) {
    if (!this.tok) return null;
    const t = this.tok.tokenAt(pos.line, pos.ch);
    return t ? { ...t, line: pos.line, text: this.doc.getLine(pos.line).slice(t.start, t.end) } : null;
  }

  // Context for providers at a position
  contextAt(pos, extra = {}) {
    const word = pos ? this.wordAt(pos) : null;
    return {
      reader: this,
      doc: this.doc,
      uri: this.uri,
      pos,
      word: word ? word.text : '',
      wordRange: word,
      token: pos ? this.tokenAt(pos) : null,
      lineText: pos ? this.doc.getLine(pos.line) : '',
      scopes: pos ? this.scopesAt(pos.line) : [],
      ...extra,
    };
  }

  scopesAt(line) {
    return scopesAt(this.structure, line);
  }

  symbols() {
    return this.structure.scopes.filter((s) => s.kind === 'function' || s.kind === 'type').map((s) => ({ name: s.name, kind: s.kind, line: s.start, endLine: s.end, detail: s.label }));
  }

  // ---- language features

  async definitionsAt(pos, signal) {
    const ctx = this.contextAt(pos, { signal });
    if (!ctx.word) return { ctx, locations: [] };
    const locs = dedupeLocations(await this.ask('definition', ctx));
    return { ctx, locations: locs };
  }

  // After waiting for providers: is the reader still showing the same document?
  _stillOn(doc) {
    return !this.disposed && this.doc === doc;
  }

  async goToDefinition(pos = this.sel.head) {
    const doc = this.doc;
    const { ctx, locations } = await this.definitionsAt(pos);
    if (!this._stillOn(doc)) return;
    if (!ctx.word) return this.showMessage(this.t('noWord'), pos);
    const ev = this.emit('definition', { pos, word: ctx.word, locations });
    if (ev.defaultPrevented) return;
    if (!locations.length) return this.showMessage(this.t('noDefinition', ctx.word), pos);
    if (locations.length === 1) return this.navigate(locations[0], { reason: 'definition', tag: true });
    if (this.options.multipleDefinitions === 'goto') {
      const i = nearestLocation(this.uri, locations);
      const ok = await this.navigate(locations[i], { reason: 'definition', tag: true });
      // Do not hide that the name was ambiguous: the jump is a guess among several
      if (ok) this.showMessage(this.t('otherDefinitions', ctx.word, locations.length - 1, this.keymap.keysFor('peekDefinition')[0] || this.t('peekDefinition')), this.sel.head);
      return ok;
    }
    this.peek(pos, locations, { title: ctx.word, kind: 'definitions' });
  }

  async peekDefinition(pos = this.sel.head) {
    const doc = this.doc;
    const { ctx, locations } = await this.definitionsAt(pos);
    if (!this._stillOn(doc)) return;
    if (!ctx.word) return this.showMessage(this.t('noWord'), pos);
    if (!locations.length) return this.showMessage(this.t('noDefinition', ctx.word), pos);
    this.peek(pos, locations, { title: ctx.word, kind: 'definitions' });
  }

  async findReferences(pos = this.sel.head) {
    const ctx = this.contextAt(pos);
    if (!ctx.word) return this.showMessage(this.t('noWord'), pos);
    const doc = this.doc;
    const locations = dedupeLocations(await this.ask('references', ctx));
    if (!this._stillOn(doc)) return;
    const ev = this.emit('references', { pos, word: ctx.word, locations });
    if (ev.defaultPrevented) return;
    if (!locations.length) return this.showMessage(this.t('noReferences', ctx.word), pos);
    this.peek(pos, locations, { title: ctx.word, kind: 'references' });
  }

  peek(pos, locations, opts = {}) {
    if (this.peekWidget) this.peekWidget.close();
    this.peekWidget = new PeekWidget(this, pos.line, locations, opts);
    return this.peekWidget;
  }

  closePeek(opts = {}) {
    if (this.peekWidget) {
      this.peekWidget.close(opts);
      this.peekWidget = null;
      return true;
    }
    return false;
  }

  showHover(pos = this.sel.head) {
    this.hover.showAt(pos, { keyboard: true });
  }

  // Colored code as a DOM node (for hover cards). `text` is a snippet in a language.
  highlightCode(text, language) {
    const doc = new TextDocument(text, { language: language || (this.doc && this.doc.language) || 'plaintext' });
    return this.highlightLines(doc, 1, doc.lineCount, { numbers: false });
  }

  // Colored lines from..to of a document, tokenized with the state of the lines above, so a
  // preview that starts inside a comment is still colored right.
  highlightLines(doc, from, to, opts = {}) {
    const tok = tokenizerFor(doc);
    const pre = el('div', { class: 'cr-hover-code' });
    if (opts.uri !== undefined) pre.dataset.uri = opts.uri;
    for (let l = from; l <= to; l++) {
      const row = el('span', { class: l === opts.hitLine ? 'cr-hover-hit' : null, dataset: { line: String(l) } });
      if (opts.numbers !== false) row.appendChild(el('span', { class: 'cr-hover-ln' }, String(l)));
      const t = doc.getLine(l);
      for (const k of tok.tokens(l)) row.appendChild(el('span', { class: tokenClass(k.type) || null }, t.slice(k.start, k.end)));
      if (!t) row.appendChild(document.createTextNode(' '));
      pre.appendChild(row);
      if (l !== opts.hitLine && l < to) pre.appendChild(document.createTextNode('\n'));
    }
    return pre;
  }

  // A transient message near a position (or at the top)
  showMessage(text, pos) {
    if (this._msgEl) this._msgEl.remove();
    const m = el('div', { class: 'cr-widget cr-message', role: 'status' }, text);
    this.root.appendChild(m);
    const rr = this.root.getBoundingClientRect();
    let x = 20;
    let y = 40;
    if (pos) {
      const r = this.rangeRect(pos.line, pos.ch, pos.ch + 1);
      if (r) {
        x = r.left - rr.left;
        y = r.top - rr.top - 30;
        if (y < 4) y = r.bottom - rr.top + 4;
      }
    }
    m.style.left = `${Math.max(4, Math.min(x, rr.width - m.offsetWidth - 20))}px`;
    m.style.top = `${y}px`;
    this._msgEl = m;
    clearTimeout(this._msgTimer);
    this._msgTimer = setTimeout(() => {
      m.remove();
      if (this._msgEl === m) this._msgEl = null;
    }, 2600);
  }

  flashLine(line) {
    this._flash = { line, until: Date.now() + 900 };
    this._bump();
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => {
      this._flash = null;
      this._bump();
    }, 950);
  }

  setTheme(theme) {
    this.options.theme = theme;
    this.root.classList.toggle('cr-theme-dark', theme === 'dark');
    this.root.classList.toggle('cr-theme-light', theme === 'light');
    if (this.scrollbar) this.scrollbar.invalidate();
  }

  // 'default' or 'vim' (the vim keys are added on top of the default ones)
  setKeymap(mode) {
    if (this._vimKeys) {
      this._vimKeys.dispose();
      this._vimKeys = null;
    }
    if (mode === 'vim') this._vimKeys = this.keymap.addAll(VIM_KEYS);
    this.options.keymap = mode;
    this.keymap.reset();
    if (this.peekWidget) this.peekWidget._syncVim();
    this.emit('keymapChange', { mode });
  }

  // Matches of the flash jump, drawn as marks ([{ line, start, end }] or null)
  setFlashMarks(list) {
    const byLine = new Map();
    for (const m of list || []) {
      if (!byLine.has(m.line)) byLine.set(m.line, []);
      byLine.get(m.line).push(m);
    }
    this.flashByLine = list ? byLine : null;
    this._bump();
  }

  setOptions(patch) {
    Object.assign(this.options, patch);
    if (patch.hover) this.options.hover = { ...DEFAULTS.hover, ...patch.hover };
    if (patch.messages) this.msg = { ...MESSAGES_EN, ...patch.messages };
    if (patch.theme) this.setTheme(patch.theme);
    if (patch.tabSize) this.root.style.setProperty('--cr-tab-size', String(patch.tabSize));
    this.crumbsEl.hidden = !this.options.breadcrumbs;
    this._bump();
  }

  focus() {
    this.input.focus({ preventScroll: true });
    this._syncInput(true);
  }

  // Size of the code text in px (0: back to the stylesheet's). The line height follows, the top
  // line stays in place, and an open peek panel follows too
  setFontSize(px) {
    if (this.disposed) return;
    const n = Math.max(0, Math.round(Number(px) || 0));
    const topLine = this.lineHeight ? this.scroller.scrollTop / this.lineHeight : 0;
    this.options.fontSize = n;
    if (n) {
      this.root.style.setProperty('--cr-font-size', `${n}px`);
      this.root.style.setProperty('--cr-line-height', `${Math.round(n * 1.54)}px`);
    } else {
      this.root.style.removeProperty('--cr-font-size');
      this.root.style.removeProperty('--cr-line-height');
    }
    this.layoutChanged();
    this.scroller.scrollTop = Math.round(topLine * this.lineHeight);
    if (this.peekWidget && this.peekWidget.child) this.peekWidget.child.setFontSize(n);
  }

  layoutChanged() {
    if (this.disposed) return;
    this._measure();
    this._relayout();
    this._scheduleRender(true);
    if (this.scrollbar) this.scrollbar.invalidate();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.emit('dispose', {});
    for (const d of this.disposables) d.dispose();
    if (this._resizeObs) this._resizeObs.disconnect();
    this.flash.stop();
    this.hover.dispose();
    this.find.dispose();
    this.quick.close();
    this.menu.close();
    this.closePeek({ refocus: false });
    this._job = null;
    clearInterval(this._dragScroll);
    for (const t of [this._occTimer, this._crumbTimer, this._flashTimer, this._msgTimer, this._loadingTimer]) clearTimeout(t);
    if (this._raf) cancelAnimationFrame(this._raf);
    this.keymap.reset();
    window.removeEventListener('mousemove', this._onWinMove);
    window.removeEventListener('mouseup', this._onWinUp);
    this.events.clear();
    this.root.remove();
  }

  // ---------------------------------------------------------------- DOM

  _buildDom() {
    this.root = el('div', { class: `cr-root cr-theme-${this.options.theme}`, role: 'region', 'aria-label': this.options.ariaLabel || 'Code' });
    this.root.style.setProperty('--cr-tab-size', String(this.options.tabSize));
    this.input = el('textarea', { class: 'cr-input', readonly: true, 'aria-label': 'Code', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', tabindex: '0', wrap: 'off' });
    this.crumbsEl = el('div', { class: 'cr-crumbs' });
    this.crumbsEl.hidden = !this.options.breadcrumbs;
    this.main = el('div', { class: 'cr-main' });
    this.scroller = el('div', { class: 'cr-scroller' });
    this.sizer = el('div', { class: 'cr-sizer' });
    this.linesEl = el('div', { class: 'cr-lines' });
    this.zonesEl = el('div', { class: 'cr-zones' });
    this.stickyEl = el('div', { class: 'cr-sticky', hidden: true });
    this.sizer.append(this.linesEl, this.zonesEl);
    this.scroller.appendChild(this.sizer);
    this.main.append(this.scroller, this.stickyEl);
    this.root.append(this.input, this.crumbsEl, this.main);
    this.host.appendChild(this.root);
    this._wire();
  }

  _measure() {
    const probe = el('div', { class: 'cr-line', style: { position: 'absolute', visibility: 'hidden', top: '0px' } }, el('span', null, 'x'.repeat(100)));
    this.linesEl.appendChild(probe);
    const r = probe.firstChild.getBoundingClientRect();
    const cs = getComputedStyle(this.root);
    const lh = parseFloat(cs.lineHeight);
    this.lineHeight = Number.isFinite(lh) && lh > 0 ? Math.round(lh) : Math.round(r.height) || 20;
    this.charWidth = r.width / 100 || 7.5;
    probe.remove();
    this.root.style.setProperty('--cr-lh-px', `${this.lineHeight}px`);
  }

  _relayout() {
    this.layout.update({
      lineCount: this.doc ? this.doc.lineCount : 0,
      lineHeight: this.lineHeight,
      collapsed: [...this.collapsed.values()],
      zones: [...this.zones.values()].map((z) => ({ id: z.id, afterLine: z.afterLine, height: z.height })),
    });
    const pad = Math.max(0, this.scroller.clientHeight - this.lineHeight * 3);
    this.sizer.style.height = `${this.layout.height + pad}px`;
  }

  _renderEmpty() {
    this.sizer.style.height = '0px';
  }

  _showLoading(on) {
    clearTimeout(this._loadingTimer);
    if (!on) {
      if (this._loadingEl) this._loadingEl.remove();
      this._loadingEl = null;
      return;
    }
    this._loadingTimer = setTimeout(() => {
      if (this._loadingEl) return;
      this._loadingEl = el('div', { class: 'cr-widget cr-message', style: { top: '8px', left: '50%', transform: 'translateX(-50%)' } }, this.t('loading'));
      this.root.appendChild(this._loadingEl);
    }, 150);
  }

  // ---------------------------------------------------------------- rendering

  _bump() {
    this.renderVersion++;
    this._scheduleRender(false);
  }

  _scheduleRender(full) {
    if (full) this._fullRender = true;
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.render();
    });
  }

  // Draw the visible lines now
  render() {
    if (this.disposed) return;
    if (!this.doc) return;
    const st = this.scroller.scrollTop;
    const h = this.scroller.clientHeight || 400;
    const [i0, i1] = this.layout.range(st, st + h);
    const ov = this.options.overscan;
    const from = Math.max(0, i0 - ov);
    const to = Math.min(this.layout.visible.length - 1, i1 + ov);
    const want = new Set();
    let grew = false;
    for (let i = from; i <= to; i++) {
      const line = this.layout.visible[i];
      want.add(line);
      let row = this.rows.get(line);
      if (!row || row._v !== this.renderVersion || this._fullRender) {
        const nrow = this._buildRow(line, false);
        nrow._v = this.renderVersion;
        if (row) row.replaceWith(nrow);
        else this.linesEl.appendChild(nrow);
        this.rows.set(line, nrow);
        row = nrow;
        grew = true;
      }
      const top = `${this.layout.tops[i]}px`;
      if (row.style.top !== top) row.style.top = top;
    }
    for (const [line, row] of this.rows) {
      if (!want.has(line)) {
        row.remove();
        this.rows.delete(line);
      }
    }
    this._fullRender = false;
    if (grew) {
      let w = this.maxWidth;
      for (const row of this.rows.values()) w = Math.max(w, row.scrollWidth);
      if (w > this.maxWidth) {
        this.maxWidth = w;
        this.sizer.style.width = `${w}px`;
        this.linesEl.style.width = `${w}px`;
      }
    }
    this._positionZones();
    this._renderSticky();
    this._lastRange = [from, to];
    if (this.scrollbar) this.scrollbar.update();
    this.emit('render', { from: this.layout.visible[from], to: this.layout.visible[to] });
  }

  _positionZones() {
    const sl = this.scroller.scrollLeft;
    const w = this.scroller.clientWidth - (this.scrollbar ? 14 : 0);
    for (const z of this.zones.values()) {
      const top = this.layout.zoneTops.get(z.id);
      z.el.style.top = `${top || 0}px`;
      z.el.style.left = `${sl}px`;
      z.el.style.width = `${w}px`;
      z.el.style.height = `${z.height}px`;
    }
  }

  // Build one line row. `sticky` rows have no caret, selection or decorations that react.
  _buildRow(line, sticky) {
    const doc = this.doc;
    const text = doc.getLine(line);
    const decos = this.decorationsAt(line);
    const cls = ['cr-line'];
    const s = this.sel;
    const empty = samePos(s.anchor, s.head);
    if (!sticky && empty && s.head.line === line) cls.push('cr-current');
    for (const d of decos) if (d.className) cls.push(d.className);
    if (this._flash && this._flash.line === line && !sticky) cls.push('cr-flash');
    if (!sticky && this.markedLines.has(line)) cls.push('cr-line-marked');
    const row = el('div', { class: cls.join(' '), dataset: { line: String(line) } });
    row.style.height = `${this.lineHeight}px`;
    // gutter
    const gutter = el('div', { class: 'cr-gutter' });
    const stripe = el('span', { class: 'cr-stripe' });
    for (const d of decos) if (d.gutterClassName) stripe.classList.add(...d.gutterClassName.split(/\s+/).filter(Boolean));
    const glyphDeco = decos.find((d) => d.glyph);
    const glyph = el('span', { class: 'cr-glyph' });
    if (glyphDeco) {
      glyph.textContent = glyphDeco.glyph.text || '';
      if (glyphDeco.glyph.className) glyph.classList.add(...glyphDeco.glyph.className.split(/\s+/).filter(Boolean));
      if (glyphDeco.glyph.title) glyph.title = glyphDeco.glyph.title;
      glyph.dataset.deco = glyphDeco.uid;
    }
    const ln = el('span', { class: 'cr-ln' }, this.options.lineNumbers ? String(line) : '');
    for (const d of decos) if (d.lineNumberClassName) ln.classList.add(...d.lineNumberClassName.split(/\s+/).filter(Boolean));
    if (!sticky && !empty) {
      const a = minPos(s.anchor, s.head);
      const b = maxPos(s.anchor, s.head);
      if (line >= a.line && line <= b.line) ln.classList.add('cr-ln-sel');
    }
    gutter.append(stripe, glyph, ln);
    if (this.options.folding) {
      if (this._foldMapFor !== this.structure) {
        this._foldMap = new Map(this.structure.folds.filter((x) => x.end - x.start > 1).map((x) => [x.start, x]));
        this._foldMapFor = this.structure;
      }
      const f = this._foldMap.get(line);
      const fold = el('span', { class: 'cr-fold' });
      if (f) {
        const folded = this.collapsed.has(line);
        fold.textContent = folded ? '▸' : '▾';
        if (folded) fold.classList.add('cr-folded');
        fold.dataset.fold = String(line);
        fold.title = folded ? this.t('folded', f.end - f.start - 1) : '';
      }
      gutter.appendChild(fold);
    }
    row.appendChild(gutter);
    // code
    const code = el('div', { class: 'cr-code' });
    if (this.options.indentGuides && !sticky) this._addGuides(code, line);
    if (!sticky) this._addRulers(code);
    this._appendSegments(code, line, text, sticky);
    if (this.collapsed.has(line)) {
      const f = this.collapsed.get(line);
      code.appendChild(el('span', { class: 'cr-fold-ph', dataset: { unfold: String(line) }, title: this.t('folded', f.end - f.start - 1) }, '⋯'));
    }
    const afters = decos.flatMap((d) => d.after.map((a, i) => ({ a, d, i })));
    if (afters.length && !sticky) {
      const box = el('span', { class: 'cr-after' });
      for (const { a, d, i } of afters) {
        const item = el('span', { class: a.className || '', title: a.title || null, dataset: { deco: d.uid, after: String(i) } }, a.text || '');
        box.appendChild(item);
      }
      code.appendChild(box);
    }
    row.appendChild(code);
    return row;
  }

  _addGuides(code, line) {
    const ts = this.options.tabSize;
    let ind = this.doc.indentOf(line, ts);
    if (ind < 0) {
      // A blank line takes the smaller indentation of its neighbours
      let up = -1;
      let down = -1;
      for (let l = line - 1, k = 0; l >= 1 && k < 50 && up < 0; l--, k++) up = this.doc.indentOf(l, ts);
      for (let l = line + 1, k = 0; l <= this.doc.lineCount && k < 50 && down < 0; l++, k++) down = this.doc.indentOf(l, ts);
      ind = Math.max(0, Math.min(up < 0 ? 0 : up, down < 0 ? 0 : down));
    }
    const levels = Math.floor(ind / ts);
    const ag = this.activeGuide;
    for (let k = 0; k < levels; k++) {
      const g = el('span', { class: 'cr-guide' });
      g.style.left = `calc(6px + ${k * ts}ch)`;
      if (ag && line > ag.from && line < ag.to && k * ts === ag.col) g.classList.add('cr-guide-active');
      code.appendChild(g);
    }
  }

  // Column rulers: drawn on every line (also shorter ones), so each is one unbroken line from top to bottom
  _addRulers(code) {
    const list = this.columnRulers ? this.columnRulers.list : [];
    if (!list.length) return;
    const ts = this.options.tabSize;
    for (const r of list) {
      const g = el('span', { class: `cr-ruler cr-pin-${r.color}` });
      g.style.left = `calc(6px + ${r.level * ts}ch)`;
      code.appendChild(g);
    }
  }

  // The indent level (tab stop) for a ruler at the cursor: inside the leading whitespace, the stop at the
  // cursor; on the text, the line's own indent (so anywhere on an `if (...)` line gives that if's column)
  rulerLevelAt(pos = this.sel.head) {
    if (!this.doc) return 0;
    const ts = this.options.tabSize;
    const text = this.doc.getLine(pos.line);
    const lead = /^[ \t]*/.exec(text)[0].length;
    const visual = (n) => {
      let col = 0;
      for (const c of text.slice(0, n)) col += c === '\t' ? ts - (col % ts) : 1;
      return col;
    };
    return Math.floor(visual(Math.min(pos.ch, lead)) / ts);
  }

  toggleColumnRuler(level = this.rulerLevelAt()) {
    return this.columnRulers.toggle(level);
  }

  // Split the line into spans at token, mark and bracket boundaries
  _appendSegments(code, line, text, sticky) {
    const tokens = this.tok.tokens(line);
    const marks = sticky ? [] : this._marksFor(line, text.length);
    const brackets = this.structure.brackets.get(line) || [];
    const cuts = new Set([0, text.length]);
    for (const t of tokens) {
      cuts.add(t.start);
      cuts.add(t.end);
    }
    for (const m of marks) {
      cuts.add(Math.max(0, Math.min(text.length, m.start)));
      cuts.add(Math.max(0, Math.min(text.length, m.end)));
    }
    for (const b of brackets) {
      cuts.add(b.ch);
      cuts.add(b.ch + 1);
    }
    const caret = !sticky && this.sel.head.line === line ? this.sel.head.ch : -1;
    if (caret >= 0) cuts.add(Math.min(caret, text.length));
    const pts = [...cuts].sort((a, b) => a - b);
    let ti = 0;
    const bmap = new Map(brackets.map((b) => [b.ch, b]));
    // Marks swept along the cut points: added when they start, dropped when they end
    // (every mark boundary is a cut point, so a mark covers whole segments)
    const byStart = marks.filter((m) => m.end > m.start).sort((x, y) => x.start - y.start);
    let mi = 0;
    let active = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (b <= a) continue;
      if (caret === a) code.appendChild(el('span', { class: 'cr-caret' }));
      while (ti < tokens.length && tokens[ti].end <= a) ti++;
      const tk = tokens[ti] && tokens[ti].start <= a ? tokens[ti] : null;
      const classes = [];
      if (tk && tk.type) classes.push(tokenClass(tk.type));
      if (active.length) active = active.filter((m) => m.end > a);
      while (mi < byStart.length && byStart[mi].start <= a) {
        if (byStart[mi].end > a) active.push(byStart[mi]);
        mi++;
      }
      for (const m of active) if (m.className) classes.push(m.className);
      const br = bmap.get(a);
      if (br && b === a + 1 && this.options.bracketColors) classes.push(br.unmatched ? 'cr-bunmatched' : `cr-bd${br.depth % 3}`);
      const span = el('span', { class: classes.join(' ') || null, dataset: { s: String(a) } });
      span.textContent = text.slice(a, b);
      code.appendChild(span);
    }
    if (caret >= text.length && caret >= 0) code.appendChild(el('span', { class: 'cr-caret' }));
    if (!sticky && this._selectionEol(line)) code.appendChild(el('span', { class: 'cr-sel-eol' }));
    if (!text.length && caret < 0) code.appendChild(document.createTextNode(''));
  }

  _selectionEol(line) {
    const s = this.sel;
    if (samePos(s.anchor, s.head)) return false;
    const a = minPos(s.anchor, s.head);
    const b = maxPos(s.anchor, s.head);
    return line >= a.line && line < b.line;
  }

  // Character ranges to mark on a line: selection, find, occurrences, brackets, links, decorations
  _marksFor(line, len) {
    const out = [];
    const s = this.sel;
    if (!samePos(s.anchor, s.head)) {
      const a = minPos(s.anchor, s.head);
      const b = maxPos(s.anchor, s.head);
      if (line >= a.line && line <= b.line) out.push({ start: line === a.line ? a.ch : 0, end: line === b.line ? b.ch : len, className: 'cr-sel' });
    }
    const hits = this.searchHits.byLine && this.searchHits.byLine.get(line);
    if (hits) for (const m of hits) out.push({ start: m.start, end: m.end, className: m === this.searchHits.matches[this.searchHits.current] ? 'cr-find-current' : 'cr-find' });
    if (this.pinByLine) for (const m of this.pinByLine.get(line) || []) out.push({ start: m.start, end: m.end, className: `cr-pin cr-pin-${m.color}` });
    if (this.occByLine) for (const m of this.occByLine.get(line) || []) out.push({ start: m.start, end: m.end, className: 'cr-occ' });
    if (this.bracketMatch) for (const p of this.bracketMatch) if (p.line === line) out.push({ start: p.ch, end: p.ch + 1, className: 'cr-bm' });
    if (this.flashByLine) for (const m of this.flashByLine.get(line) || []) out.push({ start: m.start, end: m.end, className: 'cr-flash-match' });
    if (this.linkRange && this.linkRange.line === line) out.push({ start: this.linkRange.start, end: this.linkRange.end, className: 'cr-link' });
    const rd = this.rangeDecos && this.rangeDecos.get(line);
    if (rd) for (const r of rd) out.push({ start: r.start, end: r.end, className: r.className || '' });
    return out;
  }

  // ---- sticky scroll

  _stickyHeightFor() {
    return this.stickyEl.hidden ? 0 : this.stickyEl.offsetHeight;
  }

  _renderSticky() {
    const sticky = this.stickyEl;
    if (!this.options.stickyScroll || !this.structure.scopes.length) {
      if (!sticky.hidden) sticky.hidden = true;
      return;
    }
    const st = this.scroller.scrollTop;
    const lh = this.lineHeight;
    let chosen = [];
    for (let iter = 0; iter < 3; iter++) {
      const topLine = this.layout.lineAtY(st + chosen.length * lh);
      const next = this.scopesAt(topLine).filter((sc) => sc.start < topLine && sc.end > topLine && !this.layout.isHidden(sc.start)).slice(0, this.options.stickyMax);
      if (next.length === chosen.length && next.every((x, i) => x === chosen[i])) break;
      chosen = next;
    }
    const key = chosen.map((c) => c.start).join(',') + '|' + this.renderVersion;
    if (!chosen.length) {
      if (!sticky.hidden) sticky.hidden = true;
      this._stickyKey = '';
      return;
    }
    sticky.hidden = false;
    if (key !== this._stickyKey) {
      clear(sticky);
      for (const sc of chosen) {
        const row = this._buildRow(sc.start, true);
        row.dataset.sticky = String(sc.start);
        row.title = sc.label;
        sticky.appendChild(row);
      }
      this._stickyKey = key;
    }
    // The last header is pushed up as its block ends
    let h = 0;
    chosen.forEach((sc, i) => {
      const row = sticky.children[i];
      const endTop = this.layout.lineTop(sc.end) - st;
      const top = Math.min(i * lh, endTop - lh);
      row.style.position = 'absolute';
      row.style.top = `${top}px`;
      row.style.left = '0px';
      row.style.width = '100%';
      h = Math.max(h, top + lh);
    });
    sticky.style.height = `${Math.max(0, h)}px`;
    // Keep the sticky gutter aligned when scrolled sideways
    const sl = this.scroller.scrollLeft;
    for (const row of sticky.children) {
      const code = row.querySelector('.cr-code');
      if (code) code.style.transform = `translateX(${-sl}px)`;
    }
    if (h <= 0) sticky.hidden = true;
  }

  // ---- breadcrumbs

  _updateCrumbs() {
    if (!this.options.breadcrumbs || !this.doc) return;
    const c = this.crumbsEl;
    clear(c);
    const back = el('button', { class: 'cr-nav', title: this.t('backTitle'), onclick: () => this.goBack() }, '←');
    back.disabled = !this.canGoBack();
    const fwd = el('button', { class: 'cr-nav', title: this.t('forwardTitle'), onclick: () => this.goForward() }, '→');
    fwd.disabled = !this.canGoForward();
    c.append(back, fwd);
    const tags = (this.tagStack || []).length;
    if (tags) {
      const list = this.tagStack.slice().reverse().map((e, i) => `${i + 1}. ${e.uri.split('/').pop()}:${e.line}${e.name ? '  → ' + e.name : ''}`).join('\n');
      c.appendChild(el('button', { class: 'cr-nav cr-tagstack', title: `${this.t('tagStackTitle', tags)}\n${list}`, onclick: () => this.popTag() }, `⤒${tags}`));
    }
    const parts = String(this.doc.uri || '').split('/').filter(Boolean);
    parts.forEach((p, i) => {
      c.appendChild(el('span', { class: 'cr-crumb-sep' }, i ? '/' : ' '));
      const isFile = i === parts.length - 1;
      c.appendChild(el('button', { class: isFile ? 'cr-crumb-last' : '', title: parts.slice(0, i + 1).join('/'), onclick: () => this.emit('breadcrumbClick', { path: parts.slice(0, i + 1).join('/'), isFile }) }, p));
    });
    const scopes = this.scopesAt(this.sel.head.line).filter((s) => s.kind === 'function' || s.kind === 'type' || s.kind === 'initializer');
    for (const sc of scopes) {
      c.appendChild(el('span', { class: 'cr-crumb-sep' }, '›'));
      c.appendChild(el('button', { title: sc.label, onclick: () => this.navigate({ line: sc.start, ch: 0 }, { reason: 'breadcrumb' }) }, sc.name || sc.label));
    }
    // Pinned words: a small button at the right with their colors; it opens the list
    const wh = this.wordHighlights;
    if (wh && wh.size) {
      const chip = el('button', { class: 'cr-pins-chip', title: `${this.t('highlightsTitle', wh.size)}\n${this.t('highlightsNav')}\n${wh.list.map((w) => w.text).join('\n')}`, onclick: () => this.manageHighlights() },
        ...wh.list.slice(0, 8).map((w) => el('span', { class: `cr-qswatch cr-pin-${w.color}` })), String(wh.size));
      // 前・次の場所へ（カーソルの単語が色付きならその単語、でなければ色を付けた単語のどれか）
      const prev = el('button', { class: 'cr-nav cr-pins-step', title: `${this.t('highlightPrev')} (Shift+F8)`, 'aria-label': this.t('highlightPrev'), onclick: () => this.nextHighlight(null, -1) }, '↑');
      const next = el('button', { class: 'cr-nav cr-pins-step', title: `${this.t('highlightNext')} (F8)`, 'aria-label': this.t('highlightNext'), onclick: () => this.nextHighlight(null, 1) }, '↓');
      c.append(chip, prev, next);
    }
    // Marked lines: a button with their number; it opens the list
    const lm = this.lineMarks;
    if (lm && lm.size) {
      c.appendChild(el('button', { class: `cr-marks-chip${wh && wh.size ? '' : ' cr-chip-first'}`, title: `${this.t('lineMarksTitle', lm.size)}\n${this.t('lineMarksNav')}`, onclick: () => this.manageLineMarks() }, el('span', { class: 'cr-mark-dot' }), String(lm.size)));
    }
    const key = scopes.map((s) => s.start).join(',');
    if (key !== this._scopeKey) {
      this._scopeKey = key;
      this.emit('scopeChange', { scopes });
    }
  }

  // ---- structure (brackets, folds, scopes) in the background

  _startStructure(viewState) {
    const doc = this.doc;
    const it = analyzeSteps(doc, this.tok, { chunk: 4000 });
    this._job = it;
    if (viewState) this._pendingFolds = viewState.folds || [];
    const step = () => {
      if (this._job !== it || this.disposed) return;
      const t0 = performance.now();
      let r = it.next();
      while (!r.done && performance.now() - t0 < 12) r = it.next();
      if (r.done) {
        this.structure = r.value;
        this._job = null;
        this._applyPendingFolds();
        this._afterCursorMove('structure');
        this._bump();
        this._updateCrumbs();
        this.emit('structure', { structure: this.structure });
        return;
      }
      setTimeout(step, 0);
    };
    if (doc.lineCount <= 6000) {
      let r = it.next();
      while (!r.done) r = it.next();
      this.structure = r.value;
      this._job = null;
      this._applyPendingFolds();
      this.emit('structure', { structure: this.structure });
    } else setTimeout(step, 0);
  }

  // ---------------------------------------------------------------- events from the DOM

  _wire() {
    const sc = this.scroller;
    sc.addEventListener('scroll', () => {
      this.hover.onScroll();
      this._scheduleRender(false);
      this.emit('scroll', { scrollTop: sc.scrollTop, scrollLeft: sc.scrollLeft });
    }, { passive: true });
    this.root.addEventListener('mousedown', (ev) => this._onMouseDown(ev));
    this.root.addEventListener('mouseup', (ev) => {
      if (ev.button === 3) {
        ev.preventDefault();
        this.goBack();
      } else if (ev.button === 4) {
        ev.preventDefault();
        this.goForward();
      }
    });
    this.main.addEventListener('mousemove', (ev) => this._onMouseMove(ev));
    this.main.addEventListener('mouseleave', (ev) => {
      this.main.classList.remove('cr-gutter-hot');
      this.hover.onLeave(ev);
      this._setLink(null);
    });
    this.main.addEventListener('dblclick', (ev) => this._onDblClick(ev));
    this.main.addEventListener('contextmenu', (ev) => this._onContextMenu(ev));
    this.stickyEl.addEventListener('mousedown', (ev) => {
      const row = ev.target.closest('[data-sticky]');
      if (!row) return;
      ev.preventDefault();
      ev.stopPropagation();
      const line = Number(row.dataset.sticky);
      this._pushHistory();
      this.setSelection({ line, ch: 0 }, null, { reveal: false, reason: 'sticky' });
      this.reveal(line, { align: 'top' });
      this.focus();
    });
    this.input.addEventListener('keydown', (ev) => this._onKeyDown(ev));
    this.input.addEventListener('keyup', (ev) => {
      if (ev.key === 'Control' || ev.key === 'Meta') this.hover.onModifier(false);
    });
    this.input.addEventListener('focus', () => {
      this.focused = true;
      this.root.classList.add('cr-focused');
      this.emit('focus', {});
    });
    this.input.addEventListener('blur', () => {
      this.focused = false;
      this.root.classList.remove('cr-focused');
      this.keymap.reset();
      this.emit('blur', {});
    });
    this.input.addEventListener('copy', (ev) => {
      const text = this.getSelectedText() || (this.options.copyLineWhenEmpty !== false && this.doc ? this.doc.getLine(this.sel.head.line) + '\n' : '');
      const cev = this.emit('copy', { text });
      if (cev.defaultPrevented) {
        ev.preventDefault();
        return;
      }
      ev.clipboardData.setData('text/plain', cev.text);
      ev.preventDefault();
    });
    this._onWinMove = (ev) => this._onDragMove(ev);
    this._onWinUp = (ev) => this._onDragEnd(ev);
  }

  // Map a screen point to a position. Returns { pos, area, row, overText }.
  posFromPoint(x, y) {
    if (!this.doc) return null;
    const sr = this.scroller.getBoundingClientRect();
    const sy = y - sr.top + this.scroller.scrollTop;
    const hit = this.layout.hitAtY(sy);
    let line = hit.line;
    if (sy < 0) line = this.layout.visible[0] || 1;
    if (sy > this.layout.height) line = this.layout.visible[this.layout.visible.length - 1] || 1;
    const text = this.doc.getLine(line);
    const row = this.rows.get(line);
    let ch = null;
    let overText = false;
    let area = 'code';
    if (row) {
      const gutter = row.querySelector('.cr-gutter');
      const gr = gutter.getBoundingClientRect();
      if (x < gr.right) area = 'gutter';
      const c = caretFromPoint(this.root.getRootNode(), Math.max(x, gr.right + 1), y);
      if (c && c.node) {
        const span = c.node.nodeType === 3 ? c.node.parentElement : c.node;
        const owner = span && span.closest ? span.closest('.cr-line') : null;
        if (owner === row && span.dataset && span.dataset.s != null) {
          ch = Number(span.dataset.s) + (c.node.nodeType === 3 ? c.offset : c.offset ? span.textContent.length : 0);
          const sr2 = span.getBoundingClientRect();
          overText = x >= sr2.left && x <= sr2.right && y >= sr2.top && y <= sr2.bottom;
        }
      }
      if (ch == null) {
        // The browser could not tell (or answered with the shadow host): measure the spans
        const hit2 = x > gr.right ? this._chFromSpans(row, x, y) : null;
        if (hit2) {
          ch = hit2.ch;
          overText = hit2.over;
        } else {
          const segs = row.querySelectorAll('.cr-code > [data-s]');
          const last = segs[segs.length - 1];
          ch = last && x > last.getBoundingClientRect().right ? text.length : x <= gr.right ? 0 : text.length;
        }
      }
    } else ch = 0;
    if (!hit.inLine && sy >= 0 && sy <= this.layout.height) area = 'zone';
    return { pos: { line, ch: Math.max(0, Math.min(text.length, ch)) }, area, row, overText };
  }

  // Column under x on a drawn row, from the spans' rectangles (binary search in the span)
  _chFromSpans(row, x, y) {
    for (const s of row.querySelectorAll('.cr-code > [data-s]')) {
      const r = s.getBoundingClientRect();
      if (x < r.left || x > r.right) continue;
      const node = s.firstChild;
      const start = Number(s.dataset.s);
      if (!node) return { ch: start, over: false };
      const range = document.createRange();
      let lo = 0;
      let hi = node.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        range.setStart(node, mid);
        range.setEnd(node, mid + 1);
        const cr = range.getBoundingClientRect();
        if (x < cr.left + cr.width / 2) hi = mid;
        else lo = mid + 1;
      }
      return { ch: start + lo, over: y >= r.top && y <= r.bottom };
    }
    return null;
  }

  // Screen rectangle of characters on a line (or null when the line is not drawn)
  rangeRect(line, start, end) {
    const row = this.rows.get(line);
    if (!row) return null;
    const segs = [...row.querySelectorAll('.cr-code > [data-s]')];
    const loc = (ch) => {
      for (const s of segs) {
        const a = Number(s.dataset.s);
        const len = s.textContent.length;
        if (ch >= a && ch <= a + len && s.firstChild) return { node: s.firstChild, offset: ch - a };
      }
      return null;
    };
    const a = loc(start);
    const b = loc(Math.max(start, end));
    if (!a || !b) {
      const code = row.querySelector('.cr-code');
      return code ? code.getBoundingClientRect() : row.getBoundingClientRect();
    }
    const r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset);
    const rect = r.getBoundingClientRect();
    return rect.width || rect.height ? rect : row.getBoundingClientRect();
  }

  // Is the event on one of this reader's own parts matching sel? A reader shown inside another
  // reader's zone (the peek preview) sits inside that zone, so closest() alone finds the outer one
  hits(target, sel) {
    const e = target && target.closest ? target.closest(sel) : null;
    return !!e && !e.contains(this.root);
  }

  _onMouseDown(ev) {
    if (!this.doc) return;
    if (this.flash.active) this.flash.stop();
    if (this.hits(ev.target, '.cr-widget, .cr-zone, .cr-vbar, .cr-crumbs')) return;
    if (ev.button !== 0) {
      if (ev.button === 2) this.focus();
      return;
    }
    // Fold controls and placeholders
    const foldEl = ev.target.closest('[data-fold]');
    if (foldEl) {
      ev.preventDefault();
      this.toggleFold(Number(foldEl.dataset.fold));
      this.focus();
      return;
    }
    const ph = ev.target.closest('[data-unfold]');
    if (ph) {
      ev.preventDefault();
      this.unfold(Number(ph.dataset.unfold));
      this.focus();
      return;
    }
    const p = this.posFromPoint(ev.clientX, ev.clientY);
    if (!p || p.area === 'zone') return;
    ev.preventDefault();
    this.focus();
    const decoEl = ev.target.closest('[data-deco]');
    if (decoEl) {
      const d = this._decoByUid(decoEl.dataset.deco);
      const item = decoEl.dataset.after != null && d ? d.after[Number(decoEl.dataset.after)] : null;
      const dev = this.emit('decorationClick', { decoration: d, item, line: p.pos.line, originalEvent: ev });
      if (dev.defaultPrevented) return;
    }
    if (p.area === 'gutter') {
      // Alt+click on the gutter marks the line, or unmarks it
      if (ev.altKey) {
        ev.preventDefault();
        this.toggleLineMark(p.pos.line);
        return;
      }
      const gev = this.emit('gutterClick', { line: p.pos.line, decorations: this.decorationsAt(p.pos.line), originalEvent: ev });
      if (gev.defaultPrevented) return;
      // Select whole lines from the gutter
      const lineEnd = p.pos.line < this.doc.lineCount ? { line: p.pos.line + 1, ch: 0 } : { line: p.pos.line, ch: this.doc.getLine(p.pos.line).length };
      if (ev.shiftKey) {
        const a = this.sel.anchor;
        if (p.pos.line >= a.line) this.setSelection({ line: a.line, ch: 0 }, lineEnd, { reason: 'gutter' });
        else this.setSelection(a.line < this.doc.lineCount ? { line: a.line + 1, ch: 0 } : a, { line: p.pos.line, ch: 0 }, { reason: 'gutter' });
      } else this.setSelection({ line: p.pos.line, ch: 0 }, lineEnd, { reason: 'gutter' });
      this._drag = { mode: 'line', origin: p.pos.line };
      window.addEventListener('mousemove', this._onWinMove);
      window.addEventListener('mouseup', this._onWinUp);
      return;
    }
    const word = this.wordAt(p.pos);
    const cev = this.emit('click', { pos: p.pos, word: word ? word.text : '', wordRange: word, token: this.tokenAt(p.pos), area: p.area, overText: p.overText, originalEvent: ev, detail: ev.detail });
    if (cev.defaultPrevented) return;
    const mod = ev.ctrlKey || ev.metaKey;
    const nav = this.options.navigateOnClick;
    if (word && p.overText && ev.detail === 1 && !ev.shiftKey && ((nav === 'mod' && mod) || (nav === 'click' && !mod))) {
      this.setSelection(p.pos, p.pos, { reveal: false, reason: 'click' });
      // The Ctrl-hover card has done its job; leaving it up puts it next to the place jumped to
      this.hover.hide(true);
      this.goToDefinition(p.pos);
      return;
    }
    // 元のコードをダブルクリックしたら、開いているピークは閉じる（ピークの中の押下はここまで来ない）
    if (ev.detail === 2 && this.peekWidget) this.closePeek();
    if (ev.detail === 2 && word) {
      this.setSelection({ line: p.pos.line, ch: word.start }, { line: p.pos.line, ch: word.end }, { reveal: false, reason: 'dblclick' });
      this._drag = { mode: 'word', origin: { from: { line: p.pos.line, ch: word.start }, to: { line: p.pos.line, ch: word.end } } };
    } else if (ev.detail >= 3) {
      const end = p.pos.line < this.doc.lineCount ? { line: p.pos.line + 1, ch: 0 } : { line: p.pos.line, ch: this.doc.getLine(p.pos.line).length };
      this.setSelection({ line: p.pos.line, ch: 0 }, end, { reveal: false, reason: 'tripleclick' });
      this._drag = { mode: 'line', origin: p.pos.line };
    } else {
      if (ev.shiftKey) this.setSelection(this.sel.anchor, p.pos, { reveal: false, reason: 'click' });
      else this.setSelection(p.pos, p.pos, { reveal: false, reason: 'click' });
      this._drag = { mode: 'char' };
    }
    window.addEventListener('mousemove', this._onWinMove);
    window.addEventListener('mouseup', this._onWinUp);
  }

  _onDragMove(ev) {
    if (!this._drag) return;
    this._lastDrag = ev;
    const p = this.posFromPoint(ev.clientX, ev.clientY);
    if (p) this._dragTo(p.pos);
    // Scroll while dragging past the edges
    const r = this.scroller.getBoundingClientRect();
    const dy = ev.clientY < r.top + 4 ? ev.clientY - r.top - 4 : ev.clientY > r.bottom - 4 ? ev.clientY - r.bottom + 4 : 0;
    clearInterval(this._dragScroll);
    if (dy) {
      this._dragScroll = setInterval(() => {
        this.scroller.scrollTop += dy;
        const q = this.posFromPoint(this._lastDrag.clientX, this._lastDrag.clientY);
        if (q) this._dragTo(q.pos);
      }, 30);
    }
  }

  _dragTo(pos) {
    const d = this._drag;
    if (d.mode === 'char') this.setSelection(this.sel.anchor, pos, { reveal: false, reason: 'drag' });
    else if (d.mode === 'word') {
      const w = this.wordAt(pos);
      const f = w ? { line: pos.line, ch: w.start } : pos;
      const t = w ? { line: pos.line, ch: w.end } : pos;
      if (cmpPos(f, d.origin.from) < 0) this.setSelection(d.origin.to, f, { reveal: false, reason: 'drag' });
      else this.setSelection(d.origin.from, cmpPos(t, d.origin.to) > 0 ? t : d.origin.to, { reveal: false, reason: 'drag' });
    } else if (d.mode === 'line') {
      const o = d.origin;
      const endOf = (l) => (l < this.doc.lineCount ? { line: l + 1, ch: 0 } : { line: l, ch: this.doc.getLine(l).length });
      if (pos.line >= o) this.setSelection({ line: o, ch: 0 }, endOf(pos.line), { reveal: false, reason: 'drag' });
      else this.setSelection(endOf(o), { line: pos.line, ch: 0 }, { reveal: false, reason: 'drag' });
    }
  }

  _onDragEnd() {
    clearInterval(this._dragScroll);
    this._drag = null;
    window.removeEventListener('mousemove', this._onWinMove);
    window.removeEventListener('mouseup', this._onWinUp);
    this.emit('selectionEnd', { selection: this.getSelection(), text: this.getSelectedText() });
  }

  _onMouseMove(ev) {
    if (!this.doc) return;
    const overGutter = !!ev.target.closest('.cr-gutter');
    this.main.classList.toggle('cr-gutter-hot', overGutter);
    if (this._drag) return;
    this.hover.onMove(ev);
  }

  _onDblClick(ev) {
    // handled in mousedown via ev.detail; still emit for hosts. A double-click in a zone (a peek panel's
    // own reader) belongs to that reader, not to this one
    if (this.hits(ev.target, '.cr-widget, .cr-zone')) return;
    const p = this.posFromPoint(ev.clientX, ev.clientY);
    if (p) this.emit('dblclick', { pos: p.pos, word: (this.wordAt(p.pos) || {}).text || '', originalEvent: ev });
  }

  _onContextMenu(ev) {
    // A right-click in a zone (a peek panel's own reader) opens only that reader's menu
    if (!this.options.contextMenu || this.hits(ev.target, '.cr-widget, .cr-zone')) return;
    const p = this.posFromPoint(ev.clientX, ev.clientY);
    if (!p) return;
    // Keep a selection the click falls inside; otherwise move the cursor there
    const s = this.getSelection();
    const inside = !s.empty && cmpPos(p.pos, s.from) >= 0 && cmpPos(p.pos, s.to) <= 0;
    if (!inside) this.setSelection(p.pos, p.pos, { reveal: false, reason: 'contextmenu' });
    const word = this.wordAt(p.pos);
    const items = this.menu.defaultItems(p.pos, word);
    const cev = this.emit('contextMenu', { pos: p.pos, word: word ? word.text : '', items, originalEvent: ev });
    if (cev.defaultPrevented) return;
    ev.preventDefault();
    // The hover card would sit under the menu: close it (and do not open one while the menu is up)
    this.hover.hide(true);
    this.menu.show(ev.clientX, ev.clientY, cev.items, p.pos);
  }

  _keyContext() {
    return {
      reader: this,
      findOpen: this.find.isOpen(),
      quickOpen: this.quick.isOpen(),
      peekOpen: !!this.peekWidget,
      hoverOpen: this.hover.isVisible(),
      menuOpen: this.menu.isOpen(),
      hasSelection: !this.getSelection().empty,
      embedded: !!this.parent,
    };
  }

  _onKeyDown(ev) {
    // While flash jump is on, it gets every key
    if (this.flash.active) {
      if (this.flash.key(ev)) ev.preventDefault();
      return;
    }
    if (ev.key === 'Control' || ev.key === 'Meta') {
      this.hover.onModifier(true);
      return;
    }
    if (ev.isComposing) return;
    const stroke = eventStroke(ev);
    if (!stroke) return;
    const kev = this.emit('keydown', { stroke, originalEvent: ev });
    if (kev.defaultPrevented) {
      ev.preventDefault();
      return;
    }
    if (stroke === 'Backspace' && this.keymap.pending.length) {
      ev.preventDefault();
      this._keyHintBack();
      return;
    }
    const r = this.keymap.resolve(stroke, this._keyContext());
    if (!r || !r.pending) this._hideKeyHint();
    if (!r) {
      // Let the browser handle copy (Ctrl+C) itself
      return;
    }
    if (r.pending) {
      ev.preventDefault();
      this._showKeyHint();
      return;
    }
    const b = r.binding;
    if (b.command === 'copy' && (stroke === 'Ctrl+C' || stroke === 'Meta+C')) {
      // the native copy event fills the clipboard
      this._syncInput(true);
      return;
    }
    ev.preventDefault();
    try {
      this.runCommand(b.command, b.args);
    } catch (e) {
      this._error(e);
    }
  }

  // The hidden textarea holds the selected text so the browser copy command works
  _syncInput(force) {
    const t = this.focused || force ? this.getSelectedText() : '';
    const v = t.length > 2000000 ? t.slice(0, 2000000) : t || ' ';
    if (this.input.value !== v) this.input.value = v;
    if (this.focused || force) {
      try {
        this.input.setSelectionRange(0, v.length);
      } catch {
        /* not focusable yet */
      }
    }
  }

  _decoByUid(uid) {
    for (const list of this.decoOwners.values()) for (const d of list) if (d.uid === uid) return d;
    return null;
  }

  // ---- after the cursor moves: occurrences, bracket match, crumbs, active guide

  _afterCursorMove(reason) {
    clearTimeout(this._occTimer);
    this.emit('cursorChange', { pos: { ...this.sel.head }, reason });
    this.emit('selectionChange', { selection: this.getSelection(), reason });
    this._updateBracketMatch();
    this._updateActiveGuide();
    if (this.scrollbar) this.scrollbar.invalidate();
    this._occTimer = setTimeout(() => this._updateOccurrences(), 120);
    clearTimeout(this._crumbTimer);
    this._crumbTimer = setTimeout(() => this._updateCrumbs(), 60);
    if (reason !== 'hover') this.hover.onCursorMove(reason);
  }

  _updateBracketMatch() {
    this.bracketMatch = null;
    if (!this.options.bracketMatching || !this.doc) return;
    const { line, ch } = this.sel.head;
    for (const c of [ch, ch - 1]) {
      const m = this.structure.pairs.get(`${line}:${c}`);
      if (m) {
        this.bracketMatch = [{ line, ch: c }, m];
        return;
      }
    }
  }

  _updateActiveGuide() {
    const prev = this.activeGuide;
    this.activeGuide = null;
    if (!this.options.indentGuides || !this.doc) return;
    const scopes = this.scopesAt(this.sel.head.line);
    const sc = scopes[scopes.length - 1];
    if (sc) {
      const col = Math.max(0, this.doc.indentOf(sc.open, this.options.tabSize));
      this.activeGuide = { col, from: sc.open, to: sc.end };
    }
    if (JSON.stringify(prev) !== JSON.stringify(this.activeGuide)) this._bump();
  }

  // Pinned word highlights: find every pinned word in this document. quiet: do not redraw yet
  _updatePins(quiet) {
    const had = this.pinMatches.length;
    this.pinMatches = [];
    this.pinByLine = null;
    if (this.doc && this.wordHighlights) {
      for (const w of this.wordHighlights.list) {
        const r = this.doc.search(w.text, { wholeWord: w.whole, caseSensitive: true, limit: 5000 });
        for (const m of r.matches) this.pinMatches.push({ ...m, color: w.color % HIGHLIGHT_COLORS, text: w.text });
      }
      const byLine = new Map();
      for (const m of this.pinMatches) {
        if (!byLine.has(m.line)) byLine.set(m.line, []);
        byLine.get(m.line).push(m);
      }
      this.pinByLine = byLine;
    }
    if (quiet) return;
    this._updateCrumbs();
    if (!had && !this.pinMatches.length) return;
    this._bump();
    if (this.scrollbar) this.scrollbar.invalidate();
  }

  // The list of pinned words: type a word and Enter to pin it; choose a word to go to its next
  // place in this file; Delete or × removes it
  manageHighlights() {
    const wh = this.wordHighlights;
    this.quick.show({
      placeholder: this.t('highlightsPlaceholder'),
      resume: () => this.manageHighlights(),
      value: '',
      filter: false,
      emptyText: this.t('highlightsEmpty'),
      items: (q) => {
        const t = q.trim();
        const words = wh.list.filter((w) => !t || w.text.toLowerCase().includes(t.toLowerCase()));
        const out = [];
        if (t && !wh.find(t) && t.length <= 200 && !t.includes('\n')) out.push({ label: this.t('pinHighlight', t), add: t });
        const h = this.sel.head;
        for (const w of words) {
          const same = this.pinMatches.filter((m) => m.text === w.text).sort((a, b) => a.line - b.line || a.start - b.start);
          // カーソルがこの単語の上なら、何番目か（3/25）
          const at = same.findIndex((m) => m.line === h.line && m.start <= h.ch && h.ch <= m.end);
          const detail = !this.doc ? '' : at >= 0 ? this.t('highlightsAt', at + 1, same.length) : this.t('highlightsCount', same.length);
          out.push({
            label: w.text, word: w.text, swatch: w.color, removable: true, detail,
            // 前・次の場所へ。押しても一覧は閉じず、続けて押すと順に進む（何番目かも変わる）
            buttons: same.length ? [
              { label: '↑', title: this.t('highlightPrev'), key: 'Shift+F8', run: () => this.nextHighlight(w.text, -1, { quiet: true }) },
              { label: '↓', title: this.t('highlightNext'), key: 'F8', run: () => this.nextHighlight(w.text, 1, { quiet: true }) },
            ] : [],
          });
        }
        if (!t && wh.size > 1) out.push({ label: this.t('clearHighlights', wh.size), clear: true });
        return out;
      },
      onDelete: (it) => wh.remove(it.word),
      onAccept: (it, q) => {
        if (!it) {
          const t = q.trim();
          if (t && !wh.find(t)) wh.add(t);
          return;
        }
        if (it.add) wh.add(it.add);
        else if (it.clear) wh.clear();
        else if (it.word) this.nextHighlight(it.word);
      },
    });
  }

  // Go to the next (dir 1) or previous (dir -1) place of a pinned word in this file, wrapping
  // around. text: that word; without it, the pinned word under the cursor, or else any pinned word
  nextHighlight(text, dir = 1, opts = {}) {
    const h = this.sel.head;
    if (!text) {
      const under = this.pinMatches.find((m) => m.line === h.line && m.start <= h.ch && h.ch <= m.end);
      text = under ? under.text : null;
    }
    const list = this.pinMatches.filter((m) => !text || m.text === text).sort((a, b) => a.line - b.line || a.start - b.start);
    if (!list.length) {
      this.showMessage(this.t(this.wordHighlights.size ? 'highlightsNoneHere' : 'highlightsEmpty'));
      return false;
    }
    const after = (x) => x.line > h.line || (x.line === h.line && x.start > h.ch);
    const before = (x) => x.line < h.line || (x.line === h.line && x.end < h.ch);
    const m = dir > 0 ? list.find(after) || list[0] : [...list].reverse().find(before) || list[list.length - 1];
    this.navigate({ line: m.line, ch: m.start, endCh: m.end }, { reason: 'highlight' });
    const same = list.filter((x) => x.text === m.text);
    // 一覧から動かすときは、一覧の行に何番目かが出るので、知らせは出さない
    if (!opts.quiet) this.showMessage(`${m.text}  ${same.indexOf(m) + 1}/${same.length}`);
    return true;
  }

  // ---- line marks

  // Which lines of this file are marked. A mark whose text is no longer on its line goes to the nearest
  // line with that text (the file changed); one with no such line stays where it was
  _updateLineMarks(quiet) {
    const had = this.markedLines.size;
    this.markedLines = new Set();
    if (this.doc && this.lineMarks) {
      for (const m of this.lineMarks.inFile(this.doc.uri)) {
        let line = Math.min(m.line, this.doc.lineCount);
        const same = (l) => m.text && this.doc.getLine(l).trim() === m.text.trim();
        if (m.text && !same(line)) {
          for (let d = 1; d <= 300; d++) {
            if (line - d >= 1 && same(line - d)) { line -= d; break; }
            if (line + d <= this.doc.lineCount && same(line + d)) { line += d; break; }
          }
          if (line !== m.line && same(line)) this.lineMarks.move(m, line);
        }
        this.markedLines.add(line);
      }
    }
    if (quiet) return;
    this._updateCrumbs();
    if (!had && !this.markedLines.size) return;
    this._bump();
    if (this.scrollbar) this.scrollbar.invalidate();
  }

  // Mark the line (the cursor's by default), or unmark it
  toggleLineMark(line = this.sel.head.line) {
    if (!this.doc) return false;
    return this.lineMarks.toggle(this.doc.uri, line, this.doc.getLine(line));
  }

  // Go to the next (dir 1) or previous (dir -1) marked line of this file, wrapping around
  nextLineMark(dir = 1) {
    const lines = [...this.markedLines].sort((a, b) => a - b);
    if (!lines.length) {
      this.showMessage(this.t(this.lineMarks.size ? 'lineMarksNoneHere' : 'lineMarksEmpty'));
      return false;
    }
    const h = this.sel.head.line;
    const to = dir > 0 ? lines.find((l) => l > h) ?? lines[0] : [...lines].reverse().find((l) => l < h) ?? lines[lines.length - 1];
    this.navigate({ line: to, ch: 0 }, { reason: 'mark' });
    this.showMessage(`◆ ${lines.indexOf(to) + 1}/${lines.length}`);
    return true;
  }

  // The list of marked lines in every file: Enter goes there, Delete or × removes one (the list stays
  // open), and the last rows remove those of this file or all
  manageLineMarks() {
    const lm = this.lineMarks;
    this.quick.show({
      placeholder: this.t('lineMarksPlaceholder'),
      resume: () => this.manageLineMarks(),
      emptyText: this.t('lineMarksEmpty'),
      items: () => {
        const out = lm.list.map((m) => ({ label: `${m.uri.split('/').pop()}:${m.line}`, detail: (m.text || '').trim().slice(0, 120), title: `${m.uri}:${m.line}`, mark: m, removable: true, kindShort: '◆' }));
        const here = this.doc ? lm.inFile(this.doc.uri).length : 0;
        if (here && here < lm.size) out.push({ label: this.t('clearLineMarksHere', here), clearHere: true });
        if (lm.size > 1) out.push({ label: this.t('clearLineMarks', lm.size), clearAll: true });
        return out;
      },
      preview: (it) => (it.mark ? { uri: it.mark.uri, line: it.mark.line } : null),
      onDelete: (it) => lm.remove(it.mark.uri, it.mark.line),
      onAccept: (it) => {
        if (!it) return;
        if (it.clearHere) lm.clear(this.doc.uri);
        else if (it.clearAll) lm.clear();
        else if (it.mark) this.navigate({ uri: it.mark.uri, line: it.mark.line, ch: 0 }, { reason: 'mark' });
      },
    });
  }

  // The word at the cursor, or the selected text on one line: what to pin. null if nothing
  highlightTarget() {
    const s = this.getSelection();
    if (!s.empty) {
      const t = this.getSelectedText();
      return s.from.line === s.to.line && t.trim() && t.length <= 200 ? t : null;
    }
    const w = this.wordAt(s.head);
    return w ? w.text : null;
  }

  // Pin the word at the cursor (or the selection) with a color, or unpin it
  toggleWordHighlight(text = this.highlightTarget()) {
    if (!text) return false;
    return this.wordHighlights.toggle(text);
  }

  _updateOccurrences() {
    const prev = this.occurrences;
    this.occurrences = [];
    this.occByLine = null;
    if (this.options.occurrences && this.doc) {
      const s = this.getSelection();
      let query = '';
      let whole = true;
      if (s.empty) {
        const w = this.wordAt(s.head);
        const tk = this.tokenAt(s.head) || this.tokenAt({ line: s.head.line, ch: Math.max(0, s.head.ch - 1) });
        if (w && !(tk && /^(comment|string)/.test(tk.type || '')) && !/^\d/.test(w.text)) query = w.text;
      } else if (s.from.line === s.to.line) {
        const t = this.getSelectedText();
        if (t.trim() && t.length <= 200) {
          query = t;
          whole = /^\w+$/.test(t);
        }
      }
      if (query) {
        const r = this.doc.search(query, { wholeWord: whole, caseSensitive: true, limit: 5000 });
        if (r.matches.length > 1 || !s.empty) this.occurrences = r.matches;
      }
    }
    const byLine = new Map();
    for (const m of this.occurrences) {
      if (!byLine.has(m.line)) byLine.set(m.line, []);
      byLine.get(m.line).push(m);
    }
    this.occByLine = byLine;
    if (prev.length || this.occurrences.length) {
      this._bump();
      if (this.scrollbar) this.scrollbar.invalidate();
    }
  }

  // Called by the find widget
  setSearchHits(matches, current) {
    const byLine = new Map();
    for (const m of matches) {
      if (!byLine.has(m.line)) byLine.set(m.line, []);
      byLine.get(m.line).push(m);
    }
    this.searchHits = { matches, current, byLine };
    this._bump();
    if (this.scrollbar) this.scrollbar.invalidate();
  }

  _setLink(range) {
    const a = this.linkRange;
    if ((a && range && a.line === range.line && a.start === range.start && a.end === range.end) || (!a && !range)) return;
    this.linkRange = range;
    this._bump();
  }

  _error(e) {
    if (this.events && this.events.has('error')) this.events.emit('error', { reader: this, error: e });
    else console.error(e);
  }
}

let decoSeq = 0;

function normalizeDeco(d, owner, i) {
  if (!d || !(d.line >= 1)) return null;
  const line = Math.floor(d.line);
  const endLine = Math.max(line, Math.floor(d.endLine || line));
  const ranges = [];
  for (const r of d.ranges || []) {
    if (!r) continue;
    if (r.from && r.to) {
      for (let l = r.from.line; l <= r.to.line; l++) ranges.push({ line: l, start: l === r.from.line ? r.from.ch : 0, end: l === r.to.line ? r.to.ch : 1e9, className: r.className || '' });
    } else ranges.push({ line: r.line || line, start: r.start | 0, end: r.end == null ? 1e9 : r.end, className: r.className || '' });
  }
  const after = d.after ? (Array.isArray(d.after) ? d.after : [d.after]).filter(Boolean) : [];
  return {
    ...d,
    uid: `${owner}#${i}#${++decoSeq}`,
    owner,
    line,
    endLine,
    ranges,
    after,
  };
}

export function dedupeLocations(list) {
  const seen = new Set();
  const out = [];
  for (const l of list) {
    if (!l || !(l.line >= 1)) continue;
    const k = `${l.uri || ''}:${l.line}:${l.ch || 0}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(l);
  }
  return out;
}

export { isWordChar, registerLanguage, getLanguage, detectLanguage, languageIds };
