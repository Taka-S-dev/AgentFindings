// セッション: 見ていた状態を 1 つのファイル（*.afsession.json）にして、あとで続きから開くためのもの。
// 開いたフォルダ・コードのフォルダ・いまの調査・調査ごとの見ていた状態（タブ・解説の場面・選んだもの・
// 図の位置・コードの場所）・画面の並び・行の印・色の固定・縦線を持つ。調査の中身（入力）は持たない
// （開くときにフォルダから読み直すので、エージェントが書き足した分も入る）。

export const SESSION_FORMAT = 'session/1';
export const SESSION_EXT = '.afsession.json';

const SESSION_TABS = new Set(['summary', 'graph', 'routes', 'structure', 'coverage', 'sources', 'checks', 'explain']);
const SESSION_SEL_TYPES = new Set(['node', 'edge', 'claim', 'cuts', 'nodes', 'route', 'doc', 'question']);

const sessStr = (v, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '');
const sessNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const sessIsObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// セッションのファイルにあるフォルダの場所は、この PC の中の絶対パス（C:/… か /…）だけを使う。
// ネットワークの場所（\\server\share・//server）や特別な名前（\\?\・\\.\）は捨てる: 受け取ったファイルを開いただけで、
// Windows がそのサーバーへ自動でサインインしに行き、資格情報が渡ってしまうため
export function localFolderPath(p) {
  const s = sessStr(p, 1000).trim();
  if (!s || /^[\\/]{2}/.test(s)) return '';
  return /^[A-Za-z]:[\\/]/.test(s) || /^\/(?![\\/])/.test(s) ? s : '';
}

export function isSession(v) {
  return sessIsObj(v) && v.agentfindings === SESSION_FORMAT;
}

// 見ていた状態（画面の中の形: Set を含む）を、ファイルに書ける形にする
export function stateToPlain(st) {
  if (!st) return null;
  const sel = st.sel && SESSION_SEL_TYPES.has(st.sel.type) ? { type: st.sel.type, ...(st.sel.id != null ? { id: String(st.sel.id) } : {}), ...(Array.isArray(st.sel.ids) ? { ids: st.sel.ids.map(String) } : {}) } : null;
  return {
    tab: SESSION_TABS.has(st.tab) ? st.tab : 'summary',
    ...(sessIsObj(st.tabOpts) && st.tabOpts.route ? { route: String(st.tabOpts.route) } : {}),
    sel,
    hiddenDocs: [...(st.hiddenDocs || [])].map(String),
    coreOnly: typeof st.coreOnly === 'boolean' ? st.coreOnly : null,
    hideTrivial: !!st.hideTrivial,
    showCuts: st.showCuts !== false,
    showFrontier: st.showFrontier !== false,
    labels: !!st.labels,
    dir: st.dir === 'TB' ? 'TB' : 'LR',
    view: st.view && sessNum(st.view.k) ? { k: st.view.k, tx: sessNum(st.view.tx) || 0, ty: sessNum(st.view.ty) || 0, fitted: !!st.view.fitted } : null,
    code: st.code && st.code.file ? { file: sessStr(st.code.file, 1000), line: Math.max(1, Math.floor(sessNum(st.code.line) || 1)) } : null,
    explainPos: st.explainPos && sessNum(st.explainPos.i) != null ? { i: st.explainPos.i, s: sessNum(st.explainPos.s) || 0, step: sessNum(st.explainPos.step) || 1 } : null,
    codeRoot: localFolderPath(st.codeRoot),
  };
}

// ファイルの形を、画面の中の形に戻す（知らない値は捨てる）
export function plainToState(p) {
  const v = stateToPlain(sessIsObj(p) ? { ...p, tabOpts: p.route ? { route: p.route } : {}, hiddenDocs: Array.isArray(p.hiddenDocs) ? p.hiddenDocs : [] } : null);
  if (!v) return null;
  return {
    tab: v.tab,
    tabOpts: v.route ? { route: v.route } : {},
    sel: v.sel,
    focus: null,
    reachState: null,
    routeEdges: null,
    edgeFilter: null,
    hiddenDocs: new Set(v.hiddenDocs),
    coreOnly: v.coreOnly === null ? undefined : v.coreOnly,
    forceShow: new Set(),
    passBack: null,
    hideTrivial: v.hideTrivial,
    showCuts: v.showCuts,
    showFrontier: v.showFrontier,
    labels: v.labels,
    dir: v.dir,
    view: v.view,
    code: v.code,
    explainPos: v.explainPos,
    codeRoot: v.codeRoot,
  };
}

// 読んだファイルを確かめて、使う欄だけにする。合わなければ null
export function cleanSession(v) {
  if (!isSession(v)) return null;
  const states = {};
  if (sessIsObj(v.states)) for (const [id, s] of Object.entries(v.states).slice(0, 200)) if (sessIsObj(s)) states[String(id)] = stateToPlain(plainToState(s));
  const list = (x) => (Array.isArray(x) ? x.filter(sessIsObj).slice(0, 5000) : []);
  return {
    agentfindings: SESSION_FORMAT,
    saved: sessStr(v.saved, 40),
    folder: localFolderPath(v.folder),
    root: localFolderPath(v.root),
    inv: sessStr(v.inv, 300),
    states,
    layout: sessIsObj(v.layout) ? v.layout : null,
    marks: sessIsObj(v.marks) ? { lineMarks: list(v.marks.lineMarks), highlights: list(v.marks.highlights), rulers: Array.isArray(v.marks.rulers) ? v.marks.rulers.filter((x) => typeof x === 'number' || sessIsObj(x)).slice(0, 100) : [] } : null,
    closedInv: Array.isArray(v.closedInv) ? v.closedInv.map(String).slice(0, 500) : [],
  };
}

// フォルダの書き方の違い（\ と /、ドライブの大文字・小文字、末尾の /）をそろえる。同じフォルダかを比べるため
export function sameFolderKey(path) {
  return String(path || '').replace(/\\/g, '/').replace(/\/+$/, '').replace(/^[A-Za-z]:/, (d) => d.toLowerCase());
}

// 保存するファイルの名前（フォルダの名前から）
export function sessionFileName(folder) {
  const base = sameFolderKey(folder).split('/').filter(Boolean).pop() || 'agentfindings';
  return `${base.replace(/[^\w.\-぀-ヿ一-鿿]+/g, '_')}${SESSION_EXT}`;
}
