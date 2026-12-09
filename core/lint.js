// 入力と調査の記録を確かめる。見つけたことは画面の「確かめたこと」と、CLI の check に出す。
// level: error は「このままでは誤解を生む」、warn は「人が見て判断すること」、info は案内。

import { arr, confRank } from './util.js';
import { exampleFieldsLeft } from './investigation.js';

function samePath(a, b) {
  return a.replace(/^\.\//, '') === b.replace(/^\.\//, '');
}

function covered(locs, file, line, end) {
  if (!file) return false;
  for (const l of locs) {
    if (!samePath(l.file, file)) continue;
    if (!line) return true;
    const a = l.line;
    const b = l.end || l.line;
    const e = end || line;
    if (line <= b && e >= a) return true;
  }
  return false;
}

export function lintModel(model, docs) {
  const out = [];
  const add = (level, code, text, ref) => out.push(ref ? { level, code, text, ref } : { level, code, text });

  for (const d of docs) {
    if (d.kind === 'unknown') add('warn', 'unknown-input', `${d.name}: 形を知らない入力なので図に入れていない`, { doc: d.id });
    for (const n of d.notices) if (n.level === 'error') add('error', 'input-error', `${d.name}: ${n.text}`, { doc: d.id });
    if (d.kind === 'mermaid') add('info', 'mermaid-no-confidence', `${d.name}: Mermaid には確かさの欄が無い。同じ問いの --json を入れると確かさが出る`, { doc: d.id });
  }

  if (!docs.some((d) => d.kind === 'status')) {
    add('warn', 'no-status', '索引の新しさが分からない（status の出力が入力に無い）。古い索引なら、後から足したコードが抜けている');
  }
  if (model.freshness.state === 'stale') {
    add('error', 'stale-index', '索引が古い。索引を作った後に変えたコードはツールの出力に入っていない。場所がずれていることもある');
  }
  for (const x of model.freshness.detail) {
    if (x.state !== 'missing') continue;
    if (x.index === 'gtags') add('warn', 'index-missing', 'gtags の索引が無い。ツールの出力は文字の検索だけから出ていて、定義や呼び出し元を取り違えやすい');
    else if (x.index === 'ctags') add('info', 'index-missing', 'ctags の索引が無い。構造体のメンバーや関数ポインタの行き先（targets・members）は引けない');
  }

  const unrated = model.edges.filter((e) => !e.rated).length;
  if (unrated) add('info', 'unrated-edges', `${unrated} 本の矢印は確かさが未評価（入力に確かさが書かれていない）。確かとも推測とも言えない`);
  const disagree = model.edges.filter((e) => e.disagree).length;
  if (disagree) add('warn', 'confidence-disagree', `${disagree} 本の矢印は、入力によって確かさが違う。弱いほうで描いている`);
  const ambiguous = model.nodes.filter((n) => n.ambiguous);
  if (ambiguous.length) add('warn', 'ambiguous-node', `${ambiguous.length} 個の名前は同じ名前の定義が複数あり、どれのことか入力から決まらない: ${ambiguous.slice(0, 5).map((n) => n.name).join(', ')}${ambiguous.length > 5 ? ' ほか' : ''}`);

  for (const ex of arr(model.explains)) {
    const name = ex.title || ex.name;
    for (const p of ex.problems) add('warn', 'explain-problem', `解説「${name}」: ${p}`, { doc: ex.doc });
    const drawn = ex.scenes.reduce((n, s) => n + s.items.filter((it) => it.kind === 'arrow' && !it.broken && !it.edge).length, 0);
    if (drawn) add('info', 'explain-drawn', `解説「${name}」の線のうち ${drawn} 本は、ツールの出力に無い「描いた線」（✎ の印）。エージェントの説明で、確かめた呼び出しではない`, { doc: ex.doc });
  }

  const inv = model.investigation;
  if (model.extraInvestigations.length) add('warn', 'many-investigations', `調査の記録が ${model.extraInvestigations.length + 1} 個ある。最初の 1 つだけを使っている`);
  if (!inv) {
    add('info', 'no-investigation', '調査の記録が無い。結論・確かめたこと・まだ分からないことは書かれていない');
    return out;
  }
  const examples = exampleFieldsLeft(inv);
  if (examples.length) add('warn', 'example-left', `調査の記録に、ひな形の書き方の例（「（例）」で始まる文）が残っている: ${examples.join('・')}。書き換えるか消す`);

  const locs = [];
  for (const d of docs) for (const l of arr(d.locations)) locs.push(l);
  const nodeNames = new Set(model.nodes.map((n) => n.name));
  const claimIds = new Set(inv.claims.map((c) => c.id));

  for (const c of inv.claims) {
    if (!c.text) add('warn', 'claim-empty', `${c.id}: 文が空`, { claim: c.id });
    // 行のある位置か関数名だけを根拠に数える（ファイルだけ・空のものは数えない）
    const usable = c.evidence.filter((e) => (e.file && e.line) || (!e.file && e.func));
    if (c.status === 'verified') {
      if (!usable.length || !c.how) {
        add('warn', 'verified-without-evidence', `${c.id}: 「確かめた」とあるが、${!usable.length ? '根拠の位置（file:line か関数名）' : ''}${!usable.length && !c.how ? 'と' : ''}${!c.how ? '確かめ方（how）' : ''}が書かれていない。画面では「根拠不足」と出す`, { claim: c.id });
      }
    }
    for (const e of c.evidence) {
      if (e.file && !e.line) add('warn', 'evidence-without-line', `${c.id}: 根拠の ${e.file} に行が無い。どこを見たのか分からない`, { claim: c.id });
      else if (e.file && e.line && !covered(locs, e.file, e.line, e.end)) {
        add('warn', 'evidence-not-in-output', `${c.id}: 根拠の ${e.file}:${e.line} は、入れたツールの出力のどこにも出ていない（読み違いか、別に調べた所かもしれない）`, { claim: c.id });
      } else if (!e.file && e.func && !nodeNames.has(e.func)) {
        add('warn', 'evidence-not-in-output', `${c.id}: 根拠の ${e.func} は、入れたツールの出力に出ていない`, { claim: c.id });
      }
    }
  }

  if (inv.conclusion) {
    const con = inv.conclusion;
    for (const id of con.claims) if (!claimIds.has(id)) add('warn', 'unknown-claim', `結論が指す ${id} は claims に無い`);
    if (con.status === 'verified') {
      const weak = con.claims.map((id) => inv.claims.find((c) => c.id === id)).filter((c) => c && c.status !== 'verified');
      if (weak.length) add('warn', 'conclusion-stronger-than-claims', `結論は「確かめた」だが、支える ${weak.map((c) => c.id).join(', ')} は確かめていない`);
      if (!con.claims.length && !inv.claims.some((c) => c.status === 'verified')) add('warn', 'conclusion-stronger-than-claims', '結論は「確かめた」だが、確かめた claim が 1 つも無い');
    }
    if (con.confidence) {
      const usedRoutes = new Set();
      for (const id of con.claims) {
        const c = inv.claims.find((x) => x.id === id);
        if (c) for (const r of c.routes) usedRoutes.add(r);
      }
      const routes = model.routes.filter((r) => r.found && (!usedRoutes.size || usedRoutes.has(r.id)));
      const weakest = routes.reduce((m, r) => (m === null || confRank(r.confidence) < confRank(m) ? r.confidence || 'unrated' : m), null);
      if (weakest && confRank(con.confidence) > confRank(weakest)) {
        add('warn', 'conclusion-stronger-than-route', `結論の確かさは ${con.confidence} だが、使った経路の一番弱い段は ${weakest}。経路より強くは言えない`);
      }
    }
    if (!con.text) add('info', 'no-conclusion', '結論はまだ書かれていない');
  }

  for (const note of arr(model.unplacedNotes)) add('info', 'note-unplaced', `メモ「${note.text.slice(0, 30)}」の行き先（${note.func || note.file}）が図に無いか、同じ名前が複数あって決まらない`);
  for (const q of inv.questions) for (const id of q.claims) if (!claimIds.has(id)) add('warn', 'unknown-claim', `${q.id} が指す ${id} は claims に無い`);
  const open = inv.questions.filter((q) => q.status === 'open').length;
  if (open) add('info', 'open-questions', `まだ分からないことが ${open} 個ある`);

  const names = new Set(docs.map((d) => d.name.split(/[\\/]/).pop()));
  for (const i of inv.inputs) {
    const base = i.file.split(/[\\/]/).pop();
    if (base && !names.has(base)) add('warn', 'input-missing', `記録が挙げている入力 ${i.file} が読み込まれていない`);
  }
  return out;
}

// 人が自分で確かめたほうがいい所を、重い順に並べる。
// target は画面で選ぶもの: { type: 'edge' | 'node' | 'claim' | 'cuts', id | ids }
// 「自分で確かめたほうがいい所」の 1 項目を見分けるキー（文から作る）。人の「見た」の印はこれで覚える。
// 文が変われば（理由・数・段が変われば）別のキーになるので、見たあとで変わった項目は見ていないことになる
export function attentionKey(item) {
  let h = 5381;
  const s = String(item.text || '');
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `a${h.toString(36)}`;
}

export function attentionList(model) {
  const out = [];
  const add = (rank, text, target) => out.push({ rank, text, target });
  const name = (id) => {
    const n = model.nodes.find((x) => x.id === id);
    return n ? n.name : '?';
  };
  if (model.freshness.state === 'stale') add(0, '索引が古い。場所がずれていたり、新しいコードが抜けていたりする。索引を作り直して取り直すまで、全部の答えが仮のもの', null);
  const inv = model.investigation;
  const review = model.review;
  if (review) {
    for (const [id, r] of Object.entries(review.claims || {})) {
      const now = inv && inv.claims.find((x) => x.id === id);
      if (r.verdict && r.text && now && now.text !== r.text) {
        add(1, `人が「${{ agree: '同意', doubt: '疑問', wrong: '違う' }[r.verdict]}」を付けた主張 ${id} は、そのあとで文が書き換わった。判断を見直す: ${now.text}`, { type: 'claim', id });
        continue;
      }
      if (r.verdict === 'wrong') add(1, `人が「違う」と付けた主張 ${id}${r.comment ? `: ${r.comment}` : ''}`, { type: 'claim', id });
      else if (r.verdict === 'doubt') add(2, `人が「疑問」を付けた主張 ${id}${r.comment ? `: ${r.comment}` : ''}`, { type: 'claim', id });
    }
  }
  if (inv && inv.conclusion) {
    for (const id of inv.conclusion.claims) {
      const c = inv.claims.find((x) => x.id === id);
      if (c && c.status !== 'verified') add(2, `結論が、確かめていない主張 ${id}（${{ read: '読んだだけ', hypothesis: '仮説', open: '未解決', refuted: '違った' }[c.status] || c.status}）に頼っている: ${c.text}`, { type: 'claim', id });
    }
  }
  for (const l of model.lint) {
    if (l.code === 'verified-without-evidence' || l.code === 'evidence-not-in-output') add(3, l.text, l.ref && l.ref.claim ? { type: 'claim', id: l.ref.claim } : null);
  }
  const seenEdge = new Set();
  for (const r of model.routes) {
    if (!r.found) {
      add(3, `${r.from} → ${r.to} の経路は見つからなかった（直接の呼び出しでは見えない。「無い」ではない）`, null);
      continue;
    }
    r.edges.forEach((eid, i) => {
      if (!eid || seenEdge.has(eid)) return;
      const e = model.edges.find((x) => x.id === eid);
      if (!e) return;
      const hop = `${name(e.from)} → ${name(e.to)}`;
      if (!e.rated || e.confidence !== 'high') {
        seenEdge.add(eid);
        add(e.rated && e.confidence === 'low' ? 2 : 3, `経路 ${r.from} → ${r.to} の ${i + 1} 段目（${hop}）は ${e.rated ? e.confidence : '未評価'}${e.whys[0] ? `: ${e.whys[0]}` : ''}`, { type: 'edge', id: eid });
      }
      if (e.condOff) {
        seenEdge.add(eid);
        add(2, `経路 ${r.from} → ${r.to} の ${i + 1} 段目（${hop}）は #if で無効らしい行を通る`, { type: 'edge', id: eid });
      }
    });
    for (const nid of r.nodes) {
      const n = nid && model.nodes.find((x) => x.id === nid);
      if (n && n.ambiguous) add(2, `経路の ${n.name} は同じ名前の定義が ${n.candidates.length} 個あり、どれに届くか決まらない`, { type: 'node', id: n.id });
    }
    if (r.truncated) add(4, `${r.from} → ${r.to} の探索は途中で打ち切った。ほかの経路を見落としているかもしれない`, null);
  }
  const important = new Set();
  for (const r of model.routes) for (const id of r.nodes) if (id) important.add(id);
  for (const n of model.nodes) if (n.roles.includes('subject')) important.add(n.id);
  const cutsOnImportant = model.cuts.filter((c) => c.type === 'cut' && c.node && important.has(c.node));
  if (cutsOnImportant.length) add(3, `経路や対象の関数で、ツールが一覧を打ち切った所が ${cutsOnImportant.length} か所ある（${[...new Set(cutsOnImportant.map((c) => name(c.node)))].slice(0, 4).join(', ')}）`, { type: 'cuts', ids: cutsOnImportant.map((c) => c.id) });
  const failed = model.docs.flatMap((d) => d.sections.filter((s) => s.state === 'failed').map((s) => `${d.name} の ${s.name}`));
  if (failed.length) add(1, `読めなかった欄がある（${failed.join('、')}）。空の一覧は「無い」ではない`, null);
  if (model.freshness.detail.some((x) => x.index === 'gtags' && x.state === 'missing')) add(1, 'gtags の索引が無い。ツールの出力は文字の検索だけから出ている', null);
  if (inv) {
    const openQ = inv.questions.filter((q) => q.status === 'open' && !(review && review.questions && review.questions[q.id]));
    for (const q of openQ) add(5, `まだ分からないこと: ${q.text}`, null);
  }
  const seen = new Set();
  const uniqOut = out.filter((a) => (seen.has(a.text) ? false : seen.add(a.text)));
  uniqOut.sort((a, b) => a.rank - b.rank);
  return uniqOut;
}
