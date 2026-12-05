// Where each line sits: lines can be hidden by folds, and zones (blocks of a given height,
// such as an inline peek panel) can sit between lines. All heights are in pixels.

export class Layout {
  constructor() {
    this.lineHeight = 20;
    this.lineCount = 0;
    this.collapsed = []; // [{ start, end }] hides start+1 .. end-1
    this.zones = []; // [{ id, afterLine, height }]
    this.visible = new Int32Array(0); // visible index -> document line
    this.index = new Int32Array(0); // document line -> visible index, -1 when hidden
    this.tops = new Float64Array(1);
    this.zoneTops = new Map();
    this.height = 0;
  }

  update(patch) {
    Object.assign(this, patch);
    this.build();
  }

  build() {
    const n = this.lineCount;
    const hidden = new Uint8Array(n + 2);
    for (const f of this.collapsed) for (let l = f.start + 1; l < f.end && l <= n; l++) hidden[l] = 1;
    let count = 0;
    for (let l = 1; l <= n; l++) if (!hidden[l]) count++;
    const visible = new Int32Array(count);
    const index = new Int32Array(n + 2).fill(-1);
    let k = 0;
    for (let l = 1; l <= n; l++) {
      if (hidden[l]) continue;
      visible[k] = l;
      index[l] = k++;
    }
    // A zone after a hidden line goes after the visible line above it
    const zonesAt = new Map();
    for (const z of this.zones) {
      let a = Math.max(0, Math.min(n, z.afterLine | 0));
      while (a > 0 && index[a] < 0) a--;
      if (!zonesAt.has(a)) zonesAt.set(a, []);
      zonesAt.get(a).push(z);
    }
    const tops = new Float64Array(count + 1);
    const zoneTops = new Map();
    let y = 0;
    for (const z of zonesAt.get(0) || []) {
      zoneTops.set(z.id, y);
      y += z.height;
    }
    for (let i = 0; i < count; i++) {
      tops[i] = y;
      y += this.lineHeight;
      for (const z of zonesAt.get(visible[i]) || []) {
        zoneTops.set(z.id, y);
        y += z.height;
      }
    }
    tops[count] = y;
    this.visible = visible;
    this.index = index;
    this.tops = tops;
    this.zoneTops = zoneTops;
    this.height = y;
  }

  isHidden(line) {
    return line >= 1 && line <= this.lineCount && this.index[line] < 0;
  }

  // The visible line that stands for a line (a hidden line maps to its fold start)
  shownLine(line) {
    let l = Math.max(1, Math.min(this.lineCount, line));
    while (l > 1 && this.index[l] < 0) l--;
    return l;
  }

  lineTop(line) {
    if (!this.lineCount) return 0;
    const i = this.index[this.shownLine(line)];
    return i >= 0 ? this.tops[i] : 0;
  }

  // Visible index of the line at y (the line above when y falls in a zone)
  indexAtY(y) {
    const n = this.visible.length;
    if (!n) return -1;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.tops[mid] <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  lineAtY(y) {
    const i = this.indexAtY(y);
    return i < 0 ? 1 : this.visible[i];
  }

  // Is y inside a line (not a zone)?
  hitAtY(y) {
    const i = this.indexAtY(y);
    if (i < 0) return { line: 1, inLine: false };
    const top = this.tops[i];
    return { line: this.visible[i], inLine: y >= top && y < top + this.lineHeight, index: i };
  }

  // Visible indices [from, to] covering a pixel range
  range(top, bottom) {
    if (!this.visible.length) return [0, -1];
    return [this.indexAtY(top), this.indexAtY(bottom)];
  }

  nextVisible(line, dir) {
    let l = line + dir;
    while (l >= 1 && l <= this.lineCount && this.index[l] < 0) l += dir;
    return Math.max(1, Math.min(this.lineCount, l));
  }
}
