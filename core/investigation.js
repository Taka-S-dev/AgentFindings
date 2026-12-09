// 調査の記録（"agentfindings": "investigation/1"）を読む。
//
// 記録はエージェントが書き、人が画面で読んで判断する。いちばん大事な決まりは
// 「読んだ」と「正しい」を分けること:
//   reads    … 読んだ範囲。読んだことは、正しく読んだ証明にはならない
//   claims   … 言い切ったこと。status が verified のときだけ「確かめた」と出す。
//              verified には evidence（ツールの答えに出た file:line）と how
//              （何をして確かめたか）が要る。無ければ画面は「確かめた?」と出す
// 形の説明は docs/investigation-format.md。

import { arr, str, num, isObj, normPath, formatOf } from './util.js';

export const CLAIM_STATUS = {
  verified: '確かめた',
  read: '読んだだけ',
  hypothesis: '仮説',
  refuted: '違った',
  open: '未判断',
};

export const CONCLUSION_STATUS = {
  verified: '確かめた',
  likely: 'たぶん',
  hypothesis: '仮説',
  open: 'まだ出ていない',
};

export function isInvestigation(v) {
  return formatOf(v).startsWith('investigation/');
}

function evidenceOf(e) {
  if (typeof e === 'string') {
    const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(e.trim());
    if (m) return { file: normPath(m[1]), line: Number(m[2]), end: m[3] ? Number(m[3]) : 0, func: '' };
    return e.trim() ? { file: '', line: 0, end: 0, func: e.trim() } : null;
  }
  if (!isObj(e)) return null;
  const out = { file: normPath(e.file), line: num(e.line), end: num(e.end), func: str(e.func), note: str(e.note) };
  return out.file || out.func ? out : null;
}

export function normalizeInvestigation(doc, v) {
  const inv = {
    version: formatOf(v),
    title: str(v.title),
    question: str(v.question),
    root: normPath(v.root),
    updated: str(v.updated),
    status: str(v.status) || 'open',
    conclusion: null,
    inputs: [],
    claims: [],
    reads: [],
    questions: [],
    cuts: [],
    next: [],
    notes: [],
    log: [],
  };
  if (isObj(v.conclusion)) {
    inv.conclusion = {
      text: str(v.conclusion.text),
      status: CONCLUSION_STATUS[v.conclusion.status] ? v.conclusion.status : 'open',
      confidence: ['high', 'medium', 'low'].includes(v.conclusion.confidence) ? v.conclusion.confidence : null,
      claims: arr(v.conclusion.claims).map(str),
    };
  } else if (typeof v.conclusion === 'string') {
    inv.conclusion = { text: v.conclusion, status: 'open', confidence: null, claims: [] };
  }
  for (const i of arr(v.inputs)) {
    if (typeof i === 'string') inv.inputs.push({ file: i, command: '', at: '' });
    else if (isObj(i)) inv.inputs.push({ file: str(i.file), command: str(i.command), at: str(i.at), note: str(i.note) });
  }
  arr(v.claims).forEach((c, idx) => {
    if (!isObj(c)) return;
    inv.claims.push({
      id: str(c.id) || `c${idx + 1}`,
      text: str(c.text),
      status: CLAIM_STATUS[c.status] ? c.status : 'open',
      evidence: arr(c.evidence).map(evidenceOf).filter(Boolean),
      how: str(c.how),
      against: arr(c.against).map(evidenceOf).filter(Boolean),
      routes: arr(c.routes).map(str),
    });
  });
  for (const r of arr(v.reads)) {
    const e = evidenceOf(r);
    if (!e) continue;
    const start = isObj(r) ? num(r.start) || e.line : e.line;
    const end = isObj(r) ? num(r.end) || e.end || start : e.end || start;
    if (!e.file) continue;
    inv.reads.push({ file: e.file, start, end, func: e.func, purpose: isObj(r) ? str(r.purpose) : '' });
  }
  arr(v.questions).forEach((q, idx) => {
    if (typeof q === 'string') inv.questions.push({ id: `q${idx + 1}`, text: q, status: 'open', answer: '', claims: [] });
    else if (isObj(q)) inv.questions.push({ id: str(q.id) || `q${idx + 1}`, text: str(q.text), status: q.status === 'answered' ? 'answered' : 'open', answer: str(q.answer), claims: arr(q.claims).map(str) });
  });
  for (const c of arr(v.cuts)) {
    if (typeof c === 'string') inv.cuts.push({ text: c, why: '' });
    else if (isObj(c)) inv.cuts.push({ text: str(c.text), why: str(c.why) });
  }
  inv.next = arr(v.next).map((n) => (typeof n === 'string' ? n : isObj(n) ? str(n.text) : '')).filter(Boolean);
  for (const n of arr(v.notes)) {
    if (!isObj(n)) continue;
    const t = isObj(n.target) ? n.target : {};
    inv.notes.push({ func: str(t.func || n.func), file: normPath(t.file || n.file), line: num(t.line || n.line), text: str(n.text) });
  }
  for (const l of arr(v.log)) {
    if (typeof l === 'string') inv.log.push({ at: '', text: l });
    else if (isObj(l)) inv.log.push({ at: str(l.at), text: str(l.text) });
  }
  doc.investigation = inv;
  doc.title = inv.title || '調査の記録';
  doc.root = inv.root;
  return doc;
}

// 新しい記録のひな形（CLI の new が書く）。
// ひな形に入れる書き方の例の印。残っていれば check が知らせる
export const EXAMPLE_MARK = '（例）';

// 調査の記録のひな形。example なら、主張・根拠・読んだ範囲などを 1 件ずつ、書き換えるか消す前提で入れる
// （例の主張は status を open にしておく。消し忘れても「確かめた」とは出ない）
export function investigationSkeleton(title, question, opts = {}) {
  const inv = {
    agentfindings: 'investigation/1',
    title: title || '',
    question: question || '',
    root: '',
    updated: new Date().toISOString(),
    status: 'open',
    conclusion: { text: '', status: 'open', confidence: null, claims: [] },
    inputs: [],
    claims: [],
    reads: [],
    questions: [],
    cuts: [],
    next: [],
    notes: [],
    log: [],
  };
  if (!opts.example) return inv;
  const ex = (t) => `${EXAMPLE_MARK}${t}`;
  inv.conclusion.text = ex('問いへの答えを 1〜2 文で。支える主張の id を claims に並べる');
  inv.conclusion.claims = ['c1'];
  inv.claims = [{
    id: 'c1',
    text: ex('関数 A は関数 B を 120 行で呼ぶ'),
    status: 'open',
    evidence: ['src/a.c:120'],
    how: ex('何をして確かめたか（読んだ行・使ったコマンド）。status を verified にするなら要る'),
  }];
  inv.reads = [{ file: 'src/a.c', start: 100, end: 140, purpose: ex('A の本文を読んだ') }];
  inv.questions = [{ id: 'q1', text: ex('まだ分からないこと'), status: 'open' }];
  inv.cuts = [{ text: ex('追わなかった道'), why: ex('問いの外など') }];
  inv.next = [ex('次にやること')];
  return inv;
}

// ひな形の例のまま残っている欄の名前
export function exampleFieldsLeft(inv) {
  if (!inv) return [];
  const has = (t) => typeof t === 'string' && t.startsWith(EXAMPLE_MARK);
  const out = [];
  if (inv.conclusion && has(inv.conclusion.text)) out.push('conclusion');
  for (const [k, list, f] of [['claims', inv.claims, 'text'], ['reads', inv.reads, 'purpose'], ['questions', inv.questions, 'text'], ['cuts', inv.cuts, 'text']]) {
    if ((list || []).some((x) => x && has(x[f]))) out.push(k);
  }
  if ((inv.next || []).some((x) => has(typeof x === 'string' ? x : x && x.text))) out.push('next');
  return out;
}
