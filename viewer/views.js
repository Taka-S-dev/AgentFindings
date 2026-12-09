// 図以外のタブ: 概要・経路・構造・読んだ範囲・入力・確かめたこと。

import { h, clearEl, toolText } from './dom.js';
import { GraphView } from './graph.js';
import { locText, condText, clip } from '../core/util.js';
import { CLAIM_STATUS, CONCLUSION_STATUS } from '../core/investigation.js';
import { freshnessLine } from '../core/markdown.js';

// 長い名前やパスを、_ / . の後ろで折り返せるようにする（heap_insert_speculativ|e のように語の途中で切れないように）
function breakable(text) {
  const out = [];
  for (const part of String(text).split(/(?<=[_/.])/)) out.push(part, h('wbr'));
  return out;
}

const SECTION_JA = { ok: '全部', partial: '一部だけ', failed: '読めなかった', missing: '無い', skipped: '省いた' };
const CLAIM_ORDER = ['verified', 'read', 'hypothesis', 'open', 'refuted'];
const STATUS_BADGE = { verified: 'b-verified', read: 'b-read', hypothesis: 'b-hypothesis', open: 'b-open', refuted: 'b-refuted', likely: 'b-likely' };

function badge(text, cls, title) {
  return h('span', { class: `badge ${cls}`, title }, text);
}

function confBadge(c) {
  return c ? badge(c, `b-${c}`) : badge('未評価', 'b-unrated');
}

export function claimLabel(model, c) {
  const weak = c.status === 'verified' && model.lint.some((l) => l.code === 'verified-without-evidence' && l.ref && l.ref.claim === c.id);
  return weak ? { text: '根拠不足', cls: 'b-weak', title: '「確かめた」とあるが、根拠の位置か確かめ方が書かれていない' } : { text: CLAIM_STATUS[c.status], cls: STATUS_BADGE[c.status] };
}

// ---- 概要 ----

export function renderSummary(el, app) {
  const m = app.model;
  const inv = m.investigation;
  const t = m.trust;
  clearEl(el);
  const page = h('div', { class: 'page' });
  el.appendChild(page);
  page.appendChild(h('h1', null, m.title));
  if (inv && inv.question) page.appendChild(h('div', { class: 'muted' }, '問い: ', inv.question));
  if (inv && inv.updated) page.appendChild(h('div', { class: 'dim small' }, `記録の更新: ${inv.updated}`));

  // 結論を先に
  page.appendChild(h('h2', null, '結論'));
  if (inv && inv.conclusion && inv.conclusion.text) {
    const c = inv.conclusion;
    const warn = m.lint.filter((l) => l.code.startsWith('conclusion-'));
    page.appendChild(
      h('div', { class: 'card conclusion' },
        h('div', { class: 'badges' },
          badge(CONCLUSION_STATUS[c.status] || c.status, STATUS_BADGE[c.status] || 'b-open'),
          c.confidence ? h('span', { class: `badge b-${c.confidence}` }, `確かさ ${c.confidence}`) : badge('確かさは書かれていない', 'b-unrated'),
          m.freshness.state === 'stale' ? badge('古い索引での出力から', 'b-stale') : null),
        h('p', { class: 'text' }, c.text),
        warn.map((w) => h('div', { class: 'warnline small' }, '⚠ ', w.text)),
        c.claims.length ? h('div', { class: 'small muted', style: { marginTop: '6px' } }, '支える主張: ', c.claims.map((id, i) => [i ? '、' : '', h('button', { class: 'loc', onclick: () => app.select({ type: 'claim', id }) }, id)])) : null,
        conclusionVerdict(app))
    );
  } else {
    page.appendChild(
      h('div', { class: 'card conclusion' },
        h('div', { class: 'empty' }, inv ? '結論はまだ書かれていない。' : '調査の記録が入っていないので、結論は無い。下はツールの出力だけから数えたもの。'),
        !inv ? h('div', { class: 'small muted', style: { marginTop: '6px' } }, '記録の書き方は docs/investigation-format.md。agentfindings new で、ひな形を作れる。') : null)
    );
  }

  // 自分で確かめたほうがいい所
  const att = m.attention || [];
  if (!att.length) {
    page.appendChild(h('h2', null, '自分で確かめたほうがいい所（0）'));
    page.appendChild(h('div', { class: 'empty' }, '目立つものは無い（無いことは正しさの証明ではない）'));
  } else page.appendChild(attentionSection(app, att));

  // この答えの確かさ
  page.appendChild(h('h2', null, 'この調査の確かさと調べ残し'));
  const stat = (n, text, action, cls) => h('div', { class: 'stat' }, h('b', { class: cls }, String(n)), action ? h('button', { class: 'loc', onclick: action }, text) : h('span', null, text));
  const grid = h('div', { class: 'grid2' });
  grid.appendChild(
    h('div', { class: 'card' },
      h('div', { class: m.freshness.state === 'stale' ? 'warnline' : 'muted' }, freshnessLine(m)),
      m.freshness.detail.map((d) => h('div', { class: 'small dim' }, `${d.index}: ${d.state}${d.builtAgo ? `（${d.builtAgo}）` : ''}`)),
      h('div', { style: { marginTop: '8px' } },
        stat(t.high, '本の矢印が high（実線）', () => app.filterEdges('high')),
        stat(t.medium, '本が medium（破線）', () => app.filterEdges('medium')),
        stat(t.low, '本が low（点線）', () => app.filterEdges('low'), t.low ? 'errline' : ''),
        stat(t.unrated, '本が未評価（確かさの記載なし）', () => app.filterEdges('unrated')),
        t.pointer ? stat(t.pointer, '本がポインタ経由（関数ポインタ・表・引数）', () => app.filterEdges('pointer')) : null,
        t.condOff ? stat(t.condOff, '本が #if で無効らしい行', () => app.filterEdges('off'), 'errline') : null))
  );
  grid.appendChild(
    h('div', { class: 'card' },
      stat(t.cuts, 'か所でツールが一覧を打ち切った', () => app.select({ type: 'cuts', ids: m.cuts.filter((c) => c.type === 'cut').map((c) => c.id) }), t.cuts ? 'warnline' : ''),
      stat(t.frontier, 'か所の先が未調査', () => app.select({ type: 'cuts', ids: m.cuts.filter((c) => c.type === 'frontier').map((c) => c.id) })),
      stat(t.ambiguous, '個の関数は定義が不明（同じ名前が複数）', t.ambiguous ? () => app.select({ type: 'nodes', ids: m.nodes.filter((n) => n.ambiguous).map((n) => n.id), title: '定義が不明な関数' }) : null, t.ambiguous ? 'errline' : ''),
      stat(t.failedSections + t.partialSections, '個の項目が、ツールの出力で一部だけか読めなかった', () => app.setTab('sources')),
      stat(t.lintError + t.lintWarn, '個の注意（チェック結果）', () => app.setTab('checks'), t.lintError ? 'errline' : t.lintWarn ? 'warnline' : ''),
      t.weakestRoute ? h('div', { class: 'stat' }, h('b', null, ''), h('span', null, '経路の一番弱い確かさ: '), confBadge(t.weakestRoute === 'unrated' ? null : t.weakestRoute)) : null)
  );
  page.appendChild(grid);

  // 言い切ったこと
  if (inv) {
    page.appendChild(h('h2', null, `主張（${inv.claims.length}）`));
    if (!inv.claims.length) page.appendChild(h('div', { class: 'empty' }, 'まだ無い'));
    const card = h('div', { class: 'card' });
    const sorted = [...inv.claims].sort((a, b) => CLAIM_ORDER.indexOf(a.status) - CLAIM_ORDER.indexOf(b.status));
    for (const c of sorted) card.appendChild(claimRow(app, c));
    if (inv.claims.length) page.appendChild(card);
    page.appendChild(h('div', { class: 'small dim' }, '「読んだだけ」は読んだという記録で、正しく読めた証明ではない。「確かめた」には、根拠の位置と確かめ方が要る。'));

    const openQ = inv.questions.filter((q) => q.status === 'open');
    const answered = inv.questions.filter((q) => q.status !== 'open');
    page.appendChild(h('h2', null, `まだ分からないこと（${openQ.length}）`));
    if (!inv.questions.length) page.appendChild(h('div', { class: 'empty' }, '書かれていない'));
    else
      page.appendChild(
        h('div', { class: 'card' },
          h('ul', { class: 'list' },
            openQ.map((q) => {
              const ta = h('textarea', { rows: 1, placeholder: 'あなたの答え（分かれば。人の判断として保存）', style: { width: '100%', marginTop: '4px', background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: '6px', padding: '3px 6px', fontSize: '12px' } });
              ta.value = ((app.getReview().questions || {})[q.id] || {}).answer || '';
              ta.addEventListener('change', () => app.setReviewQuestion(q.id, ta.value));
              return h('li', null, badge('未解決の問い', 'b-open'), ' ', q.text, h('span', { class: 'dim small mono' }, ' ' + q.id), ta);
            }),
            answered.map((q) => h('li', { class: 'muted' }, badge('答えあり', 'b-verified'), ' ', q.text, q.answer ? h('div', { class: 'small' }, '→ ', q.answer) : null))))
      );
    if (inv.cuts.length) {
      page.appendChild(h('h2', null, '範囲外にしたこと（エージェントの判断）'));
      page.appendChild(h('div', { class: 'card' }, h('ul', { class: 'list' }, inv.cuts.map((c) => h('li', null, c.text, c.why ? h('div', { class: 'small muted' }, c.why) : null)))));
    }
    if (inv.next.length) {
      page.appendChild(h('h2', null, '次にやること'));
      page.appendChild(h('div', { class: 'card' }, h('ol', null, inv.next.map((n) => h('li', null, n)))));
    }
  }

  // コードの行への人のメモ（コードの欄の右クリック・Ctrl+K Ctrl+N で書く）
  const notes = Object.entries(app.getReview().lines || {}).sort(([, a], [, b]) => a.file.localeCompare(b.file) || a.line - b.line);
  if (notes.length) {
    page.appendChild(h('h2', null, `コードの行へのメモ（${notes.length}）`));
    page.appendChild(h('div', { class: 'card' },
      h('ul', { class: 'list', style: { paddingLeft: '0' } },
        notes.map(([, n]) => h('li', null,
          h('button', { class: 'loc', onclick: () => app.codeView.open(n.file, n.line, {}), title: n.code || '' }, `${n.file}:${n.line}`), ' ', n.text))),
      h('div', { class: 'small dim' }, 'コードの行を右クリック → 「この行にメモを書く」か Ctrl+K Ctrl+N（Vim のキーなら Space m）で書く。人の判断のファイルの lines に残り、次のエージェントが読む')));
  }

  // 人の判断（全体）
  page.appendChild(h('h2', null, '人の判断'));
  const rv = app.getReview();
  const ta = h('textarea', { rows: 3, placeholder: '全体についてのメモ（この画面の中と、書き出した判断のファイルに残る）', style: { width: '100%', background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: '6px', padding: '6px' } });
  ta.value = rv.general || '';
  ta.addEventListener('change', () => app.setReviewGeneral(ta.value));
  page.appendChild(h('div', { class: 'card' }, ta, h('div', { class: 'small dim' }, app.config.live ? '入力のフォルダに agentfindings.review.json として保存する。' : '「書き出し」→「人の判断」でファイルにできる。そのファイルを次に入力へ入れると、エージェントが読める。')));

  // 経路
  if (m.routes.length) {
    page.appendChild(h('h2', null, `経路（${m.routes.length}）`));
    const card = h('div', { class: 'card' });
    for (const r of m.routes) {
      card.appendChild(
        h('div', { class: 'stat' },
          r.found ? confBadge(r.confidence) : h('span', { class: 'badge b-low', title: '直接の呼び出しでは見つからなかった。関数ポインタ経由ならあるかもしれない（「無い」ではない）' }, '直接は見つからない'),
          h('button', { class: 'loc', onclick: () => app.setTab('routes', { route: r.id }) }, `${r.from} → ${r.to}`),
          h('span', { class: 'small muted' }, r.found ? `${r.hops} 段${r.weakest ? `・一番弱いのは ${r.weakest} 段目` : ''}${r.truncated ? '・✂ 探索を打ち切り' : ''}${r.viaPointers ? '・関数ポインタ経由' : ''}` : '直接の呼び出しでは見えない'))
      );
    }
    page.appendChild(card);
  }

  // 影響
  for (const im of m.impacts) {
    page.appendChild(h('h2', { title: 'impact の出力。名前でたどって届きうる関数で、壊れる範囲の全部ではない' }, `${im.subject} から名前でたどって届きうる関数`));
    page.appendChild(
      h('div', { class: 'card' },
        h('div', null, `名前で辿って届きうる関数: ${im.total} 個（壊れる所の証明ではない）`),
        im.entries.length ? h('div', { class: 'small muted' }, `呼ぶ所が見つからない（入口かもしれない）: ${im.entries.slice(0, 20).join(', ')}${im.entries.length > 20 ? ' …' : ''}`) : null,
        im.byDir.length ? h('table', { class: 't', style: { marginTop: '6px' } }, h('tr', null, h('th', null, 'フォルダ'), h('th', null, '関数')), im.byDir.slice(0, 12).map((d) => h('tr', null, h('td', { class: 'mono' }, d.dir), h('td', { class: 'num' }, String(d.funcs))))) : null)
    );
  }

  // ログの出どころ
  for (const lg of m.logs) {
    page.appendChild(h('h2', null, `このログを出しうる所: "${clip(lg.text, 50)}"`));
    page.appendChild(
      h('div', { class: 'card' },
        lg.ties > 1 ? h('div', { class: 'warnline small' }, `⚠ 一番の点数が ${lg.ties} か所ある。どれが出したかはこれだけでは決まらない`) : null,
        h('table', { class: 't' },
          h('tr', null, h('th', { title: 'ツールが付けた、ログの文字との一致の点数' }, '一致の点数'), h('th', null, '場所'), h('th', null, '関数'), h('th', null, '書式'), h('th', null, '条件')),
          lg.hits.map((x) => h('tr', null, h('td', { class: 'num' }, `${x.score}${x.score === lg.best ? '★' : ''}`), h('td', null, app.locEl(x.file, x.line)), h('td', { class: 'mono' }, x.func), h('td', { class: 'mono small' }, clip(x.format, 60), x.full ? '' : h('span', { class: 'warnline' }, '（一部一致）')), h('td', { class: 'small muted' }, x.when.join('; '))))))
    );
  }

  // 入力
  page.appendChild(h('h2', null, `入力（${m.docs.length}）`));
  page.appendChild(
    h('div', { class: 'card' },
      h('ul', { class: 'list' },
        m.docs.map((d) => h('li', null,
          h('button', { class: 'loc', onclick: () => app.setTab('sources', { doc: d.id }) }, d.name), ' ',
          badge(d.kind, 'b-entry'), ' ',
          h('span', { class: 'small muted' }, d.title), d.stale ? badge('古い索引', 'b-stale') : null,
          d.command ? h('div', { class: 'small dim mono' }, d.command) : null))))
  );
  if (inv && inv.log.length) {
    page.appendChild(h('h2', null, '経緯'));
    page.appendChild(h('div', { class: 'card' }, h('ul', { class: 'list' }, inv.log.map((l) => h('li', null, l.at ? h('span', { class: 'dim mono small' }, l.at + '  ') : null, l.text)))));
  }
}

export function claimRow(app, c) {
  const m = app.model;
  const lbl = claimLabel(m, c);
  const lints = m.lint.filter((l) => l.ref && l.ref.claim === c.id);
  const rv = app.getReview().claims[c.id] || {};
  const verdictBtn = (v, text) =>
    h('button', { class: 'btn small', 'aria-pressed': rv.verdict === v ? 'true' : 'false', onclick: () => app.setReviewClaim(c.id, { verdict: rv.verdict === v ? '' : v }) }, text);
  const ta = h('textarea', { placeholder: 'この主張へのメモ', rows: 1 });
  ta.value = rv.comment || '';
  ta.addEventListener('change', () => app.setReviewClaim(c.id, { comment: ta.value }));
  // キーで判断を付ける: 主張を押すか Tab で移り、j / k で次・前、a 同意・d 疑問・w 違う（もう一度で外す）、
  // Enter で右に詳細と根拠の行、m でメモへ
  const row = h('div', { class: 'claim', id: `claim-${c.id}`, tabindex: '0', 'aria-label': `主張 ${c.id}: ${c.text}（a 同意・d 疑問・w 違う・Enter 根拠・m メモ・j / k 次・前）`, title: '押すと右に詳細、下のコードの欄に根拠の行' },
    h('div', null, badge(lbl.text, lbl.cls, lbl.title)),
    h('div', null,
      h('div', { class: 'text' }, c.text, ' ', h('span', { class: 'dim small mono' }, c.id)),
      c.how ? h('div', { class: 'why' }, '確かめ方: ', c.how) : null,
      c.evidence.length ? h('div', { class: 'ev' }, h('span', { class: 'small muted' }, '根拠:'), c.evidence.map((e) => (e.file ? app.locEl(e.file, e.line, e.func) : h('button', { class: 'loc', onclick: () => app.findAndSelect(e.func) }, e.func)))) : null,
      c.against.length ? h('div', { class: 'ev' }, h('span', { class: 'small muted' }, '反する所:'), c.against.map((e) => (e.file ? app.locEl(e.file, e.line, e.func) : h('span', { class: 'mono small' }, e.func)))) : null,
      lints.map((l) => h('div', { class: 'warnline small' }, '⚠ ', l.text)),
      rv.verdict && rv.text && rv.text !== c.text ? h('div', { class: 'warnline small', title: `判断を付けたときの文: ${rv.text}` }, '⚠ 判断を付けたあとで、主張の文が書き換わった。付けた判断（', { agree: '同意', doubt: '疑問', wrong: '違う' }[rv.verdict], '）を見直す') : null,
      h('div', { class: 'review' }, h('span', { class: 'small muted' }, '人の判断:'), verdictBtn('agree', '同意'), verdictBtn('doubt', '疑問'), verdictBtn('wrong', '違う'), ta)));
  // 右に詳細、下のコードの欄に最初の根拠の行
  const open = () => app.showInCode({ type: 'claim', id: c.id });
  row.addEventListener('keydown', (ev) => {
    if (ev.target !== row || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    const k = ev.key;
    const all = () => [...document.querySelectorAll('.claim[tabindex]')];
    const move = (d) => {
      const list = all();
      const i = list.indexOf(row);
      const next = list[i + d];
      if (next) {
        next.focus();
        next.scrollIntoView({ block: 'nearest' });
      }
    };
    const set = (v) => app.setReviewClaim(c.id, { verdict: rv.verdict === v ? '' : v });
    if (k === 'j' || k === 'ArrowDown') move(1);
    else if (k === 'k' || k === 'ArrowUp') move(-1);
    else if (k === 'a') set('agree');
    else if (k === 'd') set('doubt');
    else if (k === 'w') set('wrong');
    else if (k === 'm') ta.focus();
    else if (k === 'Enter') open();
    else return;
    ev.preventDefault();
    ev.stopPropagation();
  });
  // 主張の文のあたりを押しても Enter と同じ（ボタン・メモ欄・根拠の位置は、それぞれの動きのまま）
  row.addEventListener('click', (ev) => {
    if (ev.target.closest('button, textarea, a, input')) return;
    if (String(window.getSelection() || '')) return; // 文を選んでいるときは開かない
    open();
  });
  return row;
}

// ---- 経路 ----

export function renderRoutes(el, app, opts = {}) {
  const m = app.model;
  clearEl(el);
  const page = h('div', { class: 'page', style: { maxWidth: 'none' } });
  el.appendChild(page);
  page.appendChild(h('h1', null, '経路'));
  page.appendChild(h('div', { class: 'small muted' }, '経路はコードの中のつながり。実行されることの証明ではない。経路の確かさは一番弱い段の確かさ。'));
  if (!m.routes.length) {
    page.appendChild(h('div', { class: 'empty', style: { marginTop: '20px' } }, '経路の出力（path / path --all）が入力に無い。'));
    return;
  }
  const byPair = new Map();
  for (const r of m.routes) {
    const k = `${r.from} → ${r.to}`;
    if (!byPair.has(k)) byPair.set(k, []);
    byPair.get(k).push(r);
  }
  for (const [pair, list] of byPair) {
    page.appendChild(h('h2', null, `${pair}（${list.length} 本）`));
    list.forEach((r, i) => {
      const box = h('div', { class: 'card route', id: `route-${r.id}` });
      if (opts.route === r.id) box.style.borderColor = 'var(--accent)';
      box.appendChild(
        h('div', { class: 'route-head' },
          h('b', { class: 'mono' }, `#${i + 1}`),
          r.found ? confBadge(r.confidence) : h('span', { class: 'badge b-low', title: '直接の呼び出しでは見つからなかった。関数ポインタ経由ならあるかもしれない（「無い」ではない）' }, '直接は見つからない'),
          r.found ? h('span', { class: 'small muted' }, `${r.hops} 段・${r.visited} 個の関数を見た`) : null,
          r.viaPointers ? h('span', { class: 'badge b-pointer', title: '関数ポインタ・表・引数を通る段がある。行き先は実行時に決まる' }, '◇ ポインタ経由') : null,
          r.truncated ? h('span', { class: 'badge b-cut', title: '経路の探索を上限で止めた。ほかの経路があるかもしれない' }, '✂ 探索を打ち切り') : null,
          r.found ? h('button', { class: 'btn small', onclick: () => app.showRouteInGraph(r.id) }, '図で見る') : null,
          r.found ? h('button', { class: 'btn small', title: '経路の段を 1 つずつ、呼んでいる行をコードで開いて見る（Alt+↓ / Alt+↑ で次・前、Vim のキーなら ] r / [ r）', onclick: () => app.startRouteWalk(r.id) }, 'コードで順に見る') : null,
          h('span', { class: 'small dim' }, app.docName(r.doc)))
      );
      if (r.found) {
        const chain = h('div', { class: 'route-chain' });
        r.steps.forEach((s, j) => {
          const nid = r.nodes[j];
          chain.appendChild(
            h('div', { class: 'hop-node', onclick: () => nid && app.select({ type: 'node', id: nid }) },
              h('div', { class: 'nm' }, breakable(s.func)),
              h('div', { class: 'fl' }, s.file ? breakable(locText(s.file, j + 1 < r.steps.length ? s.line : 0)) : 'ファイル不明'))
          );
          if (j + 1 < r.steps.length) {
            const eid = r.edges[j];
            const cls = s.confidence ? `c-${s.confidence}` : 'c-unrated';
            chain.appendChild(
              h('div', { class: `hop-edge ${cls}${r.weakest === j + 1 ? ' weakest' : ''}`, onclick: () => eid && app.select({ type: 'edge', id: eid }), title: s.why || '' },
                h('span', { class: 'conf' }, s.confidence || '未評価'),
                h('div', { class: 'arrow' }),
                s.via ? h('div', { class: 'lbl' }, `経由 ${s.via}`) : null,
                s.cond ? h('div', { class: 'lbl', style: { color: 'var(--low)' } }, clip(condText(s.cond), 40)) : null,
                r.weakest === j + 1 ? h('div', { class: 'lbl', style: { color: 'var(--low)' } }, '一番弱い段') : null)
            );
          }
        });
        box.appendChild(chain);
        const weakSteps = r.steps.filter((s) => s.why);
        for (const s of weakSteps) box.appendChild(h('div', { class: 'why' }, `${s.func} の段: `, toolText(s.why)));
        for (const s of r.steps.filter((x) => x.cond)) box.appendChild(h('div', { class: 'why' }, `${s.func} の呼び出しの行: ${condText(s.cond)}`));
      } else {
        box.appendChild(h('div', null, '直接の呼び出しでは見えない。「無い」ではない。'));
        if (r.boundaries.length) {
          box.appendChild(h('div', { class: 'small muted', style: { marginTop: '6px' } }, 'たどれる呼び出しが関数ポインタで途切れた所（行き先は targets で調べる）:'));
          box.appendChild(h('ul', { class: 'list' }, r.boundaries.map((b) => h('li', null, h('span', { class: 'mono' }, `${b.func} .${b.member.replace(/^\./, '')}`), ' ', app.locEl(b.file, b.line), b.text ? h('div', { class: 'small mono dim' }, b.text) : null))));
        }
      }
      if (r.hint) box.appendChild(h('div', { class: 'small dim' }, 'ヒント: ', toolText(r.hint)));
      page.appendChild(box);
    });
  }
  if (opts.route) {
    const t = el.querySelector(`#route-${CSS.escape(opts.route)}`);
    if (t) setTimeout(() => t.scrollIntoView({ block: 'center' }), 0);
  }
}

// ---- 構造 ----

export function renderStructure(el, app) {
  const m = app.model;
  clearEl(el);
  if (!m.structures.length) {
    el.appendChild(h('div', { class: 'page' }, h('h1', null, '構造'), h('div', { class: 'empty' }, '構造の出力（structure --json）が入力に無い。')));
    return;
  }
  const page = h('div', { class: 'page', style: { maxWidth: 'none' } });
  el.appendChild(page);
  for (const st of m.structures) {
    page.appendChild(h('h1', null, st.detail ? `${st.detail.from} が ${st.detail.to} から使うもの` : st.focus ? `構造: ${st.focus}` : '構造'));
    page.appendChild(h('div', { class: 'small muted' }, '名前の一致で数えた「どのまとまりがどのまとまりを使うか」。関数ポインタを通した依存は入らない。', st.sameName ? `同じ名前が複数ある ${st.sameName} 個の名前（参照 ${st.sameNameRefs} 件）は数えていない。` : '', st.stale ? ' 地図は古い。' : ''));
    const groups = [['edges', '矢印'], ['incoming', '入ってくる'], ['internal', '中どうし'], ['outgoing', '出ていく']].filter(([k]) => st[k].length);
    const all = groups.flatMap(([k]) => st[k]);
    if (all.length) {
      const limitSel = h('select', { class: 'btn small' }, [15, 30, 60, 1000].map((n) => h('option', { value: n }, n >= 1000 ? `すべて（${all.length} 本）` : `多い順に ${n} 本（全 ${all.length} 本）`)));
      const gwrap = h('div', { class: 'canvas-wrap', style: { height: '520px', border: '1px solid var(--line)', borderRadius: '12px', background: 'var(--bg)', margin: '10px 0' } });
      const tools = h('div', { class: 'canvas-tools' }, limitSel);
      gwrap.appendChild(tools);
      page.appendChild(gwrap);
      const gv = new GraphView(gwrap, { onNode: () => {}, onNodeDbl: () => {}, onEdge: () => {}, onCuts: () => {}, onBackground: () => {} });
      const drawIt = () => {
        const lim = Number(limitSel.value);
        const top = [...all].sort((a, b) => b.count - a.count).slice(0, lim);
        const max = Math.max(1, ...top.map((e) => e.count));
        const ids = new Map();
        const nodes = [];
        const nid = (name) => {
          if (!ids.has(name)) {
            const id = 'm' + ids.size;
            ids.set(name, id);
            nodes.push({ id, name, file: '', line: 0, kind: 'module', roles: name === st.focus ? ['subject'] : [], flags: {}, candidates: [], notes: [], frontier: [], cuts: [], defsCount: 0 });
          }
          return ids.get(name);
        };
        const edges = top.map((e, i) => ({ id: 'me' + i, from: nid(e.from), to: nid(e.to), kind: 'dep', rated: false, confidence: null, labels: [String(e.count)], whys: [], evidence: [], width: 1 + (e.count / max) * 6, condOff: false, disagree: false }));
        gv.draw({ nodes, edges, cuts: [] }, nodes, edges, { dir: 'LR', labels: true, visibleDocs: new Set(), showCuts: false, showFrontier: false });
        gv.fit();
      };
      limitSel.addEventListener('change', drawIt);
      requestAnimationFrame(drawIt);
      for (const [k, title] of groups) {
        const list = [...st[k]].sort((a, b) => b.count - a.count);
        const max = Math.max(1, ...list.map((e) => e.count));
        page.appendChild(h('h2', null, `${title}（${list.length}）`));
        page.appendChild(
          h('table', { class: 't' },
            h('tr', null, h('th', null, '使う側'), h('th', null, '使われる側'), h('th', null, '数'), h('th', { style: { width: '30%' } }, '')),
            list.slice(0, 200).map((e) => h('tr', null, h('td', { class: 'mono' }, e.from), h('td', { class: 'mono' }, e.to), h('td', { class: 'num' }, String(e.count)), h('td', null, h('div', { class: 'bar', style: { width: `${(e.count / max) * 100}%` } })))))
        );
      }
    }
    if (st.detail) {
      page.appendChild(h('h2', null, `使っている名前（${st.detail.symbols.length}${st.detail.truncated ? ` / 全部で ${st.detail.total}` : ''}）`));
      page.appendChild(
        h('table', { class: 't' },
          h('tr', null, h('th', null, '名前'), h('th', null, '定義'), h('th', null, '使っているファイル')),
          st.detail.symbols.map((s) => h('tr', null, h('td', { class: 'mono' }, s.name), h('td', null, app.locEl(s.file, 0)), h('td', { class: 'small mono' }, s.users.slice(0, 4).join(', '), s.usersTotal > s.users.length ? ` ほか ${s.usersTotal - s.users.length}` : ''))))
      );
    }
  }
}

// ---- 読んだ範囲 ----

export function renderCoverage(el, app) {
  const m = app.model;
  const inv = m.investigation;
  clearEl(el);
  const page = h('div', { class: 'page' });
  el.appendChild(page);
  page.appendChild(h('h1', null, '読んだ範囲'));
  // 見本付きの凡例（帯の上の印と同じ見た目）
  const key = (sample, text) => h('span', { class: 'cov-key' }, sample, text);
  const segSample = (cls) => h('span', { class: 'cov-key-track' }, h('span', { class: `cov-seg ${cls}`, style: { left: '3px', width: '22px' } }));
  const pinSample = (cls) => h('span', { class: 'cov-key-track' }, h('span', { class: `cov-pin ${cls}`, style: { left: '13px' } }));
  page.appendChild(
    h('div', { class: 'cov-legend small' },
      key(segSample('tool'), 'ツールの出力に本文がある行'),
      key(segSample('elided'), 'ツールが省略した行'),
      key(segSample('agent'), 'エージェントが「読んだ」と書いた範囲'),
      key(pinSample('verified'), '確かめた主張の根拠'),
      key(pinSample('claim'), 'ほかの主張の根拠'),
      key(pinSample('call'), '呼び出しの行'))
  );
  page.appendChild(h('div', { class: 'small dim' }, '読んだことは、正しく読めた証明ではない。帯の印を押すと、その関数や主張を右に出し、下のコードの欄でその行を開く。'));
  const files = new Map();
  const get = (f) => {
    if (!files.has(f)) files.set(f, { segs: [], pins: [] });
    return files.get(f);
  };
  for (const b of m.bodies) for (const c of b.chunks) get(b.file).segs.push({ a: c.start, b: c.end, cls: c.elided ? 'elided' : 'tool', title: `${b.name} ${c.start}-${c.end}${c.elided ? '（ツールが省略）' : ''}`, node: b.node });
  if (inv) {
    for (const r of inv.reads) get(r.file).segs.push({ a: r.start, b: r.end, cls: 'agent', title: `読んだ: ${r.start}-${r.end}${r.purpose ? ' ' + r.purpose : ''}`, purpose: r.purpose });
    for (const c of inv.claims) for (const e of c.evidence) if (e.file && e.line) get(e.file).pins.push({ line: e.line, cls: c.status === 'verified' ? 'verified' : 'claim', title: `${c.id}: ${clip(c.text, 80)}（押すとコードで開く）`, claim: c.id });
  }
  for (const e of m.edges) for (const ev of e.evidence) if (ev.file && ev.line && files.has(ev.file)) get(ev.file).pins.push({ line: ev.line, cls: 'call', title: `呼び出し ${ev.line}（押すとコードで開く）`, edge: e.id });
  if (!files.size) {
    page.appendChild(h('div', { class: 'empty', style: { marginTop: '16px' } }, 'ツールの出力に関数の本文（context）が無く、調査の記録にも読んだ範囲が無い。'));
  }
  const sorted = [...files.entries()].sort((a, b) => b[1].segs.length - a[1].segs.length);
  for (const [file, f] of sorted) {
    const lines = [...f.segs.flatMap((s) => [s.a, s.b]), ...f.pins.map((p) => p.line)];
    let lo = Math.min(...lines);
    let hi = Math.max(...lines);
    const pad = Math.max(5, Math.round((hi - lo) * 0.05));
    lo = Math.max(1, lo - pad);
    hi = hi + pad;
    const span = Math.max(1, hi - lo);
    const pct = (x) => `${((x - lo) / span) * 100}%`;
    const track = h('div', { class: 'cov-track' });
    // 押すと: 選べるもの（関数・主張・矢印）は右に出し、どれも下のコードの欄でその行を開く
    const openAt = (sel, line) => app.showInCode(sel || { type: 'loc', file, line }, file, line);
    for (const s of f.segs) {
      track.appendChild(h('div', { class: `cov-seg ${s.cls}`, title: s.title, style: { left: pct(s.a), width: `max(3px, ${((s.b - s.a + 1) / span) * 100}%)` }, onclick: () => openAt(s.node ? { type: 'node', id: s.node } : null, s.a) }));
    }
    for (const p of f.pins) track.appendChild(h('div', { class: `cov-pin ${p.cls}`, title: p.title, style: { left: pct(p.line) }, onclick: () => openAt(p.claim ? { type: 'claim', id: p.claim } : p.edge ? { type: 'edge', id: p.edge } : null, p.line) }));
    // エージェントが読んだと書いた範囲は、帯だと細くて押しにくいので、行の範囲でも並べる
    const reads = f.segs.filter((s) => s.cls === 'agent').sort((x, y) => x.a - y.a);
    const readLines = new Set();
    for (const s of f.segs) if (s.cls !== 'elided') for (let i = s.a; i <= s.b && readLines.size < 200000; i++) readLines.add(i);
    page.appendChild(
      h('div', { class: 'cov-file' },
        h('div', { class: 'fname' }, file, h('span', { class: 'small dim' }, readLines.size ? `  本文 ${readLines.size} 行がツールの出力にある` : '  本文はツールの出力に無い（印の行だけ）')),
        track,
        h('div', { class: 'cov-scale' }, h('span', null, String(lo)), h('span', null, String(hi))),
        reads.length
          ? h('div', { class: 'cov-reads small' }, h('span', { class: 'muted' }, '読んだ:'), reads.map((s) => h('button', { class: 'loc', title: `${file}:${s.a}-${s.b}${s.purpose ? ' ' + s.purpose : ''}。押すとコードの欄でその行を開く`, onclick: () => openAt(null, s.a) }, `${s.a}-${s.b}`, s.purpose ? h('span', { class: 'dim' }, ` ${clip(s.purpose, 40)}`) : null)))
          : null)
    );
  }
  const unread = m.nodes.filter((n) => n.kind === 'func' && !n.bodyRead && !n.flags.trivial);
  page.appendChild(h('h2', null, `本文を読んだ記録が無い関数（${unread.length}）`));
  page.appendChild(h('div', { class: 'small muted' }, '呼び出しの行は見えているが、関数の中身はツールの出力にも調査の記録にも無い。'));
  page.appendChild(
    h('div', { class: 'card' },
      unread.length
        ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px 12px' } }, unread.slice(0, 300).map((n) => h('button', { class: 'loc', onclick: () => app.select({ type: 'node', id: n.id }) }, n.name)), unread.length > 300 ? h('span', { class: 'dim' }, ` ほか ${unread.length - 300}`) : null)
        : h('div', { class: 'empty' }, '無い'))
  );
}

// ---- 入力 ----

export function renderSources(el, app, opts = {}) {
  const m = app.model;
  clearEl(el);
  const page = h('div', { class: 'page' });
  el.appendChild(page);
  page.appendChild(h('h1', null, '入力'));
  page.appendChild(h('div', { class: 'small muted' }, 'この画面が読んだもの。ここに無いことは図にも無い。'));
  for (const d of m.docs) {
    const raw = h('pre', { class: 'raw' });
    raw.textContent = d.rawText + (d.rawCut ? '\n…（長いので、画面では以降を省略）' : '');
    const det = h('details', null, h('summary', { class: 'small muted', style: { cursor: 'pointer' } }, '中身を見る'), raw);
    if (opts.doc === d.id) det.open = true;
    page.appendChild(
      h('div', { class: 'card', id: `doc-${d.id}` },
        h('div', { class: 'route-head' }, h('b', { class: 'mono' }, d.name), badge(d.kind, 'b-entry'), d.stale ? badge('古い索引', 'b-stale') : null, h('span', { class: 'small muted' }, d.title)),
        d.command ? h('div', { class: 'mono small dim' }, '$ ', d.command) : null,
        d.at ? h('div', { class: 'small dim' }, d.at) : null,
        d.counts.nodes + d.counts.edges + d.counts.cuts + d.counts.frontier ? h('div', { class: 'small muted' }, `関数 ${d.counts.nodes}・矢印 ${d.counts.edges}・打ち切り ${d.counts.cuts}・未調査 ${d.counts.frontier}`) : null,
        d.sections.length ? h('div', { class: 'badges' }, d.sections.map((s) => badge(`${s.name}: ${SECTION_JA[s.state] || s.state}`, s.state === 'ok' ? 'b-read' : s.state === 'partial' ? 'b-cut' : 'b-low', s.reason))) : null,
        d.warnings.map((w) => h('div', { class: 'warnline small' }, '⚠ ', w)),
        d.notices.map((n) => h('div', { class: `small ${n.level === 'error' ? 'errline' : n.level === 'warn' ? 'warnline' : 'muted'}` }, n.level === 'info' ? '・ ' : '⚠ ', toolText(n.text))),
        det)
    );
  }
  if (opts.doc) {
    const t = el.querySelector(`#doc-${CSS.escape(opts.doc)}`);
    if (t) setTimeout(() => t.scrollIntoView({ block: 'start' }), 0);
  }
}

// ---- 確かめたこと ----

export function renderChecks(el, app) {
  const m = app.model;
  clearEl(el);
  const page = h('div', { class: 'page' });
  el.appendChild(page);
  page.appendChild(h('h1', null, 'チェック結果'));
  page.appendChild(h('div', { class: 'small muted' }, '入力と調査の記録を機械的に確かめた結果。要注意: このままだと誤解を生む。注意: 人が見て判断すること。参考: 知っておくとよいこと。'));
  for (const [level, title] of [['error', '要注意'], ['warn', '注意'], ['info', '参考']]) {
    const list = m.lint.filter((l) => l.level === level);
    page.appendChild(h('h2', null, `${title}（${list.length}）`));
    if (!list.length) {
      page.appendChild(h('div', { class: 'empty' }, '無い'));
      continue;
    }
    page.appendChild(
      h('div', { class: 'card' },
        h('ul', { class: 'list' },
          list.map((l) => h('li', { class: level === 'error' ? 'errline' : level === 'warn' ? 'warnline' : '' },
            h('span', { class: 'mono small dim' }, l.code + '  '), l.text,
            l.ref && l.ref.claim ? h('button', { class: 'loc', style: { marginLeft: '8px' }, onclick: () => app.select({ type: 'claim', id: l.ref.claim }) }, l.ref.claim) : null))))
    );
  }
  const notices = m.docs.flatMap((d) => d.notices.map((n) => ({ ...n, doc: d.name })));
  page.appendChild(h('h2', null, `ツールの出力に付いていた注意（${notices.length}）`));
  page.appendChild(h('div', { class: 'card' }, h('ul', { class: 'list' }, notices.map((n) => h('li', { class: n.level === 'error' ? 'errline' : n.level === 'warn' ? 'warnline' : 'muted' }, h('span', { class: 'mono small dim' }, n.doc + '  '), toolText(n.text))))));
}

// 自分で確かめたほうがいい所。項目ごとに「見た」の印を付け、何件見たかを見出しに出す。
// 印は人の判断のファイル（checked）に残るので、次のセッションのエージェントも何を見たかが分かる。
// キー: j / k（↓ / ↑）で移る、Enter で右に詳細（場所があればコードも）、x か Space で見た・戻す
function attentionSection(app, att) {
  const shown = att.slice(0, 30);
  const box = h('div');
  const head = h('h2', null);
  const bar = h('div', { class: 'attn-progress', role: 'progressbar', 'aria-label': '見た数' }, h('div', { class: 'attn-progress-fill' }));
  const list = h('ol', { class: 'list attn-list', style: { paddingLeft: '0' }, 'aria-label': '自分で確かめたほうがいい所（j / k で移る、Enter で開く、x で見た）' });
  const rows = shown.map((a, i) => {
    const check = h('button', { class: 'attn-check', title: '見た・見ていないを切り替える（x）', 'aria-label': '見た', onclick: (ev) => {
      ev.stopPropagation();
      toggle(i);
    } });
    const text = a.target ? h('button', { class: 'attn-link', tabindex: '-1', onclick: () => open(i), title: '押すと右に詳細（Enter）' }, a.text) : h('span', { class: 'attn-text' }, a.text);
    // 重さは左の印の色だけで示し、文は普通の色で読ませる（全部を色付きの下線にしない）
    return h('li', { class: `attn attn-${a.rank <= 1 ? 'high' : a.rank <= 2 ? 'mid' : 'low'}`, tabindex: i === 0 ? '0' : '-1', 'data-i': String(i) }, check, text);
  });
  const sync = () => {
    let done = 0;
    rows.forEach((li, i) => {
      const on = app.isChecked(shown[i]);
      if (on) done++;
      li.classList.toggle('attn-done', on);
      const c = li.querySelector('.attn-check');
      c.textContent = on ? '✓' : '';
      c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    clearEl(head);
    head.append(`自分で確かめたほうがいい所（${att.length}）`, h('span', { class: `attn-count${done === shown.length ? ' attn-all' : ''}` }, done === shown.length ? `全部見た（${done}）` : `見た ${done} / ${shown.length}`));
    bar.firstChild.style.width = `${shown.length ? (done / shown.length) * 100 : 0}%`;
  };
  const focusRow = (i) => {
    const k = Math.max(0, Math.min(rows.length - 1, i));
    rows.forEach((li, j) => li.setAttribute('tabindex', j === k ? '0' : '-1'));
    rows[k].focus();
    return k;
  };
  const toggle = (i) => {
    app.toggleChecked(shown[i]);
    sync();
  };
  // 押したとき・Enter は、選ぶだけでなく右の詳細も出す（しまっていると、何も起きないように見える）
  const open = (i) => {
    const a = shown[i];
    if (!a.target) return;
    app.select(a.target);
    app.wb.reveal('details');
    // 根拠の行をコードの欄で開く（確かめるのは、その行）
    if (a.target.type !== 'cuts') {
      app.keepSelUntil = Date.now() + 1500;
      app.openCodeFor(a.target);
    }
    requestAnimationFrame(() => rows[i] && rows[i].focus());
  };
  list.addEventListener('keydown', (ev) => {
    const li = ev.target.closest && ev.target.closest('li.attn');
    if (!li || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    const i = Number(li.dataset.i);
    const k = ev.key;
    if (k === 'j' || k === 'ArrowDown') focusRow(i + 1);
    else if (k === 'k' || k === 'ArrowUp') focusRow(i - 1);
    else if (k === 'Home' || k === 'g') focusRow(0);
    else if (k === 'End' || k === 'G') focusRow(rows.length - 1);
    else if (k === 'Enter') open(i);
    else if (k === 'x' || k === ' ') {
      toggle(i);
      // 見たら次の見ていない項目へ（Langfuse の注釈の列と同じ流れ）
      if (app.isChecked(shown[i])) {
        const next = shown.findIndex((a, j) => j > i && !app.isChecked(a));
        if (next >= 0) focusRow(next);
      }
    } else if (k === 'n') {
      const next = shown.findIndex((a, j) => j > i && !app.isChecked(a));
      focusRow(next >= 0 ? next : shown.findIndex((a) => !app.isChecked(a)));
    } else return;
    ev.preventDefault();
    ev.stopPropagation();
  });
  rows.forEach((li) => list.appendChild(li));
  sync();
  box.append(head, h('div', { class: 'card' }, bar, list,
    h('div', { class: 'small dim attn-keys' }, 'j / k で移る・Enter で詳細・x で見た（次の見ていない所へ進む）・n で次の見ていない所。見たあとで中身が変わった項目は、見ていないに戻る'),
    att.length > 30 ? h('div', { class: 'small dim' }, `ほか ${att.length - 30} 件`) : null));
  return box;
}

// 結論を信じるか（人の判断）。信じる・条件付き・信じない を付け、条件付きと信じないには理由を書く。
// 付ける前に、判断を変えそうなこと（結論を支える主張に「違う」「疑問」、まだ見ていない確かめる所）を並べる
function conclusionVerdict(app) {
  const m = app.model;
  const rv = app.getReview();
  const cur = rv.verdict || {};
  const box = h('div', { class: 'verdict' });
  const draw = () => {
    clearEl(box);
    const inv = m.investigation;
    const hints = [];
    for (const id of (inv && inv.conclusion && inv.conclusion.claims) || []) {
      const r = rv.claims[id];
      if (r && r.verdict === 'wrong') hints.push(`結論を支える主張 ${id} に「違う」が付いている`);
      else if (r && r.verdict === 'doubt') hints.push(`結論を支える主張 ${id} に「疑問」が付いている`);
    }
    const att = (m.attention || []).slice(0, 30);
    const unseen = att.filter((a) => !app.isChecked(a)).length;
    if (unseen) hints.push(`自分で確かめたほうがいい所を、まだ ${unseen} 件見ていない`);
    if (m.freshness.state === 'stale') hints.push('索引が古い');
    const v = (rv.verdict || {}).value || '';
    const btn = (value, label, tip) => h('button', { class: `btn small verdict-${value}`, 'aria-pressed': v === value ? 'true' : 'false', title: tip, onclick: () => {
      app.setReviewVerdict(v === value ? null : { value, comment: (rv.verdict || {}).comment || '' });
      draw();
    } }, label);
    // append は null を「null」という文字にするので、無いものは除いてから渡す
    box.append(...[
      h('div', { class: 'verdict-row' },
        h('span', { class: 'small muted' }, 'あなたの判断:'),
        btn('trust', '信じる', 'この結論をそのまま使ってよい'),
        btn('caveats', '条件付き', '条件や確かめ残しを付ければ使ってよい（理由を書く）'),
        btn('distrust', '信じない', 'このままでは使えない（理由を書く）'),
        v && rv.verdict.at ? h('span', { class: 'small dim' }, `付けた: ${new Date(rv.verdict.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`) : null),
      hints.length && v !== 'distrust' ? h('div', { class: 'small verdict-hints' }, '判断の前に: ', hints.join('・')) : null,
    ].filter(Boolean));
    if (v === 'caveats' || v === 'distrust') {
      const ta = h('textarea', { rows: 2, class: 'verdict-why', placeholder: v === 'caveats' ? 'どんな条件なら使えるか（例: USE_FAST を定義しないビルドに限る）' : 'なぜ使えないか、何を調べ直してほしいか' });
      ta.value = (rv.verdict || {}).comment || '';
      ta.addEventListener('change', () => app.setReviewVerdict({ value: v, comment: ta.value.trim() }));
      box.appendChild(ta);
    }
  };
  if (cur) draw();
  return box;
}
