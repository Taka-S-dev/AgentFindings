// まとめを Markdown にする（PR の説明やメモに貼るため）。
// 文字にしても、確かさ・切った所・索引の新しさを落とさない。

import { locText, condText } from './util.js';
import { CLAIM_STATUS, CONCLUSION_STATUS } from './investigation.js';
import { attentionKey } from './lint.js';

const CONF_JA = { high: 'high', medium: 'medium', low: 'low' };

function esc(s) {
  return String(s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function freshnessLine(model) {
  const f = model.freshness;
  if (f.state === 'stale') return '⚠ 索引が古い。索引を作った後に変えたコードはツールの出力に入っていない';
  if (f.state === 'fresh') return '索引は新しい（status で確かめた）';
  return '索引の新しさは分からない（status の出力が入力に無い）';
}

export function trustLine(model) {
  const t = model.trust;
  const parts = [`矢印 ${t.edges} 本: high ${t.high} / medium ${t.medium} / low ${t.low} / 未評価 ${t.unrated}`];
  if (t.pointer) parts.push(`関数ポインタ経由 ${t.pointer}`);
  if (t.cuts) parts.push(`打ち切り ${t.cuts}`);
  if (t.frontier) parts.push(`未調査 ${t.frontier}`);
  if (t.ambiguous) parts.push(`定義が不明 ${t.ambiguous}`);
  if (t.condOff) parts.push(`#if で無効らしい ${t.condOff}`);
  return parts.join('、');
}

export function modelToMarkdown(model) {
  const out = [];
  const nodeName = (id) => {
    const n = model.nodes.find((x) => x.id === id);
    return n ? n.name : '?';
  };
  out.push(`# ${model.title}`);
  out.push('');
  out.push(`- ${freshnessLine(model)}`);
  out.push(`- ${trustLine(model)}`);
  const inv = model.investigation;
  const review = model.review;
  if (inv && inv.question) out.push(`- 問い: ${inv.question}`);
  const att = model.attention || [];
  if (att.length) {
    out.push('');
    out.push('## 自分で確かめたほうがいい所');
    out.push('');
    // 人が見た項目は [x]（見たあとで中身が変わったものは [ ] に戻る）
    const checked = (review && review.checked) || {};
    const seen = att.slice(0, 20).filter((a) => checked[attentionKey(a)]).length;
    if (seen) out.push(`人が見た: ${seen} / ${Math.min(att.length, 20)}`, '');
    for (const a of att.slice(0, 20)) out.push(`- [${checked[attentionKey(a)] ? 'x' : ' '}] ${a.text}`);
    if (att.length > 20) out.push(`- ほか ${att.length - 20} 件`);
  }
  if (review && review.verdict) {
    const label = { trust: '信じる', caveats: '条件付きで信じる', distrust: '信じない' }[review.verdict.value];
    out.push(`- 人の判断（結論）: ${label}${review.verdict.comment ? ` — ${review.verdict.comment}` : ''}`);
  }
  if (review && review.general) {
    out.push(`- 人のメモ: ${review.general}`);
  }
  const lineNotes = review && review.lines ? Object.values(review.lines).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line) : [];
  if (lineNotes.length) {
    out.push('');
    out.push('## コードの行への人のメモ');
    out.push('');
    for (const n of lineNotes) out.push(`- ${n.file}:${n.line}${n.code ? ` \`${n.code.slice(0, 80)}\`` : ''} — ${n.text.replace(/\s*\n\s*/g, ' ')}`);
  }
  if (inv) {
    out.push('');
    out.push('## 結論');
    out.push('');
    if (inv.conclusion && inv.conclusion.text) {
      const c = inv.conclusion;
      out.push(`**${CONCLUSION_STATUS[c.status] || c.status}**${c.confidence ? `（確かさ ${CONF_JA[c.confidence]}）` : ''}: ${c.text}`);
    } else {
      out.push('_まだ出ていない_');
    }
    if (inv.claims.length) {
      out.push('');
      out.push('## 主張');
      out.push('');
      for (const c of inv.claims) {
        const weak = c.status === 'verified' && (!c.evidence.length || !c.how);
        const label = weak ? '根拠不足（確かめた、とあるが根拠が足りない）' : CLAIM_STATUS[c.status];
        out.push(`- **[${label}]** ${c.text} _(${c.id})_`);
        if (c.how) out.push(`  - 確かめ方: ${c.how}`);
        for (const e of c.evidence) out.push(`  - 根拠: \`${e.file ? locText(e.file, e.line) : e.func}\`${e.note ? ` — ${e.note}` : ''}`);
        const r = review && review.claims[c.id];
        if (r && (r.verdict || r.comment)) out.push(`  - 人の判断: ${{ agree: '同意', doubt: '疑問', wrong: '違う' }[r.verdict] || ''}${r.comment ? ` — ${r.comment}` : ''}${r.verdict && r.text && r.text !== c.text ? '（判断のあとで主張の文が書き換わった。見直しが要る）' : ''}`);
      }
    }
    const openQ = inv.questions.filter((q) => q.status === 'open');
    if (openQ.length) {
      out.push('');
      out.push('## まだ分からないこと');
      out.push('');
      for (const q of openQ) {
        out.push(`- ${q.text} _(${q.id})_`);
        const a = review && review.questions && review.questions[q.id];
        if (a && a.answer) out.push(`  - 人の答え: ${a.answer}`);
      }
    }
    if (inv.cuts.length) {
      out.push('');
      out.push('## 範囲外にしたこと（エージェントの判断）');
      out.push('');
      for (const c of inv.cuts) out.push(`- ${c.text}${c.why ? ` — ${c.why}` : ''}`);
    }
    if (inv.next.length) {
      out.push('');
      out.push('## 次にやること');
      out.push('');
      for (const n of inv.next) out.push(`- ${n}`);
    }
  }
  if (model.routes.length) {
    out.push('');
    out.push('## 経路');
    for (const r of model.routes) {
      out.push('');
      if (!r.found) {
        out.push(`- ${r.from} → ${r.to}: **見つからなかった**（直接の呼び出しでは見えない。「無い」ではない）`);
        continue;
      }
      out.push(`**${r.from} → ${r.to}**（確かさ ${r.confidence || '未評価'}、${r.hops} 段${r.weakest ? `、一番弱いのは ${r.weakest} 段目` : ''}${r.truncated ? '、探索を途中で打ち切った' : ''}${r.viaPointers ? '、関数ポインタを辿った' : ''}）`);
      out.push('');
      out.push('| 段 | 呼ぶ側 | 呼び出しの行 | 確かさ | 理由・条件 |');
      out.push('|---|---|---|---|---|');
      for (let i = 0; i + 1 < r.steps.length; i++) {
        const s = r.steps[i];
        const why = [s.why, s.via ? `via ${s.via}` : '', condText(s.cond)].filter(Boolean).join(' / ');
        out.push(`| ${i + 1}${r.weakest === i + 1 ? ' ⚠' : ''} | ${esc(s.func)} → ${esc(r.steps[i + 1].func)} | \`${esc(locText(s.file, s.line))}\` | ${s.confidence || '未評価'} | ${esc(why)} |`);
      }
    }
  }
  const cuts = model.cuts.filter((c) => c.type === 'cut');
  if (cuts.length) {
    out.push('');
    out.push('## ツールが一覧を打ち切った所');
    out.push('');
    for (const c of cuts.slice(0, 40)) out.push(`- ${c.node ? `\`${nodeName(c.node)}\`: ` : ''}${c.reason}`);
    if (cuts.length > 40) out.push(`- ほか ${cuts.length - 40} 件`);
  }
  const frontier = model.cuts.filter((c) => c.type === 'frontier');
  if (frontier.length) {
    out.push('');
    out.push(`## 未調査（その先をまだツールで調べていない所） ${frontier.length} か所`);
    out.push('');
    const names = [...new Set(frontier.map((c) => (c.node ? nodeName(c.node) : '')).filter(Boolean))];
    out.push(names.slice(0, 30).map((n) => `\`${n}\``).join(', ') + (names.length > 30 ? ` ほか ${names.length - 30}` : ''));
  }
  for (const ex of model.explains || []) {
    out.push('');
    out.push(`## 解説: ${ex.title || ex.name}`);
    ex.scenes.forEach((s, i) => {
      out.push('');
      const rv = (model.review && model.review.scenes && model.review.scenes[`${ex.name}#${s.id}`]) || {};
      out.push(`### ${i + 1}. ${s.title}`);
      // 人が画面で場面に付けたこと（エージェントが次に直すときに読む）
      const marks = [
        rv.verdict ? `- **人の判断: 意図と違う**${rv.comment ? ` — ${rv.comment}` : ''}` : '',
        rv.title ? `- 人が付けた題: ${rv.title}` : '',
        rv.hidden ? '- 人が画面で隠した' : '',
      ].filter(Boolean);
      if (marks.length) out.push('', ...marks);
      if (s.point) {
        out.push('');
        out.push(`**${s.point}**`);
      }
      if (s.figure) {
        out.push('');
        out.push(`図: \`${s.figure.file}\`（draw.io）`);
      }
      if (s.page) {
        out.push('');
        out.push(`図: \`${s.page.file}\`（HTML。図の中は描いたもので、確かめていない）`);
      }
      if (s.text) {
        out.push('');
        out.push(s.text);
      }
      const notes = s.items.filter((it) => it.kind === 'note' && it.text);
      if (notes.length) out.push('');
      for (const n of notes) out.push(`- ${n.claimStatus ? `[${CLAIM_STATUS[n.claimStatus] || n.claimStatus} ${n.claim}] ` : '[説明・確かめていない] '}${n.text}`);
      // コードの吹き出し（場所つき）
      const cos = s.callouts || [];
      if (cos.length && !notes.length) out.push('');
      for (const k of cos) out.push(`- \`${k.file}:${k.range[0]}${k.range[1] > k.range[0] ? `-${k.range[1]}` : ''}\` ${k.claimStatus ? `[${CLAIM_STATUS[k.claimStatus] || k.claimStatus} ${k.claim}] ` : '[説明・確かめていない] '}${k.text}`);
      const drawn = s.items.filter((it) => it.kind === 'arrow' && !it.broken && !it.edge).length;
      if (drawn) out.push(`- 描いた線（ツールの出力に無い）が ${drawn} 本ある`);
    });
  }
  const lint = model.lint.filter((l) => l.level !== 'info');
  if (lint.length) {
    out.push('');
    out.push('## 確かめたこと（警告）');
    out.push('');
    for (const l of lint) out.push(`- ${l.level === 'error' ? '**要注意**' : '注意'}: ${l.text}`);
  }
  out.push('');
  out.push('## 入力');
  out.push('');
  for (const d of model.docs) out.push(`- \`${d.name}\`（${d.kind}）${d.command ? ` — \`${d.command}\`` : ''}`);
  out.push('');
  return out.join('\n');
}
