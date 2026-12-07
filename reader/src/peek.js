// The peek panel: definitions or references shown inside the text, below the line, without
// leaving the place you are reading. The preview is a full reader (hover, find, F12 all work
// in it); the list on the right groups the places by file.
// Enter or double-click opens the place in the main reader; Escape closes the panel.
// Keys: Tab moves between the preview and the list; F4 / Shift+F4 step through the places from
// either side, and so do Ctrl+N / Ctrl+P (as in a Telescope list). Ctrl+W w (h, l) moves between the
// two like vim windows. With the vim keys also j k (list), g g / G (first, last), ] q / [ q (step),
// q (close).

import { el, clear } from './dom.js';
import { eventStroke } from './keymap.js';
import { useKind } from './text.js';

let peekListWidth = 0;

export class PeekWidget {
  constructor(reader, line, locations, opts = {}) {
    this.r = reader;
    this.line = line;
    this.locations = locations.map((l) => ({ ...l, uri: l.uri || reader.uri }));
    this.opts = opts;
    this.index = 0;
    const r = reader;
    const lh = r.lineHeight;
    // About half of the visible area, so the place you came from stays in view (10 to 22 lines)
    const height = Math.max(lh * 10, Math.min(Math.floor(r.scroller.clientHeight * 0.5), lh * 22)) + 32;
    const multi = this.locations.length > 1;
    this.title = el('span', { class: 'cr-peek-title' });
    this.meta = el('span', { class: 'cr-peek-meta' });
    // The host's own buttons (options.peekActions) come before Open
    this.actions = (r.options.peekActions || []).filter((a) => a && typeof a.run === 'function');
    const head = el('div', { class: 'cr-peek-head' },
      this.title, this.meta, el('span', { class: 'cr-spacer' }),
      ...this.actions.map((a) => el('button', { title: a.key ? `${a.title || a.label} (${a.key})` : a.title || a.label, onclick: () => this.runAction(a) }, a.label)),
      el('button', { title: `${r.t('open')} (Enter)`, onclick: () => this.openSelected() }, r.t('open')),
      el('button', { title: `${r.t('close')} (Escape)`, 'aria-label': r.t('close'), onclick: () => this.close() }, '×'));
    this.previewEl = el('div', { class: 'cr-peek-preview' });
    this.listEl = multi ? el('div', { class: 'cr-peek-list', tabindex: '0', role: 'listbox' }) : null;
    // The border between the preview and the list can be dragged (the width is kept for the next panel)
    const split = multi ? el('div', { class: 'cr-peek-split', title: r.t('dragToResize') }) : null;
    if (this.listEl && peekListWidth) this.listEl.style.width = `${peekListWidth}px`;
    if (split) {
      split.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        const x0 = ev.clientX;
        const w0 = this.listEl.offsetWidth;
        const max = this.node.offsetWidth - 160;
        const move = (e) => {
          peekListWidth = Math.max(160, Math.min(max, w0 - (e.clientX - x0)));
          this.listEl.style.width = `${peekListWidth}px`;
        };
        const up = () => {
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
          this.child.layoutChanged();
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
      });
    }
    const body = el('div', { class: 'cr-peek-body' }, this.previewEl, split, this.listEl);
    this.node = el('div', { class: 'cr-peek' }, head, body);
    this.node.style.height = `${height}px`;
    this.node.addEventListener('mousedown', (ev) => {
      ev.stopPropagation();
      // A press on the head (not a button) keeps the keys in the panel, so Escape still closes it
      if (ev.target.closest('button, .cr-peek-preview, .cr-peek-list, .cr-peek-split')) return;
      ev.preventDefault();
      if (this.listEl) this.listEl.focus();
      else this.child.focus();
    });
    this.zone = r.addZone({ afterLine: line, height, node: this.node });
    this.child = new r.constructor(this.previewEl, {
      parent: r,
      theme: r.options.theme,
      tabSize: r.options.tabSize,
      fontSize: r.options.fontSize,
      messages: r.msg,
      keymap: r.options.keymap,
      hover: r.options.hover,
      breadcrumbs: false,
      stickyScroll: true,
      stickyMax: 1, // a small panel: keep only the innermost header
      navigateOnClick: r.options.navigateOnClick,
      ariaLabel: 'Peek',
    });
    this.child.commands.register('peekOpen', () => this.openSelected(this.child.location()));
    this.child.keymap.add('Enter', 'peekOpen');
    this.actions.forEach((a, i) => {
      if (!a.key) return;
      this.child.commands.register(`peekAction${i}`, () => this.runAction(a, this.child.location()));
      this.child.keymap.add(a.key, `peekAction${i}`, { priority: 10 });
    });
    this.child.commands.register('peekNext', () => this.step(1));
    this.child.commands.register('peekPrevious', () => this.step(-1));
    this.child.commands.register('peekFocusList', () => this.listEl && this.listEl.focus());
    this.child.commands.register('peekClose', () => this.close());
    this.child.keymap.addAll({ F4: 'peekNext', 'Shift+F4': 'peekPrevious', 'Ctrl+N': 'peekNext', 'Ctrl+P': 'peekPrevious', Tab: 'peekFocusList', 'Shift+Tab': 'peekFocusList', 'Ctrl+W w': 'peekFocusList', 'Ctrl+W Ctrl+W': 'peekFocusList', 'Ctrl+W l': 'peekFocusList' }, { priority: 10 });
    this._syncVim();
    this.child.on('dblclick', (ev) => this.openSelected({ uri: this.child.uri, line: ev.pos.line, ch: ev.pos.ch }));
    if (this.listEl) {
      this.listEl.addEventListener('keydown', (ev) => {
        const k = ev.key;
        // Ctrl+N / Ctrl+P step; Ctrl+W then w, h or Ctrl+W goes to the preview
        const ctrl = ev.ctrlKey && !ev.metaKey && !ev.altKey;
        const lk = k.length === 1 ? k.toLowerCase() : k;
        const afterW = this._wAt && Date.now() - this._wAt < 1500;
        this._wAt = ctrl && lk === 'w' && !afterW ? Date.now() : 0;
        let cact = null;
        if (afterW && (lk === 'w' || lk === 'h')) cact = () => this.child.focus();
        else if (ctrl && lk === 'n') cact = () => this.step(1);
        else if (ctrl && lk === 'p') cact = () => this.step(-1);
        else if (this._wAt) cact = () => {};
        if (cact) {
          ev.preventDefault();
          ev.stopPropagation();
          cact();
          return;
        }
        const stroke = eventStroke(ev);
        const action = this.actions.find((a) => a.key && a.key === stroke);
        if (action) {
          ev.preventDefault();
          ev.stopPropagation();
          this.runAction(action);
          return;
        }
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const vim = this.r.options.keymap === 'vim';
        const last = this.locations.length - 1;
        // g g: the first place (the second g within a moment)
        const gg = vim && k === 'g' && this._gAt && Date.now() - this._gAt < 1000;
        this._gAt = vim && k === 'g' && !gg ? Date.now() : 0;
        let act = null;
        if (k === 'ArrowDown' || k === 'F4' && !ev.shiftKey || vim && k === 'j') act = () => this.step(1);
        else if (k === 'ArrowUp' || k === 'F4' && ev.shiftKey || vim && k === 'k') act = () => this.step(-1);
        else if (k === 'Home' || gg) act = () => this.select(0);
        else if (k === 'End' || vim && k === 'G') act = () => this.select(last);
        else if (k === 'Enter' || vim && k === 'o') act = () => this.openSelected();
        else if (k === 'Escape' || vim && k === 'q') act = () => this.close();
        else if (k === 'Tab' || vim && k === 'l') act = () => this.child.focus();
        else if (vim && k === 'g') act = () => {};
        if (!act) return;
        ev.preventDefault();
        ev.stopPropagation();
        act();
      });
      this._renderList().then(() => this._renderUses());
    }
    this.select(0);
    // Make the whole panel visible
    requestAnimationFrame(() => {
      const top = r.layout.zoneTops.get(this.zone.id) || 0;
      const sc = r.scroller;
      if (top + height > sc.scrollTop + sc.clientHeight) sc.scrollTop = top + height - sc.clientHeight + lh;
      if (top - lh * 2 < sc.scrollTop) sc.scrollTop = Math.max(0, top - lh * 3);
      this.child.layoutChanged();
      if (this.listEl) this.listEl.focus();
      else this.child.focus();
    });
    r.emit('peekOpen', { line, locations: this.locations, kind: opts.kind || '' });
  }

  // The vim keys of the panel follow the reader's keymap
  _syncVim() {
    const vim = this.r.options.keymap === 'vim';
    if (this.child.options.keymap !== this.r.options.keymap) this.child.setKeymap(this.r.options.keymap);
    if (this._vimPeekKeys) this._vimPeekKeys.dispose();
    this._vimPeekKeys = vim ? this.child.keymap.addAll({ q: 'peekClose', '] q': 'peekNext', '[ q': 'peekPrevious' }) : null;
  }

  async _renderList() {
    const r = this.r;
    const groups = new Map();
    this.locations.forEach((l, i) => {
      if (!groups.has(l.uri)) groups.set(l.uri, []);
      groups.get(l.uri).push({ l, i });
    });
    clear(this.listEl);
    this.items = [];
    this.kinds = [];
    let loaded = 0;
    // References: how each line uses the name (write / & / call / read), as chips that narrow the list
    const refs = this.opts.kind === 'references' && this.opts.title;
    const bar = refs ? el('div', { class: 'cr-peek-uses', title: r.t('useGuess') }) : null;
    if (bar) this.listEl.appendChild(bar);
    for (const [uri, list] of groups) {
      const name = uri.split('/').pop();
      const dir = uri.slice(0, uri.length - name.length).replace(/\/$/, '');
      this.listEl.appendChild(el('div', { class: 'cr-peek-file', title: uri }, el('span', { class: 'cr-peek-fname' }, name), el('span', { class: 'cr-peek-fdir' }, dir), el('span', { class: 'cr-peek-fcount' }, String(list.length))));
      let doc = null;
      if (loaded < 40 && list.some((x) => x.l.preview == null)) {
        loaded++;
        try {
          doc = await r.loadDocument(uri);
        } catch {
          doc = null;
        }
      }
      for (const { l, i } of list) {
        const text = l.preview != null ? String(l.preview) : doc ? doc.getLine(l.line) : '';
        const kind = refs ? useKind(text, this.opts.title, l.ch) : '';
        this.kinds[i] = kind;
        const item = el('div', { class: 'cr-peek-item', role: 'option', 'aria-selected': i === this.index ? 'true' : 'false', title: `${uri}:${l.line}`, onclick: () => this.select(i), ondblclick: () => this.openSelected() },
          kind ? el('span', { class: `cr-use cr-use-${kind}`, title: r.t(`use_${kind}`) }, r.t(`useShort_${kind}`)) : null,
          el('span', { class: 'cr-peek-ln' }, String(l.line)), ...markText(text.trim(), this.opts.title));
        this.items[i] = item;
        this.listEl.appendChild(item);
      }
    }
  }

  // Draw the chips of the uses (only kinds that occur), and show the rows of the chosen kind
  _renderUses() {
    const bar = this.listEl && this.listEl.querySelector('.cr-peek-uses');
    if (!bar) return;
    const r = this.r;
    clear(bar);
    const count = {};
    for (const k of this.kinds) if (k) count[k] = (count[k] || 0) + 1;
    for (const k of ['write', 'addr', 'call', 'read', 'decl']) {
      if (!count[k]) continue;
      bar.appendChild(el('button', { class: `cr-use-chip cr-use-${k}`, 'aria-pressed': this.useFilter === k ? 'true' : 'false', title: `${r.t(`use_${k}`)}. ${r.t('useGuess')}`, onclick: () => this.filterUse(this.useFilter === k ? '' : k) }, `${r.t(`useShort_${k}`)} ${r.t(`useName_${k}`)} ${count[k]}`));
    }
  }

  filterUse(kind) {
    this.useFilter = kind;
    this.items.forEach((it, i) => it && (it.hidden = !!kind && this.kinds[i] !== kind));
    this._renderUses();
    if (kind && this.kinds[this.index] !== kind) this.step(1);
  }

  // The next or previous place, skipping rows hidden by the use filter
  step(d) {
    const n = this.locations.length;
    for (let k = 1; k <= n; k++) {
      const i = (((this.index + d * k) % n) + n) % n;
      if (!this.useFilter || this.kinds[i] === this.useFilter) return this.select(i);
    }
    return undefined;
  }

  async select(i) {
    const n = this.locations.length;
    if (!n) return;
    this.index = (i + n) % n;
    const loc = this.locations[this.index];
    if (this.items) this.items.forEach((it, k) => it && it.setAttribute('aria-selected', k === this.index ? 'true' : 'false'));
    if (this.items && this.items[this.index]) this.items[this.index].scrollIntoView({ block: 'nearest' });
    // Heading: what is peeked (the name), then where and how many
    const label = this.opts.kind === 'references' ? this.r.t('references', n) : this.r.t('definitions', n);
    this.title.textContent = this.opts.title || `${loc.uri.split('/').pop()}:${loc.line}`;
    this.title.title = `${loc.uri}:${loc.line}`;
    this.meta.textContent = `${loc.uri.split('/').pop()}:${loc.line}  ·  ${label}${n > 1 ? `（${this.index + 1}/${n}）` : ''}`;
    this.meta.title = `${loc.uri}:${loc.line}`;
    const ok = await this.child.open(loc.uri, { line: loc.line, ch: loc.ch || 0, history: false, inParent: false, reason: 'peek', align: 'top', flash: false });
    if (!ok || this.closed || this.locations[this.index] !== loc) return;
    // Place the line after the panel has its height: a definition near the top (its head and body
    // follow), a reference in the middle (with the code around it)
    requestAnimationFrame(() => {
      if (this.closed || this.locations[this.index] !== loc) return;
      this.child.layoutChanged();
      if (this.opts.kind === 'references') this.child.reveal(loc.line, { align: 'center' });
      else this.child.reveal(Math.max(1, loc.line - 2), { align: 'top' });
    });
    const same = this.locations.filter((l) => l.uri === this.child.uri);
    this.child.setDecorations('peek', same.map((l) => ({ line: l.line, className: l === loc ? 'cr-peek-hit cr-peek-current' : 'cr-peek-hit', overview: { color: '#3794ff', lane: 'full' } })));
  }

  openSelected(at) {
    const loc = at || this.locations[this.index];
    this.close();
    if (loc) this.r.navigate(loc, { reason: 'peek', tag: this.opts.kind === 'definitions' });
  }

  // A host button: hand over the selected place (or where the cursor is in the preview) and close
  runAction(action, at) {
    const loc = at || this.locations[this.index];
    if (!loc) return;
    const place = { uri: loc.uri, line: loc.line, ch: loc.ch || 0, name: this.opts.title || '', kind: this.opts.kind || '' };
    this.close({ refocus: false });
    action.run(place);
  }

  // opts.refocus: false when closed by code (do not pull focus from the host page)
  close(opts = {}) {
    if (this.closed) return;
    this.closed = true;
    this.child.dispose();
    this.zone.dispose();
    if (this.r.peekWidget === this) this.r.peekWidget = null;
    if (opts.refocus !== false && !this.r.disposed) this.r.focus();
    this.r.emit('peekClose', {});
  }
}

function markText(text, word) {
  if (!word) return [text];
  const i = text.indexOf(word);
  if (i < 0) return [text];
  return [text.slice(0, i), el('mark', null, word), text.slice(i + word.length)];
}
