// CallTree: who calls a function (incoming) and what it calls (outgoing), opened one level at
// a time.
//
//   const ct = new CallTree(host, { provider: async ({ item, direction, signal }) => ({ items, notes }) });
//   ct.show({ name: 'heap_insert', uri: 'src/heapam.c', line: 2152 }, 'incoming');
//   ct.on('open', (ev) => reader.open(ev.uri, { line: ev.line, ch: ev.ch, endCh: ev.endCh }));
//
// An item: { name, uri, line, kind?: 'call' | 'reference' | 'macro' | 'external' | 'pointer',
//   calls: [{ line, ch?, endCh?, text? }], detail?, outside?, ambiguous?, candidates?, expandable? }.
// `calls` are the call sites: in the caller (incoming) or in the parent function (outgoing).
// Clicking a row (or Enter) opens that level and shows its call site; clicking it again goes to
// the next call site (it never closes: the chevron or Left does). The selected row lists all its
// call sites under it (click one to go there) and its count reads 1/2, 2/2... Up/Down show the
// call site without opening ('open' events with preview: true). The row's Definition button
// (or Alt+click, Alt+Enter) opens the definition; a double-click does not, so quick repeated
// clicks only step through the call sites. A function already on the path is marked as recursion and
// not opened again. opts.marks(item, parent, direction) -> [{ text, className, title }].
//
// opts.query: true shows a box to type a function name. opts.suggest(text, signal) ->
// [{ name, uri?, line?, detail? }] fills a list under it (Up/Down, Enter, click). Choosing or
// pressing Enter emits 'query' with { name, uri?, line? }; the host finds the function and calls show().

import { Emitter } from './events.js';
import { el, clear } from './dom.js';
import { installStyles } from './styles.js';
import { MESSAGES_EN, format } from './i18n.js';
import { chevron, symbolIcon, refreshIcon } from './icons.js';

let nodeSeq = 0;

export class CallTree {
  constructor(host, opts = {}) {
    this.host = host;
    this.opts = opts;
    this.msg = { ...MESSAGES_EN, ...(opts.messages || {}) };
    this.events = new Emitter((e) => console.error(e));
    this.direction = opts.direction || 'incoming';
    this.rootItem = null;
    this.nodes = new Map(); // id -> node
    this.focusId = null;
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

  dispose() {
    for (const n of this.nodes.values()) if (n.ac) n.ac.abort();
    this.events.clear();
    this.root.remove();
  }

  _build() {
    this.root = el('div', { class: `cr-calls cr-theme-${this.opts.theme || 'dark'}` });
    const dirBtn = (dir, label, title) => el('button', { class: 'cr-c-dir', 'aria-pressed': String(this.direction === dir), title, onclick: () => this.setDirection(dir) }, label);
    this.inBtn = dirBtn('incoming', this.t('callers'), this.t('callersTitle'));
    this.outBtn = dirBtn('outgoing', this.t('callees'), this.t('calleesTitle'));
    const refresh = el('button', { class: 'cr-toggle', title: this.t('refresh'), 'aria-label': this.t('refresh'), onclick: () => this.rootItem && this.show(this.rootItem, this.direction) }, refreshIcon());
    this.head = el('div', { class: 'cr-c-head' }, this.inBtn, this.outBtn, el('span', { class: 'cr-c-spacer' }), refresh);
    this.queryBox = this.opts.query ? this._buildQuery() : null;
    this.rootEl = el('div', { class: 'cr-c-root' });
    this.notesEl = el('div', { class: 'cr-c-notes' });
    this.list = el('div', { class: 'cr-c-list', tabindex: '0', role: 'tree' });
    this.list.addEventListener('click', (ev) => this._click(ev, false));
    // a double-click is just two clicks (two steps); it does not jump to the definition
    this.list.addEventListener('dblclick', (ev) => ev.preventDefault());
    this.list.addEventListener('keydown', (ev) => this._key(ev));
    this.root.append(this.head, this.queryBox || '', this.rootEl, this.notesEl, this.list);
    this.host.appendChild(this.root);
    this._render();
  }

  // Show the tree for a function. direction: 'incoming' | 'outgoing'
  show(item, direction) {
    for (const n of this.nodes.values()) if (n.ac) n.ac.abort();
    this.nodes.clear();
    if (direction) this.direction = direction;
    this.rootItem = item;
    const root = this._node(item, null);
    root.expanded = true;
    this.rootNode = root;
    this.focusId = root.id;
    this.notes = [];
    this._load(root);
    this._render();
    this.events.emit('show', { item, direction: this.direction });
    this.list.focus();
  }

  setDirection(dir) {
    if (dir === this.direction) return;
    this.direction = dir;
    if (this.rootItem) this.show(this.rootItem, dir);
    else this._render();
  }

  _node(item, parent) {
    const n = { id: ++nodeSeq, item, parent, children: null, expanded: false, loading: false, error: '', callIndex: 0 };
    const key = `${item.uri}:${item.line}:${item.name}`;
    let p = parent;
    while (p) {
      if (`${p.item.uri}:${p.item.line}:${p.item.name}` === key) n.recursive = true;
      p = p.parent;
    }
    n.expandable = !n.recursive && item.expandable !== false && !item.outside && !['external', 'pointer', 'macro'].includes(item.kind) && !!item.uri;
    this.nodes.set(n.id, n);
    return n;
  }

  async _load(n) {
    if (n.children || n.loading) return;
    n.loading = true;
    const ac = new AbortController();
    n.ac = ac;
    this._render();
    try {
      const r = (await this.opts.provider({ item: n.item, direction: this.direction, signal: ac.signal })) || {};
      if (ac.signal.aborted) return;
      n.children = (r.items || []).map((it) => this._node(it, n));
      if (r.root && n === this.rootNode) n.item = { ...n.item, ...r.root };
      if (n === this.rootNode) this.notes = r.notes || [];
      n.error = r.error || '';
    } catch (e) {
      if (ac.signal.aborted) return;
      n.children = [];
      n.error = String(e && e.message ? e.message : e);
    }
    n.loading = false;
    n.ac = null;
    this._render();
  }

  // ---- drawing

  _render() {
    this.inBtn.setAttribute('aria-pressed', String(this.direction === 'incoming'));
    this.outBtn.setAttribute('aria-pressed', String(this.direction === 'outgoing'));
    const keepScroll = this.list.scrollTop;
    clear(this.rootEl);
    clear(this.notesEl);
    clear(this.list);
    this.rows = [];
    if (!this.rootNode) {
      this.list.appendChild(el('div', { class: 'cr-ex-empty' }, this.t('callTreeEmpty')));
      return;
    }
    const ri = this.rootNode.item;
    this.rootEl.append(symbolIcon('call'), el('span', { class: 'cr-c-name' }, ri.name), el('span', { class: 'cr-ex-detail' }, ri.uri ? `${ri.uri.split('/').pop()}:${ri.line}` : ''));
    this.rootEl.title = ri.uri ? `${ri.uri}:${ri.line}` : '';
    this.rootEl.onclick = () => ri.uri && this.events.emit('open', { uri: ri.uri, line: ri.line, name: ri.name, definition: true, item: ri });
    for (const note of this.notes || []) this.notesEl.appendChild(el('div', null, note));
    const walk = (n, depth) => {
      for (const c of n.children || []) {
        this._row(c, depth);
        if (c.expanded) {
          if (c.loading) this.list.appendChild(el('div', { class: 'cr-ex-empty', style: { paddingLeft: `${20 + (depth + 1) * 14}px` } }, this.t('loading')));
          else if (c.error) this.list.appendChild(el('div', { class: 'cr-ex-empty cr-ex-error', style: { paddingLeft: `${20 + (depth + 1) * 14}px` } }, c.error));
          else if (c.children && !c.children.length) this.list.appendChild(el('div', { class: 'cr-ex-empty', style: { paddingLeft: `${20 + (depth + 1) * 14}px` } }, this.direction === 'incoming' ? this.t('noCallers') : this.t('noCallees')));
          walk(c, depth + 1);
        }
      }
    };
    const root = this.rootNode;
    if (root.loading) this.list.appendChild(el('div', { class: 'cr-ex-empty' }, this.t('loading')));
    else if (root.error) this.list.appendChild(el('div', { class: 'cr-ex-empty cr-ex-error' }, root.error));
    else if (root.children && !root.children.length) this.list.appendChild(el('div', { class: 'cr-ex-empty' }, this.direction === 'incoming' ? this.t('noCallers') : this.t('noCallees')));
    walk(root, 0);
    this.list.scrollTop = keepScroll;
  }

  _row(n, depth) {
    const it = n.item;
    const name = it.outside ? this.t('outsideFunctions') : it.name;
    const where = it.uri ? `${it.uri.split('/').pop()}${it.line ? ':' + it.line : ''}` : it.kind === 'pointer' ? this.t('pointerCall') : it.kind === 'external' ? this.t('noDefinitionShort') : '';
    const marks = this.opts.marks ? this.opts.marks(it, n.parent ? n.parent.item : null, this.direction) || [] : [];
    const calls = it.calls || [];
    const title = [it.uri ? `${it.uri}:${it.line}` : '', ...calls.slice(0, 8).map((c) => `  ${c.line}: ${c.text || ''}`), calls.length > 8 ? `  …${calls.length - 8}` : '', it.detail || ''].filter(Boolean).join('\n');
    const row = el('div', { class: `cr-c-row cr-c-k-${it.kind || 'call'}${n.id === this.focusId ? ' cr-ex-focus' : ''}`, role: 'treeitem', title, 'aria-expanded': n.expandable ? String(n.expanded) : null, dataset: { id: String(n.id) } },
      n.expandable ? chevron(n.expanded) : el('span', { class: 'cr-ex-chev' }),
      symbolIcon(it.outside ? 'outside' : it.kind || 'call'),
      el('span', { class: 'cr-c-name' }, name),
      n.recursive ? el('span', { class: 'cr-c-tag', title: this.t('recursionTitle') }, this.t('recursion')) : null,
      it.ambiguous ? el('span', { class: 'cr-c-tag', title: (it.candidates || []).map((c) => `${c.file || c.uri}:${c.line}`).join('\n') }, this.t('candidates', it.ambiguous)) : null,
      it.kind === 'reference' ? el('span', { class: 'cr-c-tag', title: this.t('referenceTitle') }, this.t('registered')) : null,
      el('span', { class: 'cr-ex-detail' }, where),
      marks.length ? el('span', { class: 'cr-s-marks' }, marks.map((k) => el('span', { class: `cr-ex-badge ${k.className || ''}`, title: k.title || null }, k.text))) : null,
      calls.length > 1 ? el('span', { class: 'cr-s-count', title: n.siteIndex != null ? this.t('callSiteNth', n.siteIndex + 1, calls.length) : this.t('callSites', calls.length) }, n.siteIndex != null ? `${n.siteIndex + 1}/${calls.length}` : `×${calls.length}`) : null,
      it.uri ? el('button', { class: 'cr-c-def', tabindex: '-1', title: `${this.t('goToDefinition')} (Alt+Enter)` }, this.t('defShort')) : null);
    row.style.paddingLeft = `${6 + depth * 14}px`;
    this.rows.push(n);
    this.list.appendChild(row);
    // The selected row lists its call sites, so all of them can be seen and picked
    if (n.id === this.focusId && calls.length > 1) {
      calls.forEach((c, i) => {
        this.list.appendChild(el('div', { class: `cr-c-site${i === n.siteIndex ? ' cr-c-site-cur' : ''}`, title: this.t('callSiteNth', i + 1, calls.length), dataset: { id: String(n.id), site: String(i) }, style: { paddingLeft: `${40 + depth * 14}px` } },
          el('span', { class: 'cr-c-site-ln' }, String(c.line)), el('span', { class: 'cr-c-site-text' }, String(c.text || '').trim())));
      });
    }
  }

  // ---- the name box

  _buildQuery() {
    this.query = el('input', { class: 'cr-c-query', type: 'text', placeholder: this.t('callTreeQuery'), 'aria-label': this.t('callTreeQuery'), spellcheck: 'false', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false' });
    this.sugg = el('div', { class: 'cr-c-sugg', role: 'listbox', hidden: true });
    this.suggItems = [];
    this.suggIndex = -1;
    let timer = 0;
    let ac = null;
    const fill = () => {
      clearTimeout(timer);
      const text = this.query.value.trim();
      if (!text || !this.opts.suggest) {
        this._showSugg([]);
        return;
      }
      timer = setTimeout(async () => {
        if (ac) ac.abort();
        ac = new AbortController();
        const mine = ac;
        try {
          const list = (await this.opts.suggest(text, mine.signal)) || [];
          if (!mine.signal.aborted && this.query.value.trim() === text) this._showSugg(list.slice(0, 50));
        } catch {
          /* no list */
        }
      }, 120);
    };
    this.query.addEventListener('input', fill);
    this.query.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      const k = ev.key;
      if (k === 'ArrowDown' || k === 'ArrowUp') {
        if (!this.suggItems.length) return;
        ev.preventDefault();
        const n = this.suggItems.length;
        this.suggIndex = (this.suggIndex + (k === 'ArrowDown' ? 1 : -1) + n + 1) % (n + 1) - 1;
        if (this.suggIndex < -1) this.suggIndex = n - 1;
        this._paintSugg();
      } else if (k === 'Enter') {
        ev.preventDefault();
        const pick = this.suggItems[this.suggIndex];
        const name = pick ? pick.name : this.query.value.trim();
        if (name) this._query(pick || { name });
      } else if (k === 'Escape') {
        if (this.suggItems.length) this._showSugg([]);
        else {
          this.query.value = '';
          this.list.focus();
        }
      }
    });
    this.query.addEventListener('blur', () => setTimeout(() => this._showSugg([]), 150));
    this.sugg.addEventListener('mousedown', (ev) => {
      const row = ev.target.closest('.cr-c-sugg-row');
      if (!row) return;
      ev.preventDefault();
      this._query(this.suggItems[Number(row.dataset.i)]);
    });
    return el('div', { class: 'cr-c-qbox' }, this.query, this.sugg);
  }

  _query(pick) {
    this._showSugg([]);
    this.query.value = pick.name;
    this.events.emit('query', { name: pick.name, uri: pick.uri || '', line: pick.line || 0, direction: this.direction });
  }

  _showSugg(list) {
    this.suggItems = list;
    this.suggIndex = list.length ? 0 : -1;
    this._paintSugg();
  }

  _paintSugg() {
    clear(this.sugg);
    this.sugg.hidden = !this.suggItems.length;
    this.query.setAttribute('aria-expanded', String(!this.sugg.hidden));
    this.suggItems.forEach((s, i) => {
      const row = el('div', { class: `cr-c-sugg-row${i === this.suggIndex ? ' cr-ex-focus' : ''}`, role: 'option', 'aria-selected': String(i === this.suggIndex), dataset: { i: String(i) } },
        symbolIcon(s.kind || 'call'), el('span', { class: 'cr-c-name' }, s.name), el('span', { class: 'cr-ex-detail' }, s.detail || (s.uri ? `${s.uri.split('/').pop()}${s.line ? ':' + s.line : ''}` : '')));
      this.sugg.appendChild(row);
    });
    const cur = this.sugg.querySelector('.cr-ex-focus');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  // ---- input

  _toggle(n) {
    if (!n.expandable) return;
    n.expanded = !n.expanded;
    if (n.expanded) this._load(n);
    this._render();
  }

  // Open the call site (each press goes to the next one), or the definition
  // Show the call site. A press steps to the next call site; a preview (moving with the keys)
  // shows the current one and is marked so the host need not record it in its history.
  _open(n, definition, preview) {
    const it = n.item;
    if (definition || !(it.calls && it.calls.length)) {
      if (it.uri) this.events.emit('open', { uri: it.uri, line: it.line, name: it.name, definition: true, item: it, preview: !!preview });
      return;
    }
    const i = preview ? Math.max(0, n.callIndex - 1) % it.calls.length : n.callIndex % it.calls.length;
    if (!preview) n.callIndex++;
    this._emitSite(n, i, preview);
  }

  // Show call site i of a row (and remember it, so the count reads i/n)
  _emitSite(n, i, preview) {
    const it = n.item;
    if (!preview) n.siteIndex = i;
    const c = it.calls[i];
    // incoming: the call is in the caller; outgoing: in the function the row hangs under
    const uri = this.direction === 'incoming' ? it.uri : (c.uri || (n.parent && n.parent.item.uri));
    this.events.emit('open', { uri, line: c.line, ch: c.ch, endCh: c.endCh, name: it.name, call: c, item: it, index: i, of: it.calls.length, preview: !!preview });
  }

  // A press (click or Enter): open the level if it is closed, and show the call site.
  // Pressing an open row again goes to the next call site; it does not close (the chevron
  // or Left does), so a stray press never loses the place.
  _activate(n, alt) {
    if (alt) {
      this._open(n, true);
      return;
    }
    if (n.expandable && !n.expanded) this._toggle(n);
    this._open(n, false);
    this._render();
  }

  _click(ev, dbl) {
    // A call site listed under the selected row
    const site = ev.target.closest('.cr-c-site');
    if (site) {
      const sn = this.nodes.get(Number(site.dataset.id));
      const i = Number(site.dataset.site);
      if (sn) {
        sn.callIndex = i + 1;
        this._emitSite(sn, i, false);
        this._render();
      }
      return;
    }
    const row = ev.target.closest('.cr-c-row');
    if (!row) return;
    const n = this.nodes.get(Number(row.dataset.id));
    if (!n) return;
    this.focusId = n.id;
    if (ev.target.closest('.cr-ex-chev')) {
      this._toggle(n);
      return;
    }
    if (ev.target.closest('.cr-c-def')) {
      this._open(n, true);
      this._render();
      return;
    }
    if (dbl) {
      this._open(n, true);
      return;
    }
    for (const r of this.list.querySelectorAll('.cr-ex-focus')) r.classList.remove('cr-ex-focus');
    row.classList.add('cr-ex-focus');
    this._activate(n, ev.altKey);
  }

  _move(d) {
    if (!this.rows.length) return;
    let i = this.rows.findIndex((n) => n.id === this.focusId);
    i = i < 0 ? 0 : Math.max(0, Math.min(this.rows.length - 1, i + d));
    this.focusId = this.rows[i].id;
    this._render();
    const row = this.list.querySelector('.cr-ex-focus');
    if (row) row.scrollIntoView({ block: 'nearest' });
    // Moving with the keys shows the call site without opening the level
    if (this.opts.previewOnMove !== false) this._open(this.rows[i], false, true);
  }

  _key(ev) {
    const n = this.nodes.get(this.focusId);
    const k = ev.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      ev.preventDefault();
      this._move(k === 'ArrowDown' ? 1 : -1);
    } else if (k === 'ArrowRight' && n) {
      ev.preventDefault();
      if (n.expandable && !n.expanded) this._toggle(n);
      else this._move(1);
    } else if (k === 'ArrowLeft' && n) {
      ev.preventDefault();
      if (n.expanded) this._toggle(n);
      else if (n.parent && n.parent !== this.rootNode) {
        this.focusId = n.parent.id;
        this._render();
      }
    } else if (k === 'Enter' && n && n !== this.rootNode) {
      ev.preventDefault();
      this._activate(n, ev.altKey);
    }
  }
}
