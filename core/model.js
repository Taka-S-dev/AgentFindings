// 読んだ入力（doc）をまとめて、画面が描く 1 つの図にする。
//
// 決まり:
//   - 確かさは入力に書いてあるものだけ。まとめるときは弱いほうを取る（強くしない）
//   - 切った所（cut）は消さない。ほかの入力がもっと詳しくても残す
//   - 先を見ていない所（frontier）は、ほかの入力がその先を実際に聞いていれば消す
//   - 同じ名前の関数が複数のファイルにあり、どれのことか入力から決まらないときは
//     1 つにまとめず「同名あり（どれか不明）」のノードにする

import { arr, weakerConf, confRank, hashStr, condOff, hasCond } from './util.js';
import { lintModel, attentionList } from './lint.js';
import { resolveExplain } from './explain.js';

// 「その先を聞いた」と言える入力。callers などは、行の呼ばれる側（e.to）の上を聞いている。
// callees などは、行の呼ぶ側（e.from）の下を聞いている。context は対象の上下 1 段だけ
const UP_EDGE_KINDS = new Set(['callers', 'impact', 'refs', 'diffimpact']);
const DOWN_EDGE_KINDS = new Set(['callees', 'targets']);
const KIND_PRIORITY = { func: 5, macro: 4, table: 4, var: 3, type: 3, message: 3, member: 3, module: 3, param: 2, unknown: 1 };

function allRefs(doc) {
  const out = [];
  if (doc.subject) out.push(doc.subject);
  for (const n of doc.nodes) out.push(n);
  for (const e of doc.edges) out.push(e.from, e.to);
  for (const c of doc.cuts) if (c.at) out.push(c.at);
  return out;
}

export function buildModel(docs, opts = {}) {
  docs = arr(docs);
  // 1. 名前ごとに、知られているファイルを集める
  const filesByName = new Map();
  for (const d of docs) {
    for (const r of allRefs(d)) {
      if (!r || !r.name) continue;
      if (!filesByName.has(r.name)) filesByName.set(r.name, new Set());
      if (r.file && !r.guessFile) filesByName.get(r.name).add(r.file);
    }
  }
  // guessFile（近さで選んだだけのファイル）は決め手にしない。ファイルの無い参照と同じに扱う
  const keyOf = (r) => {
    if (!r || !r.name) return null;
    if (r.file && !r.guessFile) return `${r.name}@${r.file}`;
    const fs = filesByName.get(r.name);
    if (!fs || fs.size === 0) return `${r.name}@`;
    if (fs.size === 1) return `${r.name}@${[...fs][0]}`;
    return `${r.name}@?`;
  };

  const nodes = new Map();
  const getNode = (r, docId) => {
    const key = keyOf(r);
    if (!key) return null;
    let n = nodes.get(key);
    if (!n) {
      const at = key.lastIndexOf('@');
      const file = key.slice(at + 1);
      n = {
        id: 'n' + hashStr(key),
        key,
        name: r.name,
        file: file === '?' ? '' : file,
        line: 0,
        kind: r.kind || 'unknown',
        ambiguous: file === '?',
        candidates: file === '?' ? [...filesByName.get(r.name)].sort() : [],
        roles: [],
        docs: [],
        flags: {},
        notes: [],
        sig: '',
        doc: '',
        cond: null,
        defsCount: 0,
        frontier: [],
        cuts: [],
        bodyRead: null,
        reads: [],
      };
      nodes.set(key, n);
    }
    if (docId && !n.docs.includes(docId)) n.docs.push(docId);
    if ((KIND_PRIORITY[r.kind] || 0) > (KIND_PRIORITY[n.kind] || 0)) n.kind = r.kind;
    if (r.line && !n.line && r.file && !n.ambiguous) n.line = r.line;
    return n;
  };

  // 2. ノード
  for (const d of docs) {
    for (const r of d.nodes) {
      const n = getNode(r, d.id);
      if (!n) continue;
      if (r.role && !n.roles.includes(r.role)) n.roles.push(r.role);
      if (r.entryGuess) n.flags.entryGuess = true;
      if (r.trivial) n.flags.trivial = true;
      if (r.notVisible) n.flags.notVisible = true;
      if (r.moved) n.flags.moved = true;
      if (r.sig && !n.sig) n.sig = r.sig;
      if (r.doc && !n.doc) n.doc = r.doc;
      if (r.note && !n.notes.some((x) => x.text === r.note)) n.notes.push({ text: r.note, doc: d.id, by: 'tool' });
      if (r.defsCount) n.defsCount = Math.max(n.defsCount, r.defsCount);
      if (r.cond && !n.cond) n.cond = r.cond;
      if (r.preview && !n.preview) n.preview = r.preview;
    }
    if (d.subject) {
      const n = getNode(d.subject, d.id);
      if (n && !n.roles.includes('subject')) n.roles.push('subject');
    }
  }

  // 3. 辺
  const edges = new Map();
  for (const d of docs) {
    for (const e of d.edges) {
      const a = getNode(e.from, d.id);
      const b = getNode(e.to, d.id);
      if (!a || !b) continue;
      const key = `${a.key}|${b.key}|${e.kind}`;
      let m = edges.get(key);
      if (!m) {
        m = {
          id: 'e' + hashStr(key),
          from: a.id,
          to: b.id,
          kind: e.kind,
          confidence: e.confidence || null,
          rated: !!e.confidence,
          disagree: false,
          whys: [],
          labels: [],
          evidence: [],
          docs: [],
          routes: [],
          count: 0,
          alternatives: 0,
          condOff: false,
          cond: false,
        };
        edges.set(key, m);
      } else if (e.confidence) {
        if (m.rated && m.confidence !== e.confidence) m.disagree = true;
        m.confidence = m.rated ? weakerConf(m.confidence, e.confidence) : e.confidence;
        m.rated = true;
      }
      if (e.why && !m.whys.includes(e.why)) m.whys.push(e.why);
      if (e.label && !m.labels.includes(e.label)) m.labels.push(e.label);
      if (!m.docs.includes(d.id)) m.docs.push(d.id);
      if (e.route) m.routes.push(e.route);
      if (e.alternatives) m.alternatives = Math.max(m.alternatives, e.alternatives);
      m.count = Math.max(m.count, e.count || 1);
      const ev = e.ev || { doc: d.id };
      const evKey = `${ev.doc}|${ev.file}|${ev.line}`;
      if (!m.evidence.some((x) => `${x.doc}|${x.file}|${x.line}` === evKey)) m.evidence.push(ev);
      if (hasCond(ev.cond)) m.cond = true;
      if (condOff(ev.cond)) m.condOff = true;
    }
  }
  // 片方の入力だけが「切れている」と言う辺は、切れていない証拠があれば condOff を外す
  for (const m of edges.values()) {
    if (m.condOff && m.evidence.some((ev) => !condOff(ev.cond) && ev.line)) m.condOff = false;
  }

  // 4. 先を見ていない所と、切った所
  const expandedUp = new Map(); // nodeKey -> Set(docId)
  const expandedDown = new Map();
  const mark = (map, key, docId) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(docId);
  };
  for (const d of docs) {
    const subjKey = d.subject ? keyOf(d.subject) : null;
    if (UP_EDGE_KINDS.has(d.kind)) {
      if (subjKey) mark(expandedUp, subjKey, d.id);
      for (const e of d.edges) mark(expandedUp, keyOf(e.to), d.id);
      for (const n of d.nodes) if (n.entryGuess) mark(expandedUp, keyOf(n), d.id);
    }
    if (DOWN_EDGE_KINDS.has(d.kind)) {
      if (subjKey) mark(expandedDown, subjKey, d.id);
      for (const e of d.edges) mark(expandedDown, keyOf(e.from), d.id);
    }
    if (d.kind === 'context' && subjKey) {
      mark(expandedUp, subjKey, d.id);
      mark(expandedDown, subjKey, d.id);
    }
  }
  // 入力ごとに「先を見ていない」と言っているノードと向き
  const frontierKeys = new Map(docs.map((d) => [d.id, new Set(d.cuts.filter((c) => c.type === 'frontier' && c.at).map((c) => `${c.dir}|${keyOf(c.at)}`))]));
  const cuts = [];
  const covered = []; // ほかの入力が先を聞いたので消した「未調査」（その入力を隠したら戻す）
  const cutIds = new Set();
  for (const d of docs) {
    for (const c of d.cuts) {
      const n = c.at ? getNode(c.at, d.id) : null;
      const cut = { id: 'c' + hashStr(`${d.id}|${c.type}|${c.at ? keyOf(c.at) : ''}|${c.dir}|${c.reason}`), type: c.type, node: n ? n.id : null, dir: c.dir || null, reason: c.reason, doc: d.id };
      if (cutIds.has(cut.id)) continue;
      cutIds.add(cut.id);
      if (c.type === 'frontier' && n) {
        const exp = (c.dir === 'up' ? expandedUp : expandedDown).get(n.key);
        // ほかの入力がこのノードの先を聞いていて、そこでは先を見ていないと言っていない
        const by = exp ? [...exp].filter((docId) => docId !== d.id && !frontierKeys.get(docId).has(`${c.dir}|${n.key}`)) : [];
        if (by.length) {
          covered.push({ ...cut, coveredBy: by });
          continue;
        }
      }
      cuts.push(cut);
      if (n) (c.type === 'frontier' ? n.frontier : n.cuts).push(cut.id);
    }
  }

  // 5. 本文を読んだか（ツールの答えに本文があるか、記録の reads に入っているか）
  const invDocs = docs.filter((d) => d.kind === 'investigation');
  const inv = invDocs.length ? invDocs[0].investigation : null;
  const bodies = [];
  for (const d of docs) {
    for (const b of d.bodies) {
      const n = getNode({ name: b.name, file: b.file, line: b.line }, null);
      bodies.push({ ...b, node: n ? n.id : null, doc: d.id });
      if (n) n.bodyRead = b.chunks.some((c) => c.elided) ? (n.bodyRead === 'full' ? 'full' : 'partial') : 'full';
    }
  }
  const unplaced = [];
  if (inv) {
    // 名前だけで指したときは、その名前のノードが 1 つ（同名で決まらないものでない）ときだけ付ける
    const byNameOnly = (name) => {
      const list = [...nodes.values()].filter((n) => n.name === name);
      return list.length === 1 && !list[0].ambiguous ? list : [];
    };
    for (const r of inv.reads) {
      const hit = new Set();
      for (const n of nodes.values()) {
        if (!n.file || n.ambiguous) continue;
        const byName = r.func && r.func === n.name && r.file === n.file;
        const byLine = r.file && n.file === r.file && n.line && n.line >= r.start && n.line <= r.end;
        if (byName || byLine) hit.add(n);
      }
      if (!hit.size && r.func && !r.file) for (const n of byNameOnly(r.func)) hit.add(n);
      for (const n of hit) {
        n.reads.push(r);
        if (!n.bodyRead) n.bodyRead = 'read';
      }
    }
    for (const note of inv.notes) {
      let hit = [];
      if (note.func && note.file) hit = [...nodes.values()].filter((n) => n.name === note.func && n.file === note.file);
      else if (note.func) hit = byNameOnly(note.func);
      else if (note.file && note.line) hit = [...nodes.values()].filter((n) => n.file === note.file && n.line === note.line);
      for (const n of hit) n.notes.push({ text: note.text, by: 'agent' });
      if (!hit.length) unplaced.push(note);
    }
  }

  // 6. 索引の新しさ
  const statusDocs = docs.filter((d) => d.kind === 'status');
  let freshness = 'unknown';
  const freshDetail = [];
  for (const d of statusDocs) {
    for (const [k, s] of Object.entries(d.freshness || {})) freshDetail.push({ index: k, state: s.state, builtAgo: s.builtAgo, doc: d.id });
  }
  if (statusDocs.some((d) => d.stale) || docs.some((d) => d.stale)) freshness = 'stale';
  else if (statusDocs.length) {
    // gtags の索引が無いと、答えは文字の検索だけから出ている。新しいとは言わない
    const bad = freshDetail.some((x) => (x.index === 'gtags' && (x.state === 'unknown' || x.state === 'missing')) || (x.index === 'ctags' && x.state === 'unknown'));
    freshness = bad ? 'unknown' : 'fresh';
  }
  const staleDocs = docs.filter((d) => d.stale).map((d) => d.id);
  const globalStale = statusDocs.some((d) => d.stale);
  for (const n of nodes.values()) {
    if (globalStale || n.docs.some((id) => staleDocs.includes(id))) n.flags.stale = true;
    if (n.ambiguous) n.flags.ambiguous = true;
  }
  const edgeList = [...edges.values()];
  for (const e of edgeList) if (globalStale || e.docs.some((id) => staleDocs.includes(id))) e.stale = true;

  // 7. 経路
  const routes = [];
  for (const d of docs) {
    for (const r of d.routes) {
      const stepNodes = r.steps.map((s) => {
        const n = getNode({ name: s.func, file: s.file }, null);
        return n ? n.id : null;
      });
      const hopEdges = [];
      for (let i = 0; i + 1 < r.steps.length; i++) {
        const e = edgeList.find((x) => x.routes.some((rr) => rr.id === r.id && rr.hop === i + 1));
        hopEdges.push(e ? e.id : null);
      }
      routes.push({ ...r, doc: d.id, nodes: stepNodes, edges: hopEdges });
    }
  }

  const root = opts.root || (inv && inv.root) || (docs.find((d) => d.root) || {}).root || '';
  const model = {
    version: 1,
    title: opts.title || (inv && inv.title) || defaultTitle(docs),
    titleOverride: opts.title || '',
    root,
    generated: opts.generated || '',
    docs: docs.map(slimDoc),
    nodes: [...nodes.values()],
    edges: edgeList,
    cuts,
    coveredFrontier: covered,
    unplacedNotes: unplaced,
    routes,
    bodies,
    structures: docs.filter((d) => d.structure).map((d) => ({ ...d.structure, doc: d.id })),
    logs: docs.filter((d) => d.logs).map((d) => ({ ...d.logs, doc: d.id })),
    impacts: docs.filter((d) => d.impact).map((d) => ({ ...d.impact, doc: d.id, subject: d.subject ? d.subject.name : '' })),
    investigation: inv,
    explains: [],
    review: (docs.find((d) => d.review) || {}).review || null,
    extraInvestigations: invDocs.slice(1).map((d) => d.id),
    freshness: { state: freshness, detail: freshDetail, staleDocs, fromStatus: statusDocs.length > 0 },
    trust: null,
    lint: [],
    attention: [],
  };
  model.explains = docs.filter((d) => d.explain).map((d) => ({ ...resolveExplain(d.explain, model), doc: d.id, name: d.name }));
  model.lint = lintModel(model, docs);
  model.trust = trustSummary(model);
  model.attention = attentionList(model);
  return model;
}

function defaultTitle(docs) {
  const t = docs.filter((d) => d.kind !== 'status' && d.title).map((d) => d.title);
  if (!t.length) return 'AgentFindings';
  return t.length === 1 ? t[0] : `${t[0]} ほか ${t.length - 1} 件`;
}

// 画面に渡す doc（raw は「入力」の欄で見せるので残す。大きすぎる文字は切る）
function slimDoc(d) {
  // 包みも含めた元の文字を残す（画面でファイルを足すとき、これを読み直す）
  let rawText = typeof d.sourceText === 'string' ? d.sourceText : typeof d.raw === 'string' ? d.raw : JSON.stringify(d.raw, null, 2);
  const limit = 400000;
  const rawCut = rawText.length > limit;
  if (rawCut) rawText = rawText.slice(0, limit);
  return {
    id: d.id,
    name: d.name,
    kind: d.kind,
    command: d.command,
    at: d.at,
    title: d.title,
    subject: d.subject ? d.subject.name : '',
    notices: d.notices,
    warnings: d.warnings,
    stale: d.stale,
    freshness: d.freshness,
    sections: d.sections,
    types: d.types || [],
    counts: { nodes: d.nodes.length, edges: d.edges.length, cuts: d.cuts.filter((c) => c.type === 'cut').length, frontier: d.cuts.filter((c) => c.type === 'frontier').length },
    locations: d.locations,
    rawText,
    rawCut,
    // 解説が指す図の中身（画面でファイルを足して読み直すときに要る）
    ...(d.assets ? { assets: d.assets } : {}),
  };
}

export function trustSummary(model) {
  const t = {
    edges: model.edges.length,
    high: 0,
    medium: 0,
    low: 0,
    unrated: 0,
    pointer: 0,
    condOff: 0,
    disagree: 0,
    ambiguous: model.nodes.filter((n) => n.ambiguous).length,
    cuts: model.cuts.filter((c) => c.type === 'cut').length,
    frontier: model.cuts.filter((c) => c.type === 'frontier').length,
    failedSections: 0,
    partialSections: 0,
    warnings: 0,
    errors: 0,
    lintWarn: model.lint.filter((l) => l.level === 'warn').length,
    lintError: model.lint.filter((l) => l.level === 'error').length,
    stale: model.freshness.state,
    weakestRoute: null,
    claims: {},
    unverifiedClaims: 0,
  };
  for (const e of model.edges) {
    if (!e.rated) t.unrated++;
    else t[e.confidence]++;
    if (e.kind === 'pointer' || e.kind === 'table' || e.kind === 'callback') t.pointer++;
    if (e.condOff) t.condOff++;
    if (e.disagree) t.disagree++;
  }
  for (const d of model.docs) {
    for (const s of d.sections) {
      if (s.state === 'failed') t.failedSections++;
      if (s.state === 'partial') t.partialSections++;
    }
    t.warnings += d.warnings.length;
    t.errors += d.notices.filter((n) => n.level === 'error').length;
  }
  for (const r of model.routes) {
    if (!r.found) continue;
    if (!t.weakestRoute || confRank(r.confidence) < confRank(t.weakestRoute)) t.weakestRoute = r.confidence || 'unrated';
  }
  if (model.investigation) {
    for (const c of model.investigation.claims) t.claims[c.status] = (t.claims[c.status] || 0) + 1;
    t.unverifiedClaims = model.lint.filter((l) => l.code === 'verified-without-evidence').length;
  }
  return t;
}

// 上流（呼び出し元の側）・下流（呼び出し先の側）に辿れるノードと辺。
// 「影響」ではなく、図に描いてある矢印を辿っただけの範囲。
export function reach(model, startId, dir, opts = {}) {
  const out = new Map();
  for (const e of model.edges) {
    if (opts.hidden && opts.hidden.has(e.id)) continue;
    const a = dir === 'up' ? e.to : e.from;
    const b = dir === 'up' ? e.from : e.to;
    if (!out.has(a)) out.set(a, []);
    out.get(a).push({ next: b, edge: e.id });
  }
  const seen = new Map([[startId, 0]]);
  const edgeSet = new Set();
  const queue = [startId];
  let maxHops = 0;
  while (queue.length) {
    const cur = queue.shift();
    const h = seen.get(cur);
    for (const { next, edge } of out.get(cur) || []) {
      edgeSet.add(edge);
      if (!seen.has(next)) {
        seen.set(next, h + 1);
        maxHops = Math.max(maxHops, h + 1);
        queue.push(next);
      }
    }
  }
  return { nodes: [...seen.keys()], edges: [...edgeSet], maxHops };
}

export function nodeById(model, id) {
  return model.nodes.find((n) => n.id === id) || null;
}

export function docName(model, id) {
  const d = model.docs.find((x) => x.id === id);
  return d ? d.name : id;
}
