// FileExplorer: a file tree for a reader, with groups of files above it.
//
//   const ex = new FileExplorer(host, { list: async (dir) => [{ name, path, dir }], rootLabel: 'project' });
//   ex.setGroup('pinned', { title: 'Pinned', items: [{ path: 'src/a.c', badges: [{ text: '3' }] }] });
//   ex.on('open', (ev) => reader.open(ev.path, { line: ev.line }));
//   ex.setActive('src/a.c');
//
// It knows nothing about where the files come from: `list(dir)` answers a folder ('' is the
// root) and is only called for folders that are opened. Keyboard: Up/Down, Right opens a
// folder or goes in, Left closes or goes to the parent, Enter opens, Home/End, and typing
// goes to the next name that starts with the letters.

import { Emitter } from './events.js';
import { el, clear } from './dom.js';
import { installStyles } from './styles.js';
import { MESSAGES_EN, format } from './i18n.js';
import { defaultIcon, chevron } from './icons.js';

export class FileExplorer {
  constructor(host, opts = {}) {
    this.host = host;
    this.opts = opts;
    this.msg = { ...MESSAGES_EN, ...(opts.messages || {}) };
    this.events = new Emitter((e) => console.error(e));
    this.groups = new Map(); // id -> { title, items, collapsed }
    this.children = new Map(); // dir path -> entries | Promise
    this.expanded = new Set(['']);
    this.active = '';
    this.focusKey = '';
    this.filter = '';
    this.treeCollapsed = false;
    this.typed = '';
    installStyles(host.getRootNode && host.getRootNode() instanceof ShadowRoot ? host.getRootNode() : document);
    this.root = el('div', { class: `cr-explorer cr-theme-${opts.theme || 'dark'}`, role: 'tree', tabindex: '0', 'aria-label': opts.ariaLabel || this.t('explorer') });
    this.filterInput = el('input', { type: 'search', class: 'cr-ex-filter', placeholder: this.t('filterFiles'), 'aria-label': this.t('filterFiles'), spellcheck: 'false' });
    this.list = el('div', { class: 'cr-ex-list' });
    this.root.append(this.filterInput, this.list);
    host.appendChild(this.root);
    this.filterInput.addEventListener('input', () => {
      this.filter = this.filterInput.value.trim().toLowerCase();
      this.render();
    });
    this.filterInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        this.root.focus();
        this._move(1);
      } else if (ev.key === 'Escape') {
        this.filterInput.value = '';
        this.filter = '';
        this.render();
        this.root.focus();
      }
    });
    this.root.addEventListener('keydown', (ev) => this._key(ev));
    this.list.addEventListener('click', (ev) => this._click(ev));
    this._load('');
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

  // A group of files shown above the tree.
  // items: [{ path, label?, detail?, line?, badges?: [{ text, className?, title? }], title? }]
  setGroup(id, spec) {
    if (!spec) this.groups.delete(id);
    else {
      const prev = this.groups.get(id);
      this.groups.set(id, { title: spec.title || id, hint: spec.hint || '', items: spec.items || [], collapsed: prev ? prev.collapsed : !!spec.collapsed, empty: spec.empty || '' });
    }
    this.render();
  }

  setActive(path) {
    this.active = path || '';
    this.render();
    this._scrollToActive();
  }

  // Bring the active file's row into view: the one in the folder tree (not a copy in a group above).
  // A row already in view stays put; one out of view comes to the middle, clear of the sticky headings
  _scrollToActive() {
    const rows = [...this.list.querySelectorAll('.cr-ex-row.cr-ex-active')];
    const row = rows.find((r) => r.dataset.key === `t:${this.active}`) || rows[0];
    if (!row) return;
    const box = this.list.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const heads = [...this.list.querySelectorAll('.cr-ex-section')].filter((s) => s.getBoundingClientRect().top <= box.top + 1);
    const top = box.top + heads.reduce((h, s) => Math.max(h, s.getBoundingClientRect().bottom - box.top), 0);
    if (r.top >= top && r.bottom <= box.bottom) return;
    this.list.scrollTop += r.top - (box.top + box.height / 2) + r.height / 2;
  }

  // Open the folders down to a file and select it in the tree
  async reveal(path) {
    const parts = String(path || '').split('/').filter(Boolean);
    let dir = '';
    for (let i = 0; i < parts.length - 1; i++) {
      dir = dir ? `${dir}/${parts[i]}` : parts[i];
      this.expanded.add(dir);
      await this._load(dir);
    }
    this.treeCollapsed = false;
    this.focusKey = `t:${path}`;
    this.setActive(path);
  }

  refresh() {
    this.children.clear();
    for (const d of this.expanded) this._load(d);
    this.render();
  }

  dispose() {
    this.events.clear();
    this.root.remove();
  }

  async _load(dir) {
    if (this.children.has(dir)) return this.children.get(dir);
    const p = (async () => {
      try {
        const list = (await this.opts.list(dir)) || [];
        return list.slice().sort((a, b) => (b.dir ? 1 : 0) - (a.dir ? 1 : 0) || a.name.localeCompare(b.name));
      } catch (e) {
        return { error: String(e && e.message ? e.message : e) };
      }
    })();
    this.children.set(dir, p);
    const v = await p;
    this.children.set(dir, v);
    this.render();
    return v;
  }

  // ---- drawing

  render() {
    // Drawing again keeps the scroll position (clearing the list would jump back to the top)
    const keep = this.list.scrollTop;
    clear(this.list);
    this.rows = [];
    for (const [id, g] of this.groups) this._renderGroup(id, g);
    this._section('tree', this.opts.rootLabel || this.t('explorer'), this.treeCollapsed, () => {
      this.treeCollapsed = !this.treeCollapsed;
      this.render();
    }, null, this.opts.rootTitle);
    if (!this.treeCollapsed) this._renderDir('', 0);
    this.list.scrollTop = keep;
  }

  _section(id, title, collapsed, toggle, count, hint) {
    const head = el('div', { class: 'cr-ex-section', role: 'button', tabindex: '-1', title: hint || null, 'aria-expanded': collapsed ? 'false' : 'true', dataset: { section: id } },
      chevron(!collapsed), el('span', null, title), count != null ? el('span', { class: 'cr-ex-count' }, String(count)) : null);
    head.addEventListener('click', toggle);
    this.list.appendChild(head);
  }

  _renderGroup(id, g) {
    const items = this.filter ? g.items.filter((it) => it.path.toLowerCase().includes(this.filter)) : g.items;
    this._section(`g:${id}`, g.title, g.collapsed, () => {
      g.collapsed = !g.collapsed;
      this.render();
    }, items.length, g.hint);
    if (g.collapsed) return;
    if (!items.length && g.empty) this.list.appendChild(el('div', { class: 'cr-ex-empty' }, g.empty));
    for (const it of items) {
      const name = it.label || it.path.split('/').pop();
      const dir = it.detail != null ? it.detail : it.path.slice(0, Math.max(0, it.path.length - name.length - 1));
      this._row({ key: `g:${id}:${it.path}`, path: it.path, line: it.line, depth: 0, dir: false, title: it.title || it.path, item: it },
        this._icon({ name, path: it.path, dir: false }), el('span', { class: 'cr-ex-name' }, name), dir ? el('span', { class: 'cr-ex-detail' }, dir) : null,
        it.badges && it.badges.length ? el('span', { class: 'cr-ex-badges' }, it.badges.map((b) => el('span', { class: `cr-ex-badge ${b.className || ''}`, title: b.title || null }, b.text))) : null);
    }
  }

  _renderDir(dir, depth) {
    const v = this.children.get(dir);
    if (!v || typeof v.then === 'function') {
      this.list.appendChild(el('div', { class: 'cr-ex-empty', style: { paddingLeft: `${12 + depth * 12}px` } }, this.t('loading')));
      return;
    }
    if (v.error) {
      this.list.appendChild(el('div', { class: 'cr-ex-empty cr-ex-error', style: { paddingLeft: `${12 + depth * 12}px` } }, v.error));
      return;
    }
    for (const e of v) {
      // With a filter, show files whose path matches and the folders already open
      if (this.filter && !e.dir && !e.path.toLowerCase().includes(this.filter)) continue;
      const open = e.dir && this.expanded.has(e.path);
      this._row({ key: `t:${e.path}`, path: e.path, depth, dir: e.dir, open, title: e.path },
        e.dir ? chevron(open) : el('span', { class: 'cr-ex-chev' }), this._icon({ ...e, open }), el('span', { class: `cr-ex-name${e.dir ? ' cr-ex-dir' : ''}` }, e.name));
      if (open) this._renderDir(e.path, depth + 1);
    }
  }

  // opts.icon(entry) may return a Node, a { text, className } mark, or null for the default
  _icon(entry) {
    if (this.opts.icons === false) return null;
    const custom = this.opts.icon ? this.opts.icon(entry) : null;
    if (custom instanceof Node) return custom;
    if (custom && custom.text != null) return el('span', { class: `cr-ex-icon cr-ex-mark ${custom.className || ''}` }, custom.text);
    return defaultIcon(entry);
  }

  _row(info, ...content) {
    const cls = ['cr-ex-row'];
    if (!info.dir && info.path === this.active) cls.push('cr-ex-active');
    if (info.key === this.focusKey) cls.push('cr-ex-focus');
    const row = el('div', { class: cls.join(' '), role: 'treeitem', title: info.title || null, dataset: { key: info.key }, 'aria-selected': info.key === this.focusKey ? 'true' : 'false', 'aria-expanded': info.dir ? String(!!info.open) : null }, ...content);
    row.style.paddingLeft = `${8 + info.depth * 12}px`;
    this.rows.push({ ...info, row });
    this.list.appendChild(row);
  }

  // ---- input

  _click(ev) {
    const row = ev.target.closest('.cr-ex-row');
    if (!row) return;
    const info = this.rows.find((r) => r.row === row);
    if (!info) return;
    this.focusKey = info.key;
    this._activate(info);
  }

  _activate(info) {
    if (info.dir) {
      if (this.expanded.has(info.path)) this.expanded.delete(info.path);
      else {
        this.expanded.add(info.path);
        this._load(info.path);
      }
      this.render();
      return;
    }
    const ev = this.events.emit('open', { path: info.path, line: info.line, item: info.item || null, explorer: this });
    if (!ev.defaultPrevented) this.setActive(info.path);
  }

  _move(d) {
    if (!this.rows.length) return;
    let i = this.rows.findIndex((r) => r.key === this.focusKey);
    i = i < 0 ? 0 : Math.max(0, Math.min(this.rows.length - 1, i + d));
    this.focusKey = this.rows[i].key;
    this.render();
    const row = this.list.querySelector('.cr-ex-focus');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  _key(ev) {
    if (ev.target === this.filterInput) return;
    const cur = this.rows.find((r) => r.key === this.focusKey);
    const k = ev.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      ev.preventDefault();
      this._move(k === 'ArrowDown' ? 1 : -1);
    } else if (k === 'Home' || k === 'End') {
      ev.preventDefault();
      this._move(k === 'Home' ? -1e9 : 1e9);
    } else if (k === 'PageDown' || k === 'PageUp') {
      ev.preventDefault();
      this._move(k === 'PageDown' ? 15 : -15);
    } else if (k === 'Enter' && cur) {
      ev.preventDefault();
      this._activate(cur);
    } else if (k === 'ArrowRight' && cur && cur.dir) {
      ev.preventDefault();
      if (!this.expanded.has(cur.path)) this._activate(cur);
      else this._move(1);
    } else if (k === 'ArrowLeft' && cur) {
      ev.preventDefault();
      if (cur.dir && this.expanded.has(cur.path)) this._activate(cur);
      else {
        const parent = cur.path.split('/').slice(0, -1).join('/');
        if (parent && cur.key.startsWith('t:')) {
          this.focusKey = `t:${parent}`;
          this.render();
        }
      }
    } else if (k.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey && /\S/.test(k)) {
      // Type to go to the next row whose name starts with the letters
      clearTimeout(this.typeTimer);
      this.typed += k.toLowerCase();
      this.typeTimer = setTimeout(() => {
        this.typed = '';
      }, 700);
      const start = Math.max(0, this.rows.findIndex((r) => r.key === this.focusKey));
      for (let n = 1; n <= this.rows.length; n++) {
        const r = this.rows[(start + (this.typed.length > 1 ? 0 : 1) + n - 1) % this.rows.length];
        if (r.path.split('/').pop().toLowerCase().startsWith(this.typed)) {
          this.focusKey = r.key;
          this.render();
          const row = this.list.querySelector('.cr-ex-focus');
          if (row) row.scrollIntoView({ block: 'nearest' });
          break;
        }
      }
    } else if ((ev.ctrlKey || ev.metaKey) && (k === 'f' || k === 'F')) {
      ev.preventDefault();
      this.filterInput.focus();
      this.filterInput.select();
    }
  }
}
