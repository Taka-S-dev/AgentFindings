// Flash jump: type a few characters, every match on the screen gets a one-letter label, type
// the label to jump there (the way flash.nvim / leap / EasyMotion work).
//
// - Only the visible lines are searched; the nearest matches get the easiest labels
// - A label is never a letter that could continue a match, so typing more never jumps by mistake
// - One match left: jump right away. Escape cancels, Backspace removes a letter, Enter takes
//   the nearest match
// - Smart case: lower-case letters match either case; an upper-case letter makes it exact
// - The jump is recorded in the history (Alt+Left / Ctrl+O come back)

import { el, clear } from './dom.js';

const LABELS = 'asdfghjklqwertyuiopzxcvbnmASDFGHJKLQWERTYUIOPZXCVBNM';

export class FlashJump {
  constructor(reader) {
    this.r = reader;
    this.active = false;
    this.query = '';
    this.matches = [];
  }

  start() {
    const r = this.r;
    if (!r.doc || this.active) return;
    this.active = true;
    this.query = '';
    this.matches = [];
    r.hover.hide(true);
    r.root.classList.add('cr-flashing');
    this.layer = el('div', { class: 'cr-flash-layer', 'aria-hidden': 'true' });
    this.prompt = el('div', { class: 'cr-widget cr-flash-prompt', role: 'status' });
    r.main.append(this.layer, this.prompt);
    this._onScroll = () => this._place();
    r.scroller.addEventListener('scroll', this._onScroll, { passive: true });
    this._update();
    r.emit('flashStart', {});
  }

  stop() {
    if (!this.active) return;
    const r = this.r;
    this.active = false;
    r.root.classList.remove('cr-flashing');
    if (this.layer) this.layer.remove();
    if (this.prompt) this.prompt.remove();
    r.scroller.removeEventListener('scroll', this._onScroll);
    this.matches = [];
    r.setFlashMarks(null);
    r.emit('flashEnd', {});
  }

  // Returns true when the key was used
  key(ev) {
    if (!this.active) return false;
    const k = ev.key;
    if (k === 'Escape') {
      this.stop();
      return true;
    }
    if (k === 'Backspace') {
      this.query = this.query.slice(0, -1);
      this._update();
      return true;
    }
    if (k === 'Enter') {
      if (this.matches[0]) this._jump(this.matches[0]);
      else this.stop();
      return true;
    }
    if (k.length !== 1 || ev.ctrlKey || ev.metaKey || ev.altKey) return k !== 'Shift';
    const hit = this.matches.find((m) => m.label === k);
    if (hit) {
      this._jump(hit);
      return true;
    }
    this.query += k;
    this._update();
    if (this.matches.length === 1 && this.query.length >= 2) this._jump(this.matches[0]);
    return true;
  }

  _visibleLines() {
    const r = this.r;
    const st = r.scroller.scrollTop;
    const [i0, i1] = r.layout.range(st + (r.stickyEl.hidden ? 0 : r.stickyEl.offsetHeight), st + r.scroller.clientHeight - 4);
    const out = [];
    for (let i = Math.max(0, i0); i <= i1 && i < r.layout.visible.length; i++) out.push(r.layout.visible[i]);
    return out;
  }

  _update() {
    const r = this.r;
    const q = this.query;
    const matches = [];
    if (q) {
      const exact = q !== q.toLowerCase();
      const needle = exact ? q : q.toLowerCase();
      for (const line of this._visibleLines()) {
        const text = r.doc.getLine(line);
        const hay = exact ? text : text.toLowerCase();
        let i = hay.indexOf(needle);
        while (i >= 0) {
          matches.push({ line, start: i, end: i + q.length, next: text[i + q.length] || '' });
          i = hay.indexOf(needle, i + 1);
        }
      }
      // Nearest to the cursor first
      const c = r.sel.head;
      matches.sort((a, b) => Math.abs(a.line - c.line) - Math.abs(b.line - c.line) || Math.abs(a.start - c.ch) - Math.abs(b.start - c.ch));
      // Labels may not be letters that would continue a match
      const taken = new Set(matches.map((m) => (exact ? m.next : m.next.toLowerCase())).filter(Boolean));
      const labels = [...LABELS].filter((ch) => !taken.has(exact ? ch : ch.toLowerCase()));
      matches.forEach((m, i) => {
        m.label = labels[i] || '';
      });
    }
    this.matches = matches.filter((m) => m.label);
    r.setFlashMarks(this.matches);
    clear(this.prompt);
    this.prompt.append(el('span', { class: 'cr-flash-bolt' }, '⚡'), el('span', { class: 'cr-flash-q' }, q || ' '), el('span', { class: 'cr-flash-hint' }, q ? r.t('flashCount', this.matches.length) : r.t('flashHint')));
    requestAnimationFrame(() => this._place());
  }

  // Put the labels over the text (after the drawn lines exist)
  _place() {
    if (!this.active) return;
    const r = this.r;
    clear(this.layer);
    const mr = r.main.getBoundingClientRect();
    for (const m of this.matches) {
      const rect = r.rangeRect(m.line, m.end, m.end + 1) || r.rangeRect(m.line, m.start, m.end);
      if (!rect) continue;
      const lab = el('span', { class: 'cr-flash-label' }, m.label);
      lab.style.left = `${(m.next ? rect.left : rect.right) - mr.left}px`;
      lab.style.top = `${rect.top - mr.top}px`;
      lab.style.height = `${r.lineHeight}px`;
      this.layer.appendChild(lab);
    }
  }

  _jump(m) {
    const r = this.r;
    this.stop();
    r._pushHistory();
    r.setSelection({ line: m.line, ch: m.start }, { line: m.line, ch: m.start }, { reason: 'flash' });
    r.emit('flashJump', { line: m.line, ch: m.start });
  }
}
