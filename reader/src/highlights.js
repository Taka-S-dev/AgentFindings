// Pinned word highlights: words the reader keeps colored until they are removed, in every file.
//
//   const words = new WordHighlights(saved);           // [{ text, color, whole }]
//   new CodeReader(host, { wordHighlights: words });     // readers given the same list share it
//   words.on('change', () => save(words.items));
//
// Each word gets the first free color of HIGHLIGHT_COLORS (then they repeat). `whole` matches
// whole words only; a selection with other characters (s->len, "abc") matches as written.

import { Emitter } from './events.js';

export const HIGHLIGHT_COLORS = 8;

export class WordHighlights {
  constructor(items = []) {
    this.events = new Emitter((e) => console.error(e));
    this.list = [];
    for (const it of Array.isArray(items) ? items : []) {
      if (it && typeof it.text === 'string' && it.text) this.list.push(norm(it, this.list));
    }
  }

  on(type, fn) {
    return this.events.on(type, fn);
  }

  get items() {
    return this.list.map((x) => ({ ...x }));
  }

  get size() {
    return this.list.length;
  }

  find(text) {
    return this.list.find((x) => x.text === text) || null;
  }

  add(text, opts = {}) {
    if (!text || this.find(text)) return this.find(text);
    const it = norm({ text, whole: opts.whole ?? /^\w+$/.test(text), color: opts.color }, this.list);
    this.list.push(it);
    this.events.emit('change', { added: it });
    return it;
  }

  remove(text) {
    const i = this.list.findIndex((x) => x.text === text);
    if (i < 0) return false;
    const [it] = this.list.splice(i, 1);
    this.events.emit('change', { removed: it });
    return true;
  }

  // Add the word, or remove it if it is already pinned. Returns true when it is now pinned
  toggle(text, opts = {}) {
    if (this.find(text)) {
      this.remove(text);
      return false;
    }
    return !!this.add(text, opts);
  }

  // Replace the whole list (for example, with one saved by another window)
  set(items) {
    const next = [];
    for (const it of Array.isArray(items) ? items : []) if (it && typeof it.text === 'string' && it.text && !next.some((x) => x.text === it.text)) next.push(norm(it, next));
    if (JSON.stringify(next) === JSON.stringify(this.list)) return;
    this.list = next;
    this.events.emit('change', { replaced: true });
  }

  clear() {
    if (!this.list.length) return;
    this.list = [];
    this.events.emit('change', { cleared: true });
  }
}

// The first color no pinned word uses (then they repeat)
function norm(it, list) {
  const used = new Set(list.map((x) => x.color));
  let color = Number.isInteger(it.color) && it.color >= 0 && it.color < HIGHLIGHT_COLORS ? it.color : -1;
  if (color < 0) {
    color = 0;
    while (used.has(color) && color < HIGHLIGHT_COLORS) color++;
    if (color >= HIGHLIGHT_COLORS) color = list.length % HIGHLIGHT_COLORS;
  }
  return { text: String(it.text), color, whole: it.whole !== false && /^\w+$/.test(String(it.text)) };
}

// Column rulers: vertical lines kept at chosen indent levels (tab stops), to follow which block a
// line belongs to in deeply nested code. Readers given the same list share it.
//
//   const rulers = new ColumnRulers(saved);   // [{ level, color }]
//   new CodeReader(host, { columnRulers: rulers });
export class ColumnRulers {
  constructor(items = []) {
    this.events = new Emitter((e) => console.error(e));
    this.list = [];
    this.set(items, true);
  }

  on(type, fn) {
    return this.events.on(type, fn);
  }

  get items() {
    return this.list.map((x) => ({ ...x }));
  }

  get size() {
    return this.list.length;
  }

  has(level) {
    return this.list.some((x) => x.level === level);
  }

  // Add a ruler at the level, or remove it if there is one. Returns true when it is now there
  toggle(level) {
    if (!Number.isInteger(level) || level < 0 || level > 64) return false;
    if (this.has(level)) {
      this.list = this.list.filter((x) => x.level !== level);
      this.events.emit('change', {});
      return false;
    }
    const used = new Set(this.list.map((x) => x.color));
    let color = 0;
    while (used.has(color) && color < HIGHLIGHT_COLORS) color++;
    this.list.push({ level, color: color % HIGHLIGHT_COLORS });
    this.list.sort((a, b) => a.level - b.level);
    this.events.emit('change', {});
    return true;
  }

  set(items, quiet) {
    const next = [];
    for (const it of Array.isArray(items) ? items : []) {
      if (!it || !Number.isInteger(it.level) || it.level < 0 || it.level > 64 || next.some((x) => x.level === it.level)) continue;
      next.push({ level: it.level, color: Number.isInteger(it.color) && it.color >= 0 ? it.color % HIGHLIGHT_COLORS : next.length % HIGHLIGHT_COLORS });
    }
    next.sort((a, b) => a.level - b.level);
    if (JSON.stringify(next) === JSON.stringify(this.list)) return;
    this.list = next;
    if (!quiet) this.events.emit('change', {});
  }

  clear() {
    if (!this.list.length) return;
    this.list = [];
    this.events.emit('change', {});
  }
}

// Line marks: lines marked quickly (bookmarks), across files. Each keeps the line's text, so the
// mark can be put back on the same text when the file changed and the line moved.
//
//   const marks = new LineMarks(saved);   // [{ uri, line, text }]
//   new CodeReader(host, { lineMarks: marks });
export class LineMarks {
  constructor(items = []) {
    this.events = new Emitter((e) => console.error(e));
    this.list = [];
    this.set(items, true);
  }

  on(type, fn) {
    return this.events.on(type, fn);
  }

  get items() {
    return this.list.map((x) => ({ ...x }));
  }

  get size() {
    return this.list.length;
  }

  find(uri, line) {
    return this.list.find((m) => m.uri === uri && m.line === line) || null;
  }

  inFile(uri) {
    return this.list.filter((m) => m.uri === uri).sort((a, b) => a.line - b.line);
  }

  // Mark the line, or unmark it. Returns true when it is now marked
  toggle(uri, line, text = '') {
    if (!uri || !Number.isInteger(line) || line < 1) return false;
    if (this.find(uri, line)) {
      this.remove(uri, line);
      return false;
    }
    this.list.push({ uri, line, text: String(text).slice(0, 500) });
    this._sort();
    this.events.emit('change', {});
    return true;
  }

  remove(uri, line) {
    const n = this.list.length;
    this.list = this.list.filter((m) => !(m.uri === uri && m.line === line));
    if (this.list.length !== n) this.events.emit('change', {});
  }

  // Put a mark on another line (its text was found there after the file changed). Quiet: the
  // reader that found it redraws by itself
  move(mark, line) {
    const m = this.list.find((x) => x.uri === mark.uri && x.line === mark.line);
    if (!m || this.find(m.uri, line)) return;
    m.line = line;
    this._sort();
    this.events.emit('moved', {});
  }

  // Remove all marks, or those of one file
  clear(uri) {
    const n = this.list.length;
    this.list = uri ? this.list.filter((m) => m.uri !== uri) : [];
    if (this.list.length !== n) this.events.emit('change', {});
  }

  set(items, quiet) {
    const next = [];
    for (const it of Array.isArray(items) ? items : []) {
      if (!it || typeof it.uri !== 'string' || !it.uri || !Number.isInteger(it.line) || it.line < 1) continue;
      if (next.some((x) => x.uri === it.uri && x.line === it.line)) continue;
      next.push({ uri: it.uri, line: it.line, text: typeof it.text === 'string' ? it.text.slice(0, 500) : '' });
    }
    const old = JSON.stringify(this.list);
    this.list = next;
    this._sort();
    if (!quiet && JSON.stringify(this.list) !== old) this.events.emit('change', {});
  }

  _sort() {
    this.list.sort((a, b) => a.uri.localeCompare(b.uri) || a.line - b.line);
  }
}
