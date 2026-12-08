// 「解説」タブ: エージェントが場面ごとに箱・矢印・吹き出し・コードを置いて説明する画面。
// 自由に描けるが、描いたものと入力に根拠のあるものは見た目で分ける（core/explain.js の決まり）。
//   - 入力の矢印に当たる線は、図と同じ線の形（確かさ）で描く
//   - 当たらない線は「描いた線」: 細い実線・中抜きの矢じり・✎ の印
//   - 図の関数に当たる箱は場所を出す。当たらない箱は ✎ の印
//   - 吹き出しの頭に、主張の状態か「✎ 説明（確かめていない）」を出す

import { h, sv, clearEl, textWidth, uiIcon, wheelZoomFactor } from './dom.js';
import { CLAIM_STATUS } from '../core/investigation.js';
import { explainCounts, splitTarget, cellIndex } from '../core/explain.js';
import { popMenu } from './workbench.js';

const U = 100; // at・size の 1 は 100px
const PAD = 12;
const CODE_MAX_LINES = 40;
const PLAY_SECONDS = 3; // 再生のとき、1 つの手順を出しておく秒数（場面の seconds で変えられる）
const sameText = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// 折り返しは測ったままの幅で決める（textWidth は日本語に余白を足すので、それで折ると短く切れる）
let exCtx = null;
function rawWidth(s, font) {
  if (!exCtx) exCtx = document.createElement('canvas').getContext('2d');
  if (!exCtx) return textWidth(s, font);
  exCtx.font = font;
  return exCtx.measureText(s).width;
}

// 幅に収まるように折り返す。英字の語の途中なら空白で切り、日本語は文字ごとに切る
function wrapText(text, maxW, font) {
  const out = [];
  for (const para of String(text || '').split(/\r?\n/)) {
    let line = '';
    for (const ch of [...para]) {
      // 閉じ括弧や句読点は行の頭に置かず、前の行に残す
      if (line && rawWidth(line + ch, font) > maxW && !/[、。，．）」』】〕！？：；…ー,.)\]!?:;]/.test(ch)) {
        const sp = line.lastIndexOf(' ');
        const midWord = /[\w.>-]/.test(ch) && /[\w.>-]$/.test(line);
        if (midWord && sp > 0) {
          out.push(line.slice(0, sp));
          line = line.slice(sp + 1) + ch;
        } else {
          out.push(line);
          line = ch === ' ' ? '' : ch;
        }
      } else line += ch;
    }
    out.push(line);
  }
  return out;
}

function fitLine(s, maxW, font) {
  if (textWidth(s, font) <= maxW) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (textWidth(s.slice(0, mid) + '…', font) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo) + '…';
}

// 箱の縁と、中心から p へ向かう線の交わる所
function border(r, p) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = p[0] - cx;
  const dy = p[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const sx = dx ? r.w / 2 / Math.abs(dx) : Infinity;
  const sy = dy ? r.h / 2 / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return [cx + dx * s, cy + dy * s];
}
const center = (r) => [r.x + r.w / 2, r.y + r.h / 2];

// 説明の文: `コード` と **太字** と改行だけ
export function richText(text) {
  const frag = [];
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    if (i) frag.push(h('br'));
    const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
    let last = 0;
    let m;
    while ((m = re.exec(line))) {
      if (m.index > last) frag.push(line.slice(last, m.index));
      frag.push(m[0][0] === '`' ? h('code', null, m[0].slice(1, -1)) : h('b', null, m[0].slice(2, -2)));
      last = re.lastIndex;
    }
    if (last < line.length) frag.push(line.slice(last));
  });
  return frag;
}

export class ExplainView {
  constructor(app, el) {
    this.app = app;
    this.el = el;
    this.sources = new Map(); // file → { lines } | { error } | 'loading'
    this.view = { k: 1, x: 0, y: 0 };
    this.fitted = true; // 全体を出したまま（人が動かしていない）なら、大きさが変わったら合わせ直す
    this.selId = null;
  }

  get explains() {
    return this.app.model.explains || [];
  }

  pos() {
    const p = this.app.explainPos || (this.app.explainPos = { i: 0, s: 0, step: 1 });
    const n = this.explains.length;
    p.i = Math.min(Math.max(0, p.i), Math.max(0, n - 1));
    const ex = this.explains[p.i];
    p.s = ex ? Math.min(Math.max(0, p.s), Math.max(0, ex.scenes.length - 1)) : 0;
    // 人が隠した場面にいるなら、近くの出している場面へ
    if (ex && this.sceneMeta(ex, ex.scenes[p.s]).hidden) {
      const vis = this.shownScenes(ex);
      if (vis.length) p.s = vis.find((i) => i > p.s) ?? vis[vis.length - 1];
    }
    const sc = ex && ex.scenes[p.s];
    p.step = sc ? Math.min(Math.max(1, p.step), sc.steps) : 1;
    return p;
  }

  // ---- 人が場面に付けたこと（隠す・名前を変える・意図と違う）。agentfindings.review.json に残る ----

  sceneKey(ex, sc) {
    return `${ex.name}#${sc.id}`;
  }

  sceneMeta(ex, sc) {
    const all = (this.app.review && this.app.review.scenes) || {};
    return (sc && all[this.sceneKey(ex, sc)]) || {};
  }

  shownScenes(ex) {
    return ex.scenes.map((_, i) => i).filter((i) => !this.sceneMeta(ex, ex.scenes[i]).hidden);
  }

  setScene(ex, sc, patch) {
    this.app.setReviewScene(this.sceneKey(ex, sc), patch);
  }

  // 小さな選び方の一覧（右クリックや … で出す）
  menu(ev, items) {
    return popMenu(ev, items);
  }

  sceneMenu(ev, ex, i) {
    const sc = ex.scenes[i];
    const meta = this.sceneMeta(ex, sc);
    const p = this.pos();
    this.menu(ev, [
      ['名前を変える', () => (i === p.s ? this.rename(ex, sc) : (this.pendingRename = true, this.go(p.i, i, 1))), '題をダブルクリックでも変えられる'],
      meta.title ? ['元の名前に戻す', () => this.setScene(ex, sc, { title: '' }), `エージェントの題: ${sc.title}`] : null,
      ['意図と違うと付ける…', () => (i === p.s ? this.judge(ex, sc) : (this.pendingJudge = true, this.go(p.i, i, 1))), 'どこが違うかを書くと、エージェントが読んで直す'],
      meta.verdict ? ['「意図と違う」を外す', () => this.setScene(ex, sc, { verdict: '', comment: '' })] : null,
      ['この場面を隠す', () => this.setScene(ex, sc, { hidden: true }), '「隠した」からいつでも戻せる'],
    ]);
  }

  hiddenMenu(ev, ex) {
    const hidden = ex.scenes.map((sc, i) => [sc, i]).filter(([sc]) => this.sceneMeta(ex, sc).hidden);
    this.menu(ev, [
      ...hidden.map(([sc, i]) => [`${i + 1}. ${this.sceneMeta(ex, sc).title || sc.title} を戻す`, () => this.setScene(ex, sc, { hidden: false })]),
      hidden.length > 1 ? ['すべて戻す', () => hidden.forEach(([sc]) => this.setScene(ex, sc, { hidden: false }))] : null,
    ]);
  }

  // 題をその場で書き換える。空にするとエージェントの題に戻る
  rename(ex, sc) {
    const h2 = this.el.querySelector('.ex-title');
    if (!h2) return;
    const meta = this.sceneMeta(ex, sc);
    const input = h('input', { class: 'ex-rename', value: meta.title || sc.title, 'aria-label': '場面の名前', title: 'Enter で決める。Esc でやめる。空にするとエージェントの題に戻る' });
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (save) this.setScene(ex, sc, { title: v && v !== sc.title ? v : '' });
      else this.render(this.side);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    h2.replaceWith(input);
    input.focus();
    input.select();
  }

  // 「意図と違う」と、どこが違うかを書く。エージェントは次に agentfindings.review.json を読んで直す
  judge(ex, sc) {
    for (const old of this.el.querySelectorAll('.ex-judge')) old.remove();
    const meta = this.sceneMeta(ex, sc);
    const area = h('textarea', { rows: 3, placeholder: 'どこが意図と違うか、どう直してほしいか（エージェントが読む）' });
    area.value = meta.comment || '';
    const hide = h('input', { type: 'checkbox' });
    hide.checked = !!meta.hidden;
    const box = h('div', { class: 'ex-judge' },
      h('div', { class: 'small' }, h('b', null, '意図と違う'), ' — この場面に付ける'),
      area,
      h('div', { class: 'ex-judge-row' },
        h('label', { class: 'small' }, hide, ' この場面を隠す'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', onclick: () => this.render(this.side) }, 'やめる'),
        h('button', { class: 'btn small', onclick: () => this.setScene(ex, sc, { verdict: 'wrong', comment: area.value.trim(), hidden: hide.checked }) }, '付ける')));
    area.addEventListener('keydown', (e) => e.stopPropagation());
    const head = this.el.querySelector('.ex-head');
    head.after(box);
    area.focus();
  }

  render(side) {
    this.side = side;
    const el = this.el;
    clearEl(el);
    clearEl(side);
    const exs = this.explains;
    if (!exs.length) {
      el.appendChild(h('div', { class: 'ex-empty' },
        h('h2', null, '解説はまだ無い'),
        h('p', null, 'エージェントが "agentfindings": "explain/1" のファイルを調査のフォルダに置くと、ここに場面ごとの図解が出る。'),
        h('p', { class: 'dim' }, '箱・矢印・吹き出し・コードの抜き出しを自由に置ける。形は docs/explain-format.md。')));
      side.appendChild(h('div', { class: 'muted small' }, '解説のファイルが無い。'));
      return;
    }
    const p = this.pos();
    const ex = exs[p.i];
    const sc = ex.scenes[p.s];
    const shown = this.shownScenes(ex);
    const hiddenN = ex.scenes.length - shown.length;
    if (!shown.length) {
      el.appendChild(h('div', { class: 'ex-empty' },
        h('h2', null, 'この解説の場面は、すべて隠している'),
        h('p', null, h('button', { class: 'btn', onclick: () => ex.scenes.forEach((x) => this.setScene(ex, x, { hidden: false })) }, `${hiddenN} 場面を戻す`))));
      return;
    }
    const meta = this.sceneMeta(ex, sc);
    const title = meta.title || sc.title;

    side.appendChild(h('div', { class: 'muted small' }, '解説の場面は、図解の上の番号で選ぶ。線や印の意味は「見方」。'));

    // 上: 題・場面の番号・送り
    let pick = null;
    if (exs.length > 1) {
      pick = h('select', { class: 'btn small ex-pick', title: 'このフォルダの解説' }, ...exs.map((x, i) => h('option', { value: String(i) }, x.title || x.name)));
      pick.value = String(p.i);
      pick.addEventListener('change', () => this.go(Number(pick.value), 0, 1));
    }
    // 場面の番号。番号はエージェントの並びのまま（隠した場面の番号は飛ぶ）。右クリックで名前・意図と違う・隠す
    const pills = h('div', { class: 'ex-pills', role: 'tablist', 'aria-label': '場面' },
      ...shown.map((i) => {
        const s = ex.scenes[i];
        const m = this.sceneMeta(ex, s);
        const b = h('button', { class: `ex-pill${i === p.s ? ' cur' : ''}${m.verdict ? ' judged' : ''}${m.title ? ' renamed' : ''}`, role: 'tab', 'aria-selected': i === p.s ? 'true' : 'false', title: `${m.title || s.title}${m.verdict ? '\n人の判断: 意図と違う' : ''}\n右クリック: 名前を変える・意図と違うと付ける・隠す`, onclick: () => this.go(p.i, i, 1) }, String(i + 1));
        b.addEventListener('contextmenu', (e) => this.sceneMenu(e, ex, i));
        return b;
      }),
      hiddenN ? h('button', { class: 'ex-pill ex-hidden-n', title: '隠した場面。押すと戻せる', onclick: (e) => this.hiddenMenu(e, ex) }, `隠した ${hiddenN}`) : null);
    const head = h('div', { class: 'ex-head' },
      // 解説が 1 つなら、その題は番号に乗せたときに出す（帯を 1 段にする）
      h('div', { class: 'ex-where', title: pick ? '' : `${ex.title || ex.name}${ex.question ? `
${ex.question}` : ''}` },
        pick,
        h('div', { class: 'ex-line' }, pills, (this.countEl = sc.steps > 1 ? h('span', { class: 'ex-count' }, `手順 ${p.step}/${sc.steps}`) : null))),
      h('div', { class: 'ex-titlebox' },
        h('h2', { class: 'ex-title', title: `${title}
（ダブルクリックで名前を変える）`, ondblclick: () => this.rename(ex, sc) }, title),
        h('button', { class: 'btn small ex-more', title: 'この場面: 名前を変える・意図と違うと付ける・隠す', 'aria-label': 'この場面の操作', onclick: (e) => this.sceneMenu(e, ex, p.s) }, '…'),
        meta.title ? h('span', { class: 'ex-orig small', title: 'エージェントが付けた題' }, `元の題: ${sc.title}`) : null),
      h('div', { class: 'ex-nav' },
        (this.prevBtn = h('button', { class: 'btn small ex-step', title: '前へ（← / PageUp）', 'aria-label': '前へ', disabled: p.s === shown[0] && p.step === 1, onclick: () => this.step(-1) }, uiIcon('left'))),
        (this.nextBtn = h('button', { class: 'btn small ex-step', title: '次へ（→ / Space / PageDown）', 'aria-label': '次へ', disabled: p.s === shown[shown.length - 1] && p.step === sc.steps, onclick: () => this.step(1) }, uiIcon('right'))),
        // 手順と場面を自動で送る。送る先が無ければ出さない
        (this.playBtn = shown.length > 1 || sc.steps > 1 ? h('button', { class: 'btn small ex-play', onclick: () => this.togglePlay() }) : null),
        (this.badgeEl = h('span', { class: 'ex-badge', hidden: true })),
        sc.page ? null : h('button', { class: 'btn small', title: '全体が入る大きさにする（f）', onclick: () => this.fit() }, '全体'),
        // 手順で吹き出しが増える場面もあるので、0 のときも作っておいて隠す
        (this.coBtn = h('button', { class: 'btn small ex-co-btn', title: 'この場面がコードに付けた吹き出しへ、順に移る（c）。たたんだ吹き出しは開く。Shift+C ですべて開く・たたむ', onclick: () => this.nextCallout() })),
        h('button', { class: 'btn small', title: '線・箱・吹き出しの見分け方', 'aria-pressed': this.app.exLegendOn ? 'true' : 'false', onclick: () => { this.app.exLegendOn = !this.app.exLegendOn; this.render(side); } }, '見方'),
        this.app.solo ? null : (this.app.codeBtn = h('button', { class: 'btn small', title: 'コードの欄を出す・しまう', 'aria-pressed': this.app.codeShown ? 'true' : 'false', onclick: () => this.app.toggleCode(!this.app.codeShown) }, 'コード'))));
    // 人が「意図と違う」と付けた場面は、そのことを上に出す（エージェントが直すまで）
    const judged = meta.verdict ? h('div', { class: 'ex-judged' },
      h('b', null, '人の判断: 意図と違う'), meta.comment ? ` — ${meta.comment}` : '',
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', onclick: () => this.judge(ex, sc) }, '書き直す'),
      h('button', { class: 'btn small', onclick: () => this.setScene(ex, sc, { verdict: '', comment: '' }) }, '外す')) : null;
    const point = sc.point ? h('div', { class: 'ex-point' }, ...richText(sc.point)) : null;
    const text = sc.text ? h('div', { class: 'ex-text' }, ...richText(sc.text)) : null;
    this.svg = sv('svg', { class: 'ex-svg', role: 'img', 'aria-label': `${sc.title}の図解` });
    this.stage = h('div', { class: 'ex-stage' }, this.svg);
    if (this.app.exLegendOn) {
      const c = explainCounts(ex);
      this.stage.appendChild(h('div', { class: 'canvas-legend ex-legend small' },
        h('div', null, h('b', null, '実線・破線「中」・点線「低」の線'), ': ツールの出力にある呼び出し。確かさは図と同じ決まり'),
        h('div', null, h('b', null, '✎ と中抜きの矢じりの細い線'), ': エージェントが説明のために描いた線。ツールの出力に無い'),
        h('div', null, h('b', null, '下に場所のある箱'), ': 図の関数に当たった箱。✎ と破線の箱は描いた箱'),
        h('div', null, h('b', null, '吹き出しの頭'), ': 主張の状態（確かめた・仮説など）。「✎ 説明」は確かめていない説明'),
        h('div', null, h('b', null, 'コード'), ': 今のファイルから読んだ行。「行ずれ」はエージェントが写した文と今の行が違う'),
        h('div', null, h('b', null, 'draw.io の図'), ': 図そのものは描いたもの。角の ● は図の関数に結んだ部品（押すとコード）、？は結べなかった部品。線の上の札は出力にある呼び出しの確かさ。札の無い線は描いた線'),
        h('div', null, h('b', null, 'HTML の図'), ': 中の線・印・文はすべて描いたもので、確かめていない。● ？ と主張の札は画面が外から重ねた印（HTML からは変えられない）'),
        h('div', { class: 'dim' }, `この解説: 線 ${c.arrows}（出力にある ${c.grounded}・描いた ${c.drawn}）、箱 ${c.boxes}（図の関数 ${c.boxesOnGraph}）、吹き出し ${c.notes}（主張つき ${c.notesOnClaims}）`),
        h('div', { class: 'dim' }, '→・Space: 次へ。←: 前へ。p: 再生。f: 全体。箱に乗せると、つながったものが光る。箱・コードを押すと下のコードの欄で開く。')));
    }
    if (sc.page) this.stage.classList.add('ex-pagestage');
    this.updateNav();
    el.append(head, judged || '', point || '', text || '', this.stage);
    this.bindPanZoom();
    this.draw(true);
    this.syncCallouts(ex, sc, p);
    // 番号の右クリックで、ほかの場面の名前を変える・意図と違うと付けるとき
    if (this.pendingRename) {
      this.pendingRename = false;
      this.rename(ex, sc);
    } else if (this.pendingJudge) {
      this.pendingJudge = false;
      this.judge(ex, sc);
    }
  }

  // auto: 再生が送ったとき。人が送ったら再生を止める
  go(i, s, step, auto) {
    if (!auto) this.stopPlay();
    const p = this.pos();
    const changedScene = p.i !== i || p.s !== s;
    Object.assign(this.app.explainPos, { i, s, step });
    if (changedScene) this.selId = null;
    // HTML の図は、同じ場面の中で手順だけ進めるなら読み直さない（中の動きや状態を消さない）
    if (!changedScene && this.pageFrame && this.pageFrame.isConnected) {
      const p2 = this.pos();
      const ex = this.explains[p2.i];
      const sc = ex.scenes[p2.s];
      this.postPage({ type: 'step', step: p2.step });
      this.updateNav();
      this.syncCallouts(ex, sc, p2);
      this.renderBadge();
      this.app.writeHash();
      return;
    }
    this.app.renderViewEl('explain');
    this.app.writeHash();
  }

  // 手順の数・送りのボタン・吹き出しの数・再生のボタンを、いまの場所に合わせる
  updateNav() {
    const p = this.pos();
    const ex = this.explains[p.i];
    if (!ex) return;
    const sc = ex.scenes[p.s];
    const shown = this.shownScenes(ex);
    if (this.countEl) this.countEl.textContent = `手順 ${p.step}/${sc.steps}`;
    if (this.prevBtn) this.prevBtn.disabled = p.s === shown[0] && p.step === 1;
    if (this.nextBtn) this.nextBtn.disabled = this.atEnd();
    if (this.coBtn) {
      const n = this.visibleCallouts(ex, sc, p).length;
      this.coBtn.hidden = !n;
      this.coBtn.textContent = `吹き出し ${n}`;
    }
    if (this.playBtn) {
      const on = !!this.app.exPlay;
      this.playBtn.textContent = on ? '■ 止める' : '▶ 再生';
      this.playBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      this.playBtn.title = on ? '再生を止める（p）' : '手順と場面を、少し間をおいて自動で送る（p）。送り・番号を押すと止まる';
    }
  }

  // ---- 再生: 手順と場面を自動で送る ----

  atEnd() {
    const p = this.pos();
    const ex = this.explains[p.i];
    if (!ex) return true;
    const shown = this.shownScenes(ex);
    return p.s === shown[shown.length - 1] && p.step === ex.scenes[p.s].steps;
  }

  togglePlay() {
    if (this.app.exPlay) this.stopPlay();
    else this.startPlay();
  }

  startPlay() {
    const app = this.app;
    const p = this.pos();
    const ex = this.explains[p.i];
    if (!ex) return;
    const run = { timer: 0 };
    app.exPlay = run;
    const wait = () => {
      const v = app.explainView;
      const q = v ? v.pos() : null;
      const sc = q && v.explains[q.i] ? v.explains[q.i].scenes[q.s] : null;
      return ((sc && sc.seconds) || PLAY_SECONDS) * 1000;
    };
    const tick = () => {
      // 解説が閉じられた・ほかで止めた
      const v = app.explainView;
      if (app.exPlay !== run || !v || !app.isShown('explain')) {
        if (app.exPlay === run) app.exPlay = null;
        return;
      }
      if (v.atEnd()) {
        v.stopPlay();
        return;
      }
      v.step(1, true);
      run.timer = setTimeout(tick, wait());
    };
    // 終わりにいるなら、初めから流す
    if (this.atEnd()) {
      const first = this.shownScenes(ex)[0];
      this.go(p.i, first, 1, true);
    }
    run.timer = setTimeout(tick, wait());
    (app.explainView || this).updateNav();
  }

  stopPlay() {
    const run = this.app.exPlay;
    if (!run) return;
    clearTimeout(run.timer);
    this.app.exPlay = null;
    (this.app.explainView || this).updateNav();
  }

  // ---- コードの吹き出し: 場面（と手順）に合わせて、コードの欄に出す ----

  visibleCallouts(ex, sc, p) {
    const list = (sc.callouts || []).filter((c) => c.step <= p.step);
    return list.map((c, k) => ({ ...c, key: `${ex.name}#${sc.id}#${c.id}`, label: list.length > 1 ? `${k + 1}/${list.length}` : '' }));
  }

  // 場面か手順が変わったときだけ、コードの欄をその吹き出しへ動かす（描き直しのたびには動かさない）
  syncCallouts(ex, sc, p) {
    const list = this.visibleCallouts(ex, sc, p);
    this.callouts = list;
    const at = `${ex.name}#${sc.id}#${p.step}`;
    const moved = this.app.calloutAt !== at;
    this.app.calloutAt = at;
    // 手順で増えた吹き出しがあればそこへ、無ければ最初の吹き出しへ
    const focus = moved && list.length ? list.find((c) => c.step === p.step && p.step > 1) || list[0] : null;
    this.coIdx = focus ? list.indexOf(focus) : this.coIdx || 0;
    this.app.showCallouts(list, focus);
  }

  nextCallout() {
    const list = this.callouts || [];
    if (!list.length) return;
    this.coIdx = ((this.coIdx ?? -1) + 1) % list.length;
    // 自分で選んで移るときは、たたんでいても開く
    this.app.showCallouts(list, { ...list[this.coIdx], open: true });
  }

  // 押したものを開く（選ぶのは図と詳細、場所はコードの欄。どこに置いていても）
  pick(sel) {
    this.app.select(sel);
  }

  openCode(sel) {
    this.app.openCodeFor(sel);
  }

  step(dir, auto) {
    const p = this.pos();
    const ex = this.explains[p.i];
    if (!ex) return;
    const sc = ex.scenes[p.s];
    // 人が隠した場面は飛ばす
    const shown = this.shownScenes(ex);
    const next = shown.find((i) => i > p.s);
    const prev = [...shown].reverse().find((i) => i < p.s);
    if (dir > 0) {
      if (p.step < sc.steps) this.go(p.i, p.s, p.step + 1, auto);
      else if (next !== undefined) this.go(p.i, next, 1, auto);
    } else if (p.step > 1) this.go(p.i, p.s, p.step - 1, auto);
    else if (prev !== undefined) this.go(p.i, prev, ex.scenes[prev].steps, auto);
  }

  // ---- 描く ----

  layout(sc, step) {
    const fontBox = `600 14px ${getComputedStyle(document.body).getPropertyValue('--font')}`;
    const fontUi = `13px ${getComputedStyle(document.body).getPropertyValue('--font-ui')}`;
    const fontCode = `12px ${getComputedStyle(document.body).getPropertyValue('--font')}`;
    this.fonts = { fontBox, fontUi, fontCode };
    const rects = new Map();
    const unplaced = [];
    for (const it of sc.items) {
      if (it.kind === 'arrow' || it.step > step) continue;
      const r = { it, x: 0, y: 0, w: 0, h: 0 };
      if (it.kind === 'box') {
        const maxW = it.size ? it.size[0] * U - 2 * PAD : 2.8 * U;
        const lines = wrapText(it.text || (it.ref && (it.ref.func || `${it.ref.file}:${it.ref.line}`)) || '', maxW, fontBox);
        r.lines = lines;
        const wText = Math.max(...lines.map((l) => textWidth(l, fontBox)), it.sub ? textWidth(it.sub, fontUi) : 0, it.loc ? textWidth(`${it.loc.file.split('/').pop()}:${it.loc.line || ''}`, `11px ${fontCode.split(' ').slice(1).join(' ')}`) : 0);
        const autoH = Math.max(0.56 * U, lines.length * 19 + (it.sub ? 17 : 0) + (it.loc || it.refNote ? 16 : 0) + 2 * PAD - 4);
        r.w = it.size ? it.size[0] * U : Math.min(3.4 * U, Math.max(1.4 * U, wText + 2 * PAD + 16));
        r.h = it.size ? it.size[1] * U : autoH;
        r.need = { w: wText + 2 * PAD, h: autoH };
      } else if (it.kind === 'note') {
        const maxW = it.size ? it.size[0] * U - 2 * PAD : 2.6 * U;
        r.lines = wrapText(it.text, maxW, fontUi);
        const wText = Math.max(...r.lines.map((l) => textWidth(l, fontUi)), 110);
        const autoH = r.lines.length * 18 + 18 + 2 * PAD - 2;
        r.w = it.size ? it.size[0] * U : Math.min(2.6 * U + 2 * PAD, wText + 2 * PAD + 4);
        r.h = it.size ? it.size[1] * U : autoH;
        r.need = { w: 0, h: autoH };
      } else if (it.kind === 'code') {
        const src = this.codeLines(it);
        r.code = src;
        const lines = src.lines || [];
        const wText = Math.max(240, ...lines.map((l) => textWidth(l.replace(/\t/g, '    '), fontCode)));
        const autoH = 26 + Math.max(1, lines.length + (src.more ? 1 : 0) + (src.message ? 1 : 0)) * 17 + 10;
        r.w = it.size ? it.size[0] * U : Math.min(7 * U, wText + 56 + 2 * PAD);
        r.h = it.size ? it.size[1] * U : autoH;
        r.need = { w: wText + 56 + 2 * PAD, h: autoH };
        r.cut = lines.filter((l) => textWidth(l.replace(/\t/g, '    '), fontCode) > r.w - 60).length;
      } else if (it.kind === 'array') {
        layoutArray(r, it, this.fonts);
      } else if (it.kind === 'frame') {
        r.w = (it.size ? it.size[0] : 3) * U;
        r.h = (it.size ? it.size[1] : 2) * U;
      } else if (it.kind === 'text') {
        const maxW = it.size ? it.size[0] * U : 5 * U;
        r.lines = wrapText(it.text, maxW, `600 16px ${getComputedStyle(document.body).getPropertyValue('--font-ui')}`);
        r.w = Math.min(maxW, Math.max(...r.lines.map((l) => textWidth(l, `600 16px ${getComputedStyle(document.body).getPropertyValue('--font-ui')}`)), 20));
        r.h = r.lines.length * 22;
      }
      if (it.at) [r.x, r.y] = [it.at[0] * U, it.at[1] * U];
      else unplaced.push(r);
      rects.set(it.id, r);
    }
    // 場所を書いていないものは、置いたものの下に左から並べる
    if (unplaced.length) {
      const placed = [...rects.values()].filter((r) => !unplaced.includes(r));
      let y = placed.length ? Math.max(...placed.map((r) => r.y + r.h)) + 0.6 * U : 0;
      let x = 0;
      let rowH = 0;
      for (const r of unplaced) {
        if (x > 0 && x + r.w > 9 * U) {
          x = 0;
          y += rowH + 0.5 * U;
          rowH = 0;
        }
        [r.x, r.y] = [x, y];
        x += r.w + 0.8 * U;
        rowH = Math.max(rowH, r.h);
      }
    }
    return rects;
  }

  // 置いた物の四角、線の折れ点と文の場所、吹き出しのしっぽ
  geometry(sc, step) {
    const rects = this.layout(sc, step);
    const arrows = [];
    const fontLbl = `12px ${getComputedStyle(document.body).getPropertyValue('--font-ui')}`;
    for (const it of sc.items) {
      if (it.kind !== 'arrow' || it.step > step || it.broken) continue;
      const a = targetRect(rects, it.from);
      const b = targetRect(rects, it.to);
      if (!a || !b) continue;
      const via = it.via.map((v) => [v[0] * U, v[1] * U]);
      const pts = [border(a, via.length ? via[0] : center(b)), ...via, border(b, via.length ? via[via.length - 1] : center(a))];
      const grounded = !!it.edge;
      const conf = grounded ? (it.rated ? it.confidence : 'unrated') : '';
      const mark = grounded ? (conf === 'medium' ? '中' : conf === 'low' ? '低' : conf === 'unrated' ? '未評価' : '') : '✎';
      const label = [mark, it.text].filter(Boolean).join(' ');
      const mi = Math.floor((pts.length - 1) / 2);
      const mx = (pts[mi][0] + pts[mi + 1][0]) / 2;
      const my = (pts[mi][1] + pts[mi + 1][1]) / 2;
      const lw = label ? textWidth(label, fontLbl) + 12 : 0;
      arrows.push({ it, pts, grounded, conf, label, labelRect: label ? { x: mx - lw / 2, y: my - 10, w: lw, h: 20 } : null, mid: [mx, my] });
    }
    const tails = [];
    for (const r of rects.values()) {
      const it = r.it;
      if (it.kind !== 'note') continue;
      const target = it.to ? targetRect(rects, it.to) : null;
      const tp = target ? null : it.point ? [it.point[0] * U, it.point[1] * U] : null;
      if (!target && !tp) continue;
      const to = target ? border(target, center(r)) : tp;
      tails.push({ it, from: border(r, to), to, target: target ? splitTarget(it.to).base : '' });
    }
    return { rects, arrows, tails };
  }

  // 今のファイルの行（読み終わるまでは 'loading'、読めなければ { error }）。読んだら描き直す
  sourceOf(file) {
    const got = this.sources.get(file);
    if (this.app.config.source && !got) {
      this.sources.set(file, 'loading');
      fetch(this.app.codeView.inv(`/source?path=${encodeURIComponent(file)}`), { cache: 'no-store' })
        .then((r) => r.json())
        .then((v) => this.sources.set(file, v.error || v.missing ? { error: v.error || 'ファイルが無い' } : { lines: String(v.text).split(/\r?\n/) }))
        .catch((e) => this.sources.set(file, { error: String(e.message || e) }))
        .then(() => this.draw(false));
    }
    return got;
  }

  // コードの吹き出しの注意: 読めない・行が無い・写した行と今の行が違う
  calloutReport(ex, sc, p) {
    const problems = [];
    const list = this.visibleCallouts(ex, sc, p).map((c) => {
      const got = this.sourceOf(c.file);
      const r = { id: c.id, file: c.file, lines: c.range, step: c.step, claim: c.claim || null, status: c.claimStatus || (c.claimMissing ? 'missing' : 'explanation') };
      if (got && got.error) problems.push({ kind: 'callout', ids: [c.id], text: `コードの吹き出し「${c.id}」の ${c.file} を読めない（${got.error}）` });
      else if (got && got.lines) {
        // 終わりの改行のあとの空は行に数えない（コードの欄と同じ数え方）
        const n = got.lines.length - (got.lines.length > 1 && got.lines[got.lines.length - 1] === '' ? 1 : 0);
        if (c.range[0] > n) problems.push({ kind: 'callout', ids: [c.id], text: `コードの吹き出し「${c.id}」の ${c.range[0]} 行が無い（${c.file} は ${n} 行）` });
        const bad = c.copied.findIndex((q, k) => sameText(q) && sameText(q) !== sameText(got.lines[c.range[0] - 1 + k]));
        if (bad >= 0) problems.push({ kind: 'callout', ids: [c.id], text: `コードの吹き出し「${c.id}」の行ずれ: ${c.range[0] + bad} 行は「${sameText(got.lines[c.range[0] - 1 + bad])}」で、写した行「${sameText(c.copied[bad])}」と違う` });
      } else if (!this.app.config.source) r.unchecked = true;
      return r;
    });
    return { list, problems };
  }

  codeLines(it) {
    if (!it.file || !it.range) return { lines: [], message: 'file と lines が無い' };
    const [a, b0] = it.range;
    const b = Math.min(b0, a + CODE_MAX_LINES - 1);
    const more = b0 - b;
    const got = this.sourceOf(it.file);
    if (got && got.lines) {
      const lines = got.lines.slice(a - 1, b);
      let drift = false;
      if (it.copied.length) {
        for (let i = 0; i < it.copied.length && a + i <= b0; i++) {
          if (sameText(it.copied[i]) && sameText(it.copied[i]) !== sameText(got.lines[a - 1 + i])) drift = true;
        }
      }
      return { lines, start: a, more, from: 'file', drift, short: lines.length < b - a + 1 };
    }
    if (it.copied.length) return { lines: it.copied.slice(0, CODE_MAX_LINES), start: a, more: Math.max(0, it.copied.length - CODE_MAX_LINES), from: 'copied', message: got && got.error ? `今のファイルを読めない（${got.error}）。エージェントが写した文を出している` : '今のファイルと比べていない（エージェントが写した文）' };
    if (got === 'loading') return { lines: [], start: a, message: '読んでいる…' };
    return { lines: [], start: a, message: got && got.error ? `読めない: ${got.error}` : 'コードを読めない（serve で開くと今のファイルから出る）' };
  }

  draw(refit) {
    if (!this.svg || !this.explains.length) return;
    const p = this.pos();
    const ex = this.explains[p.i];
    const sc = ex.scenes[p.s];
    if (sc.page) {
      this.drawPage(sc, p);
      return;
    }
    if (sc.figure) {
      this.drawFigure(sc, refit);
      return;
    }
    if (this.figSum) this.figSum.remove();
    const geo = this.geometry(sc, p.step);
    const rects = geo.rects;
    this.geo = geo;
    const svg = this.svg;
    clearEl(svg);
    const defs = sv('defs', null,
      sv('marker', { id: 'ex-ah', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 11, markerHeight: 11, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }, sv('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'context-stroke' })),
      sv('marker', { id: 'ex-ah-open', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 12, markerHeight: 12, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }, sv('path', { d: 'M1,1 L9,5 L1,9', fill: 'none', stroke: 'context-stroke', 'stroke-width': 1.4 })));
    const vp = sv('g', { class: 'ex-vp' });
    svg.append(defs, vp);
    this.vp = vp;
    const layers = { frame: sv('g'), arrow: sv('g'), body: sv('g'), note: sv('g'), text: sv('g') };
    vp.append(layers.frame, layers.arrow, layers.body, layers.note, layers.text);
    const isNew = (it) => sc.steps > 1 && it.step === p.step && p.step > 1;
    const cls = (it, base) => `${base}${it.tone ? ' tone-' + it.tone : ''}${isNew(it) ? ' ex-new' : ''}${this.selId === it.id ? ' selected' : ''}`;
    const clickable = (g, it, fn) => {
      g.dataset.id = it.id; // 乗せたときに、つながったものを探す
      if (!fn) return g;
      g.classList.add('ex-click');
      g.setAttribute('tabindex', '0');
      g.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.selId = it.id;
        fn();
        this.draw(false);
      });
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') g.dispatchEvent(new MouseEvent('click'));
      });
      return g;
    };
    const { fontCode } = this.fonts;

    for (const r of rects.values()) {
      const it = r.it;
      if (it.kind === 'frame') {
        layers.frame.appendChild(sv('g', { class: cls(it, 'ex-frame') },
          sv('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 12 }),
          it.text ? sv('text', { x: r.x + 12, y: r.y + 20 }, it.text) : null));
      } else if (it.kind === 'text') {
        const t = sv('text', { class: cls(it, 'ex-label'), x: r.x, y: r.y + 16 });
        r.lines.forEach((l, i) => t.appendChild(sv('tspan', { x: r.x, dy: i ? 22 : 0 }, l)));
        layers.text.appendChild(t);
      } else if (it.kind === 'box') {
        const grounded = !!it.node;
        const g = sv('g', { class: cls(it, `ex-box${grounded ? ' on-graph' : ' drawn'}${it.refNote ? ' ref-bad' : ''}`) });
        g.appendChild(sv('rect', { class: 'box', x: r.x, y: r.y, width: r.w, height: r.h, rx: 8 }));
        let y = r.y + PAD + 14;
        const t = sv('text', { class: 'name', x: r.x + PAD, y });
        r.lines.forEach((l, i) => t.appendChild(sv('tspan', { x: r.x + PAD, dy: i ? 19 : 0 }, l)));
        g.appendChild(t);
        y += (r.lines.length - 1) * 19;
        if (it.sub) {
          y += 17;
          g.appendChild(sv('text', { class: 'sub', x: r.x + PAD, y }, fitLine(it.sub, r.w - 2 * PAD, this.fonts.fontUi)));
        }
        if (it.loc || it.refNote) {
          y += 16;
          const s = it.refNote || `${it.loc.file.split('/').pop()}${it.loc.line ? ':' + it.loc.line : ''}`;
          g.appendChild(sv('text', { class: it.refNote ? 'loc bad' : 'loc', x: r.x + PAD, y }, fitLine(s, r.w - 2 * PAD, `11px ${fontCode.split(' ').slice(1).join(' ')}`)));
        }
        if (!grounded) g.appendChild(sv('text', { class: 'pen', x: r.x + r.w - 8, y: r.y + 15, 'text-anchor': 'end' }, '✎'));
        g.appendChild(sv('title', null, grounded ? `図の関数 ${it.text || ''}${it.loc && it.loc.file ? `
${it.loc.file}:${it.loc.line || ''}` : ''}
押すとコードと詳細を出す` : it.refNote ? `描いた箱: ${it.refNote}` : 'エージェントが描いた箱（図の関数に結んでいない）'));
        const loc = it.loc;
        layers.body.appendChild(clickable(g, it, grounded || (loc && loc.file) ? () => {
          if (grounded) this.pick({ type: 'node', id: it.node });
          if (loc && loc.file) this.openCode({ type: 'loc', file: loc.file, line: loc.line || 1 });
        } : null));
      } else if (it.kind === 'array') {
        layers.body.appendChild(clickable(drawArray(r, it, cls(it, `ex-array${it.node ? ' on-graph' : ' drawn'}`), this.fonts), it, it.loc && it.loc.file ? () => {
          if (it.node) this.pick({ type: 'node', id: it.node });
          this.openCode({ type: 'loc', file: it.loc.file, line: it.loc.line || 1 });
        } : null));
      } else if (it.kind === 'code') {
        const src = r.code;
        const g = sv('g', { class: cls(it, `ex-code${src.drift ? ' drift' : ''}`) });
        g.appendChild(sv('rect', { class: 'box', x: r.x, y: r.y, width: r.w, height: r.h, rx: 6 }));
        g.appendChild(sv('rect', { class: 'bar', x: r.x, y: r.y, width: r.w, height: 24, rx: 6 }));
        const range = it.range ? `${it.range[0]}-${it.range[1]}` : '';
        const tag = src.drift ? '　行ずれ' : src.from === 'copied' ? '　写した文' : '';
        g.appendChild(sv('text', { class: 'head', x: r.x + 10, y: r.y + 16 }, fitLine(`${it.file}:${range}${tag}`, r.w - 20, `11px ${fontCode.split(' ').slice(1).join(' ')}`)));
        let y = r.y + 26 + 13;
        const marks = new Set(it.mark);
        (src.lines || []).forEach((line, i) => {
          const ln = (src.start || 0) + i;
          if (marks.has(ln)) g.appendChild(sv('rect', { class: 'hl', x: r.x + 1, y: y - 12, width: r.w - 2, height: 17 }));
          g.appendChild(sv('text', { class: 'ln', x: r.x + 40, y, 'text-anchor': 'end' }, String(ln)));
          g.appendChild(sv('text', { class: 'src', x: r.x + 50, y }, fitLine(line.replace(/\t/g, '    '), r.w - 60, fontCode)));
          y += 17;
        });
        if (src.more) {
          g.appendChild(sv('text', { class: 'more', x: r.x + 50, y }, `… ほか ${src.more} 行は省略（コードの欄で読める）`));
          y += 17;
        }
        if (src.message) g.appendChild(sv('text', { class: 'more', x: r.x + 12, y }, fitLine(src.message, r.w - 24, this.fonts.fontUi)));
        g.appendChild(sv('title', null, src.drift ? 'エージェントが写した文と今のファイルの行が違う（行ずれ）。押すとコードの欄で開く' : src.from === 'copied' ? 'エージェントが写した文。今のファイルとは比べていない' : '今のファイルから読んだ行。押すとコードの欄で開く'));
        layers.body.appendChild(clickable(g, it, () => this.openCode({ type: 'loc', file: it.file, line: (it.mark[0] || (it.range && it.range[0])) || 1 })));
      }
    }

    // 矢印（両端が出ているときだけ）
    for (const ar of geo.arrows) {
      const { it, pts, grounded, conf, label, labelRect } = ar;
      const d = pts.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ');
      const g = sv('g', { class: cls(it, grounded ? `ex-arrow edge c-${conf}` : 'ex-arrow drawn') });
      g.appendChild(sv('path', { class: 'hit', d }));
      g.appendChild(sv('path', { class: 'line', d, 'marker-end': `url(#${grounded ? 'ex-ah' : 'ex-ah-open'})` }));
      if (label) {
        g.appendChild(sv('rect', { class: 'lbg', x: labelRect.x, y: labelRect.y, width: labelRect.w, height: labelRect.h, rx: 4 }));
        g.appendChild(sv('text', { class: 'lbl', x: ar.mid[0], y: ar.mid[1] + 4, 'text-anchor': 'middle' }, label));
      }
      g.appendChild(sv('title', null, grounded ? `ツールの出力にある呼び出し（確かさ ${conf === 'unrated' ? '未評価' : conf}）。押すと詳細` : 'エージェントが説明のために描いた線。ツールの出力に無い（確かめた呼び出しではない）'));
      layers.arrow.appendChild(clickable(g, it, grounded ? () => {
        this.pick({ type: 'edge', id: it.edge });
        this.openCode({ type: 'edge', id: it.edge });
      } : null));
    }

    // 吹き出し（しっぽは指す先へ）
    for (const r of rects.values()) {
      const it = r.it;
      if (it.kind !== 'note') continue;
      const g = sv('g', { class: cls(it, `ex-note${it.claimStatus ? ' st-' + it.claimStatus : ' plain'}`) });
      const tail = geo.tails.find((t) => t.it === it);
      if (tail) {
        const { from, to } = tail;
        // しっぽ: 吹き出しの縁から指す先へ細い三角
        const dx = to[0] - from[0];
        const dy = to[1] - from[1];
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * 7;
        const ny = (dx / len) * 7;
        g.appendChild(sv('path', { class: 'tail', d: `M${(from[0] + nx).toFixed(1)},${(from[1] + ny).toFixed(1)} L${to[0].toFixed(1)},${to[1].toFixed(1)} L${(from[0] - nx).toFixed(1)},${(from[1] - ny).toFixed(1)} z` }));
        g.appendChild(sv('circle', { class: 'dot', cx: to[0], cy: to[1], r: 3 }));
      }
      g.appendChild(sv('rect', { class: 'box', x: r.x, y: r.y, width: r.w, height: r.h, rx: 10 }));
      const head = it.claimStatus ? `${it.claimStatus === 'verified' ? '✓ ' : ''}${CLAIM_STATUS[it.claimStatus] || it.claimStatus}（${it.claim}）` : it.claimMissing ? `主張 ${it.claim} が記録に無い` : '✎ 説明（確かめていない）';
      g.appendChild(sv('text', { class: 'nhead', x: r.x + PAD, y: r.y + PAD + 9 }, head));
      const t = sv('text', { class: 'ntext', x: r.x + PAD, y: r.y + PAD + 28 });
      r.lines.forEach((l, i) => t.appendChild(sv('tspan', { x: r.x + PAD, dy: i ? 18 : 0 }, l)));
      g.appendChild(t);
      layers.note.appendChild(clickable(g, it, it.claimStatus ? () => this.pick({ type: 'claim', id: it.claim }) : null));
    }

    this.bindHover(svg, geo);

    // 中身の大きさ（全体を見るとき使う）。線の折れ点・線の文・吹き出しのしっぽも入れる。
    // 手順で出てくるものも含めて決める（手順を進めても図が動かないように）
    this.bounds = geoBounds(sc.steps > 1 && p.step < sc.steps ? this.geometry(sc, sc.steps) : geo);
    if (refit) this.fit();
    else this.apply();
    this.renderBadge();
  }

  // draw.io で描いた図の場面。図はそのまま出し（危ないものは外す）、結んだ部品にだけ小さな印を重ねる
  drawFigure(sc, refit) {
    const svg = this.svg;
    clearEl(svg);
    const vp = sv('g', { class: 'ex-vp' });
    svg.appendChild(vp);
    this.vp = vp;
    this.geo = { rects: new Map(), arrows: [], tails: [] };
    const info = { removed: 0, missing: [], cells: [], arrows: [] };
    this.figInfo = info;
    const clean = sc.figure.svg ? cleanSvg(sc.figure.svg) : { el: null, removed: 0 };
    info.removed = clean.removed;
    if (!clean.el) {
      vp.appendChild(sv('text', { class: 'ex-label', x: 0, y: 20 }, `図「${sc.figure.file}」を出せない（下の注意を見る）`));
      this.bounds = { x: 0, y: 0, w: 4 * U, h: U };
      if (refit) this.fit();
      else this.apply();
      this.renderBadge();
      return;
    }
    const root = clean.el;
    const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const hasVb = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0;
    const w = hasVb ? vb[2] : parseFloat(root.getAttribute('width')) || 8 * U;
    const hh = hasVb ? vb[3] : parseFloat(root.getAttribute('height')) || 5 * U;
    const [ox, oy] = hasVb ? [vb[0], vb[1]] : [0, 0];
    const M = 16;
    vp.appendChild(sv('rect', { class: 'ex-figbg', x: -M, y: -M, width: w + 2 * M, height: hh + 2 * M, rx: 10 }));
    const nested = document.importNode(root, true);
    for (const a of ['content', 'style', 'id']) nested.removeAttribute(a);
    nested.setAttribute('x', '0');
    nested.setAttribute('y', '0');
    nested.setAttribute('width', String(w));
    nested.setAttribute('height', String(hh));
    nested.setAttribute('class', 'ex-fig');
    vp.appendChild(nested);
    const marks = sv('g', { class: 'ex-figmarks' });
    vp.appendChild(marks);
    // 部品の四角は、形（rect や path）だけから取る。文の foreignObject は図全体の大きさを持つので使わない
    const cellOf = (id) => {
      const g = [...nested.querySelectorAll('[data-cell-id]')].find((x) => x.getAttribute('data-cell-id') === id);
      if (!g) return null;
      const shapes = [...g.querySelectorAll('rect,path,ellipse,circle,polygon,polyline,line')].filter((s) => !s.closest('switch,foreignObject') && s.closest('[data-cell-id]') === g);
      if (!shapes.length) return null;
      const bs = shapes.map((s) => s.getBBox());
      const x0 = Math.min(...bs.map((b) => b.x));
      const y0 = Math.min(...bs.map((b) => b.y));
      const x1 = Math.max(...bs.map((b) => b.x + b.width));
      const y1 = Math.max(...bs.map((b) => b.y + b.height));
      // 線は、線の上の真ん中に札を置く
      const line = shapes.find((s) => s.localName === 'path' && s.getAttribute('fill') === 'none');
      let mid = null;
      if (line && typeof line.getTotalLength === 'function') {
        const q = line.getPointAtLength(line.getTotalLength() / 2);
        mid = [q.x - ox, q.y - oy];
      }
      return { g, x: x0 - ox, y: y0 - oy, w: x1 - x0, h: y1 - y0, mid };
    };
    const click = (g, it, fn) => {
      g.classList.add('ex-click');
      g.setAttribute('tabindex', '0');
      g.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.selId = it.id;
        fn();
        this.draw(false);
      });
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') g.dispatchEvent(new MouseEvent('click'));
      });
    };
    const pill = (x, y, text, cls, tip) => {
      const tw = textWidth(text, `11px ${getComputedStyle(document.body).getPropertyValue('--font-ui')}`) + 10;
      const g = sv('g', { class: `ex-figmark ${cls}` },
        sv('rect', { x: x - tw / 2, y: y - 9, width: tw, height: 18, rx: 9 }),
        sv('text', { x, y: y + 4, 'text-anchor': 'middle' }, text),
        sv('title', null, tip));
      marks.appendChild(g);
      return g;
    };
    for (const it of sc.items) {
      const c = cellOf(it.cellId);
      if (!c) {
        info.missing.push(it.cellId);
        continue;
      }
      if (this.selId === it.id) c.g.classList.add('ex-figsel');
      if (it.kind === 'box') {
        info.cells.push({ id: it.cellId, kind: 'box', grounded: !!it.node, at: [c.x / U, c.y / U], size: [c.w / U, c.h / U] });
        const loc = it.loc;
        const where = loc && loc.file ? `${loc.file}:${loc.line || ''}` : '';
        if (it.node) {
          const m = pill(c.x + c.w, c.y, '●', 'on-graph', `図の関数 ${it.text}\n${where}\n押すとコードと詳細を出す`);
          const go = () => {
            this.pick({ type: 'node', id: it.node });
            if (loc && loc.file) this.openCode({ type: 'loc', file: loc.file, line: loc.line || 1 });
          };
          click(c.g, it, go);
          click(m, it, go);
        } else {
          const m = pill(c.x + c.w, c.y, '?', 'ref-bad', `ref を図の関数に結べなかった: ${it.refNote || '図に無い'}`);
          if (loc && loc.file) click(m, it, () => this.openCode({ type: 'loc', file: loc.file, line: loc.line || 1 }));
        }
      } else if (it.kind === 'note') {
        const head = it.claimStatus ? `${it.claimStatus === 'verified' ? '✓ ' : ''}${CLAIM_STATUS[it.claimStatus] || it.claimStatus} ${it.claim}` : `${it.claim} が記録に無い`;
        const m = pill(c.x + Math.min(c.w / 2, 60), c.y - 2, head, it.claimStatus ? `st-${it.claimStatus}` : 'ref-bad', it.claimStatus ? `調査の記録の主張 ${it.claim}。押すと詳細` : `主張 ${it.claim} が調査の記録に無い`);
        if (it.claimStatus) click(m, it, () => this.pick({ type: 'claim', id: it.claim }));
      } else if (it.kind === 'arrow') {
        info.arrows.push({ id: it.cellId, from: it.from, to: it.to, grounded: !!it.edge, confidence: it.edge ? (it.rated ? it.confidence : 'unrated') : null });
        if (!it.edge) continue;
        const conf = it.rated ? it.confidence : 'unrated';
        const label = conf === 'high' ? '出力にある' : conf === 'medium' ? '中' : conf === 'low' ? '低' : '未評価';
        const [mx, my] = c.mid || [c.x + c.w / 2, c.y + c.h / 2];
        const m = pill(mx, my, label, `edge c-${conf}`, `ツールの出力にある呼び出し（確かさ ${label}）。押すと詳細`);
        click(m, it, () => {
          this.pick({ type: 'edge', id: it.edge });
          this.openCode({ type: 'edge', id: it.edge });
        });
      }
    }
    // 何が描いたもので何が結んだものかを、図の上に一行で出す（印だけに頼らない）
    const boxes = sc.items.filter((it) => it.kind === 'box');
    const ars = sc.items.filter((it) => it.kind === 'arrow');
    const grounded = ars.filter((it) => it.edge).length;
    if (this.figSum) this.figSum.remove();
    this.figSum = h('div', { class: 'ex-figsum small' },
      `draw.io の図（${sc.figure.file}）。関数に結んだ部品 ${boxes.filter((it) => it.node).length}/${boxes.length}・線 ${ars.length}（出力にある ${grounded}・描いた ${ars.length - grounded}、描いた線は確かめていない）`);
    this.stage.appendChild(this.figSum);
    this.bounds = { x: -M, y: -M, w: w + 2 * M, h: hh + 2 * M };
    if (refit) this.fit();
    else this.apply();
    this.renderBadge();
  }

  // 乗せたもの（箱・配列・吹き出し・コード・線）と、線や吹き出しのしっぽでつながったものだけを残し、ほかを薄くする。
  // つながりは描いた場面の線としっぽから取る（確かさは変えない。描いた線も、つながりとしては同じに見せる）
  bindHover(svg, geo) {
    const near = new Map();
    const link = (a, b) => {
      if (!a || !b || a === b) return;
      if (!near.has(a)) near.set(a, new Set());
      near.get(a).add(b);
    };
    for (const ar of geo.arrows) {
      const id = ar.it.id;
      const f = splitTarget(ar.it.from).base;
      const t = splitTarget(ar.it.to).base;
      for (const [a, b] of [[id, f], [id, t], [f, id], [t, id], [f, t], [t, f]]) link(a, b);
    }
    for (const tl of geo.tails) {
      link(tl.it.id, tl.target);
      link(tl.target, tl.it.id);
    }
    if (!near.size) return;
    const els = new Map();
    for (const g of svg.querySelectorAll('[data-id]')) els.set(g.dataset.id, g);
    const off = () => {
      svg.classList.remove('ex-hover');
      for (const g of svg.querySelectorAll('.ex-hl')) g.classList.remove('ex-hl');
    };
    const on = (id) => {
      off();
      svg.classList.add('ex-hover');
      for (const x of [id, ...near.get(id)]) {
        const g = els.get(x);
        if (g) g.classList.add('ex-hl');
      }
    };
    for (const [id, g] of els) {
      if (!near.has(id)) continue;
      g.addEventListener('mouseenter', () => on(id));
      g.addEventListener('mouseleave', off);
      g.addEventListener('focus', () => on(id));
      g.addEventListener('blur', off);
    }
  }

  // ---- HTML の図の場面 ----
  //
  // HTML は外とつながらない枠（sandbox="allow-scripts" の iframe、srcdoc）で動かす。枠の中は画面と別の場所
  // （origin が null）なので、画面の中身・保存したもの・サーバーに触れない。中には通信を止める決まり（CSP）を
  // 足し、画面の決まりで外のページへも移れない。中の HTML は自由に描けるので、図の中の印は信じない。
  // 確かさの印（● ？ 主張の札）は、枠の外の層に画面が重ねる（中から消したり偽ったりできない）。
  // 枠の中には小さな手伝いのスクリプトを最初に入れ、data-ref・data-claim の要素の場所、大きさ、エラーを
  // 知らせてもらい、手順（data-step）を伝える。知らせは、その枠から来たものだけを受け、決まった形だけを読む。

  drawPage(sc, p) {
    // 画面の明るさ。HTML には <html data-af-theme> で渡す（対応した HTML だけが色を変える）
    const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    const key = `${theme}
${sc.page.html}`;
    // 同じ場面を描き直すとき（コードを読み終えた・押した）は、枠を作り直さない（中の動きを消さない）
    if (this.pageFrame && this.pageFrame.isConnected && this.pageKey === key) {
      this.placePageMarks();
      this.renderBadge();
      return;
    }
    this.svg.style.display = 'none';
    clearEl(this.svg);
    this.vp = null;
    this.geo = { rects: new Map(), arrows: [], tails: [] };
    this.bounds = null;
    this.pageKey = key;
    this.pageInfo = { loaded: false, report: null, errors: [], picks: 0 };
    if (this.pageFrame) this.pageFrame.remove();
    if (this.pageMarks) this.pageMarks.remove();
    const frame = document.createElement('iframe');
    frame.className = 'ex-page';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', `${sc.title}（HTML の図）`);
    frame.srcdoc = pageDocument(sc.page.html, p.step, sc.page.steps, theme);
    this.pageFrame = frame;
    this.pageMarks = h('div', { class: 'ex-pagemarks' });
    listenPages();
    PAGE_VIEWS.set(frame, this);
    this.stage.append(frame, this.pageMarks);
    const boxes = sc.items.filter((it) => it.kind === 'box');
    const notes = sc.items.filter((it) => it.kind === 'note');
    if (this.figSum) this.figSum.remove();
    this.figSum = h('div', { class: 'ex-figsum small' },
      `HTML の図（${sc.page.file}）。中の線・印・文は描いたもので、確かめていない。関数に結んだ要素 ${boxes.filter((it) => it.node).length}/${boxes.length}・主張に結んだ要素 ${notes.filter((it) => it.claimStatus).length}/${notes.length}`);
    this.stage.appendChild(this.figSum);
    this.renderBadge();
  }

  postPage(msg) {
    const w = this.pageFrame && this.pageFrame.contentWindow;
    if (w) w.postMessage({ ...msg, af: 1 }, '*');
  }

  // 枠の中からの知らせ（決まった形だけを読む。数は数に、文字は短く切る）
  pageMessage(d) {
    const info = this.pageInfo;
    if (!info) return;
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const s = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');
    if (d.type === 'report') {
      const marks = Array.isArray(d.marks) ? d.marks.slice(0, 500) : [];
      info.report = {
        w: n(d.w), h: n(d.h), vw: n(d.vw), vh: n(d.vh),
        marks: marks.filter((m) => m && typeof m === 'object').map((m) => ({ ref: s(m.ref, 200), claim: s(m.claim, 200), x: n(m.x), y: n(m.y), w: n(m.w), h: n(m.h), off: !!m.off })),
      };
      if (d.loaded) info.loaded = true;
      this.placePageMarks();
      this.renderBadge();
    } else if (d.type === 'error') {
      if (info.errors.length < 10) info.errors.push(s(d.text));
      this.renderBadge();
    } else if (d.type === 'pick') {
      // 押した要素の data-ref・data-claim。この場面が結んだものだけを開く
      const it = this.pageItem(s(d.ref, 200), s(d.claim, 200));
      if (it) this.openPageItem(it);
    } else if (d.type === 'key') {
      const k = s(d.key, 20);
      if (['ArrowRight', 'PageDown', ' '].includes(k)) this.step(1);
      else if (['ArrowLeft', 'PageUp'].includes(k)) this.step(-1);
      else if (k === 'p') this.togglePlay();
    }
  }

  pageItem(ref, claim) {
    const sc = this.curScene();
    if (!sc || !sc.page) return null;
    if (ref) return sc.items.find((it) => it.kind === 'box' && it.key === ref) || null;
    if (claim) return sc.items.find((it) => it.kind === 'note' && it.key === claim) || null;
    return null;
  }

  curScene() {
    const p = this.pos();
    const ex = this.explains[p.i];
    return ex ? ex.scenes[p.s] : null;
  }

  openPageItem(it) {
    if (it.kind === 'box') {
      if (it.node) this.pick({ type: 'node', id: it.node });
      if (it.loc && it.loc.file) this.openCode({ type: 'loc', file: it.loc.file, line: it.loc.line || 1 });
    } else if (it.kind === 'note' && it.claimStatus) this.pick({ type: 'claim', id: it.claim });
  }

  // 確かさの印を、枠の外の層に重ねる。場所は枠の中の知らせ（要素の四角）から取る
  placePageMarks() {
    const layer = this.pageMarks;
    const rep = this.pageInfo && this.pageInfo.report;
    if (!layer) return;
    clearEl(layer);
    if (!rep) return;
    const fw = this.pageFrame.clientWidth;
    const fh = this.pageFrame.clientHeight;
    const seen = new Set();
    for (const m of rep.marks) {
      if (m.off || m.w <= 0 || m.h <= 0) continue;
      // 枠の外に出ている要素には付けない
      if (m.x + m.w < 0 || m.y + m.h < 0 || m.x > fw || m.y > fh) continue;
      const clamp = (v, max) => Math.max(2, Math.min(v, max - 2));
      const pill = (x, y, text, cls, tip, it) => {
        const b = h('button', { class: `ex-pmark ${cls}`, title: tip, style: { left: `${clamp(x, fw)}px`, top: `${clamp(y, fh)}px` } }, text);
        if (it) b.addEventListener('click', () => this.openPageItem(it));
        else b.disabled = true;
        layer.appendChild(b);
      };
      if (m.ref) {
        const it = this.pageItem(m.ref, '');
        if (!it) {
          if (!seen.has(`r:${m.ref}`)) pill(m.x + m.w, m.y, '?', 'ref-bad', `data-ref「${m.ref}」は HTML に直接書かれていない（スクリプトで後から作った要素は結ばない）`, null);
        } else if (it.node) {
          const where = it.loc && it.loc.file ? `\n${it.loc.file}:${it.loc.line || ''}` : '';
          pill(m.x + m.w, m.y, '●', 'on-graph', `図の関数 ${it.key}${where}\n押すとコードと詳細を出す`, it);
        } else pill(m.x + m.w, m.y, '?', 'ref-bad', `data-ref「${it.key}」を図の関数に結べなかった: ${it.refNote || '図に無い'}`, it.loc && it.loc.file ? it : null);
        seen.add(`r:${m.ref}`);
      }
      if (m.claim) {
        const it = this.pageItem('', m.claim);
        const head = it && it.claimStatus ? `${it.claimStatus === 'verified' ? '✓ ' : ''}${CLAIM_STATUS[it.claimStatus] || it.claimStatus} ${it.key}` : `${m.claim} が記録に無い`;
        // 主張の札は要素の上に出す（小さな要素の文字にかぶせない）
        pill(m.x + Math.min(m.w / 2, 60), m.y - 10, head, it && it.claimStatus ? `st-${it.claimStatus}` : 'ref-bad', it && it.claimStatus ? `調査の記録の主張 ${it.key}。押すと詳細` : `主張 ${m.claim} が調査の記録に無い`, it && it.claimStatus ? it : null);
      }
    }
  }

  // HTML の図の場面の注意: 結べない data-ref・記録に無い主張・中のエラー・はみ出し・読み終わらない
  analyzePage(ex, sc, p) {
    const info = this.pageInfo || { loaded: false, report: null, errors: [] };
    const rep = info.report;
    const problems = [];
    const add = (kind, ids, text) => problems.push({ kind, ids, text });
    for (const it of sc.items) if (it.kind === 'box' && !it.node) add('input', [it.id], `data-ref「${it.key}」を図の関数に結べない: ${it.refNote || '図に無い'}`);
    for (const e of info.errors) add('script', [], `HTML の中でエラー: ${e}`);
    if (!info.loaded) add('input', [], 'HTML の図が読み終わっていない（中のスクリプトが止まっているかもしれない）');
    if (rep) {
      if (rep.w > rep.vw + 1 || rep.h > rep.vh + 1) add('overflow', [], `HTML の中身が枠に収まらない（中身 横 ${Math.round(rep.w)}px・縦 ${Math.round(rep.h)}px、枠 横 ${Math.round(rep.vw)}px・縦 ${Math.round(rep.vh)}px）。枠の大きさに合わせて描くか、場面を分ける`);
      const late = [...new Set(rep.marks.filter((m) => m.ref && !this.pageItem(m.ref, '')).map((m) => m.ref))];
      for (const r of late) add('input', [], `data-ref「${r}」は HTML に直接書かれていない（スクリプトで後から作った要素は結ばない）`);
    }
    for (const t of ex.problems.filter((x) => x.startsWith(`${sc.title}: `))) add('input', [], t.slice(sc.title.length + 2));
    const co = this.calloutReport(ex, sc, p);
    problems.push(...co.problems);
    const st = this.stage && this.stage.getBoundingClientRect();
    return {
      explain: ex.title || ex.name,
      file: ex.name,
      scene: p.s + 1,
      sceneId: sc.id,
      title: sc.title,
      step: p.step,
      steps: sc.steps,
      page: sc.page.file,
      scale: null,
      stage: st ? [round2(st.width / U), round2(st.height / U)] : null,
      bounds: rep ? { at: [0, 0], size: [round2(rep.w / U), round2(rep.h / U)] } : null,
      items: rep ? rep.marks.filter((m) => !m.off).map((m) => ({ ref: m.ref || null, claim: m.claim || null, grounded: !!(m.ref && (this.pageItem(m.ref, '') || {}).node), at: [round2(m.x / U), round2(m.y / U)], size: [round2(m.w / U), round2(m.h / U)] })) : [],
      arrows: [],
      callouts: co.list,
      problems,
    };
  }

  renderBadge() {
    const el = this.badgeEl;
    if (!el) return;
    const rep = this.analyze();
    const list = rep.problems;
    // 置き方の注意は、エージェントが座標を直すためのもの。人の画面では「見方」を開いたときだけ出す
    el.hidden = !list.length || !this.app.exLegendOn;
    el.textContent = `置き方の注意 ${list.length}`;
    el.title = list.map((x) => `・${x.text}`).join('\n') + '\n（agentfindings shot で写真と数字を書き出せる）';
  }

  // ---- 置き方を確かめる（AI が座標を直すための数字） ----

  // 読み込み中のコードが無い
  idle() {
    if (this.pageFrame && this.pageInfo && !this.pageInfo.loaded) return false;
    return ![...this.sources.values()].includes('loading');
  }

  // いま出している場面と手順の、置いた物の位置と大きさ、重なり・横切り・はみ出し・小さすぎ。
  // 数は at・size と同じ単位（1 = 100px）。直し方の目安（move）も付ける。
  analyze() {
    const p = this.pos();
    const ex = this.explains[p.i];
    if (!ex) return { problems: [], items: [], arrows: [] };
    const sc = ex.scenes[p.s];
    if (sc.page) return this.analyzePage(ex, sc, p);
    if (sc.figure) return this.analyzeFigure(ex, sc, p);
    const geo = this.geo || this.geometry(sc, p.step);
    const u = (v) => Math.round((v / U) * 100) / 100;
    const box = (r) => ({ at: [u(r.x), u(r.y)], size: [u(r.w), u(r.h)] });
    const solid = [...geo.rects.values()].filter((r) => r.it.kind !== 'frame');
    const frames = [...geo.rects.values()].filter((r) => r.it.kind === 'frame');
    const problems = [];
    const add = (kind, ids, text, move) => problems.push(move ? { kind, ids, text, move } : { kind, ids, text });
    const GAP = 2;

    // 重なり（枠を除く）
    for (let i = 0; i < solid.length; i++) {
      for (let j = i + 1; j < solid.length; j++) {
        const a = solid[i];
        const b = solid[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ox > GAP && oy > GAP) {
          // 動かす量の少ないほうを勧める
          const right = u(a.x + a.w - b.x) + 0.2;
          const down = u(a.y + a.h - b.y) + 0.2;
          const move = right <= down ? { id: b.it.id, dx: round2(right), dy: 0 } : { id: b.it.id, dx: 0, dy: round2(down) };
          add('overlap', [a.it.id, b.it.id], `「${a.it.id}」と「${b.it.id}」が重なっている（横 ${u(ox)}・縦 ${u(oy)}）。「${b.it.id}」を${move.dx ? `右へ ${move.dx}` : `下へ ${move.dy}`} 動かすと離れる`, move);
        }
      }
    }
    // 枠の縁にかかっている（中に入れたいのか外に出したいのか分からない）
    for (const f of frames) {
      for (const r of solid) {
        const ox = Math.min(f.x + f.w, r.x + r.w) - Math.max(f.x, r.x);
        const oy = Math.min(f.y + f.h, r.y + r.h) - Math.max(f.y, r.y);
        const inside = r.x >= f.x - GAP && r.y >= f.y - GAP && r.x + r.w <= f.x + f.w + GAP && r.y + r.h <= f.y + f.h + GAP;
        if (ox > GAP && oy > GAP && !inside) add('frame-edge', [f.it.id, r.it.id], `「${r.it.id}」が枠「${f.it.id}」の縁にかかっている。中に入れるなら枠を広げ、外なら動かす`);
      }
    }
    // 線が、両端でない物を横切る
    for (const ar of geo.arrows) {
      const ends = new Set([splitTarget(ar.it.from).base, splitTarget(ar.it.to).base]);
      for (const r of solid) {
        if (ends.has(r.it.id)) continue;
        for (let k = 0; k + 1 < ar.pts.length; k++) {
          if (segHitsRect(ar.pts[k], ar.pts[k + 1], r, 3)) {
            add('cross', [ar.it.id, r.it.id], `線「${ar.it.id}」（${ar.it.from} → ${ar.it.to}）が「${r.it.id}」を横切る。via で回すか、「${r.it.id}」を動かす`);
            break;
          }
        }
      }
    }
    // 吹き出しのしっぽが、ほかの物を横切る
    for (const t of geo.tails) {
      for (const r of solid) {
        if (r.it.id === t.it.id || r.it.id === t.target) continue;
        if (segHitsRect(t.from, t.to, r, 3)) add('cross', [t.it.id, r.it.id], `吹き出し「${t.it.id}」のしっぽが「${r.it.id}」を横切る。吹き出しを指す物の近くへ動かす`);
      }
    }
    // 配列のある箱を指す線・しっぽが、同じ配列のほかの箱を横切る
    const otherCells = (target) => {
      const t = splitTarget(target);
      const base = geo.rects.get(t.base);
      if (!base || base.it.kind !== 'array' || t.key === null) return [];
      const k = cellIndex(base.it, t.key);
      return base.cellRel.map((c, n) => ({ n, x: base.x + c.x, y: base.y + c.y, w: c.w, h: c.h })).filter((c) => c.n !== k);
    };
    const label = (it, n) => (it.indexLabels ? it.indexLabels[n] : it.cells[n].name || String(n));
    const segs = [
      ...geo.arrows.map((a) => ({ id: a.it.id, what: '線', ends: [a.it.from, a.it.to], pts: a.pts })),
      ...geo.tails.map((t) => ({ id: t.it.id, what: '吹き出しのしっぽ', ends: [t.it.to], pts: [t.from, t.to] })),
    ];
    for (const sg of segs) {
      for (const end of sg.ends) {
        const base = splitTarget(end).base;
        for (const c of otherCells(end)) {
          let hit = false;
          for (let k = 0; k + 1 < sg.pts.length && !hit; k++) hit = segHitsRect(sg.pts[k], sg.pts[k + 1], c, 3);
          if (hit) add('cross', [sg.id, base], `${sg.what}「${sg.id}」が、配列「${base}」のほかの箱 [${label(geo.rects.get(base).it, c.n)}] を横切る。指す箱の近くへ動かす`);
        }
      }
    }
    // 線の上の文が、物やほかの線の文と重なる
    const labels = geo.arrows.filter((a) => a.labelRect);
    for (const a of labels) {
      for (const r of solid) {
        if (rectsHit(a.labelRect, r, GAP)) add('label', [a.it.id, r.it.id], `線「${a.it.id}」の文「${a.label}」が「${r.it.id}」に重なる。間を広げるか、文を短くする`);
      }
    }
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        if (rectsHit(labels[i].labelRect, labels[j].labelRect, 0)) add('label', [labels[i].it.id, labels[j].it.id], `線「${labels[i].it.id}」と「${labels[j].it.id}」の文が重なる`);
      }
    }
    // 大きさを決めた物から、中身がはみ出す
    for (const r of solid) {
      const it = r.it;
      if (it.size && r.need && r.need.h > r.h + GAP) add('overflow', [it.id], `「${it.id}」の中身が高さに収まらない（要る高さ ${u(r.need.h)}、いま ${u(r.h)}）`, { id: it.id, size: [u(r.w), round2(u(r.need.h) + 0.05)] });
      else if (it.size && it.kind === 'box' && r.need && r.need.w > r.w + GAP) add('overflow', [it.id], `「${it.id}」の下の文が幅で切れている（要る幅 ${u(r.need.w)}、いま ${u(r.w)}）`, { id: it.id, size: [round2(u(r.need.w) + 0.05), u(r.h)] });
      if (it.kind === 'array') {
        for (const c of r.cellsOver || []) add('overflow', [it.id], `配列「${it.id}」の [${c.label}] の値「${c.v}」が箱の幅に収まらない（要る幅 ${u(c.need)}）`, { id: it.id, cell: [round2(u(c.needUnit) + 0.05), u(r.ch)] });
      }
      if (it.kind === 'code' && r.cut) add('overflow', [it.id], `コード「${it.id}」の ${r.cut} 行が幅で切れている（… で終わる）。要る幅 ${u(r.need.w)}`, { id: it.id, size: [round2(Math.min(9, u(r.need.w)) + 0.05), u(r.h)] });
    }
    // 全体を出したとき、文字が小さすぎる
    const st = this.stage && this.stage.getBoundingClientRect();
    const b = this.bounds || geoBounds(geo);
    let scale = null;
    if (st && st.width && st.height && b) {
      scale = Math.round(Math.min((st.width - 80) / Math.max(b.w, 1), (st.height - 80) / Math.max(b.h, 1), 1.3) * 100) / 100;
      if (scale < 0.75) add('small', [], `全体を出すと ${scale} 倍で、文字が小さい。この画面（横 ${u(st.width)}・縦 ${u(st.height)}）で 0.75 倍以上にするには、全体を横 ${u((st.width - 80) / 0.75)}・縦 ${u((st.height - 80) / 0.75)} 以内にする（いま横 ${u(b.w)}・縦 ${u(b.h)}）`);
    }
    // 読み取りで見つかったこと（指す先が無いなど）
    for (const t of ex.problems.filter((x) => x.startsWith(`${sc.title}: `))) add('input', [], t.slice(sc.title.length + 2));
    const co = this.calloutReport(ex, sc, p);
    problems.push(...co.problems);

    return {
      explain: ex.title || ex.name,
      file: ex.name,
      scene: p.s + 1,
      sceneId: sc.id,
      title: sc.title,
      step: p.step,
      steps: sc.steps,
      scale,
      stage: st ? [u(st.width), u(st.height)] : null,
      bounds: b ? { at: [u(b.x), u(b.y)], size: [u(b.w), u(b.h)] } : null,
      items: [...geo.rects.values()].map((r) => ({ id: r.it.id, kind: r.it.kind, ...box(r), auto: !r.it.at, ...(r.it.kind === 'code' && r.code ? { from: r.code.from || '', drift: !!r.code.drift } : {}) })),
      arrows: geo.arrows.map((a) => ({ id: a.it.id, from: a.it.from, to: a.it.to, grounded: a.grounded, confidence: a.conf || null, points: a.pts.map((q) => [u(q[0]), u(q[1])]), label: a.label || '', ...(a.labelRect ? { labelBox: box(a.labelRect) } : {}) })),
      callouts: co.list,
      problems,
    };
  }

  // draw.io の図の場面: 置き方は draw.io に任せる。見るのは、結べなかった部品・外したもの・文字の大きさ
  analyzeFigure(ex, sc, p) {
    const info = this.figInfo || { removed: 0, missing: [], cells: [], arrows: [] };
    const problems = [];
    const add = (kind, ids, text) => problems.push({ kind, ids, text });
    for (const id of info.missing) add('input', [id], `図の部品「${id}」が書き出した SVG に無い（draw.io で書き出し直す）`);
    for (const it of sc.items) if (it.kind === 'box' && !it.node) add('input', [it.cellId], `図の部品「${it.cellId}」（${it.text}）の ref を図の関数に結べない: ${it.refNote || '図に無い'}`);
    if (info.removed) add('input', [], `図から、出せないもの（スクリプト・外へのリンクなど）を ${info.removed} 個外した`);
    const st = this.stage && this.stage.getBoundingClientRect();
    const b = this.bounds;
    let scale = null;
    if (st && st.width && st.height && b) {
      scale = Math.round(Math.min((st.width - 80) / Math.max(b.w, 1), (st.height - 80) / Math.max(b.h, 1), 1.3) * 100) / 100;
      if (scale < 0.75) add('small', [], `全体を出すと ${scale} 倍で、文字が小さい。draw.io で図を横 ${round2((st.width - 80) / 0.75)}px・縦 ${round2((st.height - 80) / 0.75)}px 以内にする（いま横 ${round2(b.w)}・縦 ${round2(b.h)}）`);
    }
    for (const t of ex.problems.filter((x) => x.startsWith(`${sc.title}: `))) add('input', [], t.slice(sc.title.length + 2));
    const co = this.calloutReport(ex, sc, p);
    problems.push(...co.problems);
    const r2 = (a) => a.map(round2);
    return {
      explain: ex.title || ex.name,
      file: ex.name,
      scene: p.s + 1,
      sceneId: sc.id,
      title: sc.title,
      step: p.step,
      steps: sc.steps,
      figure: sc.figure.file,
      scale,
      stage: st ? [round2(st.width / U), round2(st.height / U)] : null,
      bounds: b ? { at: [round2(b.x / U), round2(b.y / U)], size: [round2(b.w / U), round2(b.h / U)] } : null,
      items: info.cells.map((c) => ({ ...c, at: r2(c.at), size: r2(c.size) })),
      arrows: info.arrows,
      callouts: co.list,
      problems,
    };
  }

  // ---- 動かす ----

  fit() {
    const b = this.bounds;
    const box = this.stage.getBoundingClientRect();
    if (!b || !box.width || !box.height) return;
    const m = 40;
    const k = Math.min((box.width - m * 2) / Math.max(b.w, 1), (box.height - m * 2) / Math.max(b.h, 1), 1.3);
    this.view = { k, x: (box.width - b.w * k) / 2 - b.x * k, y: (box.height - b.h * k) / 2 - b.y * k };
    this.fitted = true;
    this.apply();
  }

  apply() {
    if (this.vp) this.vp.setAttribute('transform', `translate(${this.view.x.toFixed(1)},${this.view.y.toFixed(1)}) scale(${this.view.k.toFixed(4)})`);
  }

  bindPanZoom() {
    const st = this.stage;
    // 置き場所の大きさが変わったら（右・下のつまみ、窓の大きさ）、全体を出したままなら合わせ直す
    if (typeof ResizeObserver === 'function') {
      let last = '';
      new ResizeObserver(() => {
        const r = st.getBoundingClientRect();
        const key = `${Math.round(r.width)}x${Math.round(r.height)}`;
        if (key === last || !r.width || !r.height) return;
        last = key;
        if (this.fitted && this.bounds) this.fit();
      }).observe(st);
    }
    st.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const box = st.getBoundingClientRect();
      const px = ev.clientX - box.left;
      const py = ev.clientY - box.top;
      const f = wheelZoomFactor(ev);
      const k = Math.min(4, Math.max(0.15, this.view.k * f));
      const r = k / this.view.k;
      this.view = { k, x: px - (px - this.view.x) * r, y: py - (py - this.view.y) * r };
      this.fitted = false;
      this.apply();
    }, { passive: false });
    st.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0 || ev.target.closest('.ex-click')) return;
      ev.preventDefault();
      const sx = ev.clientX - this.view.x;
      const sy = ev.clientY - this.view.y;
      st.classList.add('panning');
      const move = (e) => {
        this.view = { ...this.view, x: e.clientX - sx, y: e.clientY - sy };
        this.fitted = false;
        this.apply();
      };
      const up = () => {
        st.classList.remove('panning');
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
  }
}

function geoBounds(geo) {
  const list = [...geo.rects.values()];
  for (const a of geo.arrows) {
    for (const q of a.pts) list.push({ x: q[0], y: q[1], w: 0, h: 0 });
    if (a.labelRect) list.push(a.labelRect);
  }
  for (const t of geo.tails) list.push({ x: t.to[0], y: t.to[1], w: 0, h: 0 });
  return list.length ? bounds(list) : { x: 0, y: 0, w: U, h: U };
}

function bounds(list) {
  const x0 = Math.min(...list.map((r) => r.x));
  const y0 = Math.min(...list.map((r) => r.y));
  const x1 = Math.max(...list.map((r) => r.x + r.w));
  const y1 = Math.max(...list.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const round2 = (v) => Math.round(v * 100) / 100;

function rectsHit(a, b, gap) {
  return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > gap && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > gap;
}

// 線分が四角（内側に shrink だけ縮めたもの）を通るか（Liang–Barsky）
function segHitsRect(p, q, r, shrink) {
  const x0 = r.x + shrink;
  const y0 = r.y + shrink;
  const x1 = r.x + r.w - shrink;
  const y1 = r.y + r.h - shrink;
  if (x1 <= x0 || y1 <= y0) return false;
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  let t0 = 0;
  let t1 = 1;
  for (const [pp, qq] of [[-dx, p[0] - x0], [dx, x1 - p[0]], [-dy, p[1] - y0], [dy, y1 - p[1]]]) {
    if (pp === 0) {
      if (qq < 0) return false;
    } else {
      const t = qq / pp;
      if (pp < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

// 外から（agentfindings shot から）場面を選んで、置き方の数字を受け取るための入口。
// window.agentfindingsExplain に置く。画面の動きは変えない（shoot のときだけ図解を全面に出す）。
export function explainApi(app) {
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = async () => {
    for (let i = 0; i < 200; i++) {
      if (app.explainView && app.explainView.idle()) break;
      await sleep(50);
    }
    await frame();
  };
  return {
    state() {
      const m = app.model;
      return {
        ready: !!m,
        inv: app.inv || '',
        invs: (app.invs || []).map((x) => x.id),
        explains: ((m && m.explains) || []).map((x) => ({ title: x.title || x.name, file: x.name, scenes: x.scenes.map((s) => ({ id: s.id, title: s.title, steps: s.steps })) })),
      };
    },
    async open(inv) {
      if (inv && app.inv !== inv) {
        await app.switchInv(inv);
        for (let i = 0; i < 100 && app.inv !== inv; i++) await sleep(50);
      }
      return this.state();
    },
    // i: 解説、s: 場面（0 から）、step: 手順（1 から）。theme: 'dark' | 'light'
    async show(i, s, step, opts = {}) {
      document.body.classList.toggle('ex-shoot', opts.shoot !== false);
      if (opts.theme) document.documentElement.dataset.theme = opts.theme;
      app.explainPos = { i, s, step };
      if (app.tab !== 'explain') app.setTab('explain');
      else app.renderView();
      await settle();
      app.explainView.draw(true);
      await frame();
      return app.explainView.analyze();
    },
  };
}

// ---- 配列（並べた箱） ----

// 線や吹き出しの指す先の四角。「id[添字]」なら配列のその箱
function targetRect(rects, id) {
  const r = rects.get(id);
  if (r) return r;
  const t = splitTarget(id);
  const base = rects.get(t.base);
  if (!base || t.key === null || base.it.kind !== 'array') return null;
  const k = cellIndex(base.it, t.key);
  if (k < 0) return null;
  const c = base.cellRel[k];
  return { it: base.it, x: base.x + c.x, y: base.y + c.y, w: c.w, h: c.h };
}

function layoutArray(r, it, fonts) {
  const ui = getComputedStyle(document.body).getPropertyValue('--font-ui');
  const mono = getComputedStyle(document.body).getPropertyValue('--font');
  const fVal = `600 13px ${mono}`;
  const fName = `11px ${ui}`;
  const fIdx = `11px ${mono}`;
  const fLabel = `600 14px ${ui}`;
  r.fonts = { fVal, fName, fIdx, fLabel };
  const labelW = it.text ? textWidth(it.text, fLabel) + (it.node ? 0 : 22) : 0;
  const top = (it.text ? 22 : 0) + (it.sub ? 16 : 0) + (it.loc || it.refNote ? 15 : 0);
  const hasNames = it.cells.some((c) => c.name);
  const idx = it.indexLabels;
  const valW = (c) => textWidth(c.v, fVal) + 14;
  const markText = (k) => it.marks.filter((m) => m.cell === k).map((m) => m.text).join('・');
  r.cellRel = [];
  r.cellsOver = [];
  if (it.dir === 'col') {
    const cw = it.cell ? it.cell[0] * U : Math.min(3.4 * U, Math.max(0.6 * U, ...it.cells.map(valW)));
    const ch1 = it.cell ? it.cell[1] * U : 0.4 * U;
    const namesW = hasNames ? Math.max(...it.cells.map((c) => textWidth(c.name, fName))) + 12 : 0;
    const idxW = idx ? Math.max(...idx.map((x) => textWidth(x, fIdx))) + 10 : 0;
    const marksW = it.marks.length ? Math.max(...it.cells.map((_, k) => (markText(k) ? textWidth(markText(k), fName) : 0))) + 30 : 0;
    let y = top + (hasNames ? 0 : 0);
    it.cells.forEach((c) => {
      const h = ch1 * c.w;
      r.cellRel.push({ x: namesW, y, w: cw, h });
      y += h;
    });
    Object.assign(r, { cw, ch: ch1, top, namesW, idxW, marksW, w: Math.max(namesW + cw + idxW + marksW, labelW), h: y });
  } else {
    const cw = it.cell ? it.cell[0] * U : Math.min(2.4 * U, Math.max(0.5 * U, ...it.cells.map((c) => valW(c) / c.w)));
    const ch = it.cell ? it.cell[1] * U : 0.46 * U;
    const namesH = hasNames ? 17 : 0;
    const idxH = idx ? 17 : 0;
    const marksH = it.marks.length ? 34 : 0;
    let x = 0;
    it.cells.forEach((c) => {
      const w = cw * c.w;
      r.cellRel.push({ x, y: top + namesH, w, h: ch });
      x += w;
    });
    Object.assign(r, { cw, ch, top, namesH, idxH, marksH, w: Math.max(x, labelW), h: top + namesH + ch + idxH + marksH });
  }
  it.cells.forEach((c, k) => {
    const need = valW(c) - 8;
    if (need > r.cellRel[k].w) r.cellsOver.push({ label: idx ? idx[k] : String(k), v: c.v, need, needUnit: it.dir === 'col' ? need : need / c.w });
  });
  r.markText = markText;
}

function drawArray(r, it, className, fonts) {
  const g = sv('g', { class: className });
  const F = r.fonts;
  let y = r.y;
  if (it.text) {
    g.appendChild(sv('text', { class: 'alabel', x: r.x, y: y + 15 }, it.text));
    if (!it.node) g.appendChild(sv('text', { class: 'pen', x: r.x + rawWidth(it.text, F.fLabel) + 8, y: y + 15 }, '✎'));
    y += 22;
  }
  if (it.sub) {
    g.appendChild(sv('text', { class: 'sub', x: r.x, y: y + 11 }, it.sub));
    y += 16;
  }
  if (it.loc || it.refNote) {
    const s = it.refNote || `${it.loc.file.split('/').pop()}${it.loc.line ? ':' + it.loc.line : ''}`;
    g.appendChild(sv('text', { class: it.refNote ? 'loc bad' : 'loc', x: r.x, y: y + 10 }, s));
  }
  const idx = it.indexLabels;
  it.cells.forEach((c, k) => {
    const cr = r.cellRel[k];
    const x = r.x + cr.x;
    const cy = r.y + cr.y;
    const cell = sv('g', { class: `cell${c.tone ? ' tone-' + c.tone : ''}` });
    cell.appendChild(sv('rect', { class: 'box', x, y: cy, width: cr.w, height: cr.h }));
    cell.appendChild(sv('text', { class: 'val', x: x + cr.w / 2, y: cy + cr.h / 2 + 4.5, 'text-anchor': 'middle' }, fitLine(c.v, cr.w - 6, F.fVal)));
    const tip = [idx ? `[${idx[k]}]` : '', c.name, c.v, c.tip].filter(Boolean).join('  ');
    if (tip) cell.appendChild(sv('title', null, tip));
    g.appendChild(cell);
    if (it.dir === 'col') {
      if (c.name) g.appendChild(sv('text', { class: 'aname', x: r.x + r.namesW - 6, y: cy + cr.h / 2 + 4, 'text-anchor': 'end' }, c.name));
      if (idx) g.appendChild(sv('text', { class: 'aidx', x: x + cr.w + 6, y: cy + cr.h / 2 + 4 }, idx[k]));
      const mt = r.markText(k);
      if (mt) {
        const mx = x + cr.w + r.idxW;
        g.appendChild(sv('path', { class: 'amark', d: `M${mx + 22},${cy + cr.h / 2} L${mx + 4},${cy + cr.h / 2}`, 'marker-end': 'url(#ex-ah)' }));
        g.appendChild(sv('text', { class: 'amark-t', x: mx + 26, y: cy + cr.h / 2 + 4 }, mt));
      }
    } else {
      if (c.name) g.appendChild(sv('text', { class: 'aname', x: x + cr.w / 2, y: cy - 5, 'text-anchor': 'middle' }, fitLine(c.name, Math.max(cr.w, 40), F.fName)));
      if (idx) g.appendChild(sv('text', { class: 'aidx', x: x + cr.w / 2, y: cy + cr.h + 13, 'text-anchor': 'middle' }, idx[k]));
      const mt = r.markText(k);
      if (mt) {
        const base = cy + cr.h + r.idxH;
        g.appendChild(sv('path', { class: 'amark', d: `M${x + cr.w / 2},${base + 20} L${x + cr.w / 2},${base + 3}`, 'marker-end': 'url(#ex-ah)' }));
        g.appendChild(sv('text', { class: 'amark-t', x: x + cr.w / 2, y: base + 32, 'text-anchor': 'middle' }, mt));
      }
    }
  });
  return g;
}

// ---- HTML の図: 枠の中に入れる文書 ----

// 枠の中の決まり: 通信・外の読み込みをすべて止める（画像・字体・音は data: と blob: だけ）
const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'";

// エージェントの HTML の頭に、決まり（CSP）・手順で隠す印・手伝いのスクリプトを足して、枠に渡す文書にする。
// DOMParser で読むだけなので、ここではエージェントのスクリプトは動かない
function pageDocument(html, step, steps, theme = 'light') {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  // 画面の明るさ（'dark' | 'light'）。HTML の側で html[data-af-theme="dark"] の色を書けば、暗い画面に合わせられる
  doc.documentElement.setAttribute('data-af-theme', theme === 'dark' ? 'dark' : 'light');
  for (const b of doc.querySelectorAll('base')) b.remove();
  const charset = doc.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const csp = doc.createElement('meta');
  csp.setAttribute('http-equiv', 'Content-Security-Policy');
  csp.setAttribute('content', PAGE_CSP);
  const style = doc.createElement('style');
  style.textContent = '[data-af-off]{visibility:hidden!important}';
  // 手伝いのスクリプトが動くまでのあいだも、まだの手順の要素を出さない（一瞬見えないように）
  const init = doc.createElement('style');
  init.id = 'af-init';
  const s0 = Math.max(1, Math.floor(Number(step) || 1));
  const later = [];
  for (let k = s0 + 1; k <= steps; k++) later.push(`[data-step="${k}"]`);
  init.textContent = later.length ? `${later.join(',')}{visibility:hidden!important}` : '';
  const helper = doc.createElement('script');
  helper.textContent = `(${pageHelper.toString()})(${s0});`;
  doc.head.prepend(charset, csp, style, init, helper);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

// 枠の中で動く手伝い（画面の外の変数は使わない。toString() で枠に入れる）。
//   - 手順: data-step が今の手順より後の要素を隠す。今の手順で出た要素には data-af-new を付ける。
//     <html data-af-step="2"> と、af-step のイベント（detail.step）で、HTML の側も手順に合わせて動ける
//   - 知らせる: data-ref・data-claim の要素の四角、中身の大きさ、読み終わり、エラー、押した要素、送りのキー
function pageHelper(step) {
  var send = function (m) {
    m.af = 1;
    try {
      parent.postMessage(m, '*');
    } catch (e) {
      /* 送れない */
    }
  };
  var loaded = false;
  var timer = 0;
  function report() {
    if (timer) return;
    timer = setTimeout(function () {
      timer = 0;
      var marks = [];
      var els = document.querySelectorAll('[data-ref],[data-claim]');
      for (var i = 0; i < els.length && i < 500; i++) {
        var el = els[i];
        var r = el.getBoundingClientRect();
        marks.push({ ref: el.getAttribute('data-ref') || '', claim: el.getAttribute('data-claim') || '', x: r.left, y: r.top, w: r.width, h: r.height, off: !!el.closest('[data-af-off]') });
      }
      var d = document.documentElement;
      var b = document.body;
      send({ type: 'report', loaded: loaded, w: Math.max(d.scrollWidth, b ? b.scrollWidth : 0), h: Math.max(d.scrollHeight, b ? b.scrollHeight : 0), vw: window.innerWidth, vh: window.innerHeight, marks: marks });
    }, 60);
  }
  function apply() {
    document.documentElement.setAttribute('data-af-step', String(step));
    var els = document.querySelectorAll('[data-step]');
    for (var i = 0; i < els.length; i++) {
      var n = Number(els[i].getAttribute('data-step')) || 1;
      if (n > step) els[i].setAttribute('data-af-off', '');
      else els[i].removeAttribute('data-af-off');
      if (n === step && step > 1) els[i].setAttribute('data-af-new', '');
      else els[i].removeAttribute('data-af-new');
    }
    var init = document.getElementById('af-init');
    if (init) init.remove();
    try {
      window.dispatchEvent(new CustomEvent('af-step', { detail: { step: step } }));
    } catch (e) {
      send({ type: 'error', text: 'af-step: ' + String((e && e.message) || e) });
    }
  }
  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var d = e.data;
    if (!d || d.af !== 1) return;
    if (d.type === 'step' && typeof d.step === 'number') {
      step = d.step;
      apply();
      report();
    }
  });
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-ref],[data-claim]') : null;
    if (el) send({ type: 'pick', ref: el.getAttribute('data-ref') || '', claim: el.getAttribute('data-claim') || '' });
  });
  window.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' ', 'p'].indexOf(e.key) >= 0) {
      e.preventDefault();
      send({ type: 'key', key: e.key });
    }
  });
  window.addEventListener('error', function (e) {
    send({ type: 'error', text: String(e.message || 'エラー') });
  });
  window.addEventListener('unhandledrejection', function (e) {
    send({ type: 'error', text: 'Promise: ' + String((e.reason && e.reason.message) || e.reason) });
  });
  window.addEventListener('scroll', report, true);
  window.addEventListener('resize', report);
  document.addEventListener('DOMContentLoaded', function () {
    apply();
    report();
    if (window.ResizeObserver) new ResizeObserver(report).observe(document.documentElement);
    if (window.MutationObserver) new MutationObserver(report).observe(document.documentElement, { subtree: true, childList: true, attributes: true });
  });
  window.addEventListener('load', function () {
    loaded = true;
    report();
    setTimeout(report, 400);
  });
}

// 枠からの知らせを受ける（画面に 1 つだけ）。送り主がその枠であるものだけを、その枠の解説に渡す
const PAGE_VIEWS = new Map(); // iframe → ExplainView
let pagesListening = false;
function listenPages() {
  if (pagesListening) return;
  pagesListening = true;
  window.addEventListener('message', (e) => {
    for (const [frame, view] of PAGE_VIEWS) {
      if (!frame.isConnected) {
        PAGE_VIEWS.delete(frame);
        continue;
      }
      if (!e.source || e.source !== frame.contentWindow) continue;
      const d = e.data;
      if (d && typeof d === 'object' && d.af === 1 && typeof d.type === 'string') view.pageMessage(d);
      return;
    }
  });
}

// ---- draw.io の図を安全に出す ----
// 画面は inline のスクリプトを許しているので、図はそのまま入れない。決まった要素と属性だけ残し、
// スクリプト・イベント・外へのリンク・<style>（画面全体に効いてしまう）は外す（外した数は置き方の注意に出す）。
const FIG_SVG = new Set(('svg g defs path rect circle ellipse line polyline polygon text tspan textPath title desc switch foreignObject ' +
  'linearGradient radialGradient stop clipPath mask pattern marker symbol use image filter feGaussianBlur feOffset feFlood ' +
  'feComposite feMerge feMergeNode feBlend feColorMatrix feDropShadow').split(' '));
const FIG_HTML = new Set('div span p br b i u s strike sub sup font ul ol li table thead tbody tr td th pre code hr h1 h2 h3 h4 h5 h6 em strong small big blockquote'.split(' '));

// 要素の style を、決まった性質だけで組み直す。読めない要素なら null（style ごと外す）。
// 危ないものを探して外すのでなく、残してよいものだけを残す（エスケープ・コメント・var() で
// 書き換えた値も、ブラウザが読んだ後の値で見て、決まった形のものだけを書き直す）:
//   - 文字・並べ方・大きさ・余白・枠・色など、図の見た目の性質だけ。position は static / relative / absolute だけ
//     （fixed だと図の外の画面に重ねられる）
//   - 値に var() / env() / attr() があるものは残さない（読んだ後でも中身が決まっていない）
//   - url() は残さない
// 数として返すのは、画面に関わるもの（position・url・--変数）を外した数。var() の色などは黙って外す
// （draw.io が暗い表示用に書く。図は明るい紙の上に出し、文字の色は .ex-fig で黒にしている）
const STYLE_OK = new Set(['display', 'gap', 'row-gap', 'column-gap', 'width', 'height', 'box-sizing', 'color', 'background-color', 'opacity',
  'vertical-align', 'visibility', 'pointer-events', 'top', 'right', 'bottom', 'left', 'position', 'z-index', 'direction', 'unicode-bidi']);
const STYLE_OK_PREFIX = ['font-', 'text-', 'border-', 'padding-', 'margin-', 'flex', 'stroke', 'fill', 'white-space', 'word-', 'overflow',
  'align-', 'justify-', 'min-', 'max-', 'line-', 'letter-', 'outline-'];

function cleanStyle(el) {
  const st = el.style;
  if (!st || typeof st.getPropertyValue !== 'function') return null;
  let n = 0;
  const kept = [];
  for (const prop of [...st]) {
    const v = st.getPropertyValue(prop).trim();
    const okName = !prop.startsWith('--') && (STYLE_OK.has(prop) || STYLE_OK_PREFIX.some((p) => prop.startsWith(p)));
    const okPos = prop !== 'position' || /^(static|relative|absolute)$/i.test(v);
    const okVal = v && !/(var|env|attr|url|expression|image-set|image)\s*\(/i.test(v) && !/javascript:/i.test(v);
    if (okName && okPos && okVal) kept.push(`${prop}: ${v}${st.getPropertyPriority(prop) ? ' !important' : ''}`);
    else if (prop.startsWith('--') || !okPos || /url\s*\(|javascript:|expression\s*\(/i.test(v)) n++;
  }
  if (kept.length) el.setAttribute('style', kept.join('; '));
  else el.removeAttribute('style');
  return n;
}

function cleanSvg(text) {
  const doc = new DOMParser().parseFromString(String(text), 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) return { el: null, removed: 0 };
  let removed = 0;
  const badUrl = (v) => /url\s*\(\s*['"]?\s*(?!#|data:image\/)/i.test(v) || /javascript:|expression\s*\(|@import/i.test(v);
  const walk = (el, html) => {
    for (const c of [...el.children]) {
      const name = c.localName;
      if (name === 'a') {
        // リンクは外して中身だけ残す（中身は消えないので数えない）。中身はこのあと同じ決まりで見る
        const kids = [...c.childNodes];
        c.replaceWith(...kids);
        const tmp = { children: kids.filter((k) => k.nodeType === 1) };
        walk(tmp, html);
        continue;
      }
      if (name === 'style') {
        // <style> は画面全体に効いてしまうので、中身によらず外す。draw.io は暗い表示用の色の変数を
        // ここに書くだけで、図は紙の上（明るい背景）に出すので要らない。いつも入っているので数えない
        c.remove();
        continue;
      }
      if (!(html ? FIG_HTML : FIG_SVG).has(name)) {
        c.remove();
        removed++;
        continue;
      }
      for (const at of [...c.attributes]) {
        const n = at.name.toLowerCase();
        const v = at.value;
        // 名前空間の前置き（xlink: など）に頼らず、属性の名前そのもので見る
        const local = (at.localName || n).toLowerCase();
        let drop = local.startsWith('on') || /javascript:/i.test(v);
        if (local === 'href' || local === 'src' || local === 'action' || local === 'formaction') drop = drop || !(v.startsWith('#') || (name === 'image' && /^data:image\/(png|jpe?g|gif|webp);/i.test(v)));
        // style は文字のまま調べない（エスケープやコメントで書き換えられる）。ブラウザが読んだ後の値で見る
        else if (local === 'style') {
          if (!drop) {
            const kept = cleanStyle(c);
            if (kept === null) drop = true;
            else removed += kept;
          }
        } else if (local === 'fill' || local === 'stroke' || local === 'filter' || local === 'mask' || local === 'clip-path') drop = drop || v.includes('\\') || badUrl(v);
        if (drop) {
          c.removeAttribute(at.name);
          removed++;
        }
      }
      walk(c, html || name === 'foreignObject');
    }
  };
  for (const at of [...root.attributes]) if (at.name.toLowerCase().startsWith('on')) root.removeAttribute(at.name);
  walk(root, false);
  return { el: root, removed };
}
