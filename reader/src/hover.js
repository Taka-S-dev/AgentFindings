// Hover cards.
//
// How it feels (taken from several editors):
// - Shows after `delay` (300 ms) on a name; once a card is up, moving to another name swaps it
//   after only `switchDelay`, so reading along a line is fast.
// - The card is "sticky": the pointer can move into it (to select or click) and it stays; it
//   closes `hidingDelay` after the pointer leaves both the name and the card.
// - Holding Ctrl (Cmd) underlines the name as a link and shows the definition's source in the
//   card; Ctrl+click goes there.
// - Actions at the bottom (Go to Definition, Peek, Find References, and any the providers add),
//   and a pin that keeps the card open.
// - Mod+K Mod+I (or K in vim keys) opens the card for the name at the cursor; Escape closes it.
// - Providers answer in parallel; a "Loading…" line appears only when they are slow, and an
//   answer that arrives after the pointer moved on is dropped.

import { el, clear } from './dom.js';
import { parseMarkdown } from './markdown.js';
import { tokenizerFor } from './registry.js';

export class HoverController {
  constructor(reader) {
    this.r = reader;
    this.card = null;
    this.target = null;
    this.pending = null;
    this.pinned = false;
    this.keyboard = false;
    this.modifier = false;
    this.last = null;
    this.seq = 0;
    this.ac = null;
  }

  get opts() {
    return this.r.options.hover;
  }

  isVisible() {
    return !!this.card;
  }

  // ---- pointer

  onMove(ev) {
    this.last = { x: ev.clientX, y: ev.clientY };
    this.modifier = ev.ctrlKey || ev.metaKey;
    if (ev.target.closest('.cr-hover')) {
      this._cancelHide();
      return;
    }
    if (ev.target.closest('.cr-widget') || ev.target.closest('.cr-zone')) return;
    // No hover card while the right-click menu is open (it would sit under the menu)
    if (this.r.menu && this.r.menu.isOpen()) return;
    const t = this._targetAt(ev.clientX, ev.clientY, ev.target);
    this._updateLink(t);
    this._consider(t);
  }

  onLeave(ev) {
    if (ev.relatedTarget && this.card && this.card.contains(ev.relatedTarget)) return;
    this._clearPending();
    this.r._setLink(null);
    this._scheduleHide();
  }

  onScroll() {
    this._clearPending();
    if (!this.pinned) this.hide(true);
  }

  onCursorMove(reason) {
    if (this.keyboard && reason !== 'hover') this.hide(true);
  }

  // Ctrl / Cmd pressed or released without moving the pointer
  onModifier(down) {
    this.modifier = down;
    if (!this.last) return;
    const target = (this.r.root.getRootNode().elementFromPoint ? this.r.root.getRootNode() : document).elementFromPoint(this.last.x, this.last.y);
    if (!target || !this.r.main.contains(target)) {
      this.r._setLink(null);
      return;
    }
    const t = this._targetAt(this.last.x, this.last.y, target);
    this._updateLink(t);
    if (t && (!this.target || t.key !== this.target.key)) this._consider(t);
  }

  _targetAt(x, y, target) {
    const r = this.r;
    if (!r.doc || target.closest('.cr-sticky')) return null;
    const decoEl = target.closest('[data-deco]');
    if (decoEl) {
      const d = r._decoByUid(decoEl.dataset.deco);
      const idx = decoEl.dataset.after;
      const item = idx != null && d ? d.after[Number(idx)] : null;
      const content = (item && item.hover) || (d && d.hover);
      if (d && content) return { kind: 'deco', key: `d:${decoEl.dataset.deco}:${idx ?? 'g'}`, deco: d, item, content, el: decoEl };
      return null;
    }
    if (!target.closest('.cr-code')) return null;
    const p = r.posFromPoint(x, y);
    if (!p || !p.overText || p.area !== 'code') return null;
    const { line, ch } = p.pos;
    const rangeDecos = ((r.rangeDecos && r.rangeDecos.get(line)) || []).filter((x2) => x2.deco.hover && ch >= x2.start && ch < x2.end);
    const word = r.wordAt(p.pos);
    if (!word || ch < word.start || ch >= word.end) {
      if (rangeDecos.length) return { kind: 'range', key: `r:${line}:${rangeDecos[0].start}`, pos: p.pos, rangeDecos, word: null };
      return null;
    }
    return { kind: 'word', key: `w:${line}:${word.start}:${this.modifier ? 1 : 0}`, pos: { line, ch }, word, rangeDecos };
  }

  _updateLink(t) {
    if (t && t.kind === 'word' && this.modifier && this.r.hasProvider('definition') && this.r.options.navigateOnClick === 'mod') this.r._setLink({ line: t.word.line, start: t.word.start, end: t.word.end });
    else this.r._setLink(null);
  }

  _consider(t) {
    if (!this.opts.enabled || this.pinned || this.keyboard) {
      if (t && this.target && t.key === this.target.key) this._cancelHide();
      return;
    }
    if (t && this.target && t.key === this.target.key) {
      this._clearPending();
      this._cancelHide();
      return;
    }
    if (t && this.pending && t.key === this.pending.key) return;
    this._clearPending();
    if (!t) {
      if (this.card) this._scheduleHide();
      return;
    }
    if (this.card) this._scheduleHide();
    const delay = this.card ? this.opts.switchDelay : t.kind === 'deco' ? Math.min(150, this.opts.delay) : this.opts.delay;
    this.pending = t;
    this.pendingTimer = setTimeout(() => {
      this.pending = null;
      this.show(t);
    }, delay);
  }

  _clearPending() {
    clearTimeout(this.pendingTimer);
    this.pending = null;
  }

  _scheduleHide() {
    if (this.pinned || this.keyboard) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hide(), this.opts.hidingDelay);
  }

  _cancelHide() {
    clearTimeout(this.hideTimer);
  }

  // ---- showing

  showAt(pos, opts = {}) {
    const word = this.r.wordAt(pos);
    if (!word) {
      this.r.showMessage(this.r.t('noWord'), pos);
      return;
    }
    this.r.reveal(pos.line);
    this.show({ kind: 'word', key: `w:${pos.line}:${word.start}:k`, pos, word, rangeDecos: [] }, opts);
  }

  async show(t, opts = {}) {
    const r = this.r;
    if (this.ac) this.ac.abort();
    const ac = new AbortController();
    this.ac = ac;
    const seq = ++this.seq;
    this._cancelHide();
    if (!this.target || this.target.key !== t.key) this.side = null;
    this.target = t;
    this.keyboard = !!opts.keyboard;
    const sections = [];
    const actions = [];
    const pending = [];
    if (t.kind === 'deco') {
      sections.push(...toSections(t.content));
    } else {
      const modifier = this.modifier && !opts.keyboard;
      const ctx = r.contextAt(t.pos, { signal: ac.signal, modifier });
      const decorations = (t.rangeDecos || []).map((x) => x.deco);
      const ev = r.emit('hover', { pos: t.pos, word: ctx.word, wordRange: t.word, token: ctx.token, decorations, contents: [], actions: [], modifier, signal: ac.signal });
      if (ev.defaultPrevented) {
        this.hide(true);
        return;
      }
      for (const d of decorations) sections.push(...toSections(d.hover));
      for (const c of ev.contents) sections.push(...toSections(c));
      actions.push(...ev.actions);
      if (t.word) {
        // Holding Ctrl shows the definition's source only (the normal card comes back on release)
        const ctrlPreview = modifier && r.hasProvider('definition');
        if (r.hasProvider('hover') && !ctrlPreview) {
          pending.push(r.ask('hover', ctx).then((results) => {
            for (const res of results) {
              if (res && typeof res === 'object' && !Array.isArray(res) && !(res instanceof Node) && (res.contents || res.actions)) {
                sections.push(...toSections(res.contents));
                if (res.actions) actions.push(...res.actions);
              } else sections.push(...toSections(res));
            }
          }));
        }
        if (ctrlPreview) pending.push(this._definitionPreview(t.pos, ac.signal).then((s) => s && sections.unshift(...s)));
      }
    }
    if (!sections.length && !pending.length) {
      this.hide(true);
      return;
    }
    // Show what is known now; add a loading line only when the providers are slow
    let loadingShown = false;
    const draw = (loading) => {
      if (seq !== this.seq) return;
      this._render(t, sections, actions, loading);
    };
    if (sections.length) draw(false);
    const loadTimer = pending.length ? setTimeout(() => {
      loadingShown = true;
      draw(true);
    }, this.opts.loadingDelay) : null;
    if (pending.length) {
      await Promise.allSettled(pending);
      clearTimeout(loadTimer);
      if (seq !== this.seq || ac.signal.aborted) return;
      if (!sections.length) {
        if (loadingShown || this.card) this.hide(true);
        return;
      }
      draw(false);
    }
    r.emit('hoverShow', { target: t, pos: t.pos || null, word: t.word ? t.word.text : '' });
  }

  async _definitionPreview(pos, signal) {
    const r = this.r;
    const { locations } = await r.definitionsAt(pos, signal);
    if (!locations.length || signal.aborted) return null;
    const loc = locations[0];
    let doc = r.doc;
    if (loc.uri && loc.uri !== r.uri) {
      try {
        doc = await r.loadDocument(loc.uri, { signal });
      } catch {
        return [{ type: 'meta', text: `${loc.uri}:${loc.line}` }];
      }
    }
    if (signal.aborted) return null;
    const from = Math.max(1, Math.min(doc.lineCount, loc.line));
    const max = r.options.maxPreviewLines;
    let to = loc.endLine && loc.endLine >= from ? Math.min(loc.endLine, from + max - 1) : blockEnd(doc, from, max);
    to = Math.min(doc.lineCount, Math.max(from, to));
    const label = `${loc.uri || r.uri}:${loc.line}${locations.length > 1 ? `  ·  ${r.t('more', locations.length - 1)}` : ''}`;
    return [{ type: 'meta', text: label }, { type: 'lines', doc, from, to, hitLine: loc.line, uri: loc.uri || r.uri }];
  }

  _render(t, sections, actions, loading) {
    const r = this.r;
    let card = this.card;
    if (!card) {
      card = el('div', { class: 'cr-widget cr-hover', role: 'tooltip', id: `cr-hover-${r.id}` });
      card.addEventListener('mouseenter', () => this._cancelHide());
      card.addEventListener('mouseleave', (ev) => {
        if (ev.relatedTarget && r.main.contains(ev.relatedTarget) && this.target && this._targetAt(ev.clientX, ev.clientY, ev.relatedTarget)?.key === this.target.key) return;
        this._scheduleHide();
      });
      card.addEventListener('mousedown', (ev) => ev.stopPropagation());
      card.addEventListener('wheel', (ev) => ev.stopPropagation(), { passive: true });
      r.root.appendChild(card);
      r.input.setAttribute('aria-describedby', card.id);
      this.card = card;
      this.side = null;
    }
    clear(card);
    card.classList.toggle('cr-pinned', this.pinned);
    const body = el('div', { class: 'cr-hover-body' });
    for (const s of sections) body.appendChild(this._section(s));
    if (loading) body.appendChild(el('div', { class: 'cr-hover-loading' }, r.t('loading')));
    card.appendChild(body);
    const acts = this._actions(t, actions);
    if (acts) card.appendChild(acts);
    this._position(t);
  }

  _section(s) {
    const r = this.r;
    const box = el('div', { class: 'cr-hover-section' });
    if (s.type === 'node') box.appendChild(s.node);
    else if (s.type === 'text') box.appendChild(el('div', { style: { whiteSpace: 'pre-wrap' } }, s.text));
    else if (s.type === 'meta') box.appendChild(el('div', { class: 'cr-hover-meta' }, s.text));
    else if (s.type === 'code') box.appendChild(r.highlightCode(s.code, s.language));
    else if (s.type === 'lines') {
      const pre = r.highlightLines(s.doc, s.from, s.to, { hitLine: s.hitLine, uri: s.uri });
      pre.style.cursor = 'pointer';
      pre.title = r.t('open');
      pre.addEventListener('click', (ev) => {
        const row = ev.target.closest('[data-line]');
        this.hide(true);
        r.navigate({ uri: s.uri, line: row ? Number(row.dataset.line) : s.hitLine, ch: 0 }, { reason: 'hover', tag: true });
      });
      box.appendChild(pre);
    } else if (s.type === 'markdown') box.appendChild(renderMarkdown(r, s.text));
    return box;
  }

  _actions(t, extra) {
    const r = this.r;
    const row = el('div', { class: 'cr-hover-actions' });
    let n = 0;
    const key = (cmd) => {
      const k = r.keymap.keysFor(cmd)[0];
      return k ? el('span', { class: 'cr-key' }, k) : null;
    };
    const add = (label, run, cmd, title) => {
      row.appendChild(el('button', { title: title || null, onclick: (ev) => {
        ev.stopPropagation();
        this.hide(true);
        run();
      } }, label, cmd ? key(cmd) : null));
      n++;
    };
    if (t.kind === 'word') {
      const pos = t.pos;
      if (r.hasProvider('definition')) {
        add(r.t('goToDefinition'), () => r.goToDefinition(pos), 'goToDefinition');
        add(r.t('peekDefinition'), () => r.peekDefinition(pos), 'peekDefinition');
      }
      if (r.hasProvider('references')) add(r.t('findReferences'), () => r.findReferences(pos), 'findReferences');
    }
    for (const a of extra) {
      if (!a || !a.label) continue;
      const ctx = t.pos ? r.contextAt(t.pos) : { reader: r };
      add(a.label, () => (a.run ? a.run(ctx) : a.command ? r.runCommand(a.command, a.args) : null), a.command, a.title);
    }
    if (this.opts.sticky) {
      row.appendChild(el('span', { class: 'cr-spacer' }));
      const pin = el('button', { class: 'cr-pin', title: this.pinned ? r.t('unpin') : r.t('pin'), 'aria-pressed': this.pinned ? 'true' : 'false', onclick: (ev) => {
        ev.stopPropagation();
        this.pinned = !this.pinned;
        this.card.classList.toggle('cr-pinned', this.pinned);
        pin.setAttribute('aria-pressed', this.pinned ? 'true' : 'false');
        pin.title = this.pinned ? r.t('unpin') : r.t('pin');
        if (!this.pinned) this._scheduleHide();
      } }, this.pinned ? '● ' + r.t('pin') : '○ ' + r.t('pin'));
      row.appendChild(pin);
      n++;
    }
    return n ? row : null;
  }

  // Above the name when there is room, else below; kept on the same side while it updates
  _position(t) {
    const r = this.r;
    const card = this.card;
    const rr = r.root.getBoundingClientRect();
    const mr = r.main.getBoundingClientRect();
    let ar = null;
    if (t.kind === 'deco' && t.el && t.el.isConnected) ar = t.el.getBoundingClientRect();
    else if (t.word) ar = r.rangeRect(t.word.line, t.word.start, t.word.end);
    else if (t.pos) ar = r.rangeRect(t.pos.line, t.pos.ch, t.pos.ch + 1);
    if (!ar) {
      this.hide(true);
      return;
    }
    card.style.maxHeight = '';
    const above = ar.top - mr.top - 6;
    const below = mr.bottom - ar.bottom - 6;
    const h = card.offsetHeight;
    let side = this.side;
    if (!side) side = h <= above || above >= below ? 'above' : 'below';
    this.side = side;
    const room = side === 'above' ? above : below;
    if (h > room) card.style.maxHeight = `${Math.max(80, room)}px`;
    const ch = card.offsetHeight;
    const top = side === 'above' ? ar.top - rr.top - ch - 4 : ar.bottom - rr.top + 4;
    const w = card.offsetWidth;
    const left = Math.max(4, Math.min(ar.left - rr.left, rr.width - w - 20));
    card.style.top = `${Math.max(2, top)}px`;
    card.style.left = `${left}px`;
  }

  hide(force) {
    if ((this.pinned || this.keyboard) && !force) return;
    this._clearPending();
    clearTimeout(this.hideTimer);
    if (this.ac) this.ac.abort();
    this.ac = null;
    this.seq++;
    const had = !!this.card;
    if (this.card) {
      this.card.remove();
      this.r.input.removeAttribute('aria-describedby');
    }
    this.card = null;
    this.target = null;
    this.pinned = false;
    this.keyboard = false;
    if (had) this.r.emit('hoverHide', {});
  }

  dispose() {
    this.hide(true);
  }
}

// Where the block that starts at `from` ends: the line where the braces opened on or after it
// close again (braces in comments and strings do not count), or `from + max - 1`.
// A one-line declaration (ending with ';' before any brace) ends on its own line.
function blockEnd(doc, from, max) {
  const tok = tokenizerFor(doc);
  let depth = 0;
  let opened = false;
  const last = Math.min(doc.lineCount, from + max - 1);
  for (let l = from; l <= last; l++) {
    const text = doc.getLine(l);
    for (const t of tok.tokens(l)) {
      if (/^(comment|string)/.test(t.type || '')) continue;
      for (let i = t.start; i < t.end; i++) {
        const c = text[i];
        if (c === '{') {
          depth++;
          opened = true;
        } else if (c === '}') {
          depth--;
          if (opened && depth <= 0) return l;
        } else if (c === ';' && !opened && depth === 0) return l;
      }
    }
  }
  return last;
}

// Provider content -> sections
export function toSections(c) {
  if (c == null || c === '') return [];
  if (Array.isArray(c)) return c.flatMap(toSections);
  if (typeof c === 'string') return [{ type: 'text', text: c }];
  if (typeof Node !== 'undefined' && c instanceof Node) return [{ type: 'node', node: c }];
  if (c.markdown != null) return [{ type: 'markdown', text: String(c.markdown) }];
  if (c.code != null) return [{ type: 'code', code: String(c.code), language: c.language }];
  if (c.node) return [{ type: 'node', node: c.node }];
  if (c.meta != null) return [{ type: 'meta', text: String(c.meta) }];
  if (c.text != null) return [{ type: 'text', text: String(c.text) }];
  if (c.contents) return toSections(c.contents);
  return [];
}

function renderInline(r, items) {
  return items.map((it) => {
    if (it.type === 'code') return el('code', null, it.text);
    if (it.type === 'b') return el('b', null, it.text);
    if (it.type === 'i') return el('i', null, it.text);
    if (it.type === 'link') {
      return el('a', { title: it.href, onclick: (ev) => {
        ev.preventDefault();
        r.emit('linkClick', { href: it.href, text: it.text });
      } }, it.text);
    }
    return document.createTextNode(it.text);
  });
}

function renderMarkdown(r, src) {
  const box = el('div');
  for (const b of parseMarkdown(src)) {
    if (b.type === 'p') box.appendChild(el('p', null, renderInline(r, b.inline)));
    else if (b.type === 'h') box.appendChild(el(`h${Math.min(4, b.level + 1)}`, null, renderInline(r, b.inline)));
    else if (b.type === 'code') box.appendChild(r.highlightCode(b.text, b.language || undefined));
    else if (b.type === 'hr') box.appendChild(el('hr'));
    else if (b.type === 'list') box.appendChild(el(b.ordered ? 'ol' : 'ul', null, b.items.map((i) => el('li', null, renderInline(r, i)))));
  }
  return box;
}
