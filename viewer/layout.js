// 有向グラフの配置（層に分けて並べるやり方）。外のライブラリは使わない。
//
//   1. 輪を切る（DFS で戻る辺を逆向きにする）
//   2. 層を決める（一番長い道で。入る辺の無いノードは行き先のすぐ手前に寄せる）
//   3. 2 層以上またぐ辺に仮のノードを置く
//   4. 層の中の順を、隣の層の平均の位置で並べ替える（交差を減らす）
//   5. 縦の位置を、順と間隔を守ったまま隣の平均に寄せる（単調回帰）
//   6. ばらばらの部分は棚に並べるように詰める
//
// 入力: nodes [{id, w, h}], edges [{id, from, to}]
// 出力: { nodes: Map(id -> {x, y, w, h})（x, y は左上）, edges: Map(id -> {points}), width, height, lanes }
//
// opts.lanes（id -> 帯の名前）を渡すと、帯（スイムレーン）に分けて並べる: 段（呼び出しの順）は同じに決め、
// 縦の位置を帯の中に収める。帯の順は、早い段に出てくる帯を先に。帯をまたぐ長い辺は、出る側の帯の中を通る。
// lanes は [{ key, start, size }]（横向きなら縦の範囲、縦向きなら横の範囲）

export function layoutGraph(nodes, edges, opts = {}) {
  const dir = opts.dir || 'LR';
  const vertical = dir === 'TB';
  const rankSep = opts.rankSep || 90;
  const nodeSep = opts.nodeSep || 18;
  const compGap = opts.compGap || 40;
  const maxRowWidth = opts.maxRowWidth || 1800;

  // 縦向きは、幅と高さを入れ替えて横向きで並べ、最後に戻す
  const N = nodes.map((n) => ({ id: n.id, w: vertical ? n.h : n.w, h: vertical ? n.w : n.h }));
  const byId = new Map(N.map((n) => [n.id, n]));
  const E = edges.filter((e) => byId.has(e.from) && byId.has(e.to));

  // ばらばらの部分に分ける
  const parent = new Map(N.map((n) => [n.id, n.id]));
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  for (const e of E) parent.set(find(e.from), find(e.to));
  const comps = new Map();
  for (const n of N) {
    const r = find(n.id);
    if (!comps.has(r)) comps.set(r, { nodes: [], edges: [] });
    comps.get(r).nodes.push(n);
  }
  for (const e of E) comps.get(find(e.from)).edges.push(e);

  // 帯に分けるときは、ばらばらの部分もまとめて 1 つの帯の並びにする（帯が部分ごとに分かれないように）
  const laneOf = opts.lanes ? (id) => opts.lanes.get(id) ?? '' : null;
  if (laneOf && new Set(N.map((n) => laneOf(n.id))).size > 1) {
    const r = layoutComponent(N, E, rankSep, nodeSep, laneOf);
    let lanes = r.lanes;
    const outN = r.nodes;
    const outE = new Map([...r.edges].map(([id, p]) => [id, { points: p.points }]));
    let [width, height] = [r.width, r.height];
    if (vertical) {
      for (const [id, p] of outN) outN.set(id, { x: p.y, y: p.x, w: p.h, h: p.w });
      for (const [id, p] of outE) outE.set(id, { points: p.points.map(([a, b]) => [b, a]) });
      [width, height] = [height, width];
    }
    lanes = lanes.map((l) => ({ ...l, vertical }));
    return { nodes: outN, edges: outE, width, height, lanes };
  }
  const results = [...comps.values()].map((c) => layoutComponent(c.nodes, c.edges, rankSep, nodeSep));
  results.sort((a, b) => b.nodeCount - a.nodeCount || b.height - a.height);

  // 棚に詰める
  const outNodes = new Map();
  const outEdges = new Map();
  const rowWidth = Math.max(maxRowWidth, ...results.map((r) => r.width));
  let x = 0;
  let y = 0;
  let rowH = 0;
  let width = 0;
  for (const r of results) {
    if (x > 0 && x + r.width > rowWidth) {
      x = 0;
      y += rowH + compGap;
      rowH = 0;
    }
    for (const [id, p] of r.nodes) outNodes.set(id, { x: p.x + x, y: p.y + y, w: p.w, h: p.h });
    for (const [id, p] of r.edges) outEdges.set(id, { points: p.points.map(([px, py]) => [px + x, py + y]) });
    x += r.width + compGap;
    width = Math.max(width, x - compGap);
    rowH = Math.max(rowH, r.height);
  }
  let height = y + rowH;

  if (vertical) {
    for (const [id, p] of outNodes) outNodes.set(id, { x: p.y, y: p.x, w: p.h, h: p.w });
    for (const [id, p] of outEdges) outEdges.set(id, { points: p.points.map(([a, b]) => [b, a]) });
    [width, height] = [height, width];
  }
  return { nodes: outNodes, edges: outEdges, width, height, lanes: [] };
}

function layoutComponent(nodes, edges, rankSep, nodeSep, laneOf = null) {
  const ids = nodes.map((n) => n.id);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map(ids.map((id) => [id, []]));
  const inn = new Map(ids.map((id) => [id, []]));
  for (const e of edges) {
    if (e.from === e.to) continue;
    out.get(e.from).push(e);
    inn.get(e.to).push(e);
  }

  // 1. 輪を切る
  const reversed = new Set();
  const state = new Map();
  const order = [...ids].sort((a, b) => inn.get(a).length - inn.get(b).length);
  for (const start of order) {
    if (state.has(start)) continue;
    const stack = [[start, 0]];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [v, i] = top;
      const list = out.get(v);
      if (i < list.length) {
        top[1]++;
        const e = list[i];
        const s = state.get(e.to);
        if (s === 1) reversed.add(e.id);
        else if (!s) {
          state.set(e.to, 1);
          stack.push([e.to, 0]);
        }
      } else {
        state.set(v, 2);
        stack.pop();
      }
    }
  }
  const dag = edges
    .filter((e) => e.from !== e.to)
    .map((e) => (reversed.has(e.id) ? { id: e.id, from: e.to, to: e.from, rev: true } : { id: e.id, from: e.from, to: e.to, rev: false }));
  const dOut = new Map(ids.map((id) => [id, []]));
  const dIn = new Map(ids.map((id) => [id, []]));
  for (const e of dag) {
    dOut.get(e.from).push(e);
    dIn.get(e.to).push(e);
  }

  // 2. 層（一番長い道）
  const layer = new Map();
  const indeg = new Map(ids.map((id) => [id, dIn.get(id).length]));
  const queue = ids.filter((id) => indeg.get(id) === 0);
  const topo = [];
  while (queue.length) {
    const v = queue.shift();
    topo.push(v);
    for (const e of dOut.get(v)) {
      indeg.set(e.to, indeg.get(e.to) - 1);
      if (indeg.get(e.to) === 0) queue.push(e.to);
    }
  }
  for (const v of topo) {
    let l = 0;
    for (const e of dIn.get(v)) l = Math.max(l, layer.get(e.from) + 1);
    layer.set(v, l);
  }
  // 入る辺の無いノードは、行き先のすぐ手前の層に寄せる
  for (let pass = 0; pass < 2; pass++) {
    for (const v of [...topo].reverse()) {
      if (dIn.get(v).length || !dOut.get(v).length) continue;
      let m = Infinity;
      for (const e of dOut.get(v)) m = Math.min(m, layer.get(e.to));
      if (m !== Infinity) layer.set(v, m - 1);
    }
  }
  let minL = Infinity;
  for (const l of layer.values()) minL = Math.min(minL, l);
  for (const [k, l] of layer) layer.set(k, l - minL);

  // 3. 仮のノード
  const all = new Map(nodes.map((n) => [n.id, { id: n.id, w: n.w, h: n.h, dummy: false }]));
  const segs = []; // [from, to]
  const chains = new Map(); // edge id -> [node ids along the way]
  let dummyN = 0;
  const dummyLane = new Map(); // 仮のノード -> 帯（出る側の帯の中を通す）
  for (const e of dag) {
    const la = layer.get(e.from);
    const lb = layer.get(e.to);
    const chain = [e.from];
    let prev = e.from;
    for (let l = la + 1; l < lb; l++) {
      const id = `__d${dummyN++}`;
      all.set(id, { id, w: 0, h: 2, dummy: true });
      if (laneOf) dummyLane.set(id, laneOf(e.rev ? e.to : e.from));
      layer.set(id, l);
      segs.push([prev, id]);
      chain.push(id);
      prev = id;
    }
    segs.push([prev, e.to]);
    chain.push(e.to);
    chains.set(e.id, { chain, rev: e.rev });
  }
  const up = new Map([...all.keys()].map((id) => [id, []]));
  const down = new Map([...all.keys()].map((id) => [id, []]));
  for (const [a, b] of segs) {
    down.get(a).push(b);
    up.get(b).push(a);
  }

  // 4. 層の中の順
  const nLayers = Math.max(0, ...layer.values()) + 1;
  let layers = Array.from({ length: nLayers }, () => []);
  // 最初の順: 入る辺の無いものから幅優先
  const seen = new Set();
  const bfs = [...all.keys()].filter((id) => !up.get(id).length);
  for (const id of bfs) seen.add(id);
  while (bfs.length) {
    const v = bfs.shift();
    layers[layer.get(v)].push(v);
    for (const w of down.get(v)) if (!seen.has(w)) {
      seen.add(w);
      bfs.push(w);
    }
  }
  for (const id of all.keys()) if (!seen.has(id)) layers[layer.get(id)].push(id);

  const pos = new Map();
  const setPos = () => layers.forEach((L) => L.forEach((v, i) => pos.set(v, i)));
  setPos();
  const crossings = () => {
    let c = 0;
    for (let l = 0; l + 1 < layers.length; l++) {
      const list = [];
      for (const v of layers[l]) for (const w of down.get(v)) list.push([pos.get(v), pos.get(w)]);
      list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[j][1] < list[i][1] && list[j][0] > list[i][0]) c++;
      if (c > 50000) return c;
    }
    return c;
  };
  let best = layers.map((L) => [...L]);
  let bestC = all.size < 600 ? crossings() : 0;
  if (all.size < 600) {
    for (let it = 0; it < 16; it++) {
      const downward = it % 2 === 0;
      const range = downward ? [...Array(nLayers).keys()].slice(1) : [...Array(nLayers).keys()].reverse().slice(1);
      for (const l of range) {
        const ref = downward ? up : down;
        const bary = new Map();
        for (const v of layers[l]) {
          const ns = ref.get(v);
          bary.set(v, ns.length ? ns.reduce((s, w) => s + pos.get(w), 0) / ns.length : pos.get(v));
        }
        layers[l].sort((a, b) => bary.get(a) - bary.get(b) || pos.get(a) - pos.get(b));
        layers[l].forEach((v, i) => pos.set(v, i));
      }
      const c = crossings();
      if (c < bestC) {
        bestC = c;
        best = layers.map((L) => [...L]);
      }
    }
    layers = best;
    setPos();
  }

  // 帯: 帯の順（早い段に出る帯を先に）を決め、層の中を帯の順にまとめる（帯の中は今の順のまま）
  let laneIdx = null;
  let laneKeys = [];
  if (laneOf) {
    const first = new Map();
    for (const id of ids) {
      const k = laneOf(id);
      const l = layer.get(id);
      if (!first.has(k) || l < first.get(k)) first.set(k, l);
    }
    laneKeys = [...first.keys()].sort((a, b) => (a === '') - (b === '') || first.get(a) - first.get(b) || a.localeCompare(b));
    const ix = new Map(laneKeys.map((k, i) => [k, i]));
    laneIdx = (v) => ix.get(all.get(v).dummy ? dummyLane.get(v) : laneOf(v)) ?? 0;
    for (const L of layers) L.sort((a, b) => laneIdx(a) - laneIdx(b) || pos.get(a) - pos.get(b));
    setPos();
  }

  // 5. 座標
  const layerW = layers.map((L) => Math.max(0, ...L.map((v) => all.get(v).w)));
  const layerX = [];
  let xAcc = 0;
  for (let l = 0; l < nLayers; l++) {
    layerX.push(xAcc);
    xAcc += layerW[l] + rankSep;
  }
  const yc = new Map(); // 中心の y
  const sepOf = (a, b) => all.get(a).h / 2 + all.get(b).h / 2 + (all.get(a).dummy && all.get(b).dummy ? 6 : nodeSep);
  // 帯に分けるときは、帯ごとの縦の範囲（一番混む段の高さ）を先に決め、その中に並べる
  const LANE_TOP = 30; // 帯の名前の分
  const LANE_BOTTOM = 14;
  let bands = null;
  if (laneIdx) {
    const need = laneKeys.map(() => 0);
    for (const L of layers) {
      const by = new Map();
      for (const v of L) {
        const k = laneIdx(v);
        if (!by.has(k)) by.set(k, []);
        by.get(k).push(v);
      }
      for (const [k, list] of by) need[k] = Math.max(need[k], list.reduce((s, v, i) => s + all.get(v).h + (i ? sepOf(list[i - 1], v) - all.get(list[i - 1]).h / 2 - all.get(v).h / 2 : 0), 0));
    }
    let top = 0;
    bands = need.map((h) => {
      const b = { top, inner: top + LANE_TOP, bottom: top + LANE_TOP + Math.max(h, 24) };
      top = b.bottom + LANE_BOTTOM;
      return b;
    });
  }
  for (const L of layers) {
    let acc = 0;
    let lane = -1;
    for (const v of L) {
      if (bands && laneIdx(v) !== lane) {
        lane = laneIdx(v);
        acc = bands[lane].inner;
      }
      const h = all.get(v).h;
      yc.set(v, acc + h / 2);
      acc += h + nodeSep;
    }
  }
  // 帯の中に収める。順と最小の間隔は守り、上の端・下の端から 1 つずつ押し込む
  // （帯の高さは一番混む段が収まるように決めてあるので、必ず収まる）
  const clampToBand = (list) => {
    if (!bands || !list.length) return;
    const b = bands[laneIdx(list[0])];
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      const lo = i ? yc.get(list[i - 1]) + sepOf(list[i - 1], v) : b.inner + all.get(v).h / 2;
      if (yc.get(v) < lo) yc.set(v, lo);
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      const hi = i < list.length - 1 ? yc.get(list[i + 1]) - sepOf(v, list[i + 1]) : b.bottom - all.get(v).h / 2;
      if (yc.get(v) > hi) yc.set(v, hi);
    }
  };
  for (let it = 0; it < 10; it++) {
    const downward = it % 2 === 0;
    const range = downward ? [...Array(nLayers).keys()] : [...Array(nLayers).keys()].reverse();
    for (const l of range) {
      const L = layers[l];
      if (!L.length) continue;
      const desired = L.map((v) => {
        const ns = [...(downward ? up.get(v) : down.get(v)), ...(it > 5 ? (downward ? down.get(v) : up.get(v)) : [])];
        if (!ns.length) return yc.get(v);
        const ys = ns.map((w) => yc.get(w)).sort((a, b) => a - b);
        const mid = Math.floor(ys.length / 2);
        return ys.length % 2 ? ys[mid] : (ys[mid - 1] + ys[mid]) / 2;
      });
      if (!bands) {
        const fit = placeInOrder(desired, L.map((v, i) => (i === 0 ? 0 : sepOf(L[i - 1], v))));
        L.forEach((v, i) => yc.set(v, fit[i]));
        continue;
      }
      // 帯ごとに分けて合わせ、帯の中に収める
      let s = 0;
      while (s < L.length) {
        let e = s;
        while (e + 1 < L.length && laneIdx(L[e + 1]) === laneIdx(L[s])) e++;
        const part = L.slice(s, e + 1);
        const fit = placeInOrder(desired.slice(s, e + 1), part.map((v, i) => (i === 0 ? 0 : sepOf(part[i - 1], v))));
        part.forEach((v, i) => yc.set(v, fit[i]));
        clampToBand(part);
        s = e + 1;
      }
    }
  }
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [v, y] of yc) {
    const h = all.get(v).h;
    minY = Math.min(minY, y - h / 2);
    maxY = Math.max(maxY, y + h / 2);
  }
  if (minY === Infinity) {
    minY = 0;
    maxY = 0;
  }
  if (bands) {
    // 帯は 0 から（名前の分も含めて）
    minY = 0;
    maxY = bands[bands.length - 1].bottom;
  }
  const P = new Map();
  for (const [id, n] of all) {
    const l = layer.get(id);
    const x = layerX[l] + (layerW[l] - n.w) / 2;
    P.set(id, { x, y: yc.get(id) - n.h / 2 - minY, w: n.w, h: n.h, cy: yc.get(id) - minY, l });
  }

  // 辺の点
  const edgePts = new Map();
  for (const e of edges) {
    if (e.from === e.to) {
      const p = P.get(e.from);
      const x0 = p.x + p.w;
      const y0 = p.y + p.h * 0.3;
      edgePts.set(e.id, { points: [[x0, y0], [x0 + 26, y0 - 18], [x0 + 26, p.y + p.h + 12], [p.x + p.w * 0.7, p.y + p.h]], self: true });
      continue;
    }
    const c = chains.get(e.id);
    if (!c) continue;
    const pts = c.chain.map((id) => P.get(id));
    const points = [];
    const a = pts[0];
    const b = pts[pts.length - 1];
    points.push([a.x + a.w, a.cy]);
    for (let i = 1; i < pts.length - 1; i++) points.push([pts[i].x, pts[i].cy]);
    points.push([b.x, b.cy]);
    edgePts.set(e.id, { points: c.rev ? points.reverse() : points, back: c.rev });
  }
  const outNodes = new Map();
  for (const n of nodes) {
    const p = P.get(n.id);
    outNodes.set(n.id, { x: p.x, y: p.y, w: p.w, h: p.h });
  }
  const lanes = bands ? laneKeys.map((key, i) => ({ key, start: bands[i].top, size: bands[i].bottom - bands[i].top })) : [];
  return { nodes: outNodes, edges: edgePts, width: Math.max(0, xAcc - rankSep), height: maxY - minY, nodeCount: nodes.length, lanes };
}

// 順を変えずに、隣どうしの間隔 gaps[i]（i-1 と i の中心の差の最小）を守って、
// 望む位置 desired にできるだけ近い位置を返す（二乗の和を最小にする単調回帰）。
export function placeInOrder(desired, gaps) {
  const n = desired.length;
  const off = new Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += i === 0 ? 0 : gaps[i];
    off[i] = acc;
  }
  // z_i = y_i - off_i は単調非減少であればよい
  const blocks = []; // {sum, count, start}
  for (let i = 0; i < n; i++) {
    blocks.push({ sum: desired[i] - off[i], count: 1, start: i });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sum / a.count <= b.sum / b.count) break;
      a.sum += b.sum;
      a.count += b.count;
      blocks.pop();
    }
  }
  const out = new Array(n);
  for (const b of blocks) {
    const v = b.sum / b.count;
    for (let i = b.start; i < b.start + b.count; i++) out[i] = v + off[i];
  }
  return out;
}
