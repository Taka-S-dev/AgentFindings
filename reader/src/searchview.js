// SearchView: search across files, with the results grouped by file (and by function).
//
//   const sv = new SearchView(host, { search: async (q) => { ...; q.onFile({ path, matches }); return { capped } } });
//   sv.on('open', (ev) => reader.open(ev.path, { line: ev.line, ch: ev.ch, endCh: ev.endCh }));
//
// The search itself is a provider: `search({ query, regex, caseSensitive, wholeWord, include,
// exclude, encoding, signal, onFile })` calls onFile({ path, encoding?, matches: [{ line, text, ranges:
// [{ start, end }], scope?: { name, line } }] }) as files are found and resolves to
// { capped?, error?, timedOut? }. A match with `scope` is shown under a row with the function's name.
//
// - Results show while the search runs; a new search cancels the old one (AbortSignal)
// - Up to 10 searches are kept as tabs
// - A filter over the results: `foo bar` (both), `foo|bar` (either), `-foo` (not),
//   `file:x` / `path:x` (by file name / path), `-file:x` / `-path:x`
// - Host toggles (opts.toggles: [{ id, label, title, test(match, file) }]) narrow the results;
//   host marks (opts.marks(file, match) -> [{ text, className, title }]) label rows
// - Keyboard: Enter searches, Up/Down in the list, Enter opens, Left/Right fold a file

import { Emitter } from './events.js';
import { el, clear } from './dom.js';
import { installStyles } from './styles.js';
import { MESSAGES_EN, format } from './i18n.js';
import { defaultIcon, chevron, symbolIcon } from './icons.js';
import { FolderScope } from './folderscope.js';

const MAX_TABS = 10;
const MAX_ROWS = 4000;

export function parseResultFilter(src) {
  const terms = [];
  for (const raw of String(src || '').trim().split(/\s+/).filter(Boolean)) {
    let t = raw;
    let not = false;
    if (t.startsWith('-') && t.length > 1) {
      not = true;
      t = t.slice(1);
    }
    let field = 'text';
    const m = /^(file|path):(.*)$/i.exec(t);
    if (m) {
      field = m[1].toLowerCase();
      t = m[2];
    }
    if (!t) continue;
    terms.push({ not, field, any: t.toLowerCase().split('|').filter(Boolean) });
  }
  return terms;
}

export function matchesFilter(terms, path, text) {
  const name = path.split('/').pop().toLowerCase();
  const p = path.toLowerCase();
  const tx = String(text || '').toLowerCase();
  for (const t of terms) {
    const hay = t.field === 'file' ? name : t.field === 'path' ? p : tx;
    const hit = t.any.some((a) => hay.includes(a));
    if (hit === t.not) return false;
  }
  return true;
}

// The name shown for a file's encoding
const ENC_LABEL = { shift_jis: 'Shift_JIS', 'euc-jp': 'EUC-JP', 'utf-16le': 'UTF-16', 'utf-16be': 'UTF-16BE' };
function encLabel(e) {
  return ENC_LABEL[e] || String(e || '').split('（')[0];
}

export class SearchView {
  constructor(host, opts = {}) {
    this.host = host;
    this.opts = opts;
    this.msg = { ...MESSAGES_EN, ...(opts.messages || {}) };
    this.events = new Emitter((e) => console.error(e));
    this.tabs = [];
    this.active = -1;
    this.seq = 0;
    this.flags = { caseSensitive: false, wholeWord: false, regex: false };
    this.groupByFunction = opts.groupByFunction !== false;
    this.toggleOn = new Set();
    installStyles(host.getRootNode && host.getRootNode() instanceof ShadowRoot ? host.getRootNode() : document);
    this._build();
  }

  t(key, ...args) {
    return format(this.msg[key] ?? key, ...args);
  }

  on(type, fn, o) {
    return this.events.on(type, fn, o);
  }

  setTheme(theme) {
    this.root.classList.toggle('cr-theme-dark', theme === 'dark');
    this.root.classList.toggle('cr-theme-light', theme === 'light');
  }

  // Put text in the box and focus it (and search right away when run is true)
  focus(query, run) {
    if (query != null) this.input.value = query;
    this.input.focus();
    this.input.select();
    if (run && this.input.value) this.search();
  }

  dispose() {
    for (const tab of this.tabs) if (tab.ac) tab.ac.abort();
    this.scope.dispose();
    this.events.clear();
    this.root.remove();
  }

  // ---- building

  _build() {
    const o = this.opts;
    this.root = el('div', { class: `cr-search cr-theme-${o.theme || 'dark'}`, role: 'search' });
    const toggle = (key, label, title) => {
      const b = el('button', { class: 'cr-toggle', title, 'aria-label': title, 'aria-pressed': 'false', onclick: () => {
        this.flags[key] = !this.flags[key];
        b.setAttribute('aria-pressed', String(this.flags[key]));
        if (this.input.value) this.search({ replace: true });
      } }, label);
      return b;
    };
    this.input = el('input', { type: 'text', class: 'cr-s-input', placeholder: this.t('searchPlaceholder'), 'aria-label': this.t('search'), spellcheck: 'false' });
    this.input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        this.search({ newTab: ev.altKey });
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        this.list.focus();
        this._move(1);
      } else if (ev.key === 'ArrowUp' && this.history && this.history.length) {
        ev.preventDefault();
        this.histPos = Math.min(this.history.length - 1, (this.histPos ?? -1) + 1);
        this.input.value = this.history[this.histPos];
      }
    });
    const caseB = toggle('caseSensitive', 'Aa', this.t('matchCase'));
    const wordB = toggle('wholeWord', 'ab', this.t('wholeWord'));
    const reB = toggle('regex', '.*', this.t('useRegex'));
    this.moreBtn = el('button', { class: 'cr-toggle', title: this.t('searchOptions'), 'aria-label': this.t('searchOptions'), 'aria-pressed': 'false', onclick: () => {
      this.more.hidden = !this.more.hidden;
      this.moreBtn.setAttribute('aria-pressed', String(!this.more.hidden));
    } }, '⋯');
    const box = el('div', { class: 'cr-s-box' }, this.input, caseB, wordB, reB, this.moreBtn);
    this.include = el('input', { type: 'text', class: 'cr-s-input', placeholder: this.t('includeFiles'), 'aria-label': this.t('includeFiles'), spellcheck: 'false' });
    this.exclude = el('input', { type: 'text', class: 'cr-s-input', placeholder: this.t('excludeFiles'), 'aria-label': this.t('excludeFiles'), spellcheck: 'false' });
    this.encoding = el('select', { class: 'cr-s-select', title: this.t('encoding'), 'aria-label': this.t('encoding') },
      (o.encodings || [['auto', 'UTF-8'], ['shift_jis', 'Shift_JIS'], ['euc-jp', 'EUC-JP'], ['utf-16le', 'UTF-16']]).map(([v, l]) => el('option', { value: v }, l)));
    for (const i of [this.include, this.exclude]) i.addEventListener('keydown', (ev) => ev.key === 'Enter' && this.search());
    this.encoding.addEventListener('change', () => this.input.value && this.search({ replace: true }));
    this.more = el('div', { class: 'cr-s-more', hidden: true }, this.include, this.exclude, el('label', { class: 'cr-s-enc' }, this.t('encoding'), this.encoding));
    this.tabsEl = el('div', { class: 'cr-s-tabs' });
    this.status = el('div', { class: 'cr-s-status', 'aria-live': 'polite' });
    this.filter = el('input', { type: 'search', class: 'cr-s-input cr-s-filter', placeholder: this.t('filterResults'), 'aria-label': this.t('filterResults'), title: this.t('filterHelp'), spellcheck: 'false' });
    this.filter.addEventListener('input', () => {
      const tab = this.tabs[this.active];
      if (tab) tab.filter = this.filter.value;
      this._render();
    });
    this.fnBtn = el('button', { class: 'cr-toggle', title: this.t('groupByFunction'), 'aria-label': this.t('groupByFunction'), 'aria-pressed': String(this.groupByFunction), onclick: () => {
      this.groupByFunction = !this.groupByFunction;
      this.fnBtn.setAttribute('aria-pressed', String(this.groupByFunction));
      this._render();
    } }, symbolIcon('call'));
    this.collapseBtn = el('button', { class: 'cr-toggle', title: this.t('collapseAll'), 'aria-label': this.t('collapseAll'), onclick: () => {
      const tab = this.tabs[this.active];
      if (!tab) return;
      const all = tab.files.every((f) => tab.collapsed.has(f.path));
      if (all) tab.collapsed.clear();
      else for (const f of tab.files) tab.collapsed.add(f.path);
      this._render();
    } }, '⊟');
    this.chips = el('div', { class: 'cr-s-chips' });
    for (const tg of o.toggles || []) {
      const c = el('button', { class: 'cr-s-chip', title: tg.title || null, 'aria-pressed': 'false', onclick: () => {
        if (this.toggleOn.has(tg.id)) this.toggleOn.delete(tg.id);
        else this.toggleOn.add(tg.id);
        c.setAttribute('aria-pressed', String(this.toggleOn.has(tg.id)));
        this._render();
      } }, tg.label);
      this.chips.appendChild(c);
    }
    const tools = el('div', { class: 'cr-s-tools' }, this.filter, this.fnBtn, this.collapseBtn);
    this.list = el('div', { class: 'cr-s-list', tabindex: '0', role: 'tree' });
    this.list.addEventListener('keydown', (ev) => this._key(ev));
    this.list.addEventListener('click', (ev) => this._click(ev));
    // Where to search: all folders, or the ones chosen in a fzf-like picker (opts.dirs)
    this.scope = new FolderScope({ dirs: () => (o.dirs ? o.dirs() : []), messages: o.messages, styles: false, onClose: () => this.input.focus() });
    this.scope.root.hidden = !o.dirs;
    this.scope.on('change', (ev) => {
      this.events.emit('pathsChange', { paths: ev.paths });
      if (!this._holdSearch && this.input.value) this.search({ replace: true });
    });
    this.root.append(box, this.scope.root, this.more, this.tabsEl, this.status, tools, this.chips, this.list);
    this.chips.hidden = !(o.toggles && o.toggles.length);
    this.host.appendChild(this.root);
    this._render();
  }

  // ---- where to search

  get paths() {
    return this.scope.paths;
  }

  setPaths(paths, run = true) {
    // run false: only change where to search (the next search uses it)
    this._holdSearch = !run;
    try {
      this.scope.setPaths(paths);
    } finally {
      this._holdSearch = false;
    }
  }

  pickFolders() {
    return this.scope.pick();
  }

  // ---- searching

  async search(o = {}) {
    const query = this.input.value;
    if (!query) return;
    const spec = {
      query,
      ...this.flags,
      include: this.include.value.split(',').map((s) => s.trim()).filter(Boolean),
      exclude: this.exclude.value.split(',').map((s) => s.trim()).filter(Boolean),
      encoding: this.encoding.value,
      paths: [...this.paths],
    };
    this.history = [query, ...(this.history || []).filter((h) => h !== query)].slice(0, 30);
    this.histPos = -1;
    let tab = this.tabs[this.active];
    const reuse = tab && (o.replace || tab.spec.query === query) && !o.newTab;
    if (!reuse) {
      tab = { id: ++this.seq, spec, files: [], count: 0, done: false, collapsed: new Set(), filter: '', ac: null, error: '', capped: false };
      this.tabs.push(tab);
      if (this.tabs.length > MAX_TABS) {
        const old = this.tabs.shift();
        if (old.ac) old.ac.abort();
      }
      this.active = this.tabs.length - 1;
    } else {
      if (tab.ac) tab.ac.abort();
      Object.assign(tab, { spec, files: [], count: 0, done: false, error: '', capped: false });
      tab.collapsed.clear();
    }
    this.filter.value = tab.filter;
    const ac = new AbortController();
    tab.ac = ac;
    tab.started = performance.now();
    this._render();
    this.events.emit('search', { ...spec });
    let pending = false;
    const later = () => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        if (tab.ac === ac) this._render();
      }, 120);
    };
    try {
      const r = (await this.opts.search({ ...spec, signal: ac.signal, onFile: (f) => {
        if (ac.signal.aborted || !f || !f.matches || !f.matches.length) return;
        tab.files.push(f);
        tab.count += f.matches.length;
        later();
      } })) || {};
      if (tab.ac !== ac) return;
      tab.done = true;
      tab.capped = !!r.capped;
      tab.error = r.error || '';
      tab.timedOut = !!r.timedOut;
    } catch (e) {
      if (tab.ac !== ac || ac.signal.aborted) return;
      tab.done = true;
      tab.error = String(e && e.message ? e.message : e);
    }
    tab.ac = null;
    tab.ms = Math.round(performance.now() - tab.started);
    this._render();
    this.events.emit('searchDone', { ...spec, matches: tab.count, files: tab.files.length, capped: tab.capped, error: tab.error });
  }

  // ---- drawing

  _render() {
    this._renderTabs();
    const tab = this.tabs[this.active];
    clear(this.list);
    this.rows = [];
    if (!tab) {
      this.status.textContent = '';
      return;
    }
    const terms = parseResultFilter(tab.filter);
    const tests = (this.opts.toggles || []).filter((tg) => this.toggleOn.has(tg.id));
    let shown = 0;
    let shownFiles = 0;
    let rows = 0;
    for (const f of tab.files) {
      const ms = f.matches.filter((m) => (!terms.length || matchesFilter(terms, f.path, m.text)) && tests.every((tg) => tg.test(m, f)));
      if (!ms.length) continue;
      shown += ms.length;
      shownFiles++;
      if (rows > MAX_ROWS) continue;
      const collapsed = tab.collapsed.has(f.path);
      const name = f.path.split('/').pop();
      const dir = f.path.slice(0, Math.max(0, f.path.length - name.length - 1));
      // UTF-8 でないファイル（Shift_JIS など）には、その文字コードの札
      const enc = f.encoding ? el('span', { class: 'cr-s-enc-badge', title: this.t('encodingBadgeTitle', encLabel(f.encoding)) }, encLabel(f.encoding)) : null;
      this._row({ type: 'file', path: f.path }, 'cr-s-file', [chevron(!collapsed), defaultIcon({ name, dir: false }), el('span', { class: 'cr-ex-name' }, name), el('span', { class: 'cr-ex-detail' }, dir), enc, el('span', { class: 'cr-s-count' }, String(ms.length))], f.path);
      rows++;
      if (collapsed) continue;
      let lastScope = null;
      for (const m of ms) {
        if (this.groupByFunction && m.scope && (!lastScope || lastScope.name !== m.scope.name || lastScope.line !== m.scope.line)) {
          this._row({ type: 'scope', path: f.path, line: m.scope.line, name: m.scope.name }, 'cr-s-scope', [symbolIcon('call'), el('span', null, m.scope.name)], `${m.scope.name} (${f.path}:${m.scope.line})`);
          rows++;
        }
        if (this.groupByFunction && !m.scope && lastScope) {
          this._row({ type: 'scope-out' }, 'cr-s-scope cr-s-outside', [el('span', { class: 'cr-s-f' }, '—'), el('span', null, this.t('outsideFunctions'))], '');
          rows++;
        }
        lastScope = m.scope || null;
        this._row({ type: 'match', path: f.path, line: m.line, ch: m.ranges && m.ranges[0] ? m.ranges[0].start : 0, endCh: m.ranges && m.ranges[0] ? m.ranges[0].end : undefined, match: m, file: f }, `cr-s-match${this.groupByFunction && m.scope ? ' cr-s-in' : ''}`, this._matchContent(f, m), `${f.path}:${m.line}`);
        rows++;
      }
    }
    if (rows > MAX_ROWS) this.list.appendChild(el('div', { class: 'cr-ex-empty' }, this.t('tooManyRows', MAX_ROWS)));
    // status line
    const busy = !tab.done;
    let s;
    if (tab.error) s = tab.error;
    else if (!busy && !tab.count) s = this.t('noMatches');
    else s = this.t('searchStatus', shown, shownFiles) + (shown !== tab.count ? ` / ${this.t('searchStatus', tab.count, tab.files.length)}` : '');
    if (busy) s += ` — ${this.t('searching')}`;
    else if (tab.capped) s += ` — ${tab.timedOut ? this.t('searchTimedOut') : this.t('searchCapped')}`;
    else if (tab.ms != null && tab.count) s += `（${(tab.ms / 1000).toFixed(1)} s）`;
    this.status.textContent = s;
    this.status.classList.toggle('cr-s-error', !!tab.error);
    this.status.classList.toggle('cr-s-busy', busy);
  }

  _matchContent(f, m) {
    const text = String(m.text || '');
    let lead = text.length - text.trimStart().length;
    const parts = [el('span', { class: 'cr-s-ln' }, String(m.line))];
    const body = el('span', { class: 'cr-s-text' });
    // A match far into a long line: start a little before it, so it is visible in a narrow list
    const first = (m.ranges || []).reduce((a, r) => Math.min(a, r.start), Infinity);
    if (Number.isFinite(first) && first - lead > 24) {
      lead = first - 16;
      body.appendChild(document.createTextNode('…'));
    }
    let p = lead;
    const ranges = (m.ranges || []).filter((r) => r.end > lead).sort((a, b) => a.start - b.start);
    for (const r of ranges) {
      const a = Math.max(p, r.start);
      if (a > p) body.appendChild(document.createTextNode(text.slice(p, a)));
      if (r.end > a) body.appendChild(el('mark', null, text.slice(a, r.end)));
      p = Math.max(p, r.end);
    }
    body.appendChild(document.createTextNode(text.slice(p, p + 300)));
    parts.push(body);
    const marks = this.opts.marks ? this.opts.marks(f, m) || [] : [];
    if (marks.length) parts.push(el('span', { class: 'cr-s-marks' }, marks.map((k) => el('span', { class: `cr-ex-badge ${k.className || ''}`, title: k.title || null }, k.text))));
    return parts;
  }

  _row(info, cls, content, title) {
    const key = `${info.type}:${info.path || ''}:${info.line || ''}:${this.rows.length}`;
    const row = el('div', { class: `cr-s-row ${cls}${this.focusIndex === this.rows.length ? ' cr-ex-focus' : ''}`, role: 'treeitem', title: title || null, dataset: { i: String(this.rows.length) } }, ...content);
    this.rows.push({ ...info, key, row });
    this.list.appendChild(row);
  }

  _renderTabs() {
    clear(this.tabsEl);
    this.tabsEl.hidden = this.tabs.length < 2;
    this.tabs.forEach((tab, i) => {
      const b = el('button', { class: 'cr-s-tab', 'aria-pressed': String(i === this.active), title: tab.spec.query, onclick: () => {
        this.active = i;
        this.input.value = tab.spec.query;
        this.filter.value = tab.filter;
        this.focusIndex = -1;
        this._render();
      } }, el('span', null, tab.spec.query), el('span', { class: 'cr-s-tabx', title: this.t('close'), onclick: (ev) => {
        ev.stopPropagation();
        if (tab.ac) tab.ac.abort();
        this.tabs.splice(i, 1);
        if (this.active >= this.tabs.length) this.active = this.tabs.length - 1;
        this._render();
      } }, '×'));
      this.tabsEl.appendChild(b);
    });
  }

  // ---- input

  _activate(r) {
    const tab = this.tabs[this.active];
    if (!r || !tab) return;
    if (r.type === 'file') {
      if (tab.collapsed.has(r.path)) tab.collapsed.delete(r.path);
      else tab.collapsed.add(r.path);
      this._render();
      return;
    }
    if (r.type === 'scope') {
      this.events.emit('open', { path: r.path, line: r.line, name: r.name, scope: true, query: tab.spec.query, flags: { ...tab.spec } });
      return;
    }
    if (r.type === 'match') this.events.emit('open', { path: r.path, line: r.line, ch: r.ch, endCh: r.endCh, match: r.match, query: tab.spec.query, flags: { ...tab.spec } });
  }

  _click(ev) {
    const row = ev.target.closest('.cr-s-row');
    if (!row) return;
    const i = Number(row.dataset.i);
    this.focusIndex = i;
    for (const r of this.list.querySelectorAll('.cr-ex-focus')) r.classList.remove('cr-ex-focus');
    row.classList.add('cr-ex-focus');
    this._activate(this.rows[i]);
  }

  _move(d) {
    if (!this.rows || !this.rows.length) return;
    let i = this.focusIndex == null || this.focusIndex < 0 ? (d > 0 ? -1 : this.rows.length) : this.focusIndex;
    do i += d;
    while (i >= 0 && i < this.rows.length && this.rows[i].type === 'scope-out');
    i = Math.max(0, Math.min(this.rows.length - 1, i));
    this.focusIndex = i;
    for (const r of this.list.querySelectorAll('.cr-ex-focus')) r.classList.remove('cr-ex-focus');
    this.rows[i].row.classList.add('cr-ex-focus');
    this.rows[i].row.scrollIntoView({ block: 'nearest' });
    // Moving through matches shows them (like a preview); Enter keeps the focus here too
    if (this.rows[i].type === 'match' && this.opts.previewOnMove) this._activate(this.rows[i]);
  }

  _key(ev) {
    const r = this.rows && this.rows[this.focusIndex];
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      this._move(ev.key === 'ArrowDown' ? 1 : -1);
    } else if (ev.key === 'Enter' && r) {
      ev.preventDefault();
      this._activate(r);
    } else if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && r) {
      const tab = this.tabs[this.active];
      const path = r.path;
      if (!tab || !path) return;
      ev.preventDefault();
      if (ev.key === 'ArrowLeft') tab.collapsed.add(path);
      else tab.collapsed.delete(path);
      this._render();
    } else if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'f' || ev.key === 'F')) {
      ev.preventDefault();
      this.filter.focus();
    }
  }
}
