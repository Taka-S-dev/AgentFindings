// The find widget (Mod+F). Matches are highlighted in the text and on the scrollbar; the
// current one is selected. Enter / Shift+Enter (or F3 / Shift+F3) move through them.

import { el } from './dom.js';
import { cmpPos } from './text.js';

export class FindWidget {
  constructor(reader) {
    this.r = reader;
    this.box = null;
    this.query = '';
    this.flags = { caseSensitive: false, wholeWord: false, regex: false };
    this.matches = [];
    this.current = -1;
    this.capped = false;
    this.error = '';
  }

  isOpen() {
    return !!this.box && !this.box.hidden;
  }

  hasQuery() {
    return !!this.query;
  }

  _build() {
    const r = this.r;
    const toggle = (key, label, title) => {
      const b = el('button', { class: 'cr-toggle', title, 'aria-label': title, 'aria-pressed': 'false', onclick: () => {
        this.flags[key] = !this.flags[key];
        b.setAttribute('aria-pressed', this.flags[key] ? 'true' : 'false');
        this._search(true);
        this.input.focus();
      } }, label);
      return b;
    };
    this.input = el('input', { type: 'text', placeholder: r.t('findPlaceholder'), 'aria-label': r.t('find'), spellcheck: 'false' });
    this.caseBtn = toggle('caseSensitive', 'Aa', r.t('matchCase'));
    this.wordBtn = toggle('wholeWord', 'ab', r.t('wholeWord'));
    this.reBtn = toggle('regex', '.*', r.t('useRegex'));
    this.count = el('span', { class: 'cr-count', 'aria-live': 'polite' });
    const prev = el('button', { class: 'cr-iconbtn', title: r.t('previousMatch'), 'aria-label': r.t('previousMatch'), onclick: () => this.prev() }, '↑');
    const next = el('button', { class: 'cr-iconbtn', title: r.t('nextMatch'), 'aria-label': r.t('nextMatch'), onclick: () => this.next() }, '↓');
    const close = el('button', { class: 'cr-iconbtn', title: r.t('close'), 'aria-label': r.t('close'), onclick: () => this.close() }, '×');
    this.box = el('div', { class: 'cr-widget cr-findw', role: 'search', hidden: true }, this.input, this.caseBtn, this.wordBtn, this.reBtn, this.count, prev, next, close);
    this.box.addEventListener('mousedown', (ev) => ev.stopPropagation());
    let timer = null;
    this.input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => this._search(true), this.r.doc && this.r.doc.lineCount > 50000 ? 200 : 60);
    });
    this.input.addEventListener('keydown', (ev) => {
      const k = ev.key;
      if (k === 'Enter') {
        ev.preventDefault();
        if (ev.shiftKey) this.prev();
        else this.next();
      } else if (k === 'Escape') {
        ev.preventDefault();
        this.close();
      } else if (k === 'F3') {
        ev.preventDefault();
        if (ev.shiftKey) this.prev();
        else this.next();
      } else if (ev.altKey && (k === 'c' || k === 'C')) {
        ev.preventDefault();
        this.caseBtn.click();
      } else if (ev.altKey && (k === 'w' || k === 'W')) {
        ev.preventDefault();
        this.wordBtn.click();
      } else if (ev.altKey && (k === 'r' || k === 'R')) {
        ev.preventDefault();
        this.reBtn.click();
      } else if ((ev.ctrlKey || ev.metaKey) && (k === 'f' || k === 'F')) {
        ev.preventDefault();
        this.input.select();
      }
    });
    this.r.main.appendChild(this.box);
  }

  open(opts = {}) {
    if (!this.box) this._build();
    this.box.hidden = false;
    const sel = this.r.getSelection();
    const selected = !sel.empty && sel.from.line === sel.to.line ? this.r.getSelectedText() : '';
    const word = sel.empty ? this.r.wordAt(sel.head) : null;
    const seed = opts.query ?? (selected || (word && !this.query ? word.text : ''));
    if (seed) {
      this.input.value = seed;
      if (opts.regex === undefined && this.flags.regex) {
        this.flags.regex = false;
        this.reBtn.setAttribute('aria-pressed', 'false');
      }
    } else if (this.query) this.input.value = this.query;
    this._search(false);
    if (opts.focus !== false) {
      this.input.focus();
      this.input.select();
    }
    this.r.emit('findOpen', {});
  }

  setQuery(q, opts = {}) {
    if (!this.box) this._build();
    this.input.value = q;
    for (const k of ['caseSensitive', 'wholeWord', 'regex']) {
      if (opts[k] !== undefined) this.flags[k] = !!opts[k];
    }
    this.caseBtn.setAttribute('aria-pressed', String(this.flags.caseSensitive));
    this.wordBtn.setAttribute('aria-pressed', String(this.flags.wholeWord));
    this.reBtn.setAttribute('aria-pressed', String(this.flags.regex));
    if (opts.show !== false) this.box.hidden = false;
    this._search(false, true);
  }

  close() {
    if (!this.box || this.box.hidden) return;
    this.box.hidden = true;
    this.r.setSearchHits([], -1);
    this.r.focus();
    this.r.emit('findClose', {});
  }

  // A new document: search it again only while the find box is open
  documentChanged() {
    if (this.query && this.isOpen()) this._search(false);
    else {
      this.matches = [];
      this.current = -1;
    }
  }

  // Search the whole document. `jump` moves to the first match after the cursor.
  _search(jump, quiet) {
    const r = this.r;
    this.query = this.input ? this.input.value : this.query;
    if (!r.doc) return;
    const res = r.doc.search(this.query, { ...this.flags, limit: 20000 });
    this.matches = res.matches;
    this.capped = res.capped;
    this.error = res.error;
    if (this.input) this.input.classList.toggle('cr-bad', !!res.error);
    this.current = this._nearest();
    const visible = this.isOpen() || quiet;
    r.setSearchHits(visible ? this.matches : [], this.current);
    this._count();
    if (jump && this.current >= 0) this._goto(this.current);
    r.emit('find', { query: this.query, flags: { ...this.flags }, count: this.matches.length, capped: this.capped, error: this.error });
  }

  _nearest() {
    if (!this.matches.length) return -1;
    const c = this.r.getSelection().from;
    const i = this.matches.findIndex((m) => cmpPos({ line: m.line, ch: m.start }, c) >= 0);
    return i < 0 ? 0 : i;
  }

  _count() {
    if (!this.count) return;
    const r = this.r;
    const n = this.matches.length;
    this.count.classList.toggle('cr-none', !!this.query && !n);
    if (this.error) this.count.textContent = '!';
    else if (!this.query) this.count.textContent = '';
    else if (!n) this.count.textContent = r.t('noResults');
    else if (this.capped) this.count.textContent = r.t('manyMatches', n);
    else this.count.textContent = r.t('matchOf', this.current + 1, n);
    this.count.title = this.error || '';
  }

  _goto(i) {
    const m = this.matches[i];
    if (!m) return;
    this.current = i;
    const r = this.r;
    if (r.layout.isHidden(m.line)) r._unfoldAround(m.line);
    r.setSelection({ line: m.line, ch: m.start }, { line: m.line, ch: m.end }, { reveal: false, reason: 'find' });
    r.reveal(m.line, { ch: m.start, align: 'nearest' });
    r.setSearchHits(this.matches, i);
    this._count();
  }

  // Is the current match the selection? Then next/prev step from it; otherwise from the cursor.
  _onCurrent() {
    const cur = this.matches[this.current];
    const s = this.r.getSelection();
    return !!cur && s.from.line === cur.line && s.from.ch === cur.start && s.to.line === cur.line && s.to.ch === cur.end;
  }

  next() {
    if (!this.matches.length) {
      if (this.query) this._search(true);
      return;
    }
    let i;
    if (this._onCurrent()) i = this.current + 1;
    else {
      const c = this.r.getSelection().head;
      i = this.matches.findIndex((m) => cmpPos({ line: m.line, ch: m.start }, c) >= 0);
    }
    if (i < 0 || i >= this.matches.length) i = 0;
    this._goto(i);
  }

  prev() {
    if (!this.matches.length) {
      if (this.query) this._search(true);
      return;
    }
    let i = -1;
    if (this._onCurrent()) i = this.current - 1;
    else {
      const c = this.r.getSelection().from;
      for (let k = this.matches.length - 1; k >= 0; k--) {
        if (cmpPos({ line: this.matches[k].line, ch: this.matches[k].start }, c) < 0) {
          i = k;
          break;
        }
      }
    }
    if (i < 0) i = this.matches.length - 1;
    this._goto(i);
  }

  dispose() {
    if (this.box) this.box.remove();
    this.box = null;
  }
}
