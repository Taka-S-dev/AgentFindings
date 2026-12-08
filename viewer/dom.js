// DOM を作る小さな道具。入力の文字は必ず textContent で入れる（innerHTML を使わない）。

const SVG_NS = 'http://www.w3.org/2000/svg';

function applyAttrs(el, attrs) {
  if (!attrs) return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.setAttribute('class', Array.isArray(v) ? v.filter(Boolean).join(' ') : v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

function appendKids(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) appendKids(el, k);
    else if (k instanceof Node) el.appendChild(k);
    else el.appendChild(document.createTextNode(String(k)));
  }
}

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  applyAttrs(el, attrs);
  appendKids(el, kids);
  return el;
}

export function sv(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  applyAttrs(el, attrs);
  appendKids(el, kids);
  return el;
}

export function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

function hasWide(text) {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x7f) return true;
  return false;
}

let measureCtx = null;
export function textWidth(text, font) {
  if (!measureCtx) {
    const c = document.createElement('canvas');
    measureCtx = c.getContext('2d');
  }
  if (!measureCtx) return text.length * 7.2;
  measureCtx.font = font;
  const w = measureCtx.measureText(text).width;
  // 日本語は、SVG で描く字体が測った字体より広いことがあるので余らせる
  return hasWide(text) ? w * 1.12 + 4 : w;
}

export function downloadText(name, text, type) {
  const blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
  downloadBlob(name, blob);
}

export function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

let toastTimer = null;
export function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) {
    t = h('div', { class: 'toast', role: 'status' });
    document.body.appendChild(t);
  }
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 2600);
}

export function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => toast(`コピーした: ${text}`),
      () => toast(text)
    );
  }
  toast(text);
  return Promise.resolve();
}

// ツールの英語の文はそのまま出し、原文だと分かる印を付ける（訳さない。言い換えると意味が変わる）
export function toolText(text) {
  const s = String(text == null ? '' : text);
  const ja = [...s].some((ch) => ch.charCodeAt(0) >= 0x3000);
  if (ja || !/[a-z]/i.test(s)) return s;
  return h('span', { class: 'tool-orig', title: 'ツールの出力の原文（英語のまま）' }, h('span', { class: 'tool-orig-tag' }, '原文'), s);
}

// 画面の小さなアイコン（線で描く 16×16）。文字の記号（⋯ □ × ‹ ›）を使わず、太さと大きさをそろえる
const UI_ICONS = {
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  layout: 'M2.5 3.5h11v9h-11zM8.5 3.5v9M8.5 8h5',
  panelLeft: 'M2.5 3.5h11v9h-11zM6 3.5v9',
  winMin: 'M3.5 8.5h9',
  winMax: 'M3.5 3.5h9v9h-9z',
  winRestore: 'M5.5 5.5V3.5h7v7h-2M3.5 5.5h7v7h-7z',
  panelBottom: 'M2.5 3.5h11v9h-11zM2.5 9h11',
  panelCenter: 'M2.5 3.5h11v9h-11zM5 6h6v4H5z',
  panelRight: 'M2.5 3.5h11v9h-11zM10 3.5v9',
  max: 'M3.5 3.5h9v9h-9z',
  restore: 'M5.5 5.5V3.5h7v7h-2M3.5 5.5h7v7h-7z',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  // 知らせ: 注意（三角）・お知らせ（丸に i）・無し（チェック）
  warn: 'M8 2.5l6 10.5H2zM8 6.5v3M8 11.3v.2',
  info: 'M8 2.2a5.8 5.8 0 1 0 0 11.6a5.8 5.8 0 1 0 0-11.6M8 7.2v4M8 4.9v.2',
  check: 'M3.5 8.5l3 3l6-7',
  // 画びょう（固定したコードのタブ）
  pin: 'M6 2.5h4M7 2.5v4l-2.5 2.5h7L9 6.5v-4M8 9v4.5',
  left: 'M9.5 3.5L5 8l4.5 4.5',
  right: 'M6.5 3.5L11 8l-4.5 4.5',
  down: 'M3.5 6L8 10.5L12.5 6',
};

export function uiIcon(name, size = 14) {
  return sv('svg', { class: `ui-icon ui-${name}`, viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': 'true' },
    sv('path', { d: UI_ICONS[name] || '', fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'more' ? 2.4 : 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

// 見出し（h3）ごとに開閉できる欄にする（VS Code の横の欄と同じ）。たたんだ見出しは storeKey に覚える。
// 見出しの「（数）」より前を名前として覚えるので、数が変わっても同じ見出しとして扱う
export function foldSections(root, storeKey) {
  let folded;
  try {
    folded = new Set(JSON.parse(localStorage.getItem(storeKey) || '[]'));
  } catch {
    folded = new Set();
  }
  const save = () => {
    try {
      localStorage.setItem(storeKey, JSON.stringify([...folded]));
    } catch {
      /* 覚えられなくても開閉はする */
    }
  };
  let body = null;
  for (const k of [...root.children]) {
    if (k.tagName === 'H3') {
      const key = k.textContent.replace(/[（(].*$/, '').trim();
      const b = h('div', { class: 'fold-body' });
      k.after(b);
      body = b;
      k.classList.add('fold-head');
      k.setAttribute('role', 'button');
      k.setAttribute('tabindex', '0');
      k.insertBefore(uiIcon('down', 12), k.firstChild);
      const set = (closed) => {
        b.hidden = closed;
        k.setAttribute('aria-expanded', closed ? 'false' : 'true');
        k.classList.toggle('folded', closed);
      };
      set(folded.has(key));
      const toggle = () => {
        if (folded.has(key)) folded.delete(key);
        else folded.add(key);
        set(folded.has(key));
        save();
      };
      k.addEventListener('click', (ev) => {
        if (ev.target.closest('button, a, input')) return;
        toggle();
      });
      k.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          toggle();
        }
      });
    } else if (body) body.appendChild(k);
  }
}

// ホイールでの拡大・縮小の倍率。マウスのホイールの 1 目盛り（deltaY 100 前後）で約 1 割ずつ、Ctrl を押していても同じ。
// タッチパッドのつまみ（Ctrl 付きで小さな値が続けて来る）は細かく来るので、1 回あたりを大きめにして同じ速さに見せる。
// 1 回で動く量は 0.8〜1.25 倍に抑える（速く回しても飛ばない）
export function wheelZoomFactor(ev) {
  const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
  const dy = ev.deltaY * unit;
  const pinch = ev.ctrlKey && Math.abs(dy) < 40;
  const f = Math.exp(-dy * (pinch ? 0.01 : 0.001));
  return Math.min(1.25, Math.max(0.8, f));
}
