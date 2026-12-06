// 解説（"agentfindings": "explain/1"）を読む。
//
// エージェントが、箱・矢印・吹き出し・コードの抜き出しを自由に置いて、場面ごとに説明するための形。
// 自由に描けるぶん、描いたものと入力に根拠のあるものを混ぜない:
//   - 箱の ref が図の関数に当たれば、その関数の場所を出す。当たらなければ「描いた箱」
//   - 矢印の両端が図の関数で、その間に入力の矢印があれば、その矢印の確かさで描く。
//     無ければ「描いた線」（ツールの出力に無い）として別の見た目にする
//   - 吹き出しは claim を指せば、その主張の状態（確かめた・仮説など）を出す。指さなければ「説明」
//   - コードは今のファイルから読む。エージェントが写した文（text）があれば、今の行と比べる
//   - 場面は draw.io で描いた図（drawio: 書き出した SVG）でもよい。図の部品に付けた ref・claim は
//     上と同じ決まりで結ぶ。部品どうしをつなぐ線は、両端が結んだ部品で入力の矢印があるときだけ確かさを持つ
//   - 場面は HTML で描いた図（html）でもよい。中は全部描いたもので、要素の data-ref・data-claim だけを結ぶ
// 形の説明は docs/explain-format.md。

import { arr, str, num, isObj, normPath, formatOf } from './util.js';

export const ITEM_KINDS = ['box', 'arrow', 'note', 'code', 'frame', 'text', 'array'];
const TONES = new Set(['accent', 'warn', 'muted']);

export function isExplain(v) {
  return formatOf(v).startsWith('explain/');
}

function pair(v) {
  if (!Array.isArray(v) || v.length < 2) return null;
  const a = Number(v[0]);
  const b = Number(v[1]);
  return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
}

// ref の書き方: "関数" / "関数@ファイル" / "ファイル:行" / { func, file, line }
export function parseRef(v) {
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return null;
    const at = /^([^@\s]+)@(.+)$/.exec(s);
    if (at) return { func: at[1], file: normPath(at[2]), line: 0 };
    const fl = /^(.+?):(\d+)$/.exec(s);
    if (fl) return { func: '', file: normPath(fl[1]), line: Number(fl[2]) };
    return { func: s, file: '', line: 0 };
  }
  if (!isObj(v)) return null;
  const r = { func: str(v.func), file: normPath(v.file), line: num(v.line) };
  return r.func || r.file ? r : null;
}

// "120-128" / [120, 128] / { start, end }
function lineRange(v, it) {
  if (typeof v === 'string') {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(v.trim());
    if (m) return [Number(m[1]), Number(m[2] || m[1])];
  }
  const p = pair(v);
  if (p) return p;
  const a = num(it.start);
  return a ? [a, num(it.end) || a] : null;
}

// "buf[3]" → { base: 'buf', key: '3' }。[] が無ければ key は null
export function splitTarget(s) {
  const m = /^(.+?)\[([^\]]*)\]$/.exec(String(s || ''));
  return m ? { base: m[1], key: m[2].trim() } : { base: String(s || ''), key: null };
}

// 配列の何番目の箱か（0 から）。key は出している添字・箱の名前・（添字を出さないなら）位置
export function cellIndex(item, key) {
  if (!item || item.kind !== 'array' || key === null || key === undefined) return -1;
  const k = String(key);
  const i = item.cells.findIndex((c, n) => (item.indexLabels && item.indexLabels[n] === k) || (c.name && c.name === k));
  if (i >= 0) return i;
  if (!item.indexLabels && /^\d+$/.test(k) && Number(k) < item.cells.length) return Number(k);
  return -1;
}

function cellOf(c, name, w) {
  if (isObj(c)) {
    const v = c.v ?? c.value ?? '';
    return { v: String(v), name: str(c.name) || name, tip: str(c.tip), tone: TONES.has(c.tone) ? c.tone : '', w: num(c.w) || w || 1 };
  }
  return { v: c === null || c === undefined ? '' : String(c), name, tip: '', tone: '', w: w || 1 };
}

function textLines(v) {
  if (Array.isArray(v)) return v.map((x) => String(x));
  return typeof v === 'string' ? v.split(/\r?\n/) : [];
}

// ---- draw.io の図 ----

const XML_ENT = { lt: '<', gt: '>', quot: '"', amp: '&', apos: "'", nbsp: ' ' };
function unescapeXml(s) {
  return String(s).replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] !== '#') return XML_ENT[e.toLowerCase()] ?? m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  });
}
function xmlAttrs(s) {
  const o = {};
  for (const m of String(s).matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) o[m[1]] = unescapeXml(m[2] ?? m[3]);
  return o;
}
const plainLabel = (s) => unescapeXml(String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

// draw.io が書き出した SVG（図を含める）から、部品の id・文・ref・claim・線の両端を読む
export function parseDrawio(svg) {
  const out = { cells: [], problems: [] };
  const root = /<svg\b([^>]*)>/i.exec(String(svg || ''));
  if (!root) {
    out.problems.push('SVG として読めない');
    return out;
  }
  const content = xmlAttrs(root[1]).content || '';
  if (!/<mxfile\b/.test(content)) {
    out.problems.push('draw.io の図が入っていない。「図を含める」で SVG に書き出す（agentfindings drawio で書き出せる）');
    return out;
  }
  const pages = [...content.matchAll(/<diagram\b[^>]*>([\s\S]*?)<\/diagram>/g)];
  if (pages.length > 1) out.problems.push(`ページが ${pages.length} 枚ある。出るのは 1 枚目だけ。場面ごとにファイルを分ける`);
  const body = pages.length ? pages[0][1] : '';
  if (!/<mxGraphModel\b/.test(body)) {
    out.problems.push('図が圧縮されて入っている。draw.io の [ファイル] > [プロパティ] で「圧縮」を外して保存し直す');
    return out;
  }
  let wrap = null;
  for (const m of body.matchAll(/<(object|UserObject|mxCell)\b([^>]*?)(\/?)>/g)) {
    const a = xmlAttrs(m[2]);
    if (m[1] !== 'mxCell') {
      wrap = m[3] ? null : a;
      continue;
    }
    const meta = wrap && !a.id ? wrap : null;
    wrap = null;
    const id = (meta && meta.id) || a.id;
    if (!id || (a.vertex !== '1' && a.edge !== '1')) continue;
    out.cells.push({
      id,
      label: plainLabel(meta ? meta.label : a.value),
      vertex: a.vertex === '1',
      edge: a.edge === '1',
      source: a.source || '',
      target: a.target || '',
      ref: meta ? str(meta.ref) : '',
      claim: meta ? str(meta.claim) : '',
    });
  }
  return out;
}

// 図の部品を、結び付けと数のための項目にする（描くのは図そのもの）
function figureItems(cells) {
  const items = [];
  const base = { at: null, size: null, step: 1, tone: '', fig: true };
  for (const c of cells) {
    if (c.vertex && c.ref) items.push({ ...base, id: c.id, cellId: c.id, kind: 'box', text: c.label, sub: '', ref: parseRef(c.ref) });
    if (c.claim) items.push({ ...base, id: c.ref ? `${c.id}#claim` : c.id, cellId: c.id, kind: 'note', text: c.label, to: '', point: null, claim: c.claim });
    if (c.edge) items.push({ ...base, id: c.id, cellId: c.id, kind: 'arrow', text: c.label, from: c.source, to: c.target, via: [] });
  }
  return items;
}

// ---- HTML の図 ----
//
// 箱と矢印でも draw.io でも描きにくい、動きのある図（乗せると光る・流れを再生する）は、HTML で描いて場面に置く。
// 画面では外とつながらない枠（sandbox の iframe）の中で動かす。中は自由に描けるので、図そのものはすべて
// 「描いたもの」として扱う。確かさは、要素に書いた data-ref・data-claim だけを結び、印は枠の外から重ねる。
// ここでは HTML を読むだけ（動かさない）。書いてある data-ref・data-claim・data-step を拾う。

const HTML_ENT = { lt: '<', gt: '>', quot: '"', amp: '&', apos: "'", nbsp: ' ' };
function unescapeHtml(s) {
  return String(s).replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] !== '#') return HTML_ENT[e.toLowerCase()] ?? m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  });
}

export function parseHtmlPage(html) {
  const out = { refs: [], claims: [], steps: 1 };
  // スクリプト・スタイル・コメントの中は見ない（そこに書いた文字は要素の印ではない）
  const body = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, '');
  const refs = new Set();
  const claims = new Set();
  for (const m of body.matchAll(/<[a-zA-Z][\w:-]*\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    for (const a of m[1].matchAll(/\b(data-ref|data-claim|data-step)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
      const name = a[1].toLowerCase();
      const v = unescapeHtml(a[2] ?? a[3] ?? a[4] ?? '').trim();
      if (!v) continue;
      if (name === 'data-ref') refs.add(v);
      else if (name === 'data-claim') claims.add(v);
      else if (/^\d+$/.test(v)) out.steps = Math.max(out.steps, Math.min(99, Number(v)));
    }
  }
  out.refs = [...refs];
  out.claims = [...claims];
  return out;
}

// HTML の図の印を、結び付けと数のための項目にする（描くのは HTML そのもの）。
// 同じ data-ref・data-claim を書いた要素は、どれも同じ項目に結ぶ
function pageItems(page) {
  const base = { at: null, size: null, step: 1, tone: '', page: true };
  return [
    ...page.refs.map((r) => ({ ...base, id: `ref:${r}`, key: r, kind: 'box', text: r, sub: '', ref: parseRef(r) })),
    ...page.claims.map((c) => ({ ...base, id: `claim:${c}`, key: c, kind: 'note', text: '', to: '', point: null, claim: c })),
  ];
}

// コードの吹き出し: 場面を出すと、コードの欄のその行の下に説明が出る。
// { file, lines: "120-128" | 120, text, claim?, step?, quote?（エージェントが写した行。今の行と比べる） }
function readCallouts(s, scene, problem) {
  const out = [];
  arr(s.callouts).forEach((c, k) => {
    if (!isObj(c)) return;
    const id = str(c.id) || `callout${k + 1}`;
    const file = normPath(c.file);
    const range = typeof c.lines === 'number' ? [c.lines, c.lines] : lineRange(c.lines ?? c.line, c);
    if (!file || !range) {
      problem(`${scene.title}: コードの吹き出し「${id}」に file と lines が要る`);
      return;
    }
    out.push({ id, file, range: [range[0], Math.max(range[0], range[1])], text: str(c.text), claim: str(c.claim), step: Math.max(1, Math.floor(num(c.step) || 1)), copied: textLines(c.quote) });
  });
  return out;
}

export function normalizeExplain(doc, v, assets) {
  const ex = { version: formatOf(v), title: str(v.title), question: str(v.question), scenes: [], problems: [] };
  const problem = (text) => ex.problems.push(text);
  arr(v.scenes).forEach((s, si) => {
    if (!isObj(s)) return;
    const scene = { id: str(s.id) || `s${si + 1}`, title: str(s.title) || `場面 ${si + 1}`, point: str(s.point), text: str(s.text), items: [], steps: 1 };
    // 再生のとき、この場面の 1 つの手順を出しておく秒数（無ければ画面の既定）
    const secs = num(s.seconds);
    if (secs > 0) scene.seconds = Math.min(600, secs);
    const ids = new Set();
    const pageFile = typeof s.html === 'string' ? s.html.trim() : '';
    if (pageFile) {
      if (arr(s.items).length) problem(`${scene.title}: HTML の図（html）のある場面では items を描かない。HTML の中に描く`);
      if (s.drawio) problem(`${scene.title}: html と drawio は 1 つの場面にどちらか 1 つ。html を出す`);
      const html = assets && typeof assets[pageFile] === 'string' ? assets[pageFile] : null;
      scene.page = { file: pageFile, html: html || '', steps: 1 };
      if (html === null) problem(`${scene.title}: HTML の図「${pageFile}」を読めない（解説と同じフォルダの中の .html を指す）`);
      else {
        const pg = parseHtmlPage(html);
        scene.page.steps = pg.steps;
        scene.items = pageItems(pg);
        for (const it of scene.items) {
          if (it.kind === 'box' && !it.ref) problem(`${scene.title}: HTML の図の data-ref「${it.key}」が読めない`);
        }
        scene.steps = pg.steps;
      }
      if (assets) doc.assets = assets;
      scene.callouts = readCallouts(s, scene, problem);
      for (const c of scene.callouts) scene.steps = Math.max(scene.steps, c.step);
      ex.scenes.push(scene);
      return;
    }
    const fig = typeof s.drawio === 'string' ? s.drawio.trim() : '';
    if (fig) {
      if (arr(s.items).length) problem(`${scene.title}: 図（drawio）のある場面では items を描かない。図の中に描く`);
      const svg = assets && typeof assets[fig] === 'string' ? assets[fig] : null;
      scene.figure = { file: fig, svg: svg || '' };
      if (svg === null) problem(`${scene.title}: 図「${fig}」を読めない（解説と同じフォルダの中の .svg を指す）`);
      else {
        const d = parseDrawio(svg);
        for (const t of d.problems) problem(`${scene.title}: 図「${fig}」: ${t}`);
        scene.items = figureItems(d.cells);
        for (const it of scene.items) {
          if (it.kind === 'box' && !it.ref) problem(`${scene.title}: 図の部品「${it.cellId}」の ref が読めない`);
        }
      }
      if (assets) doc.assets = assets;
      scene.callouts = readCallouts(s, scene, problem);
      for (const c of scene.callouts) scene.steps = Math.max(scene.steps, c.step);
      ex.scenes.push(scene);
      return;
    }
    scene.callouts = readCallouts(s, scene, problem);
    arr(s.items).forEach((it, ii) => {
      if (!isObj(it)) return;
      const kind = str(it.kind) || ('from' in it && 'to' in it ? 'arrow' : 'box');
      if (!ITEM_KINDS.includes(kind)) {
        problem(`${scene.title}: 知らない種類「${kind}」は描いていない`);
        return;
      }
      let id = str(it.id) || `${kind}${ii + 1}`;
      if (ids.has(id)) {
        problem(`${scene.title}: id「${id}」が重なっている。後のほうは「${id}~${ii + 1}」にした`);
        id = `${id}~${ii + 1}`;
      }
      ids.add(id);
      const item = {
        id,
        kind,
        text: str(it.text),
        at: pair(it.at),
        size: pair(it.size),
        step: Math.max(1, Math.floor(num(it.step) || 1)),
        tone: TONES.has(it.tone) ? it.tone : '',
      };
      if (kind === 'box') {
        item.sub = str(it.sub);
        item.ref = parseRef(it.ref);
      } else if (kind === 'arrow') {
        item.from = str(it.from);
        item.to = str(it.to);
        item.via = arr(it.via).map(pair).filter(Boolean);
      } else if (kind === 'note') {
        item.to = typeof it.to === 'string' ? it.to : '';
        item.point = pair(it.to);
        item.claim = str(it.claim);
      } else if (kind === 'array') {
        const names = arr(it.names).map((x) => String(x ?? ''));
        const widths = arr(it.widths).map(Number);
        item.cells = arr(it.cells).map((c, k) => cellOf(c, names[k] || '', widths[k] > 0 ? widths[k] : 1));
        item.dir = it.dir === 'col' ? 'col' : 'row';
        item.cell = pair(it.cell);
        item.sub = str(it.sub);
        item.ref = parseRef(it.ref);
        // 添字: true（0 から・既定）、数（その数から）、文字の並び（そのまま）、false（出さない）
        const ix = it.index === undefined ? true : it.index;
        if (ix === false) item.indexLabels = null;
        else if (Array.isArray(ix)) item.indexLabels = item.cells.map((_, k) => String(ix[k] ?? ''));
        else {
          const start = typeof ix === 'number' ? ix : 0;
          item.indexLabels = item.cells.map((_, k) => String(start + k));
        }
        item.marks = [];
        for (const m of arr(it.marks)) {
          if (!isObj(m)) continue;
          const key = String(m.at ?? m.cell ?? '');
          const k = cellIndex(item, key);
          if (k < 0) problem(`${scene.title}: 配列「${id}」の目印「${str(m.text)}」の指す [${key}] が無い`);
          else item.marks.push({ cell: k, text: str(m.text), tone: TONES.has(m.tone) ? m.tone : '' });
        }
        if (!item.cells.length) problem(`${scene.title}: 配列「${id}」に cells が無い`);
      } else if (kind === 'code') {
        item.file = normPath(it.file);
        item.range = lineRange(it.lines, it);
        item.mark = arr(it.mark).map(Number).filter((n) => Number.isFinite(n) && n > 0);
        item.copied = textLines(it.text);
        item.text = '';
        if (!item.file || !item.range) problem(`${scene.title}: コード「${id}」に file と lines が要る`);
      }
      scene.steps = Math.max(scene.steps, item.step);
      scene.items.push(item);
    });
    for (const c of scene.callouts) scene.steps = Math.max(scene.steps, c.step);
    // 矢印と吹き出しの先が、この場面にあるか（配列の箱は「id[添字]」で指せる）
    const byId = new Map(scene.items.map((x) => [x.id, x]));
    const exists = (end) => {
      if (ids.has(end)) return true;
      const t = splitTarget(end);
      return t.key !== null && cellIndex(byId.get(t.base), t.key) >= 0;
    };
    for (const it of scene.items) {
      for (const end of it.kind === 'arrow' ? [it.from, it.to] : it.kind === 'note' && it.to ? [it.to] : []) {
        if (!exists(end)) {
          problem(`${scene.title}: 「${it.id}」の指す「${end || '(空)'}」がこの場面に無い`);
          it.broken = true;
        }
      }
    }
    ex.scenes.push(scene);
  });
  if (!ex.scenes.length) problem('場面（scenes）が 1 つも無い');
  doc.title = ex.title || doc.name;
  doc.explain = ex;
}

// 図（model）と突き合わせる: 箱 → ノード、矢印 → 入力の矢印、吹き出し → 主張
export function resolveExplain(ex, model) {
  const byName = new Map();
  for (const n of model.nodes) {
    if (!byName.has(n.name)) byName.set(n.name, []);
    byName.get(n.name).push(n);
  }
  const claims = new Map(((model.investigation && model.investigation.claims) || []).map((c) => [c.id, c]));
  const problems = [...ex.problems];
  const scenes = ex.scenes.map((s) => {
    const items = s.items.map((it) => ({ ...it }));
    const byId = new Map(items.map((it) => [it.id, it]));
    for (const it of items) {
      if ((it.kind !== 'box' && it.kind !== 'array') || !it.ref) continue;
      const r = it.ref;
      let hit = [];
      if (r.func) hit = (byName.get(r.func) || []).filter((n) => !r.file || n.file === r.file);
      else if (r.file && r.line) hit = model.nodes.filter((n) => n.file === r.file && n.line === r.line);
      const real = hit.filter((n) => !n.ambiguous);
      if (real.length === 1) {
        it.node = real[0].id;
        it.loc = real[0].file ? { file: real[0].file, line: real[0].line } : null;
      } else {
        it.node = null;
        it.loc = r.file ? { file: r.file, line: r.line } : null;
        if (r.func && real.length > 1) {
          it.refNote = `同じ名前が ${real.length} 個。ref に @ファイル を書くと決まる`;
          problems.push(`${s.title}: 箱「${it.id}」の ${r.func} は同じ名前が ${real.length} 個あり、どれか決めていない`);
        } else if (r.func && !r.file) {
          it.refNote = '図に無い関数（場所が分からない）';
        }
      }
    }
    for (const it of items) {
      if (it.kind !== 'arrow' || it.broken) continue;
      // 配列の箱（id[添字]）から出る線は、その配列が結んだ関数（表など）から出るものとして見る
      const a = byId.get(splitTarget(it.from).base);
      const b = byId.get(splitTarget(it.to).base);
      it.edge = null;
      if (a && b && a.node && b.node) {
        const e = model.edges.find((x) => x.from === a.node && x.to === b.node);
        if (e) {
          it.edge = e.id;
          it.confidence = e.rated ? e.confidence : null;
          it.rated = !!e.rated;
        }
      }
    }
    for (const it of items) {
      if (it.kind !== 'note' || !it.claim) continue;
      const c = claims.get(it.claim);
      if (c) it.claimStatus = c.status;
      else {
        it.claimMissing = true;
        problems.push(`${s.title}: 吹き出し「${it.id}」の主張 ${it.claim} が調査の記録に無い`);
      }
    }
    // コードの吹き出しも、吹き出しと同じく主張に結べば、その状態を出す
    const callouts = (s.callouts || []).map((c) => {
      const out = { ...c };
      if (!c.claim) return out;
      const cl = claims.get(c.claim);
      if (cl) out.claimStatus = cl.status;
      else {
        out.claimMissing = true;
        problems.push(`${s.title}: コードの吹き出し「${c.id}」の主張 ${c.claim} が調査の記録に無い`);
      }
      return out;
    });
    return { ...s, items, callouts };
  });
  return { ...ex, scenes, problems };
}

// 数: 描いた線・描いた箱と、入力に根拠のあるものを分けて数える
export function explainCounts(ex) {
  const c = { scenes: ex.scenes.length, arrows: 0, grounded: 0, drawn: 0, boxes: 0, boxesOnGraph: 0, notes: 0, notesOnClaims: 0, callouts: 0, calloutsOnClaims: 0 };
  for (const s of ex.scenes) {
    for (const k of s.callouts || []) {
      c.callouts++;
      if (k.claimStatus) c.calloutsOnClaims++;
    }
    for (const it of s.items) {
      if (it.kind === 'arrow') {
        c.arrows++;
        if (it.edge) c.grounded++;
        else c.drawn++;
      } else if (it.kind === 'box') {
        c.boxes++;
        if (it.node) c.boxesOnGraph++;
      } else if (it.kind === 'note') {
        c.notes++;
        if (it.claimStatus) c.notesOnClaims++;
      }
    }
  }
  return c;
}
