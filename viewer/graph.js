// 呼び出しの図を SVG に描く。
//
// 確かさの見せ方（色だけに頼らない。線の形と文字でも分かる）:
//   high    実線・太め
//   medium  破線 + 「中」
//   low     点線 + 「低」
//   未評価  一点鎖線（入力に確かさが無い。確かとも推測とも言えない）
//   関数ポインタ・表・コールバック  ◇ の印とメンバー名
//   #if でたぶん切れている  薄く + 「#if 切」
// 切った所は ✂、先を見ていない所は「未調査」の短い線をノードの横に出す。
// 書き出す SVG にもこれらを必ず残し、凡例を付ける。

import { sv, h, clearEl, textWidth, wheelZoomFactor } from './dom.js';
import { layoutGraph } from './layout.js';
import { locText, clip } from '../core/util.js';

// viewer.css の --font / --font-ui と同じ（幅を測るのに使う）
const MONO = '"Cascadia Mono", "JetBrains Mono", Consolas, "BIZ UDGothic", "Noto Sans JP", monospace';
const UI_FONT = '"Segoe UI Variable Text", "Segoe UI", "Noto Sans JP", "BIZ UDPGothic", "Hiragino Sans", "Yu Gothic UI", Meiryo, system-ui, sans-serif';
const NAME_FONT = `700 14px ${MONO}`;
const FILE_FONT = `11.5px ${MONO}`;
// これより小さい倍率では関数の名前が 10px を切って読めない。全体に合わせるときもこれより縮めない
export const READABLE_K = 0.72;
const PILL_FONT = `600 10px ${UI_FONT}`;
const XMOD_FONT = `700 12px ${UI_FONT}`;
const POINTER_KINDS = new Set(['pointer', 'table', 'callback']);

export function confClass(e) {
  return e.rated ? `c-${e.confidence}` : 'c-unrated';
}

export function nodeBadges(n) {
  const b = [];
  if (n.roles.includes('subject')) b.push({ t: '対象', c: 'b-subject' });
  else if (n.roles.includes('from')) b.push({ t: '起点', c: 'b-subject' });
  else if (n.roles.includes('to')) b.push({ t: '終点', c: 'b-subject' });
  if (n.ambiguous) b.push({ t: `定義不明×${n.candidates.length}`, c: 'b-ambiguous' });
  if (n.flags.stale) b.push({ t: '古い索引', c: 'b-stale' });
  if (n.flags.notVisible) b.push({ t: '定義が見えない', c: 'b-ambiguous' });
  if (n.flags.moved) b.push({ t: '位置補正', c: 'b-stale' });
  if (n.kind === 'table') b.push({ t: '関数の表', c: 'b-pointer' });
  if (n.kind === 'macro') b.push({ t: 'マクロ', c: 'b-entry' });
  if (n.flags.entryGuess) b.push({ t: '入口?', c: 'b-entry' });
  if (n.defsCount > 1 && !n.ambiguous) b.push({ t: `同名あり×${n.defsCount}`, c: 'b-ambiguous' });
  if (n.bodyRead === 'full') b.push({ t: '本文あり', c: 'b-read' });
  else if (n.bodyRead === 'partial') b.push({ t: '本文一部', c: 'b-partial' });
  else if (n.bodyRead === 'read') b.push({ t: '読んだ', c: 'b-read' });
  return b;
}

function nodeFileText(n) {
  if (n.ambiguous) return `どの定義か不明（候補 ${n.candidates.length}）`;
  if (!n.file) return n.kind === 'func' ? 'ファイル不明' : '';
  return clip(locText(n.file, n.line), 46);
}

function measureNode(n) {
  const name = clip(n.name, 40);
  const file = nodeFileText(n);
  const badges = nodeBadges(n);
  const pw = badges.map((b) => textWidth(b.t, PILL_FONT) + 10);
  let w = Math.max(textWidth(name, NAME_FONT), file ? textWidth(file, FILE_FONT) : 0);
  // バッジは折り返して並べる
  const maxW = Math.max(150, Math.min(300, w));
  const rows = [];
  let row = [];
  let rw = 0;
  badges.forEach((b, i) => {
    if (row.length && rw + pw[i] > maxW) {
      rows.push(row);
      row = [];
      rw = 0;
    }
    row.push({ ...b, w: pw[i] });
    rw += pw[i] + 4;
  });
  if (row.length) rows.push(row);
  for (const r of rows) w = Math.max(w, r.reduce((s, b) => s + b.w + 4, -4));
  w = Math.ceil(w * 1.06 + 22);
  const hgt = 14 + 17 + (file ? 15 : 0) + rows.length * 16 + (rows.length ? 4 : 0);
  return { name, file, rows, w: Math.max(w, 90), h: hgt };
}

function pathD(points, vertical) {
  if (!points.length) return '';
  let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    if (vertical) {
      const dy = (y1 - y0) / 2;
      d += ` C${x0.toFixed(1)},${(y0 + dy).toFixed(1)} ${x1.toFixed(1)},${(y1 - dy).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
    } else {
      const dx = Math.max(Math.abs(x1 - x0) / 2, 20) * Math.sign(x1 - x0 || 1);
      d += ` C${(x0 + dx).toFixed(1)},${y0.toFixed(1)} ${(x1 - dx).toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
    }
  }
  return d;
}

function midPoint(points) {
  let total = 0;
  const seg = [];
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    seg.push(l);
    total += l;
  }
  let half = total / 2;
  for (let i = 0; i < seg.length; i++) {
    if (half <= seg[i] || i === seg.length - 1) {
      const t = seg[i] ? half / seg[i] : 0;
      return [points[i][0] + (points[i + 1][0] - points[i][0]) * t, points[i][1] + (points[i + 1][1] - points[i][1]) * t];
    }
    half -= seg[i];
  }
  return points[0];
}

export function edgeMarks(e) {
  const marks = [];
  if (e.rated && e.confidence === 'low') marks.push({ t: '低', cls: 'c-low' });
  if (e.rated && e.confidence === 'medium') marks.push({ t: '中', cls: 'c-medium' });
  if (e.condOff) marks.push({ t: '#if 無効?', cls: 'c-low' });
  if (e.disagree) marks.push({ t: '確かさ不一致', cls: 'c-medium' });
  return marks;
}

// フォルダの帯の名前（関数のファイルのフォルダ）。帯が多すぎると読めないので、多ければ上の段のフォルダにまとめる
// 場所の分からない関数ポインタのメンバーは、そこへ関数を入れている所（線の根拠の行）のフォルダに置く。
// 定義の見つからない関数（memmove など）は根拠の行が呼ぶ側のファイルなので、「場所が分からない」のまま
export function laneKeys(nodes, max = 12, edges = []) {
  const fileOf = new Map();
  for (const n of nodes) {
    if (n.file || n.kind !== 'member') continue;
    const count = new Map();
    for (const e of edges) {
      if (e.from !== n.id && e.to !== n.id) continue;
      for (const ev of e.evidence || []) if (ev.file) count.set(ev.file, (count.get(ev.file) || 0) + 1);
    }
    const best = [...count].sort((a, b) => b[1] - a[1])[0];
    if (best) fileOf.set(n.id, best[0]);
  }
  const dirOf = (n, depth) => {
    const file = n.file || fileOf.get(n.id) || '';
    const parts = file.split('/').slice(0, -1);
    if (!file) return '';
    return (depth ? parts.slice(0, depth) : parts).join('/') || '.';
  };
  for (const depth of [0, 3, 2, 1]) {
    const m = new Map(nodes.map((n) => [n.id, dirOf(n, depth)]));
    if (new Set(m.values()).size <= max || depth === 1) return m;
  }
  return new Map();
}

export class GraphView {
  constructor(wrap, handlers) {
    this.wrap = wrap;
    this.handlers = handlers;
    this.k = 1;
    this.tx = 0;
    this.ty = 0;
    this.layout = null;
    this.svg = sv('svg', { class: 'graph', role: 'img', 'aria-label': '呼び出しの図' });
    this.defs = sv('defs');
    this.viewport = sv('g', { class: 'viewport' });
    this.svg.append(this.defs, this.viewport);
    this.makeMarkers();
    wrap.appendChild(this.svg);
    // フォルダの帯の見出し。図の左端（縦向きなら上端）に止めて、帯に合わせて動かす（文字の大きさは変えない）
    this.laneHeads = h('div', { class: 'lane-heads', hidden: true, 'aria-hidden': 'true' });
    wrap.appendChild(this.laneHeads);
    this.bindPanZoom();
    // 欄の大きさが変わっても、見ていた所を真ん中に残す（窓を狭めたら図が端に寄って消える、を防ぐ）
    if (typeof ResizeObserver !== 'undefined') {
      this.size = null;
      this.resizeObs = new ResizeObserver(() => {
        const r = this.svg.getBoundingClientRect();
        if (!r.width || !r.height) return;
        if (this.size && this.fitted && this.fitScale(r) >= READABLE_K) this.fit();
        else if (this.size) {
          // 横は左端をそのままにする（左から右の図で起点が欄の外へ出ないように）
          this.ty += (r.height - this.size.h) / 2;
          // 欄が広がって図の外の空白が見えるようになったら、隠れていた側を出す（起動のとき、覚えていた並びに
          // 広がった欄で、図の片側が外に切れたまま反対側に空白が残っていた）
          this.clampView(r);
          this.applyTransform();
        }
        this.size = { w: r.width, h: r.height };
      });
      this.resizeObs.observe(this.svg);
    }
  }

  makeMarkers() {
    for (const c of ['high', 'medium', 'low', 'unrated', 'up', 'down']) {
      const color = c === 'up' ? 'var(--up)' : c === 'down' ? 'var(--down)' : `var(--${c})`;
      this.defs.appendChild(
        sv('marker', { id: `av-arrow-${c}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 10, markerHeight: 10, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' },
          sv('path', { d: 'M0,0 L10,5 L0,10 z', style: { fill: color } }))
      );
    }
  }

  bindPanZoom() {
    let drag = null;
    this.svg.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('.node, .edge, .stub')) return;
      drag = { x: ev.clientX, y: ev.clientY, tx: this.tx, ty: this.ty, moved: false };
      this.svg.classList.add('panning');
      this.svg.setPointerCapture(ev.pointerId);
    });
    this.svg.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const dx = ev.clientX - drag.x;
      const dy = ev.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      this.tx = drag.tx + dx;
      this.ty = drag.ty + dy;
      if (drag.moved) this.fitted = false;
      this.applyTransform();
    });
    const end = (ev) => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      this.svg.classList.remove('panning');
      if (!moved && ev.type === 'pointerup') this.handlers.onBackground();
    };
    this.svg.addEventListener('pointerup', end);
    this.svg.addEventListener('pointercancel', end);
    this.svg.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const r = this.svg.getBoundingClientRect();
        const f = wheelZoomFactor(ev);
        this.zoomAt(ev.clientX - r.left, ev.clientY - r.top, f);
      },
      { passive: false }
    );
  }

  zoomAt(cx, cy, f) {
    const k = Math.min(4, Math.max(0.05, this.k * f));
    const real = k / this.k;
    this.tx = cx - (cx - this.tx) * real;
    this.ty = cy - (cy - this.ty) * real;
    this.k = k;
    this.fitted = false;
    this.applyTransform();
  }

  zoom(f) {
    const r = this.svg.getBoundingClientRect();
    this.zoomAt(r.width / 2, r.height / 2, f);
  }

  applyTransform() {
    this.viewport.setAttribute('transform', `translate(${this.tx.toFixed(1)},${this.ty.toFixed(1)}) scale(${this.k.toFixed(4)})`);
    // 製図用紙の点を図と一緒に動かす
    if (this.wrap) {
      const s = 24 * this.k;
      this.wrap.style.backgroundSize = `${s.toFixed(2)}px ${s.toFixed(2)}px`;
      this.wrap.style.backgroundPosition = `${this.tx.toFixed(1)}px ${this.ty.toFixed(1)}px`;
    }
    this.placeLaneHeads();
  }

  // 帯の見出しを、いまの倍率と位置で帯に合わせる
  placeLaneHeads() {
    const info = this.laneInfo;
    const box = this.laneHeads;
    if (!box) return;
    box.hidden = !info;
    if (!info) return;
    box.classList.toggle('vertical', info.vertical);
    const view = info.vertical ? this.wrap.clientWidth : this.wrap.clientHeight;
    for (const { el, lane } of info.heads) {
      // 帯の見えている部分に合わせる（帯の頭が画面の外でも、見出しは見えている所の頭に残す）
      const a = (info.vertical ? this.tx : this.ty) + lane.start * this.k;
      const b = a + lane.size * this.k;
      const start = Math.max(a, 0);
      const size = Math.max(0, Math.min(b, view) - start);
      el.hidden = size <= 0;
      if (info.vertical) Object.assign(el.style, { left: `${start.toFixed(1)}px`, width: `${size.toFixed(1)}px`, top: '', height: '' });
      else Object.assign(el.style, { top: `${start.toFixed(1)}px`, height: `${size.toFixed(1)}px`, left: '', width: '' });
      // 帯が細すぎるときは、名前を詰めて線だけにする
      el.classList.toggle('thin', size < 20);
    }
  }

  // fit() にしたときの倍率
  fitScale(r) {
    if (!this.layout) return 1;
    return Math.min(1.25, Math.max(0.05, Math.min(r.width / (this.layout.width + 120), r.height / (this.layout.height + 80))));
  }

  fit() {
    if (!this.layout) return;
    const r = this.svg.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const W = this.layout.width + 120;
    const H = this.layout.height + 80;
    if (!r.width || !r.height) return;
    this.k = Math.min(1.25, Math.max(0.05, Math.min(r.width / W, r.height / H)));
    this.tx = (r.width - this.layout.width * this.k) / 2;
    this.ty = (r.height - this.layout.height * this.k) / 2;
    // 全体を見ている間は、欄の大きさが変わっても全体に合わせ直す
    this.fitted = true;
    this.applyTransform();
  }

  // 見えていないときだけ真ん中へ動かす（押したノードの下で図が動くと、どこを見ていたか分からなくなる）
  reveal(nodeId) {
    const p = this.layout && this.layout.nodes.get(nodeId);
    if (!p) return;
    const r = this.svg.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x0 = p.x * this.k + this.tx;
    const y0 = p.y * this.k + this.ty;
    const x1 = (p.x + p.w) * this.k + this.tx;
    const y1 = (p.y + p.h) * this.k + this.ty;
    const m = 16;
    if (this.k >= READABLE_K && x0 >= m && y0 >= m && x1 <= r.width - m && y1 <= r.height - m) return;
    this.center(nodeId);
  }

  // fx: 横のどこに置くか（0.5 で真ん中。左から右の図で起点を左寄せにするときは小さく）
  center(nodeId, fx = 0.5) {
    const p = this.layout && this.layout.nodes.get(nodeId);
    if (!p) return;
    const r = this.svg.getBoundingClientRect();
    // 図を隠している間（大きさ 0）は動かさない。0 の大きさで真ん中を計ると、戻したときに図が外へずれる
    if (!r.width || !r.height) return;
    if (this.k < READABLE_K) this.k = 0.8;
    this.fitted = false;
    this.tx = fx === 0.5 ? r.width / 2 - (p.x + p.w / 2) * this.k : Math.max(24, r.width * fx) - p.x * this.k;
    this.ty = r.height / 2 - (p.y + p.h / 2) * this.k;
    const want = this.tx;
    // 左に寄せて見せるとき（入口から）は、図の左の端を見出しのすぐ右に合わせる（入口より左の関数を外に出さない）。
    // それで入口が欄の右の外に出るほど図が左に広ければ、入口を左寄せにする
    if (fx !== 0.5) {
      this.tx = Infinity;
      this.clampView(r);
      if ((p.x + p.w) * this.k + this.tx > r.width - 24) this.tx = want;
    }
    this.clampView(r);
    this.applyTransform();
    if (this.handlers.onCenter) this.handlers.onCenter(nodeId);
  }

  // 図の外の空白を、要るより多く見せない: 図が欄より大きければ、図の端を欄の端より内側に入れない
  // （端の関数を真ん中に置いても、その外の何も無い所で欄の半分を使わない）。図が欄より小さければ真ん中に置く
  clampView(r) {
    if (!this.layout) return;
    const m = 24;
    // 帯の見出しがあれば、その幅（縦向きなら高さ）の分、図の頭を見出しの下に隠さない
    let headX = 0;
    let headY = 0;
    if (this.laneInfo) {
      // 見出しは図を動かすときに出すので、最初はまだ隠れている（幅が 0）。測る前に出しておく
      this.laneHeads.hidden = false;
      for (const { el } of this.laneInfo.heads) {
        if (this.laneInfo.vertical) headY = Math.max(headY, el.offsetHeight);
        else headX = Math.max(headX, el.offsetWidth);
      }
    }
    const fit = (t, size, view, head) => {
      const s = size * this.k;
      const lo = m + head;
      if (s + lo + m <= view) return lo + (view - lo - m - s) / 2;
      return Math.min(lo, Math.max(view - m - s, t));
    };
    this.tx = fit(this.tx, this.layout.width, r.width, headX);
    this.ty = fit(this.ty, this.layout.height, r.height, headY);
  }

  // model の nodes / edges のうち、見せるものだけを描く
  draw(model, nodes, edges, opts) {
    this.model = model;
    this.opts = opts;
    const vertical = opts.dir === 'TB';
    clearEl(this.viewport);
    const meas = new Map(nodes.map((n) => [n.id, measureNode(n)]));
    // フォルダの帯（モジュールの区切り）。2 つ以上のフォルダにまたがるときだけ
    const lanes = opts.lanes ? laneKeys(nodes, 12, edges) : null;
    const lay = layoutGraph(
      nodes.map((n) => ({ id: n.id, w: meas.get(n.id).w, h: meas.get(n.id).h })),
      edges.map((e) => ({ id: e.id, from: e.from, to: e.to })),
      { dir: opts.dir, rankSep: 110, nodeSep: 22, lanes }
    );
    this.layout = lay;
    this.drawnEdges = edges;
    this.vertical = vertical;
    this.navTrail = [];
    const gLanes = sv('g', { class: 'lanes' });
    const gEdges = sv('g', { class: 'edges' });
    const gStubs = sv('g', { class: 'stubs' });
    const gNodes = sv('g', { class: 'nodes' });
    this.viewport.append(gLanes, gEdges, gStubs, gNodes);
    const laneOn = lay.lanes && lay.lanes.length > 1;
    clearEl(this.laneHeads);
    this.laneInfo = laneOn ? { vertical, heads: [] } : null;
    const laneColor = new Map();
    if (laneOn) {
      const pad = 60;
      lay.lanes.forEach((l, i) => {
        const label = l.key === '' ? '場所が分からない関数' : l.key === '.' ? '（ルート）' : `${l.key}/`;
        // 帯ごとの色（見出しの線と、帯の端の線を同じ色にして、どの帯の見出しか分かるように）
        const color = l.key === '' ? 'var(--dim)' : `hsl(${(i * 67 + 200) % 360} 55% 60%)`;
        const head = h('div', { class: `lane-head${l.key === '' ? ' unknown' : ''}`, title: `フォルダ ${label}` },
          h('span', { class: 'lane-icon' }), h('span', { class: 'lane-name' }, label));
        // CSS の変数は style にまとめて入れても効かないので、setProperty で入れる
        head.style.setProperty('--lane-c', color);
        laneColor.set(l.key, color);
        this.laneHeads.appendChild(head);
        this.laneInfo.heads.push({ el: head, lane: l });
        const rect = vertical
          ? { x: l.start, y: -pad, width: l.size, height: lay.height + pad * 2 }
          : { x: -pad, y: l.start, width: lay.width + pad * 2, height: l.size };
        const g = sv('g', { class: `lane${i % 2 ? ' alt' : ''}`, 'data-lane': l.key }, sv('rect', { ...rect, rx: 6 }), sv('title', null, `フォルダ ${label}（このフォルダの関数をこの帯に並べた）`));
        gLanes.appendChild(g);
      });
    }
    this.nodeEls = new Map();
    this.edgeEls = new Map();

    for (const e of edges) {
      const p = lay.edges.get(e.id);
      if (!p) continue;
      const cc = confClass(e);
      const cls = ['edge', cc, `k-${e.kind}`, e.condOff ? 'off' : ''];
      const d = pathD(p.points, vertical);
      const g = sv('g', { class: cls.join(' '), 'data-id': e.id });
      const line = sv('path', { class: 'line', d, 'marker-end': `url(#av-arrow-${cc.slice(2)})` });
      if (e.width) line.style.strokeWidth = e.width.toFixed(1);
      const hit = sv('path', { class: 'hit', d });
      const title = sv('title', null, edgeTitle(model, e));
      g.append(title, line, hit);
      const [mx, my] = midPoint(p.points);
      let ox = 0;
      if (POINTER_KINDS.has(e.kind)) {
        g.appendChild(sv('path', { class: 'ptr', d: `M${mx - 6},${my} L${mx},${my - 6} L${mx + 6},${my} L${mx},${my + 6} z` }));
        const lbl = e.labels.length ? clip(e.labels[0], 22) : e.kind === 'table' ? '表' : e.kind === 'callback' ? '引数' : 'ポインタ';
        g.appendChild(sv('text', { class: 'elabel', x: mx + 9, y: my - 7 }, lbl + (e.alternatives > 1 ? ` (候補${e.alternatives})` : '')));
        ox = 10;
      } else if (opts.labels && e.labels.length) {
        g.appendChild(sv('text', { class: 'elabel', x: mx + 4, y: my - 6 }, clip(e.labels[0], 24)));
      }
      const marks = edgeMarks(e);
      let mxx = mx - (marks.reduce((s, m) => s + textWidth(m.t, PILL_FONT) + 10, 0) / 2) + ox;
      for (const m of marks) {
        const w = textWidth(m.t, PILL_FONT) + 8;
        g.appendChild(
          sv('g', { class: `mark ${m.cls}`, style: { color: `var(--${m.cls.slice(2)})` } },
            sv('rect', { x: mxx, y: my + 4, width: w, height: 13, rx: 3 }),
            sv('text', { x: mxx + 4, y: my + 14 }, m.t))
        );
        mxx += w + 3;
      }
      // フォルダをまたぐ呼び出し（別のモジュールへ移る所）: 行き先の手前に、移った先のフォルダを出す
      // どちらかの場所が分からない線（構造体のメンバーへの登録など）は、移ったとは言えないので付けない
      if (laneOn && lanes.get(e.from) && lanes.get(e.to) && lanes.get(e.from) !== lanes.get(e.to) && p.points.length > 1) {
        g.classList.add('xmod');
        const to = lanes.get(e.to);
        const t = `→ ${to === '.' ? '（ルート）' : to.split('/').slice(-2).join('/')}`;
        const [ex, ey] = p.points[p.points.length - 1];
        const tw = textWidth(t, XMOD_FONT) + 14;
        const [tx, ty] = vertical ? [ex + 8, ey - 30] : [ex - tw - 10, ey - 24];
        // 札は行き先の帯と同じ色（左の見出しと同じ色で、どの帯へ移ったか分かる）
        const tag = sv('g', { class: 'xmod-tag' },
          sv('rect', { x: tx, y: ty, width: tw, height: 18, rx: 9 }),
          sv('text', { x: tx + 7, y: ty + 13 }, t));
        if (laneColor.has(to)) tag.style.setProperty('--lane-c', laneColor.get(to));
        g.appendChild(tag);
        title.textContent += `
フォルダをまたぐ: ${lanes.get(e.from)} → ${to}`;
      }
      if (opts.labels && e.evidence.some((ev) => ev.when && ev.when.length)) {
        const when = e.evidence.find((ev) => ev.when && ev.when.length).when;
        g.appendChild(sv('text', { class: 'elabel', x: mx + 4, y: my + (marks.length ? 30 : 14) }, clip('条件: ' + when.join('; '), 34)));
      }
      g.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.handlers.onEdge(e.id);
      });
      gEdges.appendChild(g);
      this.edgeEls.set(e.id, g);
    }

    for (const n of nodes) {
      const p = lay.nodes.get(n.id);
      const m = meas.get(n.id);
      const cls = ['node', `kind-${n.kind}`];
      if (n.roles.includes('subject') || n.roles.includes('from') || n.roles.includes('to')) cls.push('subject');
      if (n.ambiguous) cls.push('ambiguous');
      if (n.flags.trivial) cls.push('trivial');
      const g = sv('g', { class: cls.join(' '), transform: `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`, tabindex: 0, 'data-id': n.id, role: 'button', 'aria-label': `${n.name} ${n.file}` });
      g.appendChild(sv('title', null, nodeTitle(n)));
      g.appendChild(sv('rect', { class: 'box', width: m.w, height: m.h, rx: 7 }));
      g.appendChild(sv('text', { class: 'name', x: 10, y: 22 }, m.name));
      let y = 22;
      if (m.file) {
        y += 15;
        g.appendChild(sv('text', { class: 'file', x: 10, y }, m.file));
      }
      y += 6;
      for (const row of m.rows) {
        let x = 10;
        for (const b of row) {
          g.appendChild(
            sv('g', { class: `pill ${b.c}`, style: { color: `var(--${pillColor(b.c)})` } },
              sv('rect', { x, y, width: b.w, height: 13, rx: 3 }),
              sv('text', { x: x + 5, y: y + 10 }, b.t))
          );
          x += b.w + 4;
        }
        y += 16;
      }
      g.addEventListener('click', (ev) => {
        ev.stopPropagation();
        // Shift+クリック: 選んでいる関数からこの関数までの道を出す
        if (ev.shiftKey && this.handlers.onNodePath) this.handlers.onNodePath(n.id);
        else this.handlers.onNode(n.id);
      });
      g.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        this.handlers.onNodeDbl(n.id);
      });
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          this.handlers.onNode(n.id);
        } else if (ev.key.startsWith('Arrow') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          ev.preventDefault();
          ev.stopPropagation();
          this.navigate(n.id, ev.key);
        }
      });
      gNodes.appendChild(g);
      this.nodeEls.set(n.id, g);

      // 切った所・先を見ていない所の印
      const cuts = [...model.cuts, ...(opts.extraCuts || [])].filter((c) => c.node === n.id && opts.visibleDocs.has(c.doc));
      const groups = new Map();
      for (const c of cuts) {
        const key = `${c.type}|${c.dir || 'none'}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c);
      }
      for (const [key, list] of groups) {
        const [type, dir] = key.split('|');
        if (type === 'frontier' && !opts.showFrontier) continue;
        if (type === 'cut' && !opts.showCuts) continue;
        gStubs.appendChild(this.stub(p, type, dir, list, vertical));
      }
      const hid = opts.hiddenAround && opts.hiddenAround.get(n.id);
      if (hid) {
        for (const dir of ['up', 'down']) {
          if (!hid[dir]) continue;
          const g = this.hiddenStub(p, dir, hid[dir], vertical);
          g.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.handlers.onHidden && this.handlers.onHidden(n.id);
          });
          gStubs.appendChild(g);
        }
      }
    }
  }

  stub(p, type, dir, list, vertical) {
    const label = type === 'cut' ? `✂ 打ち切り${list.length > 1 ? ' ×' + list.length : ''}` : `未調査${list.length > 1 ? ' ×' + list.length : ''}`;
    const tw = textWidth(label, PILL_FONT);
    let d;
    let tx;
    let ty;
    const L = 26;
    const offset = type === 'cut' ? 10 : -10;
    if (dir === 'none') {
      const x = p.x + p.w - 14;
      d = `M${x},${p.y} L${x},${p.y - 16}`;
      tx = x - tw / 2;
      ty = p.y - 20;
    } else if (!vertical) {
      const left = dir === 'up';
      const y = p.y + p.h / 2 + offset;
      const x0 = left ? p.x : p.x + p.w;
      const x1 = left ? x0 - L : x0 + L;
      d = `M${x0},${y} L${x1},${y}`;
      tx = left ? x1 - tw - 3 : x1 + 3;
      ty = y + 3.5;
    } else {
      const top = dir === 'up';
      const x = p.x + p.w / 2 + offset * 3;
      const y0 = top ? p.y : p.y + p.h;
      const y1 = top ? y0 - 18 : y0 + 18;
      d = `M${x},${y0} L${x},${y1}`;
      tx = x - tw / 2;
      ty = top ? y1 - 4 : y1 + 11;
    }
    const g = sv('g', { class: `stub ${type}` },
      sv('title', null, [type === 'cut' ? 'ツールが上限で一覧を途中で止めた所（この先は全部ではない）。押すと一覧' : 'その先をまだツールで調べていない所。押すと一覧', ...list.map((c) => '・' + c.reason)].join('\n')),
      sv('path', { d }),
      // 矢印の上に重なっても読めるように、文字の後ろに地の色の板を敷く
      sv('rect', { class: 'stub-bg', x: tx - 2, y: ty - 9, width: tw + 4, height: 12, rx: 2 }),
      sv('text', { x: tx, y: ty }, label));
    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.handlers.onCuts(list.map((c) => c.id));
    });
    return g;
  }

  // 要点だけのときに隠した隣の数
  hiddenStub(p, dir, count, vertical) {
    const label = `+${count} 非表示`;
    const tw = textWidth(label, PILL_FONT) + 10;
    let x;
    let y;
    if (!vertical) {
      // ノードの下の角に付ける（横に出る ✂・未調査の線と重ならないように）
      x = dir === 'up' ? p.x : p.x + p.w - tw;
      y = p.y + p.h + 3;
    } else {
      x = p.x + p.w - tw;
      y = dir === 'up' ? p.y - 17 : p.y + p.h + 3;
    }
    return sv('g', { class: 'stub hidden-n', style: { color: 'var(--muted)' } },
      sv('title', null, `「要点だけ表示」で非表示にした、${dir === 'up' ? '呼ぶ側' : '呼ばれる側'}の関数 ${count} 個。押すと出す`),
      sv('rect', { x, y, width: tw, height: 14, rx: 7, style: { fill: 'var(--panel)', stroke: 'var(--line)' } }),
      sv('text', { x: x + 5, y: y + 10.5, style: { fill: 'var(--muted)' } }, label));
  }

  // キーで図をたどる。図の流れの向き（左から右なら →）で呼ばれる側へ、逆で呼ぶ側へ。描いた矢印だけを辿る。
  // 行き先が何本もあれば、画面の上で今の関数にいちばん近いものへ（来た道を戻るときは来た関数へ）。
  // 横の向き（左から右なら ↑↓）は、画面の上でその向きにいちばん近い関数へ
  navigate(id, key) {
    if (!this.layout) return;
    const fwd = this.vertical ? 'ArrowDown' : 'ArrowRight';
    const back = this.vertical ? 'ArrowUp' : 'ArrowLeft';
    const center = (nid) => {
      const p = this.layout.nodes.get(nid);
      return p ? { x: p.x + p.w / 2, y: p.y + p.h / 2 } : null;
    };
    const here = center(id);
    if (!here) return;
    let to = null;
    if (key === fwd || key === back) {
      const forward = key === fwd;
      const cands = [...new Set(this.drawnEdges.filter((e) => (forward ? e.from === id : e.to === id)).map((e) => (forward ? e.to : e.from)))].filter((x) => x !== id && this.nodeEls.has(x));
      if (!cands.length) {
        if (this.handlers.onNavEnd) this.handlers.onNavEnd(id, forward ? 'down' : 'up');
        return;
      }
      // たどってきた道（どちらの向きでも）を戻るときは、来た関数へ
      if (this.navTrail[this.navTrail.length - 1] !== id) this.navTrail = [id];
      const prev = this.navTrail[this.navTrail.length - 2];
      if (prev && cands.includes(prev)) {
        to = prev;
        this.navTrail.pop();
      } else {
        const cross = (nid) => {
          const c = center(nid);
          return this.vertical ? Math.abs(c.x - here.x) : Math.abs(c.y - here.y);
        };
        to = cands.sort((a, b) => cross(a) - cross(b))[0];
        this.navTrail.push(to);
      }
    } else {
      // 横の向き: その向きにある関数のうち、向きに沿った距離と、ずれの 2 倍の和が小さいもの
      const [dx, dy] = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
      let best = Infinity;
      for (const nid of this.nodeEls.keys()) {
        if (nid === id) continue;
        const c = center(nid);
        const along = (c.x - here.x) * dx + (c.y - here.y) * dy;
        if (along <= 1) continue;
        const off = Math.abs((c.x - here.x) * dy) + Math.abs((c.y - here.y) * dx);
        const score = along + off * 2;
        if (score < best) {
          best = score;
          to = nid;
        }
      }
      this.navTrail = to ? [to] : this.navTrail;
    }
    if (!to) return;
    const el = this.nodeEls.get(to);
    this.handlers.onNode(to);
    if (el) el.focus({ preventScroll: true });
  }

  // 選んだ物と強調の印を付け直す（描き直さない）
  mark(state) {
    const { selectedNode, selectedEdge, focus, reach, routeEdges } = state;
    const active = focus || reach;
    for (const [id, g] of this.nodeEls) {
      g.classList.toggle('selected', id === selectedNode);
      g.classList.toggle('dimmed', !!active && !active.nodes.has(id));
      g.classList.toggle('reach-up', !!reach && reach.dir === 'up' && reach.nodes.has(id) && id !== reach.start);
      g.classList.toggle('reach-down', !!reach && reach.dir === 'down' && reach.nodes.has(id) && id !== reach.start);
    }
    for (const [id, g] of this.edgeEls) {
      g.classList.toggle('selected', id === selectedEdge);
      g.classList.toggle('dimmed', !!active && !active.edges.has(id));
      g.classList.toggle('reach-up', !!reach && reach.dir === 'up' && reach.edges.has(id));
      g.classList.toggle('reach-down', !!reach && reach.dir === 'down' && reach.edges.has(id));
      g.classList.toggle('route-hl', !!routeEdges && routeEdges.has(id));
      const line = g.querySelector('path.line');
      if (line) {
        const cc = [...g.classList].find((c) => c.startsWith('c-')).slice(2);
        const m = reach && reach.edges.has(id) ? reach.dir : cc;
        line.setAttribute('marker-end', `url(#av-arrow-${m})`);
      }
    }
    for (const el of this.viewport.querySelectorAll('.stub')) el.classList.toggle('dimmed', !!active);
  }

  // 書き出す SVG。色を値にして、凡例と確かさの帯を付ける（消さない）。
  exportSVG(header) {
    if (!this.layout) return '';
    const cs = getComputedStyle(document.documentElement);
    const css = [];
    for (const sheet of document.styleSheets) {
      let rules;
      try {
        rules = sheet.cssRules;
      } catch (e) {
        continue;
      }
      for (const r of rules) if (r.selectorText && /(^|,\s*)svg\s/.test(r.selectorText)) css.push(r.cssText);
    }
    const resolve = (t) => t.replace(/var\((--[a-z0-9-]+)\)/g, (_, v) => cs.getPropertyValue(v).trim() || '#888');
    const pad = 30;
    const legendH = 150;
    const headH = 26 + header.lines.length * 16;
    const W = Math.max(this.layout.width + pad * 2 + 200, 760);
    const H = this.layout.height + pad * 2 + headH + legendH + 60;
    const clone = this.viewport.cloneNode(true);
    clone.removeAttribute('transform');
    clone.setAttribute('transform', `translate(${pad + 90},${pad + headH + 10})`);
    for (const el of clone.querySelectorAll('.dimmed')) el.classList.remove('dimmed');
    for (const el of clone.querySelectorAll('[style]')) el.setAttribute('style', resolve(el.getAttribute('style')));
    for (const el of clone.querySelectorAll('[tabindex]')) el.removeAttribute('tabindex');
    const ns = 'http://www.w3.org/2000/svg';
    const out = document.createElementNS(ns, 'svg');
    out.setAttribute('xmlns', ns);
    out.setAttribute('width', W);
    out.setAttribute('height', H);
    out.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const style = document.createElementNS(ns, 'style');
    style.textContent = resolve(css.join('\n'));
    const defs = this.defs.cloneNode(true);
    for (const el of defs.querySelectorAll('[style]')) el.setAttribute('style', resolve(el.getAttribute('style')));
    const bg = document.createElementNS(ns, 'rect');
    bg.setAttribute('width', W);
    bg.setAttribute('height', H);
    bg.setAttribute('fill', cs.getPropertyValue('--bg').trim());
    out.append(style, defs, bg);
    const ink = cs.getPropertyValue('--ink').trim();
    const muted = cs.getPropertyValue('--muted').trim();
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', pad);
    t.setAttribute('y', pad);
    t.setAttribute('style', `font: 600 15px ${UI_FONT}; fill: ${ink}`);
    t.textContent = header.title;
    out.appendChild(t);
    header.lines.forEach((line, i) => {
      const l = document.createElementNS(ns, 'text');
      l.setAttribute('x', pad);
      l.setAttribute('y', pad + 20 + i * 16);
      l.setAttribute('style', `font: 11.5px ${UI_FONT}; fill: ${line.warn ? cs.getPropertyValue('--stale').trim() : muted}`);
      l.textContent = line.text;
      out.appendChild(l);
    });
    out.appendChild(clone);
    const lg = legendSVG(ns, cs, UI_FONT);
    lg.setAttribute('transform', `translate(${pad},${H - legendH})`);
    out.appendChild(lg);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(out);
  }
}

function pillColor(c) {
  // 古い索引（b-stale）は上の帯と下の端の札でも言うので、箱では控えめな色に
  const map = {
    'b-subject': 'accent', 'b-ambiguous': 'low', 'b-stale': 'dim', 'b-pointer': 'pointer', 'b-entry': 'muted',
    'b-read': 'read', 'b-partial': 'read', 'b-unread': 'dim',
  };
  return map[c] || 'muted';
}

function nodeTitle(n) {
  const lines = [n.name];
  if (n.ambiguous) lines.push('同じ名前の定義: ' + n.candidates.join(', '));
  else if (n.file) lines.push(locText(n.file, n.line));
  if (n.sig) lines.push(n.sig);
  for (const note of n.notes) lines.push(note.text);
  return lines.join('\n');
}

function edgeTitle(model, e) {
  const a = model.nodes.find((n) => n.id === e.from);
  const b = model.nodes.find((n) => n.id === e.to);
  const lines = [`${a ? a.name : '?'} → ${b ? b.name : '?'}`, `確かさ: ${e.rated ? e.confidence : '未評価'}`];
  for (const w of e.whys) lines.push(w);
  for (const ev of e.evidence.slice(0, 3)) if (ev.file) lines.push(locText(ev.file, ev.line) + (ev.text ? '  ' + clip(ev.text, 80) : ''));
  return lines.join('\n');
}

// 凡例（画面と書き出しの両方で使う）
export function legendSVG(ns, cs, font) {
  const col = (v) => cs.getPropertyValue(v).trim();
  const g = document.createElementNS(ns, 'g');
  const rows = [
    ['line', 'high', '', '実線: high。呼び先の定義が決まっている。実行されるとは限らない'],
    ['line', 'medium', '7 4', '破線「中」: medium。候補の中で一番それらしいもの'],
    ['line', 'low', '1.5 4', '点線「低」: low。違う定義を選んでいるかもしれない'],
    ['line', 'unrated', '9 3 2 3', '一点鎖線: 未評価。入力に確かさが書かれていない（確かとも推測とも言えない）'],
    ['ptr', 'pointer', '', '◇ ポインタ経由: 関数ポインタ・表・引数を通した呼び出し。行き先は実行時に決まる'],
    ['stub', 'cut', '', '✂ 打ち切り: ツールが上限で一覧を途中で止めた所（この先は全部ではない）'],
    ['stub', 'frontier', '3 3', '未調査: その先をまだツールで調べていない所'],
  ];
  rows.forEach(([kind, c, dash, text], i) => {
    const y = i * 19 + 8;
    if (kind === 'line') {
      const l = document.createElementNS(ns, 'line');
      l.setAttribute('x1', 0);
      l.setAttribute('x2', 40);
      l.setAttribute('y1', y);
      l.setAttribute('y2', y);
      l.setAttribute('style', `stroke: ${col('--' + c)}; stroke-width: ${c === 'low' ? 2.4 : 1.8}; ${dash ? `stroke-dasharray: ${dash};` : ''} stroke-linecap: round`);
      g.appendChild(l);
    } else if (kind === 'ptr') {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', `M14,${y} L20,${y - 6} L26,${y} L20,${y + 6} z`);
      p.setAttribute('style', `fill: none; stroke: ${col('--pointer')}; stroke-width: 1.5`);
      g.appendChild(p);
    } else {
      const l = document.createElementNS(ns, 'line');
      l.setAttribute('x1', 6);
      l.setAttribute('x2', 34);
      l.setAttribute('y1', y);
      l.setAttribute('y2', y);
      l.setAttribute('style', `stroke: ${col('--' + c)}; stroke-width: 1.5; ${dash ? `stroke-dasharray: ${dash};` : ''}`);
      g.appendChild(l);
    }
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', 52);
    t.setAttribute('y', y + 4);
    t.setAttribute('style', `font: 11px ${font}; fill: ${col('--muted')}`);
    t.textContent = text;
    g.appendChild(t);
  });
  return g;
}

// 画面の凡例（HTML）
export function legendHTML() {
  const rows = [
    ['high', '', 1.9, 'high: 呼び先が決まっている'],
    ['medium', '7 4', 1.6, 'medium（図では「中」）: 一番ありそうな候補'],
    ['low', '1.5 4', 2.4, 'low（図では「低」）: 違う定義かもしれない'],
    ['unrated', '9 3 2 3', 1.3, '未評価: 確かさの記載なし'],
  ];
  const swatch = (c, dash, w) =>
    sv('svg', { width: 40, height: 10, viewBox: '0 0 40 10' },
      sv('line', { x1: 1, x2: 39, y1: 5, y2: 5, style: { stroke: `var(--${c})`, strokeWidth: w, strokeDasharray: dash || 'none', strokeLinecap: 'round' } }));
  return h('div', { class: 'legend' },
    rows.map(([c, dash, w, t]) => h('div', { class: 'row' }, swatch(c, dash, w), t)),
    h('div', { class: 'row' },
      sv('svg', { width: 40, height: 14, viewBox: '0 0 40 14' }, sv('path', { d: 'M14,7 L20,1 L26,7 L20,13 z', style: { fill: 'none', stroke: 'var(--pointer)', strokeWidth: 1.5 } })),
      '◇ ポインタ経由: 行き先は実行時に決まる'),
    h('div', { class: 'row' }, h('span', { style: { color: 'var(--cut)', fontWeight: 700, width: '40px', display: 'inline-block' } }, '✂'), '打ち切り: ツールの上限で途中まで'),
    h('div', { class: 'row' }, h('span', { style: { color: 'var(--frontier)', fontWeight: 700, width: '40px', display: 'inline-block', fontSize: '10px', whiteSpace: 'nowrap' } }, '未調査'), 'その先をまだ調べていない'),
    h('div', { class: 'row' }, h('span', { style: { color: 'var(--low)', fontWeight: 700, width: '40px', display: 'inline-block', fontSize: '10px', whiteSpace: 'nowrap' } }, '#if 無効?'), 'たぶんコンパイルされない'));
}
