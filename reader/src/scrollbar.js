// The vertical scrollbar with an overview ruler: marks for find matches, occurrences of the
// word at the cursor, the cursor itself and decorations that ask for one
// ({ overview: { color, lane: 'left' | 'center' | 'right' | 'full' } }).
// Clicking the track jumps there; the slider drags.

import { el } from './dom.js';

export class ScrollBar {
  constructor(reader) {
    this.r = reader;
    this.canvas = el('canvas');
    this.slider = el('div', { class: 'cr-slider' });
    this.box = el('div', { class: 'cr-vbar', 'aria-hidden': 'true' }, this.canvas, this.slider);
    reader.main.appendChild(this.box);
    this.dirty = true;
    this.box.addEventListener('mousedown', (ev) => this._down(ev));
    this.box.addEventListener('wheel', (ev) => {
      reader.scroller.scrollTop += ev.deltaY;
      ev.preventDefault();
    }, { passive: false });
  }

  invalidate() {
    this.dirty = true;
    this.r._scheduleRender(false);
  }

  update() {
    const r = this.r;
    const sc = r.scroller;
    const track = this.box.clientHeight;
    const total = Math.max(1, sc.scrollHeight);
    const h = Math.max(18, (sc.clientHeight / total) * track);
    const top = (sc.scrollTop / Math.max(1, total - sc.clientHeight)) * (track - h);
    this.slider.style.height = `${h}px`;
    this.slider.style.top = `${Number.isFinite(top) ? top : 0}px`;
    this.slider.hidden = total <= sc.clientHeight + 1;
    if (this.dirty) this._draw();
  }

  _draw() {
    this.dirty = false;
    const r = this.r;
    const cv = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = this.box.clientWidth;
    const h = this.box.clientHeight;
    if (!w || !h) return;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!r.doc) return;
    const total = Math.max(1, r.layout.height + Math.max(0, r.scroller.clientHeight - r.lineHeight * 3));
    const y = (line) => (r.layout.lineTop(line) / total) * h;
    const cs = getComputedStyle(r.root);
    const lanes = { left: [0, w / 3], center: [w / 3, w / 3], right: [(2 * w) / 3, w / 3], full: [0, w] };
    const mark = (line, color, lane = 'full', minH = 2) => {
      const [x, lw] = lanes[lane] || lanes.full;
      g.fillStyle = color;
      g.fillRect(x, Math.floor(y(line)), lw, minH);
    };
    // Ranges (overview.under) first as bands, then the thin marks on top of them
    const decos = [...r.decoOwners.values()].flat().filter((d) => d.overview && d.overview.color);
    const span = (d) => Math.max(2, ((r.layout.lineTop(d.endLine) + r.lineHeight - r.layout.lineTop(d.line)) / total) * h);
    for (const d of decos) if (d.overview.under) mark(d.line, d.overview.color, d.overview.lane || 'full', span(d));
    for (const d of decos) if (!d.overview.under) mark(d.line, d.overview.color, d.overview.lane || 'left', span(d));
    // Pinned words, in their colors (left side, under the occurrences)
    const pinColor = [];
    for (const m of r.pinMatches || []) {
      if (!pinColor[m.color]) pinColor[m.color] = cs.getPropertyValue(`--cr-pin-${m.color}`).trim() || '#c8a';
      mark(m.line, pinColor[m.color], 'left', 2);
    }
    const occ = cs.getPropertyValue('--cr-gutter-fg').trim() || '#888';
    for (const m of r.occurrences) mark(m.line, occ, 'center', 2);
    const find = cs.getPropertyValue('--cr-find-current-border').trim() || '#f8b26a';
    for (const m of r.searchHits.matches) mark(m.line, find, 'right', 2);
    const caret = cs.getPropertyValue('--cr-caret').trim() || '#aaa';
    mark(r.sel.head.line, caret, 'full', 2);
    // Marked lines last, across the whole width and thicker, so no other mark hides them
    if (r.markedLines && r.markedLines.size) {
      const mc = cs.getPropertyValue('--cr-mark-line').trim() || '#e45fd8';
      for (const l of r.markedLines) mark(l, mc, 'full', 4);
    }
  }

  _down(ev) {
    ev.preventDefault();
    ev.stopPropagation();
    const r = this.r;
    const sc = r.scroller;
    const rect = this.box.getBoundingClientRect();
    const sl = this.slider.getBoundingClientRect();
    const track = rect.height;
    const total = sc.scrollHeight;
    const onSlider = ev.clientY >= sl.top && ev.clientY <= sl.bottom;
    if (!onSlider) {
      // Jump so the clicked point is in the middle
      const ratio = (ev.clientY - rect.top) / track;
      sc.scrollTop = ratio * total - sc.clientHeight / 2;
    }
    const startY = ev.clientY;
    const startTop = sc.scrollTop;
    const scale = total / track;
    this.slider.classList.add('cr-dragging');
    const move = (e) => {
      sc.scrollTop = startTop + (e.clientY - startY) * scale;
    };
    const up = () => {
      this.slider.classList.remove('cr-dragging');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    r.focus();
  }
}
