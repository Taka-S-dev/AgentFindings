// 入力 1 つ（コードを読む CLI の --json の答え、Mermaid、調査の記録）を、
// 画面が使う共通の形（doc）にする。
//
// doc の形:
//   { id, name, kind, command, title, subject, nodes, edges, cuts, notices,
//     warnings, stale, freshness, sections, routes, bodies, structure, logs,
//     locations, root, raw }
//
//   nodes / edges の端は「参照」: { name, file?, line?, kind? }。同じ関数を
//   1 つのノードにまとめるのは model.js がする（ここでは決めない）。
//   edges[].confidence は入力に書いてある確かさだけ。書いていなければ null
//   （未評価）。ここで確かさを作らない。
//   cuts は「切った所」（type: 'cut'）と「先を見ていない所」（type: 'frontier'）。
//
// 欄の意味はコードを読む CLI の JSON に合わせている。知らない欄は無視し、
// 知らない形の入力は kind: 'unknown' にして図に入れない。

import { arr, str, num, isObj, normPath, clip, normConf, formatOf } from './util.js';
import { parseMermaid, splitMermaidLabel } from './mermaid.js';
import { normalizeInvestigation, isInvestigation } from './investigation.js';
import { normalizeExplain, isExplain } from './explain.js';

// 入力の種類を、欄の組み合わせで見分ける。
export function detectKind(v) {
  if (typeof v === 'string') {
    return /^\s*(---[\s\S]*?---\s*)?(%%.*\n\s*)*(flowchart|graph)\s/m.test(v) ? 'mermaid' : 'unknown';
  }
  if (!isObj(v)) return 'unknown';
  if (isInvestigation(v)) return 'investigation';
  if (isExplain(v)) return 'explain';
  if (formatOf(v).startsWith('review/')) return 'review';
  if (isObj(v.gtags) && 'rg' in v) return 'status';
  if ('caller' in v && Array.isArray(v.callees)) return 'callees';
  if ('from' in v && 'to' in v && Array.isArray(v.paths)) return 'paths';
  if ('from' in v && 'to' in v && Array.isArray(v.path)) return 'path';
  if ('func' in v && isObj(v.def) && ('body' in v || 'sections' in v)) return 'context';
  if ('word' in v && Array.isArray(v.levels)) return 'impact';
  if ('word' in v && Array.isArray(v.callers)) return 'callers';
  if ('word' in v && Array.isArray(v.refs)) return 'refs';
  if ('text' in v && Array.isArray(v.hits) && 'pieces' in v) return 'logsite';
  if ('built' in v && ('edges' in v || 'focus' in v || 'edge' in v)) return 'structure';
  if (Array.isArray(v.seeds) && Array.isArray(v.funcs)) return 'diffimpact';
  if ('member' in v && (Array.isArray(v.targets) || Array.isArray(v.untyped))) return 'targets';
  return 'unknown';
}

// 入力の包み: { "agentfindings": "input/1", "command": "...", "result": ... }
// エージェントが答えに出したコマンドを残したいときに使う。
export function unwrapInput(v) {
  if (formatOf(v).startsWith('input/') && 'result' in v) {
    return { command: str(v.command), at: str(v.at), result: v.result };
  }
  return { command: '', at: '', result: v };
}

function newDoc(id, name, kind, raw) {
  return {
    id,
    name,
    kind,
    command: '',
    at: '',
    title: '',
    subject: null,
    nodes: [],
    edges: [],
    cuts: [],
    notices: [],
    warnings: [],
    stale: null,
    freshness: null,
    sections: [],
    routes: [],
    bodies: [],
    structure: null,
    logs: null,
    locations: [],
    root: '',
    raw,
    investigation: null,
    explain: null,
  };
}

function ref(name, file, line, kind) {
  const r = { name: str(name) };
  if (file) r.file = normPath(file);
  if (line) r.line = line;
  if (kind) r.kind = kind;
  return r;
}

function addLoc(doc, file, line, end) {
  if (!file || !line) return;
  doc.locations.push(end && end > line ? { file: normPath(file), line, end } : { file: normPath(file), line });
}

function notice(doc, level, text) {
  if (text) doc.notices.push({ level, text });
}

// 2 行以上あり、空でない行がどれも 1 つの JSON として読めるか（先の 50 行だけ見る）
function isJsonLines(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 50);
  if (lines.length < 2) return false;
  try {
    for (const l of lines) JSON.parse(l);
    return true;
  } catch {
    return false;
  }
}

// 入力 1 つを読む。text は文字のまま（JSON か Mermaid）。
export function normalizeText(id, name, text, opts = {}) {
  let value;
  const t = str(text);
  const trimmed = t.trim();
  if (!trimmed) {
    const doc = newDoc(id, name, 'unknown', t);
    notice(doc, 'error', '空のファイル（コマンドが途中で止まったのかもしれない）');
    return doc;
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      value = JSON.parse(trimmed);
    } catch (e) {
      const doc = newDoc(id, name, 'unknown', t);
      if (isJsonLines(trimmed)) {
        // rg --json などの、1 行に 1 つずつ並ぶ形。どこを見ればよいかを言う（構文の位置だけでは直せない）
        notice(doc, 'error', '1 行に JSON が 1 つずつ並ぶ形（JSON Lines。rg --json の出力など）は読めない。検索で見つけた行は、調査の記録の主張の根拠（evidence の file・line）に書く。書き方は docs/investigation-format.md、ひな形は agentfindings new');
      } else notice(doc, 'error', `JSON として読めない: ${e.message}`);
      return doc;
    }
  } else {
    value = t;
  }
  const doc = normalizeValue(id, name, value, opts);
  doc.sourceText = t; // 包みも含めた元の文字（画面でファイルを足すときに読み直す）
  return doc;
}

// 知らない確かさの値を未評価にし、そのことを知らせる
function confOf(doc, v) {
  const c = normConf(v);
  if (v != null && v !== '' && !c && !doc.badConf) {
    doc.badConf = true;
    notice(doc, 'warn', `知らない確かさの値（${String(v).slice(0, 20)}）は未評価として扱った`);
  }
  return c;
}

// opts.assets: 解説が指す図のファイル（名前 → 中身）。読んだ側（build）が渡す
export function normalizeValue(id, name, value, opts = {}) {
  const { command, at, result } = unwrapInput(value);
  const kind = detectKind(result);
  const doc = newDoc(id, name, kind, result);
  doc.command = command;
  doc.at = at;
  try {
    switch (kind) {
      case 'callers': normCallers(doc, result); break;
      case 'callees': normCallees(doc, result); break;
      case 'path': normPath1(doc, result); break;
      case 'paths': normPaths(doc, result); break;
      case 'context': normContext(doc, result); break;
      case 'impact': normImpact(doc, result); break;
      case 'refs': normRefs(doc, result); break;
      case 'targets': normTargets(doc, result); break;
      case 'logsite': normLogsite(doc, result); break;
      case 'structure': normStructure(doc, result); break;
      case 'status': normStatus(doc, result); break;
      case 'diffimpact': normDiffImpact(doc, result); break;
      case 'mermaid': normMermaid(doc, result); break;
      case 'investigation': normalizeInvestigation(doc, result); break;
      case 'explain': normalizeExplain(doc, result, opts.assets); break;
      case 'review': normReview(doc, result); break;
      default:
        doc.title = name;
        notice(doc, 'warn', '形を知らない入力。図には入れず、「入力」の欄に中身だけ出す');
    }
  } catch (e) {
    notice(doc, 'error', `読み取りの途中で失敗した: ${e && e.message ? e.message : e}`);
  }
  if (isObj(result)) commonFields(doc, result);
  return doc;
}

// どの答えにもありうる欄: warnings（索引が古いなど）、hint。
function commonFields(doc, v) {
  for (const w of arr(v.warnings)) {
    if (typeof w !== 'string') continue;
    doc.warnings.push(w);
    if (/stale|古い/i.test(w)) doc.stale = true;
  }
  if (typeof v.hint === 'string' && v.hint && doc.kind !== 'status') notice(doc, 'info', v.hint);
}

// ---- callers ----

function edgeKindForCaller(row) {
  if (row.table) return 'table';
  if (row.through) return 'pointer';
  if (row.param) return 'callback';
  if (row.via_macro) return 'macro';
  if (row.indirect) return 'pointer';
  return 'call';
}

function callerEvidence(doc, row) {
  const ev = { doc: doc.id, file: normPath(row.file), line: row.call_line || 0, text: str(row.text) };
  if (arr(row.when).length) ev.when = row.when;
  if (isObj(row.cond)) ev.cond = row.cond;
  if (arr(row.held).length) ev.held = row.held;
  if (row.arg) ev.arg = row.arg;
  if (row.via_macro) ev.via_macro = row.via_macro;
  if (row.through) ev.through = row.through;
  if (row.param) ev.param = row.param;
  if (row.reaches) ev.reaches = row.reaches;
  if (isObj(row.slot)) ev.slot = row.slot;
  if (row.written_by) ev.written_by = row.written_by;
  const more = arr(row.more_calls);
  if (more.length) ev.more = more.map((m) => ({ line: m.call_line, text: str(m.text), when: arr(m.when) }));
  return ev;
}

function callerLabel(row) {
  if (row.through) return '->' + row.through.replace(/^\./, '');
  if (row.table && isObj(row.slot)) return `表 .${str(row.slot.member)}`;
  if (row.table) return '表';
  if (row.param) return `引数 #${row.param}`;
  if (row.via_macro) return `macro ${row.via_macro}`;
  return '';
}

// callers の行の stop（上へ辿るのを止めた理由の符号）を、切った所・先を見ていない所に分ける。
// null は図に何も足さない（visited はほかの所で出ている）。
function callersStop(stop, depth) {
  switch (stop) {
    case undefined:
    case null:
    case '':
    case 'visited':
      return null;
    case 'depth':
      return { type: 'frontier', reason: `深さ ${depth} の上限で止めた。これより上の呼び出し元はまだ調べていない` };
    case 'registration':
      return { type: 'frontier', reason: '関数ポインタの表などへの登録。ここから上は、表を通した呼び出しを手で追う' };
    case 'macro_written':
      return { type: 'frontier', reason: '関数形のマクロで書かれている。これより上の呼び出し元は名前では探せない' };
    case 'fanout':
      return { type: 'cut', reason: '上へ辿る関数の数か時間の上限で止めた。これより上は辿っていない' };
    case 'no_callers':
      return { entry: true, reason: '呼び出し元が見つからない（入口か、関数ポインタだけで呼ばれるのかもしれない）' };
    case 'unused_table':
      return { entry: true, reason: 'この表を使っている所が見つからない' };
    default:
      return { type: 'cut', reason: `上へ辿るのを止めた（${stop}）` };
  }
}

function calleesStop(stop) {
  switch (stop) {
    case 'depth':
      return { type: 'frontier', reason: '深さの上限で止めた。この先（中で呼んでいるもの）はまだ調べていない' };
    case 'no_definition':
      return { type: 'frontier', reason: '定義がソースの中に見つからない（ライブラリやシステムの関数かもしれない）' };
    case 'unreadable':
      return { type: 'cut', reason: 'ツールが関数の中を読めなかった' };
    case undefined:
    case null:
    case '':
    case 'visited':
    case 'not_a_function':
    case 'trivial':
    case 'not_visible':
      return null;
    default:
      return { type: 'cut', reason: `下へ辿るのを止めた（${stop}）` };
  }
}

function normCallers(doc, v) {
  const depth = num(v.depth) || 1;
  const target = ref(v.word, '', 0, 'func');
  doc.subject = target;
  doc.title = `callers of ${v.word}` + (depth > 1 ? `（深さ ${depth}）` : '');
  doc.nodes.push({ ...target, role: 'subject' });

  const walk = (rows, to, level) => {
    for (const row of arr(rows)) {
      if (!isObj(row)) continue;
      const isScope = !row.func;
      const name = isScope ? `(file scope) ${row.file}` : row.func;
      const kind = row.table ? 'table' : row.written_by ? 'macro' : isScope ? 'table' : 'func';
      const from = ref(name, row.file, row.line || 0, kind);
      const node = { ...from };
      if (row.written_by) node.note = `関数形のマクロで書かれている（${row.written_by}）。これより上は名前では探せない`;
      doc.nodes.push(node);
      // 届く定義のファイルが分かれば、呼ばれる側の参照をそのファイルに絞る
      let toRef = to;
      if (level === 1 && row.reaches) {
        const guessed = row.reaches.endsWith('?');
        toRef = { ...to, file: normPath(row.reaches.replace(/\?$/, '')) };
        if (guessed) toRef.guessFile = true;
      }
      const ev = callerEvidence(doc, row);
      const e = {
        from,
        to: toRef,
        kind: edgeKindForCaller(row),
        confidence: null,
        label: callerLabel(row),
        ev,
        count: 1 + arr(row.more_calls).length,
      };
      if (row.reaches && row.reaches.endsWith('?')) e.why = `同じ名前の定義が複数あり、届く先（${row.reaches.replace(/\?$/, '')}）は近さで選んだだけ。リンクの仕方で決まる`;
      doc.edges.push(e);
      addLoc(doc, row.file, row.call_line);
      addLoc(doc, row.file, row.line);
      for (const m of arr(row.more_calls)) addLoc(doc, row.file, m.call_line);
      const st = callersStop(row.stop, depth);
      if (st && st.entry) doc.nodes.push({ ...from, entryGuess: true, note: st.reason });
      else if (st) doc.cuts.push({ type: st.type, at: from, dir: 'up', reason: st.reason });
      if (arr(row.callers).length) {
        walk(row.callers, from, level + 1);
      } else if (!row.stop && !row.table && !row.written_by) {
        if (level >= depth) {
          doc.cuts.push({ type: 'frontier', at: from, dir: 'up', reason: `深さ ${depth} までしか調べていない。これより上の呼び出し元は未調査` });
        } else {
          doc.nodes.push({ ...from, entryGuess: true });
        }
      }
    }
  };
  walk(v.callers, target, 1);

  if (v.truncated) doc.cuts.push({ type: 'cut', at: target, dir: 'up', reason: '呼び出し元の一覧を上限で打ち切った（全部ではない）' });
  if (v.fanout) doc.cuts.push({ type: 'cut', at: target, dir: 'up', reason: '上へ辿る関数の数の上限に達して、残りを辿らなかった' });
  if (v.macro_cut) doc.cuts.push({ type: 'cut', at: target, dir: 'up', reason: 'ラッパーマクロの呼び出し元を時間の上限で調べきれなかった' });
  if (num(v.dropped)) notice(doc, 'info', `名前は合うが、別のファイルの同名の static に届く呼び出しを ${v.dropped} 件外した`);
  if (num(v.compiled_out)) notice(doc, 'info', `ビルドの設定で無効な行を ${v.compiled_out} 件除いた`);
  if (num(v.unsure)) notice(doc, 'warn', `表のメンバーを呼んでいる所のうち、受け手の型を辿れなかった ${v.unsure} 件は数えていない`);
  if (!arr(v.callers).length) notice(doc, 'info', '呼び出し元は見つからなかった（関数ポインタ経由の呼び出しは見えないことがある）');
  notice(doc, 'info', 'callers の行には確かさの欄が無い。辺はすべて「未評価」として描く');
}

// ---- callees ----

function calleeTarget(c, from) {
  // 引数の関数ポインタは、どの関数の引数かで分ける（別の関数の同じ名前の引数をまとめない）
  if (c.param) return ref(`${from.name} の引数 #${c.param}（${c.name}）`, from.file, 0, 'param');
  const kind = c.macro ? 'macro' : c.non_callable ? 'type' : 'func';
  const d = isObj(c.def) ? c.def : {};
  return ref(c.name, d.file, d.line, kind);
}

function calleeEdgeKind(c) {
  if (c.param) return 'callback';
  if (c.via) return 'pointer';
  if (c.via_macro) return 'macro';
  return 'call';
}

function addCallee(doc, from, c, level, depth) {
  const to = calleeTarget(c, from);
  const node = { ...to };
  if (c.trivial) node.trivial = true;
  if (c.not_visible) node.notVisible = true;
  if (c.sig) node.sig = c.sig;
  if (num(c.defs) > 1) node.defsCount = c.defs;
  if (c.preview) node.preview = c.preview;
  doc.nodes.push(node);
  const ev = { doc: doc.id, file: from.file || '', line: c.call_line || 0, text: str(c.text) };
  if (arr(c.when).length) ev.when = c.when;
  if (isObj(c.cond)) ev.cond = c.cond;
  if (c.via_macro) ev.via_macro = c.via_macro;
  if (c.via) ev.via = c.via;
  if (arr(c.from).length) ev.from = c.from;
  const e = {
    from,
    to,
    kind: calleeEdgeKind(c),
    confidence: confOf(doc, c.confidence),
    label: c.via ? `via ${c.via}` : c.param ? `引数 #${c.param}` : c.via_macro ? `macro ${c.via_macro}` : '',
    ev,
  };
  const why = [];
  if (c.why) why.push(c.why);
  if (c.not_visible) why.push('選んだ定義はこの呼び出しから見えない（ほかのファイルの static など）');
  if (num(c.defs) > 1) why.push(`定義の候補が ${c.defs} 個ある`);
  if (why.length) e.why = why.join('。');
  doc.edges.push(e);
  addLoc(doc, from.file, c.call_line);
  if (isObj(c.def)) addLoc(doc, c.def.file, c.def.line);
  const st = calleesStop(c.stop);
  if (st) doc.cuts.push({ type: st.type, at: to, dir: 'down', reason: st.reason });
  if (c.param) {
    doc.cuts.push({ type: 'frontier', at: to, dir: 'down', reason: `呼んでいるのは引数 #${c.param} の関数ポインタ。行き先は呼び出し元が渡す値で決まる（callers --arg ${c.param} で見る）` });
  }
  if (arr(c.children).length) {
    for (const ch of c.children) if (isObj(ch)) addCallee(doc, to, ch, level + 1, depth);
  } else if (c.follow && !c.stop && !c.param && level >= depth) {
    doc.cuts.push({ type: 'frontier', at: to, dir: 'down', reason: 'この先（中で呼んでいるもの）はまだ調べていない' });
  }
  for (const ic of arr(c.indirect)) addIndirect(doc, to, ic);
}

function addIndirect(doc, from, ic) {
  if (!isObj(ic)) return;
  const label = (ic.pointer ? '' : '->') + str(ic.name);
  const targets = arr(ic.targets);
  addLoc(doc, from.file, ic.call_line);
  if (!ic.resolved || !targets.length) {
    const ghost = ref(`${label} の行き先`, '', 0, 'unknown');
    doc.nodes.push({ ...ghost });
    doc.edges.push({
      from,
      to: ghost,
      kind: 'pointer',
      confidence: null,
      label,
      ev: { doc: doc.id, file: from.file || '', line: ic.call_line || 0, text: str(ic.text), receiver: ic.receiver, struct: ic.struct },
      why: ic.resolved ? '行き先が見つからなかった' : '行き先を引いていない',
    });
    doc.cuts.push({ type: 'frontier', at: ghost, dir: 'down', reason: `関数ポインタ ${label} の行き先は${ic.resolved ? '見つからなかった' : '引いていない'}（targets で引く）` });
    return;
  }
  for (const t of targets) {
    const to = ref(t, '', 0, 'func');
    doc.nodes.push({ ...to });
    doc.edges.push({
      from,
      to,
      kind: 'pointer',
      confidence: null,
      label,
      ev: { doc: doc.id, file: from.file || '', line: ic.call_line || 0, text: str(ic.text), receiver: ic.receiver, struct: ic.struct, table: ic.table },
      why: `関数ポインタ ${label} に入れている所から引いた候補の 1 つ。実際にどれが呼ばれるかは実行時に決まる`,
      alternatives: targets.length,
    });
  }
  if (num(ic.total) > targets.length) {
    doc.cuts.push({ type: 'cut', at: from, dir: 'down', reason: `${label} の行き先 ${ic.total} 件のうち ${targets.length} 件だけ出ている` });
  }
  if (num(ic.untyped)) notice(doc, 'warn', `${label}: 型を辿れずに数えた行き先が ${ic.untyped} 件ある`);
}

function normCallees(doc, v) {
  const depth = num(v.depth) || 1;
  const subject = ref(v.caller, v.file, v.line, 'func');
  doc.subject = subject;
  doc.title = `callees of ${v.caller}` + (depth > 1 ? `（深さ ${depth}）` : '');
  doc.nodes.push({ ...subject, role: 'subject' });
  addLoc(doc, v.file, v.line, v.end_line);
  for (const c of arr(v.callees)) if (isObj(c)) addCallee(doc, subject, c, 1, depth);
  for (const ic of arr(v.indirect)) addIndirect(doc, subject, ic);
  if (v.truncated) doc.cuts.push({ type: 'cut', at: subject, dir: 'down', reason: '呼び出し先の一覧を上限で打ち切った（全部ではない）' });
  if (num(v.compiled_out)) notice(doc, 'info', `ビルドの設定で無効な呼び出しを ${v.compiled_out} 件除いた`);
  if (isObj(v.excluded)) {
    const parts = [];
    for (const [k, val] of Object.entries(v.excluded)) {
      const n = Array.isArray(val) ? val.length : num(val);
      if (n) parts.push(`${k === 'macros' ? 'マクロ' : k === 'non_callable' ? '呼べない名前' : k} ${n}`);
    }
    if (parts.length) notice(doc, 'info', `一覧から外したもの: ${parts.join('、')}`);
  }
}

// ---- path ----

function routeFrom(doc, p, index) {
  const steps = arr(p.path).filter(isObj);
  const route = {
    id: `${doc.id}.r${index}`,
    from: str(p.from),
    to: str(p.to),
    found: !!p.found,
    confidence: confOf(doc, p.confidence),
    weakest: num(p.weakest),
    hops: num(p.hops),
    visited: num(p.visited),
    truncated: !!p.truncated,
    viaPointers: !!p.via_pointers,
    hint: str(p.hint),
    compiledOut: num(p.compiled_out),
    steps: [],
    boundaries: arr(p.boundaries).filter(isObj).map((b) => ({ func: str(b.func), file: normPath(b.file), line: num(b.line), member: str(b.member), text: str(b.text) })),
  };
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    route.steps.push({
      func: str(s.func),
      file: normPath(s.file),
      line: num(s.call_line),
      text: str(s.text),
      via: str(s.via),
      cond: isObj(s.cond) ? s.cond : null,
      confidence: confOf(doc, s.confidence),
      why: str(s.why),
    });
    addLoc(doc, s.file, s.call_line);
  }
  return route;
}

function addRoute(doc, route) {
  doc.routes.push(route);
  const steps = route.steps;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const node = { ...ref(s.func, s.file, 0, 'func') };
    if (i === 0) node.role = 'from';
    if (i === steps.length - 1) node.role = 'to';
    doc.nodes.push(node);
    if (i + 1 < steps.length) {
      const n = steps[i + 1];
      const ev = { doc: doc.id, file: s.file, line: s.line, text: s.text };
      if (s.cond) ev.cond = s.cond;
      if (s.via) ev.via = s.via;
      doc.edges.push({
        from: ref(s.func, s.file, 0, 'func'),
        to: ref(n.func, n.file, 0, 'func'),
        kind: s.via ? 'pointer' : 'call',
        confidence: s.confidence,
        why: s.why || undefined,
        label: s.via ? s.via : '',
        ev,
        route: { id: route.id, hop: i + 1 },
      });
    }
  }
  if (route.truncated) {
    doc.cuts.push({ type: 'cut', at: ref(route.from, steps[0] ? steps[0].file : '', 0, 'func'), dir: 'down', reason: `経路の探索を途中で打ち切った（${route.visited} 個の関数を見た）。ほかの経路は見つけきれていない` });
  }
  if (!route.found) {
    const from = ref(route.from, '', 0, 'func');
    doc.nodes.push({ ...from, role: 'from' });
    doc.nodes.push({ ...ref(route.to, '', 0, 'func'), role: 'to' });
    for (const b of route.boundaries) {
      const bn = ref(b.func, b.file, 0, 'func');
      doc.nodes.push({ ...bn });
      doc.cuts.push({ type: 'frontier', at: bn, dir: 'down', reason: `静的に辿れる呼び出しが関数ポインタ .${b.member.replace(/^\./, '')} で途切れた（${b.file}:${b.line}）` });
      addLoc(doc, b.file, b.line);
    }
    notice(doc, 'warn', `${route.from} から ${route.to} への経路は見つからなかった。「無い」ではなく「直接の呼び出しでは見えない」`);
  }
  if (route.compiledOut) notice(doc, 'info', `ビルドの設定で無効な呼び出しを ${route.compiledOut} 件使わなかった`);
}

function normPath1(doc, v) {
  doc.title = `path ${v.from} → ${v.to}`;
  const r = routeFrom(doc, v, 0);
  addRoute(doc, r);
  doc.subject = ref(v.to, '', 0, 'func');
  if (r.viaPointers) notice(doc, 'warn', '直接の呼び出しだけでは届かず、関数ポインタを辿って見つけた経路');
  notice(doc, 'info', '経路はコードの中のつながり。実行されることの証明ではない');
}

function normPaths(doc, v) {
  doc.title = `paths ${v.from} → ${v.to}（${arr(v.paths).length} 本）`;
  arr(v.paths).filter(isObj).forEach((p, i) => addRoute(doc, routeFrom(doc, p, i)));
  doc.subject = ref(v.to, '', 0, 'func');
  if (v.truncated) doc.cuts.push({ type: 'cut', at: ref(v.from, '', 0, 'func'), dir: 'down', reason: `ほかの経路の探索を上限で打ち切った（${num(v.searches)} 回探した）` });
  if (!arr(v.paths).length) notice(doc, 'warn', '経路は見つからなかった');
  notice(doc, 'info', '経路はコードの中のつながり。実行されることの証明ではない');
}

// ---- context ----

function normContext(doc, v) {
  const d = isObj(v.def) ? v.def : {};
  const subject = ref(v.func, d.file, d.line, d.kind === 'macro' ? 'macro' : 'func');
  doc.subject = subject;
  doc.title = `context ${v.func}`;
  const node = { ...subject, role: 'subject' };
  if (d.sig) node.sig = d.sig;
  if (d.doc) node.doc = d.doc;
  if (d.healed) node.note = '索引の行が動いていたので、文字で探し直した位置';
  if (d.moved) node.moved = true;
  if (num(v.defs) > 1) node.defsCount = v.defs;
  if (isObj(v.cond)) node.cond = v.cond;
  doc.nodes.push(node);
  addLoc(doc, d.file, d.line);
  const chunks = arr(v.body).filter(isObj).map((b) => ({ start: num(b.start_line), end: num(b.end_line), text: str(b.text), elided: !!b.elided }));
  if (chunks.length) {
    doc.bodies.push({ name: v.func, file: normPath(d.file), line: num(d.line), lines: num(v.lines), chunks });
    for (const c of chunks) if (!c.elided) addLoc(doc, d.file, c.start, c.end);
    const skipped = chunks.filter((c) => c.elided);
    if (skipped.length) {
      const n = skipped.reduce((s, c) => s + (c.end - c.start + 1), 0);
      notice(doc, 'info', `本文の ${n} 行（${skipped.length} か所）はツールが省略している（呼び出しと return の行だけ残した）`);
    }
  }
  for (const c of arr(v.callees)) if (isObj(c)) addCallee(doc, subject, c, 1, 1);
  for (const h of arr(v.through)) {
    if (!isObj(h)) continue;
    const label = h.struct ? `struct ${h.struct}` : '関数ポインタ';
    for (const t of arr(h.targets)) {
      const to = ref(t, '', 0, 'func');
      doc.nodes.push({ ...to });
      doc.edges.push({
        from: subject,
        to,
        kind: 'pointer',
        confidence: null,
        label: '→ptr',
        ev: { doc: doc.id, file: normPath(d.file), line: num(h.line), text: str(h.call), struct: h.struct },
        why: `${label} の関数ポインタに入れている所から引いた候補の 1 つ。実際にどれが呼ばれるかは実行時に決まる`,
        alternatives: arr(h.targets).length,
      });
    }
    addLoc(doc, d.file, h.line);
  }
  for (const row of arr(v.callers)) {
    if (!isObj(row)) continue;
    const from = ref(row.func || `(file scope) ${row.file}`, row.file, row.line, row.table ? 'table' : 'func');
    doc.nodes.push({ ...from });
    doc.edges.push({ from, to: subject, kind: edgeKindForCaller(row), confidence: null, label: callerLabel(row), ev: callerEvidence(doc, row), count: 1 + arr(row.more_calls).length });
    addLoc(doc, row.file, row.call_line);
    doc.cuts.push({ type: 'frontier', at: from, dir: 'up', reason: 'context は 1 段上の呼び出し元しか出さない。これより上はまだ調べていない' });
  }
  doc.types = arr(v.types).filter(isObj).map((t) => ({ name: str(t.name), file: isObj(t.def) ? normPath(t.def.file) : '', line: isObj(t.def) ? num(t.def.line) : 0, members: num(t.members), funcPtrs: num(t.func_ptrs) }));
  doc.sections = arr(v.sections).filter(isObj).map((s) => ({ name: str(s.name), state: str(s.state), reason: str(s.reason) }));
  for (const s of doc.sections) {
    if (s.state === 'partial') doc.cuts.push({ type: 'cut', at: subject, dir: s.name === 'callers' ? 'up' : 'down', reason: `${s.name} は一部だけ: ${s.reason || '理由は書かれていない'}` });
    if (s.state === 'failed') notice(doc, 'error', `${s.name} は読めなかった: ${s.reason || '理由は書かれていない'}。空の一覧は「無い」ではない`);
  }
  if (v.truncated && !doc.sections.some((s) => s.state === 'partial')) doc.cuts.push({ type: 'cut', at: subject, dir: null, reason: '出力の一部を打ち切った' });
}

// ---- impact ----

function normImpact(doc, v) {
  const subject = ref(v.word, arr(v.defs)[0] ? arr(v.defs)[0].file : '', arr(v.defs)[0] ? arr(v.defs)[0].line : 0, v.kind === 'func' || !v.kind ? 'func' : v.kind);
  doc.subject = subject;
  doc.title = `impact ${v.word}`;
  doc.nodes.push({ ...subject, role: 'subject' });
  if (arr(v.defs).length > 1) notice(doc, 'warn', `${v.word} の定義が ${v.defs.length} 個ある`);
  // 名前ごとの関数（同じ名前が別のファイルにあれば複数）。via が指す先を決めるのに使う
  const byName = new Map([[str(v.word), [subject]]]);
  const viaRef = (name) => {
    const list = byName.get(str(name)) || [];
    return list.length === 1 ? list[0] : ref(name, '', 0, 'func');
  };
  const levels = arr(v.levels).filter(isObj).sort((a, b) => num(a.depth) - num(b.depth));
  const maxDepth = levels.length ? num(levels[levels.length - 1].depth) : 0;
  const seen = new Set();
  for (const lv of levels) {
    for (const f of arr(lv.funcs)) {
      if (!isObj(f)) continue;
      const from = ref(f.func, f.file, f.line, f.table ? 'table' : 'func');
      const node = { ...from };
      if (f.entry) node.entryGuess = true;
      if (f.pointer_only) node.note = '呼び出し元は関数ポインタの登録しか見つからない。ここから先は表を通した呼び出しを手で追う';
      doc.nodes.push(node);
      const to = viaRef(f.via);
      const ev = { doc: doc.id, file: normPath(f.file), line: num(f.call_line), text: '' };
      if (isObj(f.cond)) ev.cond = f.cond;
      if (f.how) ev.how = f.how;
      doc.edges.push({
        from,
        to,
        kind: f.table ? 'table' : f.how && f.how.startsWith('calls ->') ? 'pointer' : f.how ? 'uses' : 'call',
        confidence: null,
        label: f.how || (f.uses ? `${f.uses} か所` : ''),
        ev,
      });
      addLoc(doc, f.file, f.call_line);
      addLoc(doc, f.file, f.line);
      const list = byName.get(str(f.func)) || [];
      if (!list.some((x) => x.file === from.file)) list.push(from);
      byName.set(str(f.func), list);
      seen.add(f.func);
      if (num(lv.depth) === maxDepth && !f.entry) {
        doc.cuts.push({ type: 'frontier', at: from, dir: 'up', reason: `深さ ${maxDepth} までしか辿っていない` });
      }
    }
  }
  for (const r of arr(v.registrations)) {
    if (!isObj(r)) continue;
    const n = ref(r.name, r.file, r.line, 'table');
    doc.nodes.push({ ...n });
    doc.edges.push({ from: n, to: subject, kind: 'table', confidence: null, label: '登録', ev: { doc: doc.id, file: normPath(r.file), line: num(r.line), text: str(r.text) } });
    doc.cuts.push({ type: 'frontier', at: n, dir: 'up', reason: '関数ポインタの表などに名前を渡している所。ここから先は文字の検索では追えない' });
    addLoc(doc, r.file, r.line);
  }
  if (v.truncated) doc.cuts.push({ type: 'cut', at: subject, dir: 'up', reason: '影響の一覧を上限で打ち切った（全部ではない）' });
  if (num(v.dropped)) notice(doc, 'info', `別のファイルの同名の static に届く呼び出しを ${v.dropped} 件外した`);
  if (num(v.compiled_out)) notice(doc, 'info', `ビルドの設定で無効な行を ${v.compiled_out} 件除いた`);
  if (arr(v.file_scope).length) notice(doc, 'info', `関数の外での使用（初期化子・マクロ定義など）が ${v.file_scope.length} か所ある`);
  doc.impact = { total: num(v.total_funcs), entries: arr(v.entries).map(str), byDir: arr(v.by_dir).filter(isObj).map((d) => ({ dir: str(d.dir), funcs: num(d.funcs) })) };
  notice(doc, 'info', 'impact は名前で辿った「届きうる」範囲。壊れる所の証明ではない');
}

// ---- diff impact ----

function normDiffImpact(doc, v) {
  doc.title = `impact --diff（${arr(v.seeds).length} 個の変更）`;
  const seeds = new Map();
  for (const s of arr(v.seeds)) {
    if (!isObj(s)) continue;
    const n = ref(s.name, s.file, s.line, s.kind || 'func');
    seeds.set(str(s.name), n);
    doc.nodes.push({ ...n, role: 'subject' });
    addLoc(doc, s.file, s.line);
  }
  for (const f of arr(v.funcs)) {
    if (!isObj(f)) continue;
    const n = ref(f.func, f.file, f.line, 'func');
    doc.nodes.push({ ...n, entryGuess: !!f.entry });
    const to = seeds.get(str(f.from)) || ref(f.from, '', 0, 'func');
    if (f.from) doc.edges.push({ from: n, to, kind: 'call', confidence: null, label: '', ev: { doc: doc.id, file: normPath(f.file), line: num(f.line), text: '', cond: isObj(f.cond) ? f.cond : undefined } });
    addLoc(doc, f.file, f.line);
  }
  if (v.truncated) doc.cuts.push({ type: 'cut', at: null, dir: 'up', reason: '影響の一覧を上限で打ち切った' });
  if (arr(v.missing).length) notice(doc, 'warn', `diff の中で見つからないファイル: ${v.missing.join(', ')}`);
}

// ---- refs ----

function normRefs(doc, v) {
  const word = str(v.word);
  const target = ref(word, '', 0, 'var');
  doc.subject = target;
  doc.title = `refs ${word}` + (v.struct ? `（struct ${v.struct}）` : '');
  doc.nodes.push({ ...target, role: 'subject' });
  for (const r of arr(v.refs)) {
    if (!isObj(r)) continue;
    const name = r.func || `(file scope) ${r.file}`;
    const from = ref(name, r.file, 0, r.func ? 'func' : 'table');
    doc.nodes.push({ ...from });
    const ev = { doc: doc.id, file: normPath(r.file), line: num(r.line), text: str(r.text) };
    if (isObj(r.cond)) ev.cond = r.cond;
    if (arr(r.when).length) ev.when = r.when;
    doc.edges.push({ from, to: target, kind: 'uses', confidence: null, label: str(r.access) || (v.assign ? 'write' : ''), ev });
    addLoc(doc, r.file, r.line);
  }
  if (v.truncated) doc.cuts.push({ type: 'cut', at: target, dir: 'up', reason: '参照の一覧を上限で打ち切った' });
  if (num(v.unsure)) notice(doc, 'warn', `受け手の型を決められなかった ${v.unsure} 件は入っていない`);
  if (num(v.total) > arr(v.refs).length) notice(doc, 'info', `全部で ${v.total} 件のうち ${arr(v.refs).length} 件`);
}

// ---- logsite ----

function normLogsite(doc, v) {
  const text = str(v.text);
  const msg = ref(`"${clip(text, 60)}"`, '', 0, 'message');
  doc.subject = msg;
  doc.title = `logsite "${clip(text, 40)}"`;
  doc.nodes.push({ ...msg, role: 'subject' });
  const hits = arr(v.hits).filter(isObj);
  const best = hits.reduce((m, h) => Math.max(m, num(h.score)), 0);
  const ties = hits.filter((h) => num(h.score) === best).length;
  doc.logs = { text, hits: [], ties, best, more: num(v.more) };
  for (const h of hits) {
    const name = h.func || `(file scope) ${h.file}`;
    const from = ref(name, h.file, h.func_line, 'func');
    doc.nodes.push({ ...from });
    const full = !!h.full || (num(h.literal) > 0 && num(h.matched) >= num(h.literal));
    const ev = { doc: doc.id, file: normPath(h.file), line: num(h.line), text: str(h.format), when: arr(h.when) };
    if (isObj(h.cond)) ev.cond = h.cond;
    doc.edges.push({
      from,
      to: msg,
      kind: 'prints',
      confidence: null,
      label: `${h.call || ''} ${num(h.score) === best ? '★' : ''}`.trim(),
      ev,
      why: full ? '書式の全体が一致' : `書式の ${num(h.matched)}/${num(h.literal)} 文字が一致（一部だけ）`,
    });
    doc.logs.hits.push({ file: normPath(h.file), line: num(h.line), func: str(h.func), call: str(h.call), level: str(h.level), format: str(h.format), score: num(h.score), full, when: arr(h.when) });
    addLoc(doc, h.file, h.line);
  }
  if (ties > 1) notice(doc, 'warn', `一番の点数（${best}）が ${ties} か所ある。同じ文が複数の場所から出ていて、どれが出したかはこれだけでは決まらない`);
  if (num(v.more)) doc.cuts.push({ type: 'cut', at: msg, dir: 'up', reason: `ほかに ${v.more} 件の候補を出していない` });
}

// ---- structure ----

function parseEdgeString(s) {
  const m = /^(.*)>(.*):(\d+)$/.exec(str(s));
  if (!m) return null;
  return { from: m[1], to: m[2], count: Number(m[3]) };
}

function normStructure(doc, v) {
  const st = {
    root: normPath(v.root),
    focus: str(v.focus),
    edges: [],
    incoming: [],
    internal: [],
    outgoing: [],
    totalEdges: num(v.total_edges),
    sameName: num(v.same_name),
    sameNameRefs: num(v.same_name_refs),
    depth: num(v.depth),
    detail: null,
    stale: !!v.stale,
    built: !!v.built,
  };
  for (const [key, dst] of [['edges', st.edges], ['incoming', st.incoming], ['internal', st.internal], ['outgoing', st.outgoing]]) {
    for (const s of arr(v[key])) {
      const e = typeof s === 'string' ? parseEdgeString(s) : isObj(s) ? { from: str(s.from), to: str(s.to), count: num(s.count || s.total) } : null;
      if (e) dst.push(e);
    }
  }
  if (isObj(v.edge)) {
    const e = v.edge;
    st.detail = {
      from: str(e.from),
      to: str(e.to),
      total: num(e.total),
      truncated: !!e.truncated,
      symbols: arr(e.symbols).filter(isObj).map((s) => ({ name: str(s.name), file: normPath(s.file), users: arr(s.users).map(normPath), usersTotal: num(s.users_total) })),
    };
  }
  doc.structure = st;
  doc.root = st.root;
  doc.title = st.detail ? `structure ${st.detail.from} → ${st.detail.to}` : st.focus ? `structure ${st.focus}` : 'structure';
  if (!st.built) notice(doc, 'warn', '構造の一覧（structure --build）が作られていない');
  if (st.stale) doc.stale = true;
  const shown = st.edges.length + st.incoming.length + st.internal.length + st.outgoing.length;
  if (st.totalEdges > shown && shown) doc.cuts.push({ type: 'cut', at: null, dir: null, reason: `矢印 ${st.totalEdges} 本のうち ${shown} 本だけ出ている` });
  if (st.sameName) notice(doc, 'info', `同じ名前が複数ある ${st.sameName} 個の名前（参照 ${st.sameNameRefs} 件）は数えていない`);
  notice(doc, 'info', '構造の矢印は名前の一致で数えたもの。関数ポインタを通した依存は入らない');
  if (st.detail && st.detail.truncated) doc.cuts.push({ type: 'cut', at: null, dir: null, reason: `${st.detail.from} → ${st.detail.to} の名前の一覧を上限で打ち切った（全部で ${st.detail.total}）` });
}

// ---- status ----

function normStatus(doc, v) {
  doc.title = 'status';
  doc.root = normPath(v.root);
  const fr = {};
  for (const k of ['gtags', 'ctags']) {
    const s = v[k];
    if (!isObj(s)) continue;
    let state = s.freshness || (s.stale ? 'stale' : s.indexed ? 'fresh' : 'unknown');
    if (s.indexed === false) state = 'missing';
    fr[k] = { state, builtAgo: str(s.built_ago), indexed: s.indexed !== false };
  }
  if (isObj(v.refmap)) fr.map = { state: !v.refmap.built ? 'missing' : v.refmap.stale ? 'stale' : 'fresh', builtAgo: '', indexed: !!v.refmap.built };
  doc.freshness = fr;
  doc.stale = Object.entries(fr).some(([k, s]) => k !== 'map' && s.state === 'stale');
  for (const h of arr(v.hints)) if (typeof h === 'string') notice(doc, 'info', h);
  if (arr(v.exclude).length) notice(doc, 'info', `対象から外している: ${v.exclude.join(', ')}`);
}

// ---- mermaid ----

function normMermaid(doc, text) {
  const g = parseMermaid(text);
  doc.title = g.title || 'Mermaid';
  const refs = new Map();
  for (const [id, n] of g.nodes) {
    const { name, file } = splitMermaidLabel(n.label, id);
    const r = ref(name, file, 0, n.shape === 'table' ? 'table' : 'func');
    refs.set(id, r);
    const node = { ...r };
    const style = g.styles.get(id);
    if (style && /stroke-width:\s*3/.test(style)) node.role = 'subject';
    doc.nodes.push(node);
  }
  for (const e of g.edges) {
    let from = refs.get(e.from);
    let to = refs.get(e.to);
    if (!from || !to) continue;
    if (e.reverse) [from, to] = [to, from];
    const label = e.label.replace(/^when\s+/, '');
    const ev = { doc: doc.id, file: '', line: 0, text: '' };
    if (/^when /.test(e.label)) ev.when = [label];
    doc.edges.push({ from, to, kind: e.dashed ? (/table|表/.test(e.label) ? 'table' : 'pointer') : 'call', confidence: null, label: /^when /.test(e.label) ? '' : e.label, ev });
  }
  for (const c of g.comments) {
    doc.warnings.push(c);
    if (/stale|古い/i.test(c)) doc.stale = true;
  }
  const subj = doc.nodes.find((n) => n.role === 'subject');
  if (subj) doc.subject = ref(subj.name, subj.file, 0, subj.kind);
  if (g.unparsed) notice(doc, 'warn', `読めなかった行が ${g.unparsed} 行ある`);
  notice(doc, 'warn', 'Mermaid には確かさ・打ち切り・呼び出しの行の欄が無い。矢印はすべて「未評価」。確かさを見るには --json の出力を入れる');
}

// ---- 人の判断（画面で付けた同意・疑問・違う） ----

function normReview(doc, v) {
  doc.title = '人の判断';
  const claims = {};
  if (isObj(v.claims)) {
    for (const [id, c] of Object.entries(v.claims)) {
      if (!isObj(c)) continue;
      const verdict = ['agree', 'doubt', 'wrong'].includes(c.verdict) ? c.verdict : '';
      // text: 判断を付けたときの主張の文（あとで書き換わったら、判断を見直す印を出すため）
      if (verdict || c.comment) claims[id] = { verdict, comment: str(c.comment), at: str(c.at), ...(str(c.text) ? { text: str(c.text) } : {}) };
    }
  }
  const questions = {};
  if (isObj(v.questions)) {
    for (const [id, q] of Object.entries(v.questions)) if (isObj(q) && q.answer) questions[id] = { answer: str(q.answer), at: str(q.at) };
  }
  const nodes = {};
  if (isObj(v.nodes)) {
    for (const [key, c] of Object.entries(v.nodes)) if (isObj(c) && c.comment) nodes[key] = { comment: str(c.comment), at: str(c.at) };
  }
  // 解説の場面（"解説のファイル#場面の id"）: 隠した・人が付けた名前・意図と違う（とその説明）
  const scenes = {};
  if (isObj(v.scenes)) {
    for (const [key, sc] of Object.entries(v.scenes)) {
      if (!isObj(sc)) continue;
      const e = {};
      if (sc.hidden === true) e.hidden = true;
      if (str(sc.title)) e.title = str(sc.title);
      if (sc.verdict === 'wrong') {
        e.verdict = 'wrong';
        if (str(sc.comment)) e.comment = str(sc.comment);
      }
      if (Object.keys(e).length) scenes[key] = { ...e, at: str(sc.at) };
    }
  }
  // 自分で確かめたほうがいい所のうち、人が「見た」と付けたもの（キーは attentionKey）
  const checked = {};
  if (isObj(v.checked)) {
    for (const [key, c] of Object.entries(v.checked)) if (isObj(c) && /^a[0-9a-z]+$/.test(key)) checked[key] = { text: str(c.text), at: str(c.at) };
  }
  // コードの行への人のメモ（{ file, line, code: 書いたときの行の文, text }）
  const lines = {};
  if (isObj(v.lines)) {
    for (const [key, n] of Object.entries(v.lines)) {
      if (isObj(n) && str(n.file) && Number(n.line) >= 1 && str(n.text)) lines[key] = { file: str(n.file), line: Math.floor(Number(n.line)), code: str(n.code), text: str(n.text), at: str(n.at) };
    }
  }
  // 結論を信じるか
  const verdict = isObj(v.verdict) && ['trust', 'caveats', 'distrust'].includes(v.verdict.value) ? { value: v.verdict.value, comment: str(v.verdict.comment), at: str(v.verdict.at) } : null;
  doc.review = { title: str(v.title), general: str(v.general), claims, questions, nodes, scenes, checked, lines, ...(verdict ? { verdict } : {}), updated: str(v.updated) };
}

// ---- targets（関数ポインタのメンバーに入れている関数） ----

function normTargets(doc, v) {
  const member = str(v.member).replace(/^\./, '');
  const owner = v.struct ? `struct ${v.struct}` : '';
  const subject = ref(`${owner ? owner + ' ' : ''}.${member}`, '', 0, 'member');
  doc.subject = subject;
  doc.title = `targets .${member}${owner ? `（${owner}）` : ''}`;
  doc.nodes.push({ ...subject, role: 'subject' });
  const add = (t, untyped) => {
    if (!isObj(t)) return;
    const d = isObj(t.def) ? t.def : {};
    const to = ref(t.func, d.file, d.line, 'func');
    doc.nodes.push({ ...to });
    // 入れている所: at（.x = f の行）と、by_position（表の中の順番で入れている行。今の CLI は場所の並びで出す）
    const byPos = Array.isArray(t.by_position) ? t.by_position.filter(isObj) : [];
    const at = [...arr(t.at).filter(isObj), ...byPos];
    const ev = { doc: doc.id, file: at[0] ? normPath(at[0].file) : '', line: at[0] ? num(at[0].line) : 0, text: '' };
    if (t.by_position) ev.how = '表の中の順番で入れている';
    if (t.param_of) ev.how = `引数として渡している（${t.param_of}）`;
    doc.edges.push({
      from: subject,
      to,
      kind: 'pointer',
      confidence: null,
      label: 'set',
      ev,
      why: untyped ? '持ち主の型を確かめずに、メンバーの名前だけで集めた候補' : `.${member} に入れている所（${num(t.places) || at.length} か所）から引いた`,
    });
    for (const a of at) addLoc(doc, a.file, a.line);
    addLoc(doc, d.file, d.line);
  };
  for (const t of arr(v.targets)) add(t, false);
  for (const t of arr(v.untyped)) add(t, true);
  if (arr(v.untyped).length) notice(doc, 'warn', `${v.untyped.length} 件は持ち主の型を確かめずに名前だけで集めた。--type で型を渡すと絞れる`);
  if (v.truncated) doc.cuts.push({ type: 'cut', at: subject, dir: 'down', reason: '行き先の一覧を上限で打ち切った' });
  if (!arr(v.targets).length && !arr(v.untyped).length) notice(doc, 'warn', '入れている所が見つからなかった（実行時に作る表やコピーは見えない）');
}
