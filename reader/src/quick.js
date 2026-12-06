// A quick picker at the top of the reader: go to line, go to symbol, open a file, symbols in
// all files, or anything a host wants (reader.quick.show({ items, onAccept })).
// Moving through the list previews the place; Escape puts the view back where it was.
// With `preview(item) -> { uri, line } | null` the picker shows the code of the selected item
// on the right, without moving the reader.

import { el, clear } from './dom.js';
import { fuzzyFilter, fuzzyMatch } from './fuzzy.js';

// "a.c:12", "a.c:12:5", "a.c(12)", "a.c#L12", "a.c l12", "a.c line 12", "a.c の 12 行目"
// -> { path: 'a.c', line: 12, ch: 4 } (or { path } without a line)
export function parseFileLine(q) {
  const s = String(q || '').trim();
  const pats = [
    /^(.*?)[:](\d+)(?:[:](\d+))?:?$/,
    /^(.*?)\((\d+)(?:[,:](\d+))?\)$/,
    /^(.*?)#L(\d+)(?:C(\d+))?$/i,
    /^(.*?)\s+(?:l|line\s*)(\d+)$/i,
    /^(.*?)\s*の\s*(\d+)\s*行目?$/,
  ];
  for (const re of pats) {
    const m = re.exec(s);
    if (m && m[1].trim()) return { path: m[1].trim(), line: Number(m[2]), ch: m[3] ? Math.max(0, Number(m[3]) - 1) : 0 };
  }
  return { path: s };
}

const KIND_SHORT = { function: 'f', macro: 'd', typedef: 't', struct: 's', union: 'u', enum: 'g', enumerator: 'e', variable: 'v', member: 'm', class: 'c' };

export class QuickPick {
  constructor(reader) {
    this.r = reader;
    this.box = null;
    this.spec = null;
    this.refreshSeq = 0;
  }

  isOpen() {
    return !!this.box;
  }

  // spec: { placeholder, items: [{ label, detail?, kind?, kindClass?, swatch?, removable?, ... }] | (query) => items (may be async),
  //         onAccept(item, query), onPreview?(item), preview?(item) -> { uri, line } | null,
  //         onCancel?(), emptyText?, value?, filter?: false, debounce?: ms,
  //         onDelete?(item): Delete or the row's × removes a removable item; the list stays open }
  // An item's buttons: [{ label, title, key?, run(item) }] are drawn on its row. A button (or its key, such as
  // 'F8' or 'Shift+F8', on the selected row) runs without closing the list; where it moved the view is kept
  // when the list closes
  show(spec) {
    this.close(false);
    const r = this.r;
    this.spec = spec;
    this.saved = r.saveViewState();
    this.input = el('input', { type: 'text', placeholder: spec.placeholder || '', 'aria-label': spec.placeholder || '', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true' });
    this.list = el('ul', { role: 'listbox' });
    this.previewEl = spec.preview ? el('div', { class: 'cr-quick-preview' }) : null;
    const body = el('div', { class: 'cr-quick-body' }, this.list, this.previewEl);
    this.box = el('div', { class: `cr-widget cr-quick${spec.preview ? ' cr-quick-wide' : ''}` }, this.input, body);
    this.box.addEventListener('mousedown', (ev) => ev.stopPropagation());
    r.main.appendChild(this.box);
    // The list and the preview take the height the code area has, up to 640px, so the picker
    // never runs past the bottom of a short pane
    if (spec.preview) this.box.style.setProperty('--cr-quick-h', `${Math.max(160, Math.min(640, r.main.clientHeight - 64))}px`);
    this.input.value = spec.value || '';
    let timer = null;
    this.input.addEventListener('input', () => {
      clearTimeout(timer);
      if (spec.debounce) timer = setTimeout(() => this._refresh(), spec.debounce);
      else this._refresh();
    });
    this.input.addEventListener('keydown', (ev) => this._key(ev));
    this.input.addEventListener('blur', () => setTimeout(() => {
      const active = this.r.root.getRootNode().activeElement || document.activeElement;
      // Focus went elsewhere on the page: close, but leave focus where the person put it
      if (this.box && !this.box.contains(active)) this.close(true, { refocus: false });
    }, 120));
    this._refresh();
    this.input.focus();
    this.input.select();
  }

  async _refresh() {
    const spec = this.spec;
    const seq = ++this.refreshSeq;
    const q = this.input.value;
    let items;
    try {
      items = typeof spec.items === 'function' ? await spec.items(q) : spec.items || [];
    } catch (e) {
      items = [];
      this.r._error(e);
    }
    if (this.spec !== spec || seq !== this.refreshSeq) return; // a later keystroke won
    let rows;
    if (spec.filter === false) rows = items.map((item) => ({ item, positions: item.positions || [] }));
    else rows = q ? fuzzyFilter(q.replace(/^@/, ''), items, (x) => x.label) : items.map((item) => ({ item, positions: [] }));
    this.rows = rows;
    this.index = rows.length ? 0 : -1;
    clear(this.list);
    if (!rows.length) this.list.appendChild(el('li', { class: 'cr-qempty' }, spec.emptyText || this.r.t('noResults')));
    rows.forEach((row, i) => {
      const it = row.item;
      const li = el('li', { role: 'option', 'aria-selected': i === this.index ? 'true' : 'false', title: it.title || null, onmousedown: (ev) => {
        ev.preventDefault();
        this.index = i;
        this._accept();
      }, onmousemove: () => this.index !== i && this._select(i, false) },
      it.swatch != null ? el('span', { class: `cr-qswatch cr-pin-${it.swatch}` }) : null,
      it.kindShort ? el('span', { class: `cr-qk cr-qk-${it.kindShort}`, title: it.kind || null }, it.kindShort) : it.kind ? el('span', { class: 'cr-qkind' }, it.kind) : null,
      el('span', { class: 'cr-qname' }, highlight(it.label, row.positions)),
      it.detail ? el('span', { class: 'cr-qdetail' }, it.detail) : null,
      ...(it.buttons || []).map((b, k) => el('button', { class: `cr-qbtn${k === 0 ? ' cr-qbtn-first' : ''}`, title: b.key ? `${b.title || b.label} (${b.key})` : b.title || b.label, 'aria-label': b.title || b.label, onmousedown: (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this._runButton(i, b);
      } }, b.label)),
      it.removable && spec.onDelete ? el('button', { class: 'cr-qremove', title: `${this.r.t('remove')} (Delete)`, 'aria-label': this.r.t('remove'), onmousedown: (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this._delete(i);
      } }, '×') : null);
      this.list.appendChild(li);
    });
    if (spec.autoPreview !== false) this._preview();
  }

  _select(i, scroll = true) {
    if (!this.rows || !this.rows.length) return;
    this.index = (i + this.rows.length) % this.rows.length;
    [...this.list.children].forEach((li, k) => li.setAttribute('aria-selected', k === this.index ? 'true' : 'false'));
    if (scroll) this.list.children[this.index].scrollIntoView({ block: 'nearest' });
    this._preview();
  }

  async _preview() {
    const row = this.rows && this.rows[this.index];
    const spec = this.spec;
    if (row && spec.onPreview) spec.onPreview(row.item, this.input.value);
    if (!this.previewEl) return;
    const seq = (this.previewSeq = (this.previewSeq || 0) + 1);
    const at = row ? spec.preview(row.item) : null;
    if (!at || !at.uri) {
      clear(this.previewEl);
      this.previewEl.appendChild(el('div', { class: 'cr-qempty' }, this.r.t('noPreview')));
      return;
    }
    let doc;
    try {
      doc = await this.r.loadDocument(at.uri);
    } catch {
      doc = null;
    }
    if (seq !== this.previewSeq || !this.previewEl) return;
    clear(this.previewEl);
    if (!doc) {
      this.previewEl.appendChild(el('div', { class: 'cr-qempty' }, this.r.t('noPreview')));
      return;
    }
    const line = Math.max(1, Math.min(doc.lineCount, at.line || 1));
    // A wide stretch around the place, scrolled so the place sits in the middle; the rest is a
    // scroll away without leaving the picker
    const from = Math.max(1, line - 150);
    const to = Math.min(doc.lineCount, line + 150);
    this.previewEl.appendChild(el('div', { class: 'cr-qp-head' }, `${at.uri}:${line}`));
    const code = this.r.highlightLines(doc, from, to, { hitLine: line });
    this.previewEl.appendChild(code);
    const hit = code.querySelector('.cr-hover-hit');
    if (hit) {
      const box = this.previewEl;
      box.scrollTop = Math.max(0, hit.offsetTop - (box.clientHeight - hit.offsetHeight) / 2);
    }
  }

  _key(ev) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      this._select(this.index + 1);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      this._select(this.index - 1);
    } else if (ev.key === 'PageDown') {
      ev.preventDefault();
      this._select(Math.min(this.rows.length - 1, this.index + 10));
    } else if (ev.key === 'PageUp') {
      ev.preventDefault();
      this._select(Math.max(0, this.index - 10));
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      this._accept();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      this.close(true);
    } else if (this._rowButtonFor(ev)) {
      ev.preventDefault();
      this._runButton(this.index, this._rowButtonFor(ev));
    } else if (ev.key === 'Delete' && this.spec && this.spec.onDelete && this.rows && this.rows[this.index] && this.rows[this.index].item.removable) {
      ev.preventDefault();
      this._delete(this.index);
    }
  }

  // The selected row's button for a key ('F8', 'Shift+F8')
  _rowButtonFor(ev) {
    const row = this.rows && this.rows[this.index];
    const stroke = `${ev.shiftKey ? 'Shift+' : ''}${ev.key}`;
    return row && row.item.buttons ? row.item.buttons.find((b) => b.key === stroke) || null : null;
  }

  // Run a row's button without closing the list; keep where it moved the view, and draw the rows again
  async _runButton(i, b) {
    const row = this.rows && this.rows[i];
    if (!row) return;
    await b.run(row.item);
    if (!this.box) return;
    this.saved = this.r.saveViewState();
    await this._refresh();
    if (this.rows.length) this._select(Math.min(i, this.rows.length - 1), false);
    this.input.focus();
  }

  // Remove a row's item (the host does it) and draw the list again, keeping the place
  async _delete(i) {
    const row = this.rows && this.rows[i];
    if (!row || !this.spec || !this.spec.onDelete) return;
    await this.spec.onDelete(row.item);
    if (!this.box) return;
    await this._refresh();
    if (this.rows.length) this._select(Math.min(i, this.rows.length - 1));
    this.input.focus();
  }

  _accept() {
    const spec = this.spec;
    const row = this.rows && this.rows[this.index];
    const q = this.input.value;
    const saved = this.saved;
    this.close(false);
    if (saved) this.r.restoreViewState(saved);
    if (spec.onAccept) spec.onAccept(row ? row.item : null, q);
    this.r.focus();
  }

  close(cancel, opts = {}) {
    if (!this.box) return;
    const spec = this.spec;
    this.box.remove();
    this.box = null;
    this.spec = null;
    this.previewEl = null;
    if (cancel) {
      if (this.saved) this.r.restoreViewState(this.saved);
      if (spec && spec.onCancel) spec.onCancel();
      if (opts.refocus !== false) this.r.focus();
    }
    this.saved = null;
  }

  goToLine() {
    const r = this.r;
    if (!r.doc) return;
    const parse = (q) => {
      const m = /^\s*:?(\d+)(?:[:,](\d+))?\s*$/.exec(q);
      if (!m) return null;
      return { line: Math.max(1, Math.min(r.doc.lineCount, Number(m[1]))), ch: m[2] ? Math.max(0, Number(m[2]) - 1) : 0 };
    };
    this.show({
      placeholder: r.t('goToLinePlaceholder', r.doc.lineCount),
      filter: false,
      value: '',
      items: (q) => {
        const p = parse(q);
        return p ? [{ label: `${p.line}${p.ch ? ':' + (p.ch + 1) : ''}`, detail: r.doc.getLine(p.line).trim().slice(0, 120), pos: p }] : [];
      },
      emptyText: r.t('goToLinePlaceholder', r.doc.lineCount),
      onPreview: (item) => item && r.reveal(item.pos.line, { align: 'center' }),
      onAccept: (item) => {
        if (!item) return;
        r.navigate({ line: item.pos.line, ch: item.pos.ch }, { reason: 'goToLine' });
      },
    });
  }

  // Open a file by name, from the 'files' providers ({ query } -> paths or { path, detail }).
  // A pasted "file:line" (the forms tools and AI answers print) opens at that line.
  async quickOpen(initial) {
    const r = this.r;
    if (!r.hasProvider('files')) return;
    const doc = r.doc;
    const got = await r.ask('files', { reader: r, query: '' });
    if (r.disposed || r.doc !== doc) return;
    const seen = new Set();
    const items = [];
    for (const f of got) {
      const path = typeof f === 'string' ? f : f && f.path;
      if (!path || seen.has(path)) continue;
      seen.add(path);
      const name = path.split('/').pop();
      items.push({ label: path, detail: '', name, path });
    }
    const match = (q) => {
      const fl = parseFileLine(q);
      let part = fl.path;
      // An absolute path or one with the root's name in front: drop leading parts until it hits
      const norm = part.replace(/\\/g, '/');
      if (norm.includes('/') && !items.some((it) => it.path === norm)) {
        const segs = norm.split('/');
        for (let k = 1; k < segs.length; k++) {
          const tail = segs.slice(k).join('/');
          if (items.some((it) => it.path === tail || it.path.endsWith('/' + tail))) {
            part = tail;
            break;
          }
        }
      }
      const out = [];
      const exact = items.find((it) => it.path === part);
      for (const it of items) {
        let a = fuzzyMatch(part, it.name);
        let b = a ? null : fuzzyMatch(part, it.path);
        if (it.path.endsWith('/' + part) || it.path === part) a = { score: 10000, positions: [] };
        if (!a && !b) continue;
        const off = it.path.length - it.name.length;
        out.push({ ...it, line: fl.line, ch: fl.ch, detail: fl.line ? `:${fl.line}` : '', score: a ? a.score + 50 : b.score, positions: a ? a.positions.map((x) => x + off) : b.positions });
      }
      out.sort((x, y) => (y.path === exact?.path) - (x.path === exact?.path) || y.score - x.score || x.path.length - y.path.length);
      return out.slice(0, 200);
    };
    this.show({
      placeholder: r.t('quickOpenPlaceholder'),
      value: initial || '',
      items: (q) => (q ? match(q) : items.slice(0, 200)),
      filter: false,
      emptyText: items.length ? r.t('noResults') : r.t('noFiles'),
      preview: (item) => ({ uri: item.path, line: item.line || 1 }),
      onAccept: (item) => item && r.open(item.path, { reason: 'quickOpen', line: item.line || undefined, ch: item.ch || 0 }),
    });
  }

  async goToSymbol() {
    const r = this.r;
    if (!r.doc) return;
    let symbols = [];
    const doc = r.doc;
    if (r.hasProvider('symbols')) symbols = await r.ask('symbols', { reader: r, doc: r.doc, uri: r.uri });
    if (r.disposed || r.doc !== doc) return;
    if (!symbols.length) symbols = r.symbols();
    const seen = new Set();
    const items = [];
    for (const s of symbols) {
      if (!s || !s.name || !(s.line >= 1)) continue;
      const k = `${s.name}:${s.line}`;
      if (seen.has(k)) continue;
      seen.add(k);
      items.push({ label: s.name, kind: s.kind || '', detail: `:${s.line}${s.detail ? '  ' + s.detail : ''}`, sym: s });
    }
    items.sort((a, b) => a.sym.line - b.sym.line);
    this.show({
      placeholder: r.t('goToSymbolPlaceholder'),
      items,
      emptyText: items.length ? r.t('noResults') : r.t('noSymbols'),
      onPreview: (item) => item && r.reveal(item.sym.line, { align: 'center' }),
      onAccept: (item) => item && r.navigate({ line: item.sym.line, ch: Math.max(0, r.doc.getLine(item.sym.line).indexOf(item.sym.name)) }, { reason: 'goToSymbol' }),
    });
  }

  // Functions, macros and types in all files, from the 'workspaceSymbols' providers
  // ({ query, signal } -> [{ name, kind, uri, line, detail?, static? }]). Words separated by
  // spaces must appear in order ("recipe save" finds recipe_save).
  workspaceSymbols(initial) {
    const r = this.r;
    if (!r.hasProvider('workspaceSymbols')) return;
    let ac = null;
    this.show({
      placeholder: r.t('workspaceSymbolsPlaceholder'),
      value: initial || '',
      filter: false,
      debounce: 120,
      items: async (q) => {
        if (ac) ac.abort();
        if (!q.trim()) return [];
        ac = new AbortController();
        const got = await r.ask('workspaceSymbols', { reader: r, query: q, signal: ac.signal });
        const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
        return got.filter((s) => s && s.name && s.uri).map((s) => ({
          label: s.name,
          kind: s.kind || '',
          kindShort: KIND_SHORT[s.kind] || (s.kind ? s.kind[0] : '?'),
          detail: `${s.uri}:${s.line}${s.static ? '  static' : ''}`,
          title: s.detail || '',
          positions: positionsOf(s.name, terms),
          sym: s,
        }));
      },
      emptyText: r.t('noResults'),
      preview: (item) => ({ uri: item.sym.uri, line: item.sym.line }),
      onAccept: (item) => item && r.navigate({ uri: item.sym.uri, line: item.sym.line, name: item.sym.name }, { reason: 'workspaceSymbol', tag: true }),
    });
  }
}

function positionsOf(name, terms) {
  const low = name.toLowerCase();
  const out = [];
  let pos = 0;
  for (const t of terms) {
    const i = low.indexOf(t, pos);
    if (i < 0) {
      if (terms.length === 1) {
        const m = fuzzyMatch(t, name);
        return m ? m.positions : [];
      }
      return out;
    }
    for (let k = 0; k < t.length; k++) out.push(i + k);
    pos = i + t.length;
  }
  return out;
}

function highlight(text, positions) {
  if (!positions || !positions.length) return [text];
  const set = new Set(positions);
  const out = [];
  let buf = '';
  let on = false;
  for (let i = 0; i < text.length; i++) {
    const hit = set.has(i);
    if (hit !== on && buf) {
      out.push(on ? el('b', null, buf) : buf);
      buf = '';
    }
    on = hit;
    buf += text[i];
  }
  if (buf) out.push(on ? el('b', null, buf) : buf);
  return out;
}
