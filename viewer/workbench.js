// 画面の置き場所（VS Code と同じ形）。
//
// 置き場所は 5 つに決めている: 左の欄・真ん中・真ん中の分割（右か下）・下のパネル・右の欄。
// 図・解説・コード・詳細・ファイルなどの「ビュー」は、どの置き場所にも置け、別の窓にも出せる。
// 好きな位置にはめ込める作りにしないのは、入れ子の分割で画面が崩れず、元に戻すのも 1 つで済むようにするため。
//
// 動かし方: タブをドラッグして、出てくる置ける場所で離す。窓の外で離すと別の窓。タブの右クリックでも動かせる。
// 並び・大きさ・開け閉めは覚えておき、「並びを最初に戻す」でいつでも戻せる。

import { h, clearEl, uiIcon } from './dom.js';

export const WB_REGIONS = ['left', 'center', 'center2', 'bottom', 'right'];
const WB_MIME = 'application/x-agentfindings-view';
const WB_KEY = 'agentfindings.layout';
const WB_PLACE_JA = { left: '左の欄', center: '真ん中', center2: '真ん中の分割', bottom: '下のパネル', right: '右の欄' };

// 小さな選び方の一覧（メニューバー・右クリックなどで出す）。VS Code と同じ形: 1 行 1 項目、ショートカットは右端、
// 説明はマウスを乗せたときだけ（title）、まとまりはサブメニュー（▸）。
// items の 1 つは次のどれか（null は飛ばす）:
//   ['-']                    区切り
//   ['#', 見出し]            押せない見出し
//   [文, 動き, 説明?]        項目（前からの書き方）
//   { label, run, title?, key?, checked?, detail?, items? }
//     key: 右端に出すショートカット。checked: true/false で ✓ の列を出す。detail: 文の後ろに薄く出す短い補足。
//     items: サブメニュー（乗せるか → で開く）
function menuItem(x) {
  if (!x) return null;
  if (Array.isArray(x)) {
    const [label, fn, sub] = x;
    if (label === '-') return { sep: true };
    if (label === '#') return { head: fn };
    return { label, run: fn, title: sub || '' };
  }
  return x;
}

function closeMenus(from) {
  // from より後ろ（深い）サブメニューだけを閉じる。from が無ければ全部
  const all = [...document.querySelectorAll('.ex-menu')];
  const i = from ? all.indexOf(from) : -1;
  for (const m of all.slice(i + 1)) m.remove();
}

function buildMenu(items, depth, onPick) {
  const list = items.map(menuItem).filter(Boolean);
  const checks = list.some((x) => x.checked !== undefined);
  const m = h('div', { class: `ex-menu${checks ? ' has-checks' : ''}`, role: 'menu', 'data-depth': String(depth) });
  for (const x of list) {
    if (x.sep) {
      m.appendChild(h('div', { class: 'sep', role: 'separator' }));
      continue;
    }
    if (x.head !== undefined) {
      m.appendChild(h('div', { class: 'menu-head', role: 'presentation' }, x.head));
      continue;
    }
    const sub = Array.isArray(x.items) ? x.items.filter(Boolean) : null;
    const b = h('button', { role: sub ? 'menuitem' : x.checked !== undefined ? 'menuitemcheckbox' : 'menuitem', title: x.title || null, 'aria-checked': x.checked !== undefined ? String(!!x.checked) : null, 'aria-haspopup': sub ? 'menu' : null, disabled: x.disabled ? true : null },
      checks ? h('span', { class: 'mk', 'aria-hidden': 'true' }, x.checked ? '✓' : '') : null,
      h('span', { class: 'lb' }, x.label, x.detail ? h('span', { class: 'dt' }, x.detail) : null),
      sub ? h('span', { class: 'ar', 'aria-hidden': 'true' }, '›') : x.key ? h('span', { class: 'ky' }, x.key) : null);
    if (sub) {
      b.addEventListener('click', () => openSub(b, sub, depth, onPick, true));
      b._sub = sub;
    } else b.addEventListener('click', () => onPick(x));
    m.appendChild(b);
  }
  return m;
}

// サブメニューを、項目の右に開く（入らなければ左）
function openSub(btn, items, depth, onPick, focus) {
  const parent = btn.closest('.ex-menu');
  if (parent._open === btn && document.contains(parent._openMenu)) {
    if (focus) parent._openMenu.querySelector('button:not([disabled])')?.focus();
    return;
  }
  closeMenus(parent);
  const m = buildMenu(items, depth + 1, onPick);
  document.body.appendChild(m);
  bindMenuKeys(m, onPick);
  const r = btn.getBoundingClientRect();
  const w = m.getBoundingClientRect();
  const left = r.right + w.width + 4 <= innerWidth ? r.right + 2 : Math.max(4, r.left - w.width - 2);
  m.style.left = `${left}px`;
  m.style.top = `${Math.max(4, Math.min(r.top - 5, innerHeight - w.height - 8))}px`;
  parent._open = btn;
  parent._openMenu = m;
  btn.setAttribute('aria-expanded', 'true');
  m._parentBtn = btn;
  if (focus) m.querySelector('button:not([disabled])')?.focus();
}

function bindMenuKeys(m, onPick) {
  // マウスを乗せた項目に選択を移す（光るのはいつも 1 つ）。サブメニューのある項目なら開き、ほかに乗ったら閉じる
  m.addEventListener('mouseover', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b !== document.activeElement) b.focus({ preventScroll: true });
    if (b._sub) openSub(b, b._sub, Number(m.dataset.depth), onPick, false);
    else if (m._open) {
      closeMenus(m);
      m._open.removeAttribute('aria-expanded');
      m._open = null;
    }
  });
  m.addEventListener('keydown', (e) => {
    const bs = [...m.querySelectorAll('button:not([disabled])')];
    const cur = document.activeElement;
    const i = bs.indexOf(cur);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus();
    } else if (e.key === 'ArrowRight' && cur && cur._sub) {
      e.preventDefault();
      openSub(cur, cur._sub, Number(m.dataset.depth), onPick, true);
    } else if ((e.key === 'ArrowLeft' || e.key === 'Escape') && m._parentBtn) {
      // サブメニューだけを閉じて、親の項目へ戻る
      e.preventDefault();
      e.stopPropagation();
      const btn = m._parentBtn;
      const parent = btn.closest('.ex-menu');
      closeMenus(parent);
      if (parent) parent._open = null;
      btn.removeAttribute('aria-expanded');
      btn.focus();
    }
  });
}

export function popMenu(ev, items) {
  ev.preventDefault();
  ev.stopPropagation();
  closeMenus(null);
  const done = () => {
    closeMenus(null);
    window.removeEventListener('mousedown', close, true);
    window.removeEventListener('keydown', close, true);
  };
  const onPick = (x) => {
    done();
    if (typeof x.run === 'function') x.run();
  };
  const m = buildMenu(items, 0, onPick);
  document.body.appendChild(m);
  bindMenuKeys(m, onPick);
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.max(4, Math.min(ev.clientX, innerWidth - r.width - 8))}px`;
  m.style.top = `${Math.max(4, Math.min(ev.clientY, innerHeight - r.height - 8))}px`;
  function close(e) {
    if (e.type === 'keydown' && e.key !== 'Escape') return;
    // サブメニューの中の Esc は、そのサブメニューだけを閉じる（bindMenuKeys）
    const at = e.type === 'keydown' && document.activeElement && document.activeElement.closest ? document.activeElement.closest('.ex-menu') : null;
    if (at && at._parentBtn) return;
    if (e.type === 'mousedown' && e.target.closest && e.target.closest('.ex-menu')) return;
    done();
  }
  window.addEventListener('mousedown', close, true);
  window.addEventListener('keydown', close, true);
  const first = m.querySelector('button:not([disabled])');
  if (first) first.focus();
  return m;
}

// ボタンから開くメニューは、ボタンの真下に出す（キーボードで押したときも同じ場所）
function underButton(ev) {
  const r = ev.currentTarget.getBoundingClientRect();
  return { preventDefault() {}, stopPropagation() {}, clientX: r.left, clientY: r.bottom + 2 };
}

export class Workbench {
  // opts: { solo: ビュー id（別の窓のとき）, soloGroup: 別の窓にまとめて出したビューの id の並び,
  //         label(id) → 中身, icon(id) → 要素, onShow(id), onHide(id), onLayout(),
  //         onPopout(id, at) → 開けたら true, onPopoutGroup(region) → 置き場所のタブをまとめて別の窓に,
  //         onDock(id, region), onActivate(id), onCloseView(id), popped: () => Set }
  constructor(opts) {
    this.opts = opts;
    this.views = new Map();
    this.seq = [];
    this.popped = new Set();
    // 隠しているビュー（置き場所は覚えたまま、タブにも画面にも出さない）。どれを隠すかは組み込む側が決める
    this.hidden = new Set();
  }

  // 隠す・出す。変わったら true（並びを作り直す）
  setHidden(id, on) {
    if (!this.views.has(id) || this.hidden.has(id) === !!on) return false;
    if (on) this.hidden.add(id);
    else this.hidden.delete(id);
    return true;
  }

  closableOf(id) {
    const v = this.views.get(id);
    return !!v && (typeof v.closable === 'function' ? v.closable() : !!v.closable);
  }

  // v: { id, title, home, el, autoHide?: () => 中身が無いなら true, tools?: タブの帯の右に載せる道具（見えている間だけ）,
  //      closable?: タブに × を出す（閉じたら opts.onCloseView。固定したコードのように、あとから足したビュー） }
  add(v) {
    const wrap = h('div', { class: `wb-view${v.cls ? ` ${v.cls}` : ''}`, 'data-view': v.id, hidden: true }, v.el);
    this.views.set(v.id, { ...v, wrap, shown: false });
    this.seq.push(v.id);
    // 組み立てたあとに足したビューは、置き場所が決まるまで隠しておく
    if (this.state && !this.state.place[v.id]) this.state.place[v.id] = 'hidden';
  }

  // あとから足したビューを外す（タブの ×・窓を閉じた）
  remove(id) {
    const v = this.views.get(id);
    if (!v) return;
    if (v.shown && this.opts.onHide) this.opts.onHide(id);
    v.wrap.remove();
    this.views.delete(id);
    this.seq = this.seq.filter((x) => x !== id);
    this.popped.delete(id);
    if (this.state) {
      delete this.state.place[id];
      for (const r of Object.keys(this.state.active)) if (this.state.active[r] === id) this.state.active[r] = undefined;
    }
    this.refresh();
  }

  // ---- 状態 ----

  load() {
    let s = {};
    try {
      s = JSON.parse(localStorage.getItem(WB_KEY) || '{}') || {};
    } catch {
      s = {};
    }
    const place = {};
    for (const v of this.views.values()) place[v.id] = s.place && WB_REGIONS.includes(s.place[v.id]) ? s.place[v.id] : v.home;
    if (Array.isArray(s.seq)) this.seq = [...s.seq.filter((id) => this.views.has(id)), ...this.seq.filter((id) => !s.seq.includes(id))];
    this.state = {
      place,
      active: { ...(s.active || {}) },
      size: { left: 280, right: 400, bottom: 40, center2: 50, ...(s.size || {}) },
      split: s.split === 'col' ? 'col' : 'row',
      // 右の欄（詳細）は、ふだんはしまっておき、自分で開いたときだけ出す（選ぶたびに開かない）
      closed: { left: false, center: false, bottom: false, right: true, ...(s.closed || {}) },
      max: null,
    };
    // 前の版で覚えた並び（v が無い）は、右の欄を開いたまま覚えていることがあるので、一度だけしまう
    if (!s.v && s.closed) this.state.closed.right = true;
    if (this.opts.solo) {
      // 別の窓: そのビュー（まとめて出したならその組）だけを真ん中に
      const group = this.soloGroup();
      for (const id of this.views.keys()) this.state.place[id] = group.includes(id) ? 'center' : 'hidden';
      this.seq = [...group, ...this.seq.filter((id) => !group.includes(id))];
      this.state.active.center = this.opts.solo;
    }
  }

  save() {
    if (this.opts.solo) return;
    const { place, active, size, split, closed } = this.state;
    try {
      localStorage.setItem(WB_KEY, JSON.stringify({ v: 2, place, active, size, split, closed, seq: this.seq }));
    } catch {
      /* 覚えられなくても動かす */
    }
  }

  reset() {
    try {
      localStorage.removeItem(WB_KEY);
    } catch {
      /* 無くてもよい */
    }
    this.seq = [...this.views.keys()];
    this.load();
    this.refresh();
  }

  // 別の窓に出ているビューの組（1 つだけ出したなら、それだけ）
  soloGroup() {
    const g = (this.opts.soloGroup || []).filter((id) => this.views.has(id));
    return g.length ? g : [this.opts.solo];
  }

  regionOf(id) {
    return this.state.place[id];
  }

  viewsIn(r) {
    return this.seq.filter((id) => this.state.place[id] === r && !this.popped.has(id) && !this.hidden.has(id));
  }

  isShown(id) {
    const v = this.views.get(id);
    return !!(v && v.shown);
  }

  // ---- 骨組み ----

  build() {
    this.regions = {};
    for (const r of WB_REGIONS) {
      const strip = h('div', { class: 'wb-strip', role: 'tablist', 'aria-label': WB_PLACE_JA[r] });
      const body = h('div', { class: 'wb-body' });
      const el = h('section', { class: `wb-region wb-${r}`, 'data-region': r }, strip, body);
      this.regions[r] = { r, el, strip, body };
    }
    this.activity = h('nav', { class: 'activity', 'aria-label': '左の欄' });
    const split = (name, dir) => {
      const s = h('div', { class: `wb-split wb-split-${dir}`, 'data-split': name, title: 'ドラッグで大きさを変える' });
      s.addEventListener('mousedown', (ev) => this.dragSplit(ev, name));
      return s;
    };
    this.splitL = split('left', 'v');
    this.splitR = split('right', 'v');
    this.splitB = split('bottom', 'h');
    this.splitC = split('center2', 'v');
    this.centers = h('div', { class: 'wb-centers' }, this.regions.center.el, this.splitC, this.regions.center2.el);
    this.mid = h('div', { class: 'wb-mid' }, this.centers, this.splitB, this.regions.bottom.el);
    this.drop = h('div', { class: 'wb-drop', hidden: true });
    this.el = h('div', { class: `wb${this.opts.solo ? ' wb-solo' : ''}` }, this.activity, this.regions.left.el, this.splitL, this.mid, this.splitR, this.regions.right.el, this.drop);
    for (const v of this.views.values()) this.regions.center.body.appendChild(v.wrap);
    this.bindDrop();
    if (typeof ResizeObserver === 'function') {
      let t = 0;
      new ResizeObserver(() => {
        clearTimeout(t);
        t = setTimeout(() => this.opts.onLayout && this.opts.onLayout(), 60);
      }).observe(this.el);
    }
    return this.el;
  }

  // 置き場所・タブ・見えるビューを、いまの状態に合わせる
  refresh() {
    const st = this.state;
    const vis = {};
    for (const r of WB_REGIONS) {
      const ids = this.viewsIn(r);
      if (!ids.includes(st.active[r])) st.active[r] = ids[0];
      const empty = ids.length && ids.every((id) => { const v = this.views.get(id); return v.autoHide && v.autoHide(); });
      let on;
      if (r === 'center') on = true;
      else if (r === 'center2') on = ids.length > 0;
      else on = ids.length > 0 && !st.closed[r] && !empty;
      // 大きくしても、左の欄（ファイル・検索など）は残す（VS Code と同じ）
      if (st.max && r !== st.max && r !== 'left') on = false;
      vis[r] = on;
    }
    // 真ん中（図など）をしまったら、下のパネルを上まで広げる。下も出ていないなら、しまわない（何も無い画面にしない）
    const centerClosed = !!st.closed.center && vis.bottom && !st.max;
    if (centerClosed) {
      vis.center = false;
      vis.center2 = false;
    }
    // 真ん中が空で、分割に何かあるなら、分割のほうを真ん中として出す（空の欄を残さない）
    if (!this.viewsIn('center').length && this.viewsIn('center2').length) {
      for (const id of this.viewsIn('center2')) st.place[id] = 'center';
      return this.refresh();
    }
    const nowShown = new Set();
    for (const r of WB_REGIONS) {
      const reg = this.regions[r];
      reg.el.hidden = !vis[r];
      const ids = this.viewsIn(r);
      for (const id of ids) {
        const v = this.views.get(id);
        if (v.wrap.parentElement !== reg.body) reg.body.appendChild(v.wrap);
        const show = vis[r] && st.active[r] === id;
        v.wrap.hidden = !show;
        if (show) nowShown.add(id);
      }
      this.renderStrip(r, ids);
      reg.el.classList.toggle('wb-empty', !ids.length);
    }
    for (const v of this.views.values()) {
      if (this.state.place[v.id] === 'hidden' || this.popped.has(v.id) || this.hidden.has(v.id)) v.wrap.hidden = true;
    }
    this.splitL.hidden = !vis.left;
    this.splitR.hidden = !vis.right;
    this.splitB.hidden = !vis.bottom;
    this.splitC.hidden = !vis.center2;
    this.activity.hidden = !!this.opts.solo;
    this.centers.classList.toggle('wb-col', st.split === 'col');
    // 大きくしているときは、その置き場所の入れ物だけを出す
    this.mid.hidden = !!st.max && !['center', 'center2', 'bottom'].includes(st.max);
    this.centers.hidden = st.max === 'bottom' || centerClosed;
    this.mid.classList.toggle('wb-nocenter', centerClosed);
    if (centerClosed) this.splitB.hidden = true;
    this.regions.left.el.style.width = `${st.size.left}px`;
    this.regions.right.el.style.width = `${st.size.right}px`;
    this.regions.bottom.el.style.flexBasis = `${st.size.bottom}%`;
    this.regions.center2.el.style.flexBasis = `${st.size.center2}%`;
    this.el.classList.toggle('wb-maxed', !!st.max);
    this.renderActivity();
    // 見え方の変わったビューに知らせる（隠すほうを先に）
    for (const v of this.views.values()) {
      if (v.shown && !nowShown.has(v.id)) {
        v.shown = false;
        if (this.opts.onHide) this.opts.onHide(v.id);
      }
    }
    for (const v of this.views.values()) {
      if (!v.shown && nowShown.has(v.id)) {
        v.shown = true;
        if (this.opts.onShow) this.opts.onShow(v.id);
      }
    }
    this.save();
    if (this.opts.onLayout) this.opts.onLayout();
  }

  // タブの文だけを書き直す（数が変わったときなど）
  renderStrips() {
    for (const r of WB_REGIONS) this.renderStrip(r, this.viewsIn(r));
    this.renderActivity();
  }

  renderStrip(r, ids) {
    const reg = this.regions[r];
    clearEl(reg.strip);
    if (r === 'left') return; // 左の欄は、左端のアイコンの列で選ぶ
    for (const id of ids) {
      const on = this.state.active[r] === id;
      const t = h('button', { class: 'wb-tab', role: 'tab', draggable: 'true', 'data-view': id, 'aria-selected': on ? 'true' : 'false', title: `${this.views.get(id).title}（ドラッグで動かす・右クリックで置き場所）` }, ...[].concat(this.opts.label ? this.opts.label(id) : this.views.get(id).title));
      t.addEventListener('click', () => this.activate(id));
      t.addEventListener('contextmenu', (ev) => this.tabMenu(ev, id));
      if (this.closableOf(id) && !this.opts.solo) {
        // 閉じられるタブ: × と、真ん中のボタン（VS Code と同じ）
        t.appendChild(h('span', { class: 'wb-tab-x', role: 'button', title: '閉じる', 'aria-label': '閉じる', onclick: (ev) => { ev.stopPropagation(); this.opts.onCloseView(id); } }, uiIcon('close', 12)));
        t.addEventListener('auxclick', (ev) => {
          if (ev.button !== 1) return;
          ev.preventDefault();
          this.opts.onCloseView(id);
        });
      }
      this.bindTabDrag(t, id);
      reg.strip.appendChild(t);
    }
    reg.strip.appendChild(h('span', { class: 'spacer' }));
    // 見えているビューの道具（コードの欄の Vim など）は、帯の右に載せる（段を 1 つ減らす）
    const tools = ids.includes(this.state.active[r]) && this.views.get(this.state.active[r]).tools;
    if (tools) reg.strip.appendChild(tools);
    if (this.opts.solo) {
      const many = this.soloGroup().length > 1;
      reg.strip.appendChild(h('button', { class: 'btn small', title: many ? 'タブをまとめて元の窓に戻す' : '元の窓に戻す', onclick: (ev) => this.tabMenu(underButton(ev), this.state.active[r] || ids[0]) }, '元の窓に戻す ▾'));
      return;
    }
    if (ids.length) {
      const name = this.views.get(this.state.active[r]).title.replace(/（.*$/, '');
      reg.strip.appendChild(h('button', { class: 'wb-act', title: `「${name}」の置き場所を変える（タブの右クリックでも）`, 'aria-label': `「${name}」の置き場所`, onclick: (ev) => this.tabMenu(underButton(ev), this.state.active[r]) }, uiIcon('layout')));
    }
    if (r !== 'center' && r !== 'center2') {
      const maxed = this.state.max === r;
      reg.strip.appendChild(h('button', { class: 'wb-act', title: maxed ? '元の大きさに戻す' : 'この置き場所を大きくする（左の欄のほかを隠す）', 'aria-label': maxed ? '元の大きさに戻す' : '大きくする', onclick: () => this.toggleMax(r) }, uiIcon(maxed ? 'restore' : 'max')));
      reg.strip.appendChild(h('button', { class: 'wb-act', title: 'この置き場所を閉じる（タブや左端のアイコンで開く）', 'aria-label': '閉じる', onclick: () => this.close(r) }, uiIcon('close')));
    } else if (this.state.max) {
      reg.strip.appendChild(h('button', { class: 'wb-act', title: '元の大きさに戻す', 'aria-label': '元の大きさに戻す', onclick: () => this.toggleMax(this.state.max) }, uiIcon('restore')));
    }
  }

  // 左端のアイコンの列: 左の欄のビュー。押している方をもう一度押すと閉じる
  renderActivity() {
    const a = this.activity;
    clearEl(a);
    const ids = this.viewsIn('left');
    const st = this.state;
    for (const id of ids) {
      const on = !st.closed.left && st.active.left === id;
      const v = this.views.get(id);
      const icon = this.opts.icon ? this.opts.icon(id) : null;
      const b = h('button', { class: 'act', title: v.title, 'aria-label': v.title, 'aria-pressed': on ? 'true' : 'false', draggable: 'true', 'data-view': id, onclick: () => (on ? this.close('left') : this.activate(id)) }, icon || h('span', { class: 'act-letter' }, v.title.slice(0, 1)));
      b.addEventListener('contextmenu', (ev) => this.tabMenu(ev, id));
      this.bindTabDrag(b, id);
      a.appendChild(b);
    }
  }

  // ---- 動かす ----

  activate(id) {
    const r = this.state.place[id];
    if (!r || r === 'hidden') return;
    this.state.active[r] = id;
    if (r in this.state.closed) this.state.closed[r] = false;
    if (r === 'center2') this.state.closed.center = false;
    if (this.state.max && this.state.max !== r && r !== 'center') this.state.max = null;
    this.refresh();
    if (this.opts.onActivate) this.opts.onActivate(id);
  }

  // 見えていなければ出す（別の窓に出しているなら、その窓を前に）
  reveal(id) {
    if (this.popped.has(id)) {
      if (this.opts.onFocusPopup) this.opts.onFocusPopup(id);
      return;
    }
    if (this.isShown(id)) return;
    this.activate(id);
  }

  // id を region に置く。split: 真ん中の分割の向き（'row' 右・'col' 下）
  place(id, region, split) {
    if (!this.views.has(id) || !WB_REGIONS.includes(region)) return;
    if (region === 'center2' && split) this.state.split = split;
    this.state.place[id] = region;
    // 並びでは最後に
    this.seq = [...this.seq.filter((x) => x !== id), id];
    this.state.active[region] = id;
    if (region in this.state.closed) this.state.closed[region] = false;
    this.state.max = null;
    this.refresh();
    if (this.opts.onActivate) this.opts.onActivate(id);
  }

  close(r) {
    if (r in this.state.closed) this.state.closed[r] = true;
    if (this.state.max === r) this.state.max = null;
    this.refresh();
  }

  // ビューを隠す: 真ん中なら何もしない（タブは閉じない）。ほかなら、その置き場所を閉じる
  hide(id) {
    const r = this.state.place[id];
    if (r === 'left' || r === 'bottom' || r === 'right') {
      if (this.state.active[r] === id) this.close(r);
    }
  }

  toggleMax(r) {
    this.state.max = this.state.max === r ? null : r;
    if (r in this.state.closed) this.state.closed[r] = false;
    this.refresh();
  }

  tabMenu(ev, id) {
    if (!id) return;
    const v = this.views.get(id);
    const cur = this.popped.has(id) ? 'window' : this.state.place[id];
    if (this.opts.solo) {
      popMenu(ev, [
        this.soloGroup().length > 1 ? ['#', `タブ ${this.soloGroup().length} 枚をまとめて戻す`] : null,
        ['真ん中に戻す', () => this.opts.onDock(id, 'center')],
        ['右に分割して戻す', () => this.opts.onDock(id, 'center2', 'row')],
        ['下に分割して戻す', () => this.opts.onDock(id, 'center2', 'col')],
        ['左の欄に戻す', () => this.opts.onDock(id, 'left')],
        ['下のパネルに戻す', () => this.opts.onDock(id, 'bottom')],
        ['右の欄に戻す', () => this.opts.onDock(id, 'right')],
      ]);
      return;
    }
    const to = (region, split, label, sub) => (cur === region && (!split || this.state.split === split) ? null : [label, () => this.place(id, region, split), sub]);
    const name = v.title.replace(/（.*$/, '');
    popMenu(ev, [
      ['#', `「${name}」の置き場所（いまは${cur === 'window' ? '別の窓' : WB_PLACE_JA[cur]}）`],
      to('center', null, '真ん中に置く'),
      to('center2', 'row', '右に分割', '真ん中を左右に分けて並べる'),
      to('center2', 'col', '下に分割', '真ん中を上下に分けて並べる'),
      to('left', null, '左の欄に置く'),
      to('bottom', null, '下のパネルに置く'),
      to('right', null, '右の欄に置く'),
      cur === 'window' ? null : ['別の窓に出す', () => this.opts.onPopout(id)],
      cur !== 'window' && this.opts.onPopoutGroup && this.viewsIn(cur).length > 1
        ? ['この置き場所のタブをまとめて別の窓に出す', () => this.opts.onPopoutGroup(cur), `${this.viewsIn(cur).map((x) => this.views.get(x).title.replace(/（.*$/, '')).join('・')} を 1 つの窓で切り替えて見る`]
        : null,
      v.home !== cur && !this.closableOf(id) ? [`元の場所（${WB_PLACE_JA[v.home]}）に戻す`, () => this.place(id, v.home)] : null,
      this.closableOf(id) ? ['閉じる', () => this.opts.onCloseView(id)] : null,
      ['-'],
      ['#', '画面全体'],
      ['並びを最初に戻す', () => this.reset(), 'すべてのビューを最初の置き場所と大きさに戻す'],
    ]);
  }

  dragSplit(ev, name) {
    ev.preventDefault();
    const st = this.state;
    const box = (name === 'center2' ? this.centers : name === 'bottom' ? this.mid : this.el).getBoundingClientRect();
    const x0 = ev.clientX;
    const w0 = name === 'left' ? this.regions.left.el.offsetWidth : name === 'right' ? this.regions.right.el.offsetWidth : 0;
    document.body.classList.add('wb-resizing');
    const move = (e) => {
      if (name === 'left') st.size.left = Math.max(160, Math.min(700, w0 + (e.clientX - x0)));
      else if (name === 'right') st.size.right = Math.max(220, Math.min(900, w0 - (e.clientX - x0)));
      else if (name === 'bottom') st.size.bottom = Math.max(12, Math.min(88, ((box.bottom - e.clientY) / box.height) * 100));
      else if (st.split === 'row') st.size.center2 = Math.max(15, Math.min(85, ((box.right - e.clientX) / box.width) * 100));
      else st.size.center2 = Math.max(15, Math.min(85, ((box.bottom - e.clientY) / box.height) * 100));
      this.regions.left.el.style.width = `${st.size.left}px`;
      this.regions.right.el.style.width = `${st.size.right}px`;
      this.regions.bottom.el.style.flexBasis = `${st.size.bottom}%`;
      this.regions.center2.el.style.flexBasis = `${st.size.center2}%`;
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('wb-resizing');
      this.save();
      if (this.opts.onLayout) this.opts.onLayout();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  // ---- ドラッグ ----
  // タブをつまんで、置ける場所（置き場所・真ん中の右／下の分割・窓の左右と下の縁）で離す。窓の外で離すと別の窓。
  // 別の窓のタブを元の窓へドラッグしても戻せる（このアプリだけの種類のデータで、元の窓の置ける場所だけが受け取る）。

  bindTabDrag(t, id) {
    t.addEventListener('dragstart', (ev) => {
      ev.dataTransfer.setData(WB_MIME, JSON.stringify({ id, popped: !!this.opts.solo, inv: this.opts.inv ? this.opts.inv() : '' }));
      ev.dataTransfer.effectAllowed = 'move';
      // ドラッグを始めたその場で画面を変えると、ドラッグが止まるので後で（もう離していたら出さない）
      this.dragging = true;
      document.body.classList.add('wb-dragging'); // 枠（HTML の図）にドラッグを取られないように
      if (!this.opts.solo) setTimeout(() => this.dragging && this.showDrop(), 0);
    });
    t.addEventListener('dragend', (ev) => {
      this.dragging = false;
      document.body.classList.remove('wb-dragging');
      this.hideDrop();
      if (this.opts.solo || ev.dataTransfer.dropEffect !== 'none') return;
      const out = ev.screenX < window.screenX || ev.screenX > window.screenX + window.outerWidth || ev.screenY < window.screenY || ev.screenY > window.screenY + window.outerHeight;
      if (out) this.opts.onPopout(id, { x: ev.screenX, y: ev.screenY });
    });
  }

  // 置ける場所を、いまの置き場所の位置から作る
  showDrop() {
    const d = this.drop;
    clearEl(d);
    const base = this.el.getBoundingClientRect();
    const zone = (key, r, label) => {
      if (!r || r.width < 8 || r.height < 8) return;
      d.appendChild(h('div', { class: 'wb-zone', 'data-zone': key, style: { left: `${r.left - base.left}px`, top: `${r.top - base.top}px`, width: `${r.width}px`, height: `${r.height}px` } }, h('span', null, label)));
    };
    const rect = (el) => (el && !el.hidden ? el.getBoundingClientRect() : null);
    const part = (r, x0, y0, x1, y1) => r && { left: r.left + r.width * x0, top: r.top + r.height * y0, width: r.width * (x1 - x0), height: r.height * (y1 - y0) };
    const c = rect(this.regions.center.el);
    zone('center', part(c, 0, 0, 0.7, 0.7), '真ん中に置く');
    zone('split:row', part(c, 0.7, 0, 1, 0.7), '右に分割');
    zone('split:col', part(c, 0, 0.7, 0.7, 1), '下に分割');
    zone('center2', rect(this.regions.center2.el), '分割のほうに置く');
    for (const r of ['left', 'bottom', 'right']) zone(r, rect(this.regions[r].el), `${WB_PLACE_JA[r]}に置く`);
    // 閉じている置き場所は、窓の縁で
    const W = base.width;
    const H = base.height;
    const edge = (r, x, y, w, hh) => zone(r, { left: base.left + x, top: base.top + y, width: w, height: hh }, `${WB_PLACE_JA[r]}に置く`);
    if (!rect(this.regions.left.el)) edge('left', 0, 0, 56, H);
    if (!rect(this.regions.right.el)) edge('right', W - 56, 0, 56, H);
    if (!rect(this.regions.bottom.el)) edge('bottom', 60, H - 56, W - 120, 56);
    d.hidden = false;
  }

  hideDrop() {
    this.drop.hidden = true;
    clearEl(this.drop);
  }

  bindDrop() {
    if (this.opts.solo) return;
    const ours = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].includes(WB_MIME);
    document.addEventListener('dragenter', (ev) => {
      // 別の窓から入ってきたとき
      if (ours(ev) && this.drop.hidden) this.showDrop();
    });
    document.addEventListener('dragover', (ev) => {
      if (!ours(ev)) return;
      ev.preventDefault();
      const z = ev.target.closest && ev.target.closest('.wb-zone');
      ev.dataTransfer.dropEffect = z ? 'move' : 'none';
      for (const x of this.drop.children) x.classList.toggle('hot', x === z);
    });
    document.addEventListener('dragleave', (ev) => {
      if (ours(ev) && !ev.relatedTarget && (ev.clientX <= 0 || ev.clientY <= 0 || ev.clientX >= innerWidth || ev.clientY >= innerHeight)) this.hideDrop();
    });
    this.drop.addEventListener('drop', (ev) => {
      if (!ours(ev)) return;
      ev.preventDefault();
      const z = ev.target.closest('.wb-zone');
      this.dragging = false;
      this.hideDrop();
      if (!z) return;
      let d = {};
      try {
        d = JSON.parse(ev.dataTransfer.getData(WB_MIME)) || {};
      } catch {
        d = {};
      }
      if (!this.views.has(d.id)) return;
      if (d.inv && this.opts.inv && d.inv !== this.opts.inv()) return;
      const key = z.dataset.zone;
      const [region, split] = key.startsWith('split:') ? ['center2', key.slice(6)] : [key, null];
      if (d.popped || this.popped.has(d.id)) this.opts.onDock(d.id, region, split);
      else this.place(d.id, region, split);
    });
  }
}
