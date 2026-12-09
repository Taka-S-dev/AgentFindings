// 画面全体。上の帯（確かさの数）、タブ、右の「根拠」パネル、検索、書き出し、
// ファイルを落として読む、ライブ更新。

import { h, sv, clearEl, downloadText, downloadBlob, toast, copyText, toolText, uiIcon, foldSections } from './dom.js';
import { GraphView, nodeBadges, confClass, legendHTML, edgeMarks, READABLE_K } from './graph.js';
import { renderSummary, renderRoutes, renderStructure, renderCoverage, renderSources, renderChecks, claimRow } from './views.js';
import { CodeView, CODE_FONT, codeFontSize } from './code.js';
import { SymbolPane } from './symbols.js';
import { Finder } from './finder.js';
import { PinnedCode, pinIcon } from './pinned.js';
import { ExplainView, explainApi } from './explain.js';
import { Workbench, popMenu } from './workbench.js';
import { openHelp } from './help.js';
import { buildModel, reach } from '../core/model.js';
import { normalizeText } from '../core/normalize.js';
import { modelToMarkdown, freshnessLine, trustLine } from '../core/markdown.js';
import { locText, condText, clip } from '../core/util.js';
import { attentionKey } from '../core/lint.js';
import { SESSION_FORMAT, cleanSession, stateToPlain, plainToState, sameFolderKey, sessionFileName } from '../core/session.js';

// 解説のつまみをドラッグするときの中身の種類（同じアプリの窓どうしでだけ読む）
const PANE_MIME = 'application/x-agentfindings-pane';

const TABS = [
  ['summary', '概要'],
  ['graph', '図'],
  ['routes', '経路'],
  ['structure', '構造'],
  ['coverage', '読んだ範囲'],
  ['sources', '入力'],
  ['checks', 'チェック結果'],
  ['explain', '解説'],
];
// 真ん中のタブの出し方（VS Code のビューと同じく、使うものだけを並べる）
//   show: いつも出す（図・概要）
//   auto: 中身があるときだけ出す（経路・構造・読んだ範囲・解説）
//   hide: 開いたときだけ出す（入力・チェック結果。知らせの「くわしく」や「表示」のメニューから開く）
// 右クリック・× で隠す、「表示」のメニューで出す。選んだ出し方は覚える
const TAB_MODE = { summary: 'show', graph: 'show', routes: 'auto', structure: 'auto', coverage: 'auto', explain: 'auto', sources: 'hide', checks: 'hide' };
const TAB_KEY = 'agentfindings.tabs';

// タブの数（中身があるときだけ出すタブは、これが 0 なら隠す）
function tabCountsOf(m) {
  return {
    graph: m.nodes.length,
    routes: m.routes.length,
    structure: m.structures.length,
    coverage: m.bodies.length + (m.investigation ? m.investigation.reads.length : 0),
    sources: m.docs.length,
    checks: m.lint.filter((l) => l.level !== 'info').length,
    explain: (m.explains || []).reduce((n, x) => n + x.scenes.length, 0),
  };
}
const GRAPH_KINDS = new Set(['callers', 'callees', 'path', 'paths', 'context', 'impact', 'refs', 'logsite', 'mermaid', 'diffimpact', 'targets']);
const KIND_SHORT = { pointer: 'ポインタ', table: '表への登録', callback: '引数の関数', macro: 'マクロ', uses: '使う', prints: 'ログ', dep: '依存' };
const KIND_NODE_JA = { func: '関数', macro: 'マクロ', table: '関数の表', var: '変数', member: 'メンバー', param: '引数', struct: '構造体', file: 'ファイル', log: 'ログ', unknown: '種類不明' };
const KIND_JA = { call: '直接の呼び出し', pointer: '関数ポインタを通した呼び出し', table: '関数ポインタの表への登録', callback: '引数で渡された関数の呼び出し', macro: 'マクロを通した呼び出し', uses: '使っている', prints: 'このログを出しうる', dep: '依存' };

function bump(map, id, dir) {
  if (!map.has(id)) map.set(id, { up: 0, down: 0 });
  map.get(id)[dir]++;
}

export class App {
  constructor(model, config) {
    this.config = config || {};
    this.tab = 'summary';
    this.tabOpts = {};
    this.sel = null;
    this.hiddenDocs = new Set();
    this.edgeFilter = null;
    this.hideTrivial = false;
    this.showCuts = true;
    this.showFrontier = true;
    this.labels = false;
    this.dir = 'LR';
    this.focus = null;
    this.reachState = null;
    this.routeEdges = null;
    this.graphDirty = true;
    // 「要点だけ表示」でも、一覧から開いた関数は図に出す
    this.forceShow = new Set();
    // 凡例は初めて開いたときだけ出す（あとは「凡例」ボタンで。選んだ形は覚える）
    const lg = localStorage.getItem('agentfindings.legend');
    // 凡例は、ふだんは出さない（「凡例」ボタンで出したときだけ。出したかは覚える）
    this.legendOn = lg === 'on';
    if (lg === null) localStorage.setItem('agentfindings.legend', 'off');
    // フォルダの帯（モジュールの区切り）は、ふだん出す。切ったかは覚える
    this.lanesOn = localStorage.getItem('agentfindings.lanes') !== 'off';
    this.passBack = null;
    // 調査のタブ（serve でフォルダの 1 段下に調査が複数あるとき）
    this.invs = Array.isArray(this.config.investigations) ? this.config.investigations : [];
    this.inv = this.config.inv || '';
    this.invState = new Map(); // id -> 切り替える前の見ていた状態
    this.invFresh = new Set(); // 開いていない間に増えた・変わった調査
    this.invError = new Map(); // id -> 読み直せなかった理由
    try {
      this.invClosed = new Set(JSON.parse(localStorage.getItem('agentfindings.closedInv') || '[]'));
    } catch {
      this.invClosed = new Set();
    }
    this.codeView = new CodeView(this);
    // 固定したコード（id -> PinnedCode）。ビューの id は pin-番号
    this.pins = new Map();
    this.pinSeq = 0;
    this.buildDom();
    this.readHash();
    this.wb.opts.solo = this.solo;
    this.wb.opts.soloGroup = [...this.soloIds];
    const fresh = !localStorage.getItem('agentfindings.layout');
    this.wb.load();
    if (fresh && !this.solo) {
      // 初めて開くとき: 左の欄は前に開いていたもの、コードのフォルダが無ければ下（コード）は閉じておく
      const side = localStorage.getItem('agentfindings.side') || (this.config.source ? 'files' : 'graph');
      if (side === 'none') this.wb.state.closed.left = true;
      else this.wb.state.active.left = side === 'graph' ? 'graphset' : side;
      if (!this.config.source) this.wb.state.closed.bottom = true;
    }
    if (this.wb.views.has(this.tab)) this.wb.state.active[this.wb.regionOf(this.tab)] = this.tab;
    if (this.solo) {
      this.wb.el.classList.add('wb-solo');
      this.bindSolo();
    }
    // 出すタブを、最初に描く前に決める（全部を一度出してから隠すと、ちらつく）
    if (model) {
      this.tabCounts = { counts: tabCountsOf(model) };
      // URL の # で開くタブ（#tab=sources など）は、隠すタブでも出す
      if (TABS.some(([x]) => x === this.tab) && !this.tabWanted(this.tab)) this.tabOpened.add(this.tab);
      this.syncTabs();
    }
    this.loading = true;
    this.wb.refresh();
    this.loading = false;
    window.addEventListener('message', (ev) => this.onPaneMessage(ev));
    // コードの上で Ctrl + ホイール: コードの文字だけを大きく・小さく（VS Code と同じ）。ほかの所では窓全体の拡大のまま
    window.addEventListener('wheel', (ev) => {
      if (!ev.ctrlKey || !ev.target || !ev.target.closest || !ev.target.closest('.cr-root')) return;
      ev.preventDefault();
      if (ev.deltaY) this.setCodeFont((codeFontSize() || CODE_FONT.base) + (ev.deltaY < 0 ? 1 : -1));
    }, { passive: false, capture: true });
    // ほかの窓（別の窓に出したコード）で変えたら合わせる
    window.addEventListener('storage', (ev) => {
      if (ev.key === CODE_FONT.key) this.applyCodeFont();
    });
    if (model) this.load(model);
    else this.showDrop();
    this.renderInvTabs();
    if (this.config.live) this.connectLive();
    // いまの調査のコードのフォルダを聞く（調査ごとに違う）
    if (this.config.live && model) this.loadRoot();
    // # に別の調査が書いてあれば、そこへ
    if (this.pendingInv && this.pendingInv !== this.inv && this.invs.some((x) => x.id === this.pendingInv)) this.switchInv(this.pendingInv);
    // 開いたセッション・前に閉じたときの状態から続ける（# で場所を指していなければ）
    else if (!this.solo && this.config.restore) this.restoreSession(this.config.restore);
    if (this.config.live && !this.solo) {
      setInterval(() => this.autosaveSession(), 3000);
      window.addEventListener('pagehide', () => this.autosaveSession());
    }
    window.addEventListener('keydown', (ev) => this.onKey(ev));
    window.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      document.body.classList.add('dragging');
    });
    window.addEventListener('drop', (ev) => {
      ev.preventDefault();
      if (ev.dataTransfer && ev.dataTransfer.files.length) this.addFiles([...ev.dataTransfer.files]);
    });
  }

  // ---- 骨組み ----

  buildDom() {
    const theme = localStorage.getItem('agentfindings.theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    document.documentElement.dataset.theme = theme;
    // 調査の題は、見出しの行にはいつも出さない（窓の題と概要のタブに出る）。読み上げ用には残す
    this.titleEl = h('h1', { class: 'title sr-only' }, 'AgentFindings');
    this.searchInput = h('input', { type: 'search', placeholder: this.config.live ? 'ファイル・関数を探す（Ctrl+P）' : '図の関数・主張を探す（/）', title: this.config.live ? 'ファイル・シンボル・図の関数・主張をまとめて探す（Ctrl+P・/）。# でシンボルだけ、:120 で開いているファイルの行へ' : '図の関数・主張を探す（/）', 'aria-label': '探す', autocomplete: 'off', spellcheck: 'false' });
    this.searchResults = h('div', { class: 'search-results', hidden: true });
    this.liveDot = this.config.live ? h('span', { class: 'live-dot', title: 'フォルダを見張って、変わったら自動で読み直している' }) : null;
    this.exportMenu = h('div', { class: 'menu-list', hidden: true });
    // 上の帯は 1 行（VS Code と同じ形）: 左にメニュー（ファイル・表示・ヘルプ）、調査のタブ（または題）、右に移動の検索
    const menuBtn = (label, items) => h('button', { class: 'menubar-item', 'aria-haspopup': 'menu', onclick: (ev) => { const r = ev.currentTarget.getBoundingClientRect(); popMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left, clientY: r.bottom + 2 }, items()); } }, label);
    this.invTabsEl = h('nav', { class: 'inv-tabs', role: 'tablist', 'aria-label': '調査', hidden: true });
    this.top = h('header', { class: 'top' },
      h('nav', { class: 'menubar', 'aria-label': 'メニュー' },
        menuBtn('ファイル', () => this.fileMenuItems()),
        menuBtn('表示', () => this.viewMenuItems()),
        menuBtn('ヘルプ', () => [['使い方と言葉の意味', () => openHelp(), 'キー: ?']])),
      this.titleEl,
      this.invTabsEl,
      h('span', { class: 'spacer' }),
      this.liveDot,
      h('div', { class: 'search' }, this.searchInput, this.searchResults),
      // 左の欄・下のパネル・右の欄（詳細）の出し入れ（VS Code の右上と同じ）
      (this.layoutBtns = h('div', { class: 'layout-btns', role: 'group', 'aria-label': '置き場所の出し入れ' },
        ...[['left', 'panelLeft', '左の欄を出す・しまう（Ctrl+B。コードの欄の外で）'], ['center', 'panelCenter', '真ん中（図など）を出す・しまう。しまうと下のパネル（コード）が上まで広がる'], ['bottom', 'panelBottom', '下のパネルを出す・しまう（Ctrl+J）'], ['right', 'panelRight', '右の欄（詳細）を出す・しまう（Ctrl+Alt+B）']]
          .map(([r, icon, title]) => h('button', { class: 'wb-act', 'data-region': r, title, 'aria-label': title, 'aria-pressed': 'false', onclick: () => this.toggleRegion(r) }, uiIcon(icon))))));
    // 専用の窓（題名の帯を画面で描く）: 右端に窓のボタン。上の帯の何も無い所をつかむと窓が動く（CSS の app-region）
    if (window.__agentfindingsHost === 'window' && window.chrome && window.chrome.webview) {
      document.body.classList.add('host-window');
      const post = (m) => window.chrome.webview.postMessage(m);
      const maxBtn = h('button', { class: 'win-btn', title: '最大化', 'aria-label': '最大化', onclick: () => post('max') }, uiIcon('winMax'));
      this.top.append(h('div', { class: 'win-btns' },
        h('button', { class: 'win-btn', title: '最小化', 'aria-label': '最小化', onclick: () => post('min') }, uiIcon('winMin')),
        maxBtn,
        h('button', { class: 'win-btn win-close', title: '閉じる（見ていた状態は覚えて、次に同じフォルダを開くと続きから）', 'aria-label': '閉じる', onclick: () => {
          this.autosaveSession();
          post('close');
        } }, uiIcon('close'))));
      window.chrome.webview.addEventListener('message', (ev) => {
        const maxed = ev.data === 'maximized';
        if (ev.data !== 'maximized' && ev.data !== 'restored') return;
        maxBtn.replaceChildren(uiIcon(maxed ? 'winRestore' : 'winMax'));
        maxBtn.title = maxed ? '元のサイズに戻す' : '最大化';
        maxBtn.setAttribute('aria-label', maxBtn.title);
      });
    }
    this.bannerEl = h('div');
    this.trustEl = h('div', { class: 'trust', 'aria-label': 'この調査の確かさと調べ残し' });
    // 図・解説・コード・詳細・横の欄は、それぞれ「ビュー」。置き場所（左・真ん中・分割・下・右）は動かせる（workbench.js）
    this.passEl = h('aside', { class: 'passport hidden', 'aria-label': '詳細と根拠' });
    this.sideFiles = h('div', { class: 'side-pane', 'aria-label': 'ファイル' });
    this.sideGraph = h('div', { class: 'side-pane graph-side', 'aria-label': '図の設定' });
    this.sideSearch = h('div', { class: 'side-pane', 'aria-label': '検索' });
    this.sideCalls = h('div', { class: 'side-pane', 'aria-label': '呼び出し階層' });
    this.sideSymbols = h('div', { class: 'side-pane sym-pane', 'aria-label': 'シンボル' });
    this.symbolPane = new SymbolPane(this, this.sideSymbols);
    this.viewEls = {};
    for (const [id] of TABS) this.viewEls[id] = h('main', { class: 'view', tabindex: -1, 'data-view': id });
    const ACT = (paths) => sv('svg', { viewBox: '0 0 24 24', width: '24', height: '24', 'aria-hidden': 'true' }, ...paths.map((d) => sv('path', { d })));
    const icons = {
      files: ACT(['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 13h6', 'M9 17h4']),
      search: ACT(['M10.5 10.5m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0', 'M15 15l5.5 5.5']),
      symbols: ACT(['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9']),
      calls: ACT(['M5 4h5', 'M7.5 4v16', 'M7.5 10h5', 'M7.5 16h5', 'M15 10m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0', 'M15 16m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0']),
      graphset: ACT(['M6 6m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0', 'M18 6m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0', 'M12 18m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0', 'M8.5 6h7', 'M7.3 8.2l3.4 7.6', 'M16.7 8.2l-3.4 7.6']),
    };
    this.wb = new Workbench({
      solo: '', // readHash のあとで決める
      label: (id) => this.viewLabel(id),
      icon: (id) => (icons[id] ? icons[id].cloneNode(true) : null),
      inv: () => this.inv,
      onShow: (id) => this.viewShown(id),
      onHide: (id) => this.viewHidden(id),
      onActivate: (id) => this.viewActivated(id),
      onLayout: () => this.layoutChanged(),
      onPopout: (id, at) => this.popView(id, at),
      onPopoutGroup: (region) => this.popGroup(region),
      onDock: (id, region, split) => this.dockView(id, region, split),
      onFocusPopup: (id) => this.focusPopup(id),
      onCloseView: (id) => (this.pins.has(id) ? this.closePin(id) : this.hideTab(id)),
    });
    this.popups = new Map(); // id -> { win, timer, pos }
    for (const [id, name] of TABS) this.wb.add({ id, title: name, home: 'center', el: this.viewEls[id], closable: () => TAB_MODE[id] !== 'show' });
    // タブの出し方（使う側が選んだもの）と、いま開いている「開いたときだけ」のタブ
    try {
      this.tabModes = JSON.parse(localStorage.getItem(TAB_KEY) || '{}') || {};
    } catch {
      this.tabModes = {};
    }
    this.tabOpened = new Set();
    this.wb.add({ id: 'code', title: 'コード', home: 'bottom', el: this.codeView.el, tools: this.codeView.bar });
    this.wb.add({ id: 'details', title: '詳細', home: 'right', el: this.passEl, autoHide: () => this.passEl.classList.contains('hidden') });
    this.wb.add({ id: 'files', title: 'ファイル（関係するファイルと、フォルダ全体）', home: 'left', el: this.sideFiles, cls: 'sidebar' });
    this.wb.add({ id: 'search', title: '検索（すべてのファイルから探す。Ctrl+Shift+F）', home: 'left', el: this.sideSearch, cls: 'sidebar' });
    this.wb.add({ id: 'symbols', title: 'シンボル（関数・型・マクロを名前で探す）', home: 'left', el: this.sideSymbols, cls: 'sidebar' });
    this.wb.add({ id: 'calls', title: '呼び出し階層（呼ぶ側・呼ばれる側を 1 段ずつ。Shift+Alt+H）', home: 'left', el: this.sideCalls, cls: 'sidebar' });
    this.wb.add({ id: 'graphset', title: '図の設定（入力・見せ方・凡例）', home: 'left', el: this.sideGraph, cls: 'sidebar' });
    // 確かさと調べ残しの札は、VS Code のステータスバーと同じく下の端に置く（いつも見える。上を広く使う）
    this.trustEl.classList.add('statusbar');
    document.body.append(this.top, this.bannerEl, h('div', { class: 'main' }, this.wb.build()), this.trustEl);
    // 上の検索欄: ファイル・シンボル・図の関数・主張をまとめて探す（finder.js）
    this.finder = new Finder(this, this.searchInput, this.searchResults);
    document.addEventListener('click', (ev) => {
      if (!ev.target.closest('.search')) this.finder.close();
      if (!ev.target.closest('.menu')) this.exportMenu.hidden = true;
      if (!ev.target.closest('.inv-closed')) for (const m of document.querySelectorAll('.inv-closed-list')) m.hidden = true;
    });
    this.fileInput = h('input', { type: 'file', multiple: true, accept: '.json,.mmd,.mermaid,.txt', hidden: true, onchange: () => this.addFiles([...this.fileInput.files]) });
    document.body.appendChild(this.fileInput);
  }

  // ---- ビュー（workbench.js が置き場所を決め、見え方の変わり目を知らせる）

  // タブの文: 名前と数
  viewLabel(id) {
    const pin = this.pins.get(id);
    if (pin) return [pinIcon(), h('span', { class: 'pin-label', title: pin.tip }, pin.label)];
    const t = TABS.find(([x]) => x === id);
    if (!t) return this.wb.views.get(id).title.replace(/（.*$/, '');
    const c = this.tabCounts || {};
    return [t[1], c.counts && c.counts[id] !== undefined ? h('span', { class: 'count', title: (c.titles && c.titles[id]) || '' }, (c.label && c.label[id]) || String(c.counts[id])) : null];
  }

  isShown(id) {
    return this.wb.isShown(id);
  }

  get codeShown() {
    return this.wb.isShown('code');
  }

  // 見えていなければ出す
  reveal(id) {
    this.wb.reveal(id);
  }

  viewShown(id) {
    // 固定したコードは図のデータを使わないので、すぐ開く（固定した欄だけの別の窓は、データより先に出る）
    if (this.pins.has(id)) {
      this.pins.get(id).mounted();
      return;
    }
    // 読み込みのあとでまとめて描く（データが無いうちは何もしない）
    if (!this.model || (this.loading && TABS.some(([x]) => x === id))) return;
    if (TABS.some(([x]) => x === id)) this.renderViewEl(id);
    else if (id === 'code') this.codeView.mounted();
    else if (id === 'calls') {
      this.codeView.mountCalls(this.sideCalls);
      // まだ何も出していなければ、選んでいる関数で出す（空の欄から始めない）
      const n = !this.codeView.callsShown && this.sel && this.sel.type === 'node' && this.model ? this.model.nodes.find((x) => x.id === this.sel.id) : null;
      if (n && n.file && !n.ambiguous && this.config.source) this.codeView.showCalls({ name: n.name, file: n.file, line: n.line });
    } else if (id === 'files') this.codeView.mountExplorer(this.sideFiles);
    else if (id === 'symbols') this.symbolPane.refresh();
    else if (id === 'search') this.codeView.mountSearch(this.sideSearch);
    if (TABS.some(([x]) => x === id) || id === 'graphset') localStorage.setItem('agentfindings.side', this.wb.state.active.left || 'none');
  }

  viewHidden(id) {
    if (id === 'graph') {
      this.graphView = null;
      this.graphDirty = true;
    }
    if (id === 'explain') {
      this.explainView = null;
      // 解説がどこにも出ていないなら、コードの吹き出しも消す（ほかを大きくして一時的に隠れたときは残す）
      if (!this.popups.has('explain') && !this.wb.state.max && this.codeView.callouts && this.codeView.callouts.length) {
        this.calloutAt = '';
        this.codeView.setCallouts([]);
      }
    }
  }

  viewActivated(id) {
    // まとめて出した窓: 切り替えたタブを、この窓のいまのビューにする（題名・# もそれに合わせる）
    if (this.solo && this.soloIds.has(id) && this.solo !== id) {
      this.solo = id;
      this.updateDocTitle();
      this.toOpener({ type: 'active', view: id });
    }
    const ex = this.codeView.explorer;
    const r = id === 'code' ? this.codeView.reader : this.pins.has(id) ? this.pins.get(id).reader : null;
    if (ex && r && r.uri) ex.reveal(r.uri);
    if (TABS.some(([x]) => x === id) && this.wb.regionOf(id) === 'center') {
      this.tab = id;
      this.writeHash();
    }
  }

  // 置き場所を出す・しまう。しまっている間は、関数を選んでも勝手に開かない
  toggleRegion(r) {
    const st = this.wb.state;
    if (r === 'center') {
      if (!this.wb.regions.center.el.hidden && this.wb.regions.bottom.el.hidden) {
        toast('下のパネル（コード）が出ていないので、真ん中はしまえない');
        return;
      }
      st.closed.center = !this.wb.regions.center.el.hidden;
      if (st.max) st.max = null;
      this.wb.refresh();
      return;
    }
    if (!this.wb.regions[r].el.hidden) {
      this.wb.close(r);
      return;
    }
    st.closed[r] = false;
    if (st.max) st.max = null;
    this.wb.refresh();
    if (this.wb.regions[r].el.hidden) toast(r === 'right' ? '詳細に出すものが無い（図の関数や矢印を選ぶと出る）' : 'ここに置いたビューが無い');
  }

  layoutChanged() {
    if (this.layoutBtns) {
      for (const b of this.layoutBtns.children) {
        const hidden = this.wb.regions[b.dataset.region].el.hidden;
        b.setAttribute('aria-pressed', hidden ? 'false' : 'true');
        // 詳細をしまっている間に何かを選んだら、ボタンに点（開けば見られる。勝手には開かない）
        b.classList.toggle('has-dot', b.dataset.region === 'right' && hidden && !this.passEl.classList.contains('hidden'));
      }
    }
    if (this.codeView.reader) requestAnimationFrame(() => this.codeView.reader && this.codeView.reader.layoutChanged());
    for (const pin of this.pins.values()) if (pin.reader && this.isShown(pin.id)) requestAnimationFrame(() => pin.reader && pin.reader.layoutChanged());
  }

  // ---- コードの文字の大きさ ----

  // px（0 で既定）。範囲の外は端に寄せる
  setCodeFont(px) {
    const n = px ? Math.max(CODE_FONT.min, Math.min(CODE_FONT.max, Math.round(px))) : 0;
    try {
      if (n && n !== CODE_FONT.base) localStorage.setItem(CODE_FONT.key, String(n));
      else localStorage.removeItem(CODE_FONT.key);
    } catch {
      /* 覚えられなくても変える */
    }
    this.applyCodeFont();
    toast(`コードの文字 ${n || CODE_FONT.base}px（Ctrl + ホイール。表示のメニューで元に戻す）`);
  }

  applyCodeFont() {
    const n = codeFontSize();
    if (this.codeView.reader) this.codeView.reader.setFontSize(n);
    for (const pin of this.pins.values()) if (pin.reader) pin.reader.setFontSize(n);
    if (this.finder.preview) this.finder.preview.setFontSize(n);
  }

  // ---- 固定したコード（pinned.js） ----
  // ピークの「横に固定」「別窓に固定」、コードの右クリックから。別の窓の中で固定したものは、元の窓に作る。

  // ピークの上に足すボタン（コードの欄と、固定した欄のピークの両方）
  pinPeekActions() {
    if (!this.config.live) return [];
    return [
      { label: '横に固定', title: 'この場所を、ほかで移っても変わらない欄に残す（コードの欄の横）', key: 'Ctrl+Enter', run: (at) => this.pinCode(at, 'side') },
      { label: '別窓に固定', title: 'この場所を、ほかで移っても変わらない別の窓に出す', key: 'Ctrl+Shift+Enter', run: (at) => this.pinCode(at, 'window') },
    ];
  }

  // コードの右クリック: いまの場所を固定する
  pinMenuItems(ev, reader) {
    if (!this.config.live || !reader || !reader.uri) return;
    const fn = [...(reader.scopesAt(ev.pos.line) || [])].reverse().find((s) => s.kind === 'function');
    const at = { uri: reader.uri, line: ev.pos.line, ch: 0, name: fn ? fn.name : '' };
    // 押した場所をほかで開く操作のまとまり（言葉について調べる操作のすぐ下）
    ev.items.push({ label: 'この場所を横に固定', group: 'open', run: () => this.pinCode(at, 'side') }, { label: 'この場所を別窓に固定', group: 'open', run: () => this.pinCode(at, 'window') });
  }

  // 固定の欄を置く所: もう固定した欄があればその隣のタブ。無ければ、コードの欄と同時に見える所
  pinRegion() {
    for (const pin of this.pins.values()) {
      const r = this.wb.regionOf(pin.id);
      if (r && r !== 'hidden' && !this.wb.popped.has(pin.id)) return r;
    }
    const code = this.wb.popped.has('code') ? '' : this.wb.regionOf('code');
    return code === 'center2' ? 'center' : 'center2';
  }

  addPin(id, place) {
    const pin = new PinnedCode(this, id, place);
    this.pins.set(id, pin);
    this.wb.add({ id, title: pin.label, home: 'center2', el: pin.el, tools: pin.tools, closable: true, cls: 'pin-view' });
    return pin;
  }

  // how: 'side'（この窓の中）か 'window'（別の窓）
  pinCode(place, how) {
    if (!place || !place.uri) return;
    if (this.solo) {
      this.toOpener({ type: 'pin', place, how });
      return;
    }
    const id = `pin-${++this.pinSeq}`;
    this.addPin(id, place);
    const region = this.pinRegion();
    if (how === 'window') {
      this.wb.state.place[id] = region;
      if (!this.popView(id)) this.wb.place(id, region);
      return;
    }
    this.wb.place(id, region);
  }

  closePin(id) {
    const pin = this.pins.get(id);
    if (!pin) return;
    const e = this.popups.get(id);
    if (e) {
      clearInterval(e.timer);
      if (e.win && !e.win.closed) e.win.close();
      this.popups.delete(id);
    }
    this.pins.delete(id);
    this.wb.remove(id);
    pin.dispose();
  }

  // コードのフォルダが変わったら、固定した欄は閉じる（別のフォルダのファイルを指している）
  closeAllPins() {
    for (const id of [...this.pins.keys()]) this.closePin(id);
  }

  // 固定した欄の中で移った: タブの文を変え、別の窓なら元の窓に知らせる
  pinChanged(pin) {
    const v = this.wb.views.get(pin.id);
    if (v) v.title = pin.label;
    this.wb.renderStrips();
    if (this.solo === pin.id) {
      this.writeHash();
      this.toOpener({ type: 'pinAt', place: { ...pin.place } });
    }
  }

  // ふだんのコードの欄で、その場所を開く（別の窓からは元の窓に頼む）
  openCodeAt(file, line) {
    if (this.solo) {
      this.toOpener({ type: 'codeAt', file, line });
      return;
    }
    const cp = this.popups.get('code');
    if (cp && cp.win && !cp.win.closed) {
      cp.win.postMessage({ agentfindings: 'pane', type: 'codeAt', file, line }, location.protocol === 'file:' ? '*' : location.origin);
      cp.win.focus();
      return;
    }
    this.reveal('code');
    this.codeView.open(file, line);
  }

  // 左の欄: files・search・calls・graph（図の設定）・none（閉じる）
  setSide(mode) {
    const id = mode === 'graph' ? 'graphset' : mode;
    if (mode === 'none') this.wb.close('left');
    else this.wb.reveal(id);
  }

  get sideMode() {
    const st = this.wb.state;
    if (!st || st.closed.left) return 'none';
    const a = st.active.left;
    return a === 'graphset' ? 'graph' : a || 'none';
  }

  applySide() {
    this.wb.refresh();
  }

  load(model, keep) {
    const prevSel = keep ? this.sel : null;
    this.model = model;
    if (keep && this.codeShown) this.codeView.reset();
    this.graphDirty = true;
    this.review = this.loadReview();
    this.titleEl.textContent = model.title;
    this.updateDocTitle();
    this.titleEl.title = model.title;
    this.renderTabs();
    this.renderBanner();
    this.renderTrust();
    if (prevSel) this.sel = prevSel;
    if (this.pendingHash) {
      const p = this.pendingHash;
      this.pendingHash = null;
      if (p.tab) this.tab = p.tab;
      if (p.node && model.nodes.some((n) => n.id === p.node)) this.sel = { type: 'node', id: p.node };
    }
    this.loading = true;
    this.wb.refresh();
    this.loading = false;
    this.renderView();
    // 横の欄とコードの欄は、データが来てから中身を付ける
    for (const id of ['files', 'search', 'calls', 'code']) if (this.isShown(id)) this.viewShown(id);
    this.renderPassport();
  }

  // タブの数（置き場所の帯に出す）
  renderTabs() {
    const m = this.model;
    const counts = tabCountsOf(m);
    // 図は描いている数も出す（要点だけ表示で隠しているとき）
    const shown = m.nodes.length ? this.visible().nodes.length : 0;
    const label = { graph: shown < m.nodes.length ? `${shown}/${m.nodes.length}` : String(m.nodes.length) };
    const info = m.lint.filter((l) => l.level === 'info').length;
    const notices = m.docs.reduce((n, d) => n + ((d.notices || []).length), 0);
    const titles = {
      graph: shown < m.nodes.length ? `関数 ${m.nodes.length} 個のうち ${shown} 個を描いている（要点だけ表示）` : `関数 ${m.nodes.length} 個`,
      explain: `解説 ${(m.explains || []).length} 個・場面 ${counts.explain}`,
      checks: `要注意・注意 ${counts.checks}、参考 ${info}、ツールの出力に付いていた注意 ${notices}`,
    };
    this.tabCounts = { counts, label, titles };
    if (this.syncTabs()) this.wb.refresh();
    else this.wb.renderStrips();
  }

  // ---- タブの出し方 ----

  tabMode(id) {
    const m = this.tabModes[id];
    return TAB_MODE[id] === 'show' ? 'show' : m === 'show' || m === 'hide' || m === 'auto' ? m : TAB_MODE[id] || 'show';
  }

  tabCount(id) {
    const c = this.tabCounts && this.tabCounts.counts;
    return c && c[id] !== undefined ? c[id] : 1;
  }

  // いま出すか
  tabWanted(id) {
    if (this.tabOpened.has(id)) return true;
    const mode = this.tabMode(id);
    return mode === 'show' || (mode === 'auto' && this.tabCount(id) > 0);
  }

  // 出すタブを決め直す。変わったら true
  syncTabs() {
    if (this.solo || !this.wb.state) return false;
    let changed = false;
    for (const [id] of TABS) if (this.wb.setHidden(id, !this.tabWanted(id))) changed = true;
    return changed;
  }

  setTabMode(id, mode) {
    if (TAB_MODE[id] === 'show') return;
    if (mode === TAB_MODE[id]) delete this.tabModes[id];
    else this.tabModes[id] = mode;
    try {
      localStorage.setItem(TAB_KEY, JSON.stringify(this.tabModes));
    } catch {
      /* 覚えられなくても変える */
    }
    if (mode === 'hide') this.tabOpened.delete(id);
    if (this.syncTabs()) this.wb.refresh();
  }

  // タブの × ・右クリックの「閉じる」: 隠す（「表示」のメニューで戻せる）
  hideTab(id) {
    if (TAB_MODE[id] === 'show') return;
    this.tabOpened.delete(id);
    if (this.tabMode(id) === 'hide') {
      if (this.syncTabs()) this.wb.refresh();
    } else this.setTabMode(id, 'hide');
    if (this.tab === id) this.tab = 'graph';
    toast(`「${(TABS.find(([x]) => x === id) || [])[1]}」を隠した（表示のメニューで出す）`);
  }

  // 「表示」のメニューのタブの行
  // 「表示 > 真ん中のタブ」のサブメニュー。✓ は出ているタブ。説明（いつ出るか）は乗せたときに
  tabMenuItems() {
    return TABS.filter(([id]) => TAB_MODE[id] !== 'show').map(([id, name]) => {
      const on = !this.wb.hidden.has(id);
      const n = this.tabCount(id);
      const title = TAB_MODE[id] === 'auto' ? (on ? 'タブの × で隠す' : n ? '隠している（押すと出す）' : '中身が入ると出る（押すと、空でも出す）') : '開いたときだけ出す（押すと出す。× で隠す）';
      return { label: name, detail: n ? String(n) : '', checked: on, title, run: () => (on ? this.hideTab(id) : (this.setTabMode(id, TAB_MODE[id] === 'hide' ? 'hide' : 'auto'), this.setTab(id))) };
    });
  }

  // 索引の新しさの知らせ。1 行に短く書き、くわしくは乗せたときと「入力」タブに。
  // たたんでも、下の端の札（索引 古い）と図の「古い索引」の印は残る。索引の状態が変わればまた出す
  // 索引の新しさなどの知らせは、上の帯に出し続けず、下の端の「知らせ」にまとめる（VS Code の「問題」と同じ）。
  // 索引が古いときは、アイコンを赤くして消せないようにし、開いたときに一度だけ目立たせる。図の「古い索引」の印も残す。
  // 上の帯は、入力を読み直せなかったとき（いま見えているのが前の内容）だけに使う
  renderBanner() {
    clearEl(this.bannerEl);
    this.renderNotices();
  }

  // ---- 知らせ ----

  // [{ level: 'error' | 'warn' | 'info', where, text, detail?, action?: [文, 動き] }]。重いものから
  notices() {
    const m = this.model;
    if (!m) return [];
    const out = [];
    const f = m.freshness;
    const go = ['くわしく', () => this.setTab('sources')];
    if (f.state === 'stale') {
      const which = f.detail.filter((d) => d.state === 'stale').map((d) => d.index);
      out.push({ level: 'error', where: '索引', text: `索引が古い${which.length ? `（${which.join('・')}）` : ''}`, detail: '索引を作ったあとに変えたコードは、ツールの出力に入っていない。場所がずれていることもある。図のすべての場所に「古い索引」を付けている。索引を作り直してツールをもう一度実行すると直る。', action: go });
    } else if (f.state === 'unknown') {
      out.push({ level: 'info', where: '索引', text: '索引の新しさは分からない', detail: 'status の出力が入力に無い。古い索引なら、あとから足したコードが抜けている。status --json の出力を入れると分かる。', action: go });
    }
    // 索引が無いこと（gtags は注意、ctags は参考）は、下のチェック結果が索引ごとに出す
    const ri = this.rootInfo;
    if (this.config.live && ri && !ri.ok) out.push({ level: 'warn', where: 'コードのフォルダ', text: 'この調査で読むコードのフォルダが無い', detail: 'ファイル一覧・コードの欄・定義へ移るが使えない。', action: ['選ぶ', () => this.pickRoot()] });
    out.push(...this.codeView.fileNotices());
    // チェック結果（入力と調査の記録を機械的に確かめた結果）と、ツールの出力に付いていた注意
    const lv = (x) => (x === 'error' ? 'error' : x === 'warn' ? 'warn' : 'info');
    for (const l of m.lint) {
      // 索引が古いことは上で説明付きで出している
      if (l.code === 'stale-index') continue;
      const claim = l.ref && l.ref.claim;
      const index = l.code === 'index-missing';
      out.push({ level: lv(l.level), where: index ? '索引' : 'チェック', text: l.text, action: claim ? ['主張へ', () => this.select({ type: 'claim', id: claim })] : index ? go : ['一覧', () => this.setTab('checks')] });
    }
    for (const d of m.docs) for (const n of d.notices || []) out.push({ level: lv(n.level), where: d.name, text: String(n.text || ''), detail: 'ツールの出力に付いていた注意', action: ['入力', () => this.setTab('sources', { doc: d.id })] });
    const rank = { error: 0, warn: 1, info: 2 };
    return out.sort((a, b) => rank[a.level] - rank[b.level]);
  }

  // 下の端の「知らせ」のアイコン（いちばん重いものの色と、件数）
  renderNotices() {
    const b = this.noticeChip;
    if (!b) return;
    const list = this.notices();
    const worst = list.length ? list[0].level : '';
    // 数は要注意と注意（無ければ参考）。VS Code の「問題」と同じ
    const serious = list.filter((n) => n.level !== 'info').length;
    clearEl(b);
    b.className = `chip chip-notice${worst ? ` n-${worst}` : ' zero'}`;
    b.append(uiIcon(worst === 'error' || worst === 'warn' ? 'warn' : worst === 'info' ? 'info' : 'check', 13), h('b', null, String(serious || list.length)));
    const head = list.slice(0, 8).map((n) => `・${n.where}: ${n.text}`).join('\n') + (list.length > 8 ? `\n…ほか ${list.length - 8} 件` : '');
    b.title = list.length ? `知らせ: ${this.noticeSummary(list)}\n${head}\n押すと一覧` : '知らせは無い';
    b.setAttribute('aria-label', `知らせ ${this.noticeSummary(list) || '無し'}`);
    // 索引が古いと分かったときは、この調査で一度だけ目立たせる
    if (worst === 'error') {
      const key = `agentfindings.noticeSeen:${this.inv || (this.model && this.model.title) || ''}:${list[0].text}`;
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        b.classList.add('attn');
      }
    }
    if (this.noticePanel) this.fillNotices();
  }

  // 「要注意 1・注意 2・参考 3」
  noticeSummary(list) {
    const n = (lv) => list.filter((x) => x.level === lv).length;
    return [['要注意', n('error')], ['注意', n('warn')], ['参考', n('info')]].filter(([, k]) => k).map(([t, k]) => `${t} ${k}`).join('・');
  }

  toggleNotices() {
    if (this.noticePanel) {
      this.closeNotices();
      return;
    }
    const p = h('div', { class: 'notice-panel', role: 'dialog', 'aria-label': '知らせ' });
    this.noticePanel = p;
    document.body.appendChild(p);
    this.fillNotices();
    if (this.noticeChip) this.noticeChip.setAttribute('aria-expanded', 'true');
    this.noticeOff = (e) => {
      if (e.type === 'keydown' && e.key !== 'Escape') return;
      if (e.type === 'mousedown' && (p.contains(e.target) || (e.target.closest && e.target.closest('.chip-notice, .code-notice')))) return;
      this.closeNotices();
    };
    window.addEventListener('mousedown', this.noticeOff, true);
    window.addEventListener('keydown', this.noticeOff, true);
    // 一覧そのものにフォーカス（Esc で閉じる。Tab で中のボタンへ）
    p.tabIndex = -1;
    p.focus();
  }

  closeNotices() {
    if (!this.noticePanel) return;
    this.noticePanel.remove();
    this.noticePanel = null;
    window.removeEventListener('mousedown', this.noticeOff, true);
    window.removeEventListener('keydown', this.noticeOff, true);
    if (this.noticeChip) this.noticeChip.setAttribute('aria-expanded', 'false');
  }

  fillNotices() {
    const p = this.noticePanel;
    clearEl(p);
    const list = this.notices();
    p.appendChild(h('div', { class: 'notice-head' }, h('span', null, `知らせ${list.length ? `（${this.noticeSummary(list)}）` : ''}`), h('span', { class: 'spacer' }),
      h('button', { class: 'wb-act', title: '閉じる（Esc）', 'aria-label': '閉じる', onclick: () => this.closeNotices() }, uiIcon('close'))));
    if (!list.length) p.appendChild(h('div', { class: 'notice-empty' }, '知らせは無い。'));
    for (const n of list) {
      p.appendChild(h('div', { class: `notice n-${n.level}` },
        uiIcon(n.level === 'info' ? 'info' : 'warn', 14),
        h('div', { class: 'notice-body' },
          h('div', { class: 'notice-text' }, h('span', { class: 'notice-where' }, n.where), n.text),
          n.detail ? h('div', { class: 'notice-detail' }, n.detail) : null),
        n.action ? h('button', { class: 'btn small', onclick: () => { this.closeNotices(); n.action[1](); } }, n.action[0]) : null));
    }
    // くわしい一覧（タブで開く）
    p.appendChild(h('div', { class: 'notice-foot' },
      h('button', { class: 'btn small', onclick: () => { this.closeNotices(); this.setTab('checks'); } }, 'チェック結果を開く'),
      h('button', { class: 'btn small', onclick: () => { this.closeNotices(); this.setTab('sources'); } }, '入力を開く')));
  }

  renderTrust() {
    if (this.filterSel) this.filterSel.value = this.edgeFilter || '';
    const t = this.model.trust;
    const m = this.model;
    clearEl(this.trustEl);
    // 押すと何が起きるかを title の最後に書く。絞り込みの札は押している間 aria-pressed、もう一度押すと戻る
    const chip = (cls, kids, onclick, title, pressed) => h(onclick ? 'button' : 'span', { class: `chip ${cls}${onclick ? '' : ' static'}`, onclick, title, 'aria-pressed': pressed === undefined ? null : pressed ? 'true' : 'false' }, kids);
    // 数が 0 の絞り込みは押せない札にする（数は出したまま）
    const filter = (f, n) => (n ? () => this.filterEdges(this.edgeFilter === f ? null : f) : null);
    const cutSel = this.sel && this.sel.type === 'cuts' ? (this.model.cuts.find((c) => c.id === this.sel.ids[0]) || {}).type : null;
    this.trustCutsOn = !!cutSel;
    const showCuts = (type) => () => (cutSel === type ? this.select(null) : this.select({ type: 'cuts', ids: m.cuts.filter((c) => c.type === type).map((c) => c.id) }));
    const on = (f) => this.edgeFilter === f;
    const group = (label, title) => h('span', { class: 'trust-label', title }, label);
    const f = m.freshness.state;
    const idxMissing = (m.freshness.detail || []).filter((d) => d.state === 'missing').map((d) => d.index);
    const go = h('span', { class: 'chip-go', 'aria-hidden': 'true' }, '›');
    const goEl = () => go.cloneNode(true);
    // いまのコードのフォルダ（押すと選び直す）。無ければそう出す
    const ri = this.rootInfo;
    const rootChip = this.config.live && ri ? chip(ri.ok ? 'chip-root' : 'c-warn chip-root', ['コード ', h('b', null, ri.ok ? ri.name : '無い')], () => this.pickRoot(), ri.ok ? `コードのフォルダ: ${ri.path}${ri.index ? `（索引 ${ri.index}）` : '（索引なし）'}。押すと選び直す` : 'この調査で読むコードのフォルダが無い。押すと選ぶ') : null;
    // コードのキー操作（Vim か標準か）。押すと切り替える
    const vim = this.codeView.keymapName === 'vim';
    const keyChip = this.config.live && ri && ri.ok ? chip('chip-keys', ['キー ', h('b', null, vim ? 'Vim' : '標準')], () => toast(this.codeView.toggleKeymap() === 'vim' ? 'コードのキー: Vim（hjkl・gg G・/ n N・gd gr・s で一気に飛ぶ など）' : 'コードのキー: 標準'), vim ? 'コードを Vim のキーで動かしている（hjkl・w b・gg G・Ctrl+D/U・/ n N・* #・%・K・gd gr・Ctrl+O/I・zc zo・s で一気に飛ぶ）。押すと標準のキーにする' : 'コードを標準のキーで動かしている。押すと Vim のキーにする') : null;
    // 知らせ（索引の新しさ・開いているファイルの注意など）。いちばん左に置く
    if (!this.noticeChip) this.noticeChip = h('button', { class: 'chip chip-notice', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => this.toggleNotices() });
    const hasGraph = m.edges.length > 0 || m.nodes.length > 0 || t.cuts > 0 || t.frontier > 0;
    const chips = [
      this.noticeChip,
      rootChip,
      keyChip,
      chip(f === 'stale' ? 'c-error' : f === 'fresh' && !idxMissing.length ? 'c-ok' : 'c-warn', ['索引 ', h('b', null, f === 'stale' ? '古い' : f === 'fresh' ? (idxMissing.length ? `新しい・${idxMissing.join('・')} 無し` : '新しい') : '不明'), go], () => this.setTab('sources'), `${freshnessLine(m)}${idxMissing.length ? `。${idxMissing.join('・')} の索引が無いので、それで引くこと（構造体のメンバー・関数ポインタの行き先など）は答えに無い` : ''}。押すと「入力」タブ`),
      // 矢印の確かさと調べ残しは、図に矢印か調べ残しがあるときだけ（空の調査で 0 の札を並べない）
      ...(hasGraph ? [
      group('矢印の確かさ', '図の矢印（呼び出し）を、ツールが付けた確かさで数えたもの。押すとその矢印だけを強調する'),
      chip('c-high', [h('span', { class: 'sw' }), 'high ', h('b', null, String(t.high))], filter('high', t.high), 'high（実線）: 呼び先の定義が決まっている。実行されるとは限らない。押すと強調', on('high')),
      chip('c-medium', [h('span', { class: 'sw' }), 'medium ', h('b', null, String(t.medium))], filter('medium', t.medium), 'medium（破線）: 候補のうち一番ありそうなもの。押すと強調', on('medium')),
      chip('c-low', [h('span', { class: 'sw' }), 'low ', h('b', null, String(t.low))], filter('low', t.low), 'low（点線）: 名前だけでつないだなど、弱い。自分で確かめたい。押すと強調', on('low')),
      chip('c-unrated', [h('span', { class: 'sw' }), '未評価 ', h('b', null, String(t.unrated))], filter('unrated', t.unrated), '未評価: 入力に確かさが書かれていない。確かとも推測とも言えない。押すと強調', on('unrated')),
      t.pointer ? chip('c-pointer', ['◇ ポインタ経由 ', h('b', null, String(t.pointer))], filter('pointer', t.pointer), '関数ポインタ・関数の表・引数で渡した関数を通る呼び出し。押すと強調', on('pointer')) : null,
      t.condOff ? chip('c-error', ['#if 無効? ', h('b', null, String(t.condOff))], filter('off', t.condOff), '#if の条件から、たぶんコンパイルされない行の呼び出し。押すと強調', on('off')) : null,
      group('調べ残し', 'ツールの出力が全部ではない所。出力の外に、まだ呼び出しがあるかもしれない'),
      chip('c-cut', ['✂ 打ち切り ', h('b', null, String(t.cuts))], t.cuts ? showCuts('cut') : null, 'ツールが件数・時間・深さの上限で、一覧を途中で止めた所。この先は全部ではない。押すと右に一覧（もう一度押すと閉じる）', cutSel === 'cut'),
      chip('c-frontier', ['未調査 ', h('b', null, String(t.frontier))], t.frontier ? showCuts('frontier') : null, 'その先（呼ぶ側・呼ばれる側）を、まだツールで調べていない所。押すと右に一覧（もう一度押すと閉じる）', cutSel === 'frontier'),
      t.ambiguous ? chip('c-error', ['定義不明 ', h('b', null, String(t.ambiguous))], () => this.select({ type: 'nodes', ids: m.nodes.filter((n) => n.ambiguous).map((n) => n.id), title: '定義が不明な関数' }), '同じ名前の定義（static など）が複数あり、入力からはどれのことか決まらない関数。押すと一覧') : null,
      ] : []),
      this.hiddenDocs.size ? chip('c-warn', ['入力 ', h('b', null, String(this.hiddenDocs.size)), ' 個を非表示'], () => { this.setSide('graph'); this.reveal('graph'); }, '図の設定で外した入力がある。その矢印・印は図に出ていない。押すと図の設定') : null,
    ];
    this.trustEl.append(...chips.filter(Boolean));
    this.renderNotices();
    this.markZeroChips();
    // 主張は、調査の記録に主張か問いがあるときだけ
    if (m.investigation && (m.investigation.claims.length || m.investigation.questions.length)) {
      const c = t.claims;
      const right = [
        h('span', { class: 'spacer' }),
        group('主張', 'エージェントが調査の記録に書いた主張を、状態で数えたもの。押すと「概要」タブ'),
        chip('c-ok chip-claim', ['確かめた ', h('b', null, String((c.verified || 0) - t.unverifiedClaims)), goEl()], () => this.setTab('summary'), '根拠の位置と確かめ方が書かれている主張'),
        t.unverifiedClaims ? chip('c-warn chip-claim', ['根拠不足 ', h('b', null, String(t.unverifiedClaims)), goEl()], () => this.setTab('checks'), '「確かめた」とあるが、根拠の位置か確かめ方が書かれていない主張。押すと「チェック結果」タブ') : null,
        chip('c-hypo chip-claim', ['仮説 ', h('b', null, String(c.hypothesis || 0)), goEl()], () => this.setTab('summary'), 'まだ確かめていない主張'),
        chip('chip-claim', ['未解決の問い ', h('b', null, String(m.investigation.questions.filter((q) => q.status === 'open').length)), goEl()], () => this.setTab('summary'), 'エージェントが「まだ分からない」と書いた問い'),
      ];
      this.trustEl.append(...right.filter(Boolean));
      this.markZeroChips();
    }
  }

  // 数が 0 の札は灰色にする（色は、目を向けたいものにだけ使う）
  markZeroChips() {
    for (const b of this.trustEl.querySelectorAll('.chip > b')) if (b.textContent.trim() === '0') b.parentElement.classList.add('zero');
  }

  // ビューを出す（どの置き場所にあっても）。opts は経路・入力のビューに渡す
  setTab(id, opts) {
    // 別の窓は、出したビュー（まとめて出したならその組）から動かない
    if (this.solo && !this.soloIds.has(id)) return;
    // 図にしか関係しない選択（矢印・一覧）は、図と概要以外へ移るときに閉じる
    if (id !== 'graph' && id !== 'summary' && this.sel && ['edge', 'cuts', 'nodes'].includes(this.sel.type)) {
      this.sel = null;
      this.passBack = null;
      this.renderPassport();
    }
    // 隠しているタブは、開くときに出す（中身が無くても。× でまた隠す）
    if (!this.solo && TABS.some(([x]) => x === id) && !this.tabWanted(id)) {
      this.tabOpened.add(id);
      if (this.syncTabs()) this.wb.refresh();
    }
    const again = this.isShown(id);
    this.tabOpts = opts || {};
    if (TABS.some(([x]) => x === id) && this.wb.regionOf(id) === 'center') this.tab = id;
    this.wb.reveal(id);
    // もう出ていたビューは、opts に合わせて描き直す
    if (again && opts) this.renderViewEl(id);
    this.writeHash();
  }

  // 出ているビューをすべて描き直す
  renderView() {
    for (const [id] of TABS) if (this.isShown(id)) this.renderViewEl(id);
    if (!this.isShown('graph')) {
      clearEl(this.sideGraph);
      this.sideGraph.appendChild(h('div', { class: 'muted small' }, '図の設定は「図」で使う。'));
      this.sideGraph.appendChild(h('button', { class: 'btn small', style: { marginTop: '8px' }, onclick: () => this.setTab('graph') }, '図を開く'));
    }
  }

  renderViewEl(id) {
    const el = this.viewEls[id];
    if (!el || !this.model) return;
    el.className = 'view';
    switch (id) {
      case 'summary': renderSummary(el, this); break;
      case 'graph': this.renderGraphTab(el); break;
      case 'routes': renderRoutes(el, this, this.tabOpts); break;
      case 'structure': renderStructure(el, this); break;
      case 'coverage': renderCoverage(el, this); break;
      case 'sources': renderSources(el, this, this.tabOpts); break;
      case 'checks': renderChecks(el, this); break;
      case 'explain': this.renderExplainTab(el); break;
    }
  }

  // ---- 解説 ----

  renderExplainTab(el) {
    clearEl(el);
    el.className = 'view graph-view explain-view';
    const wrap = h('div', { class: 'canvas-wrap ex-wrap' });
    el.appendChild(wrap);
    this.explainView = new ExplainView(this, wrap);
    this.explainView.render(this.wb.regionOf('explain') === 'center' ? this.sideGraph : h('div'));
  }

  // キーで送る解説: 解説が真ん中の見えているタブか、解説の中にいるとき（コードの欄の中は除く）
  explainKeyView(ev) {
    if (ev.target && ev.target.closest && ev.target.closest('.cr-root')) return null;
    if (!this.explainView || !this.isShown('explain')) return null;
    if (this.solo || this.tab === 'explain' || this.viewEls.explain.contains(document.activeElement)) return this.explainView;
    return null;
  }

  // ---- 別の窓 ----
  // 別の窓は、同じページをそのビューだけで開いたもの（#pane=ビュー）。見張りでの読み直しは各窓が自分でする。
  // 別の窓で押した箱・線は、元の窓へ知らせて元の窓で開く。コードを別の窓に出しているなら、元の窓からそこへ知らせる。

  paneHash(id, pos, group) {
    const p = new URLSearchParams();
    if (this.inv && this.invs.length > 1) p.set('inv', this.inv);
    p.set('tab', id);
    p.set('pane', id);
    // まとめて出した窓: 同じ窓に置くビューの並び
    if (group && group.length > 1) p.set('group', group.join(','));
    if (id === 'explain' && pos) p.set('ex', `${pos.i}.${pos.s}.${pos.step}`);
    const pin = this.pins.get(id);
    if (pin) {
      p.set('pin', `${pin.place.uri}:${pin.place.line}`);
      if (pin.place.name) p.set('pn', pin.place.name);
    }
    return p.toString();
  }

  // at: 開く場所（画面の座標）。無ければ画面の右半分
  popView(id, at) {
    const cur = this.popups.get(id);
    if (cur && cur.win && !cur.win.closed) {
      this.focusPopup(id);
      return true;
    }
    const pos = id === 'explain' ? (this.explainView ? this.explainView.pos() : this.explainPos) : null;
    const url = `${location.href.split('#')[0]}#${this.paneHash(id, pos)}`;
    const w = Math.max(760, Math.round(screen.availWidth * 0.5));
    const hh = Math.max(560, Math.round(screen.availHeight * 0.85));
    const place = at ? `,left=${Math.max(0, Math.round(at.x - 120))},top=${Math.max(0, Math.round(at.y - 20))}` : '';
    const win = window.open(url, `agentfindings-${id}`, `popup,width=${w},height=${hh}${place}`);
    if (!win) {
      toast('別の窓を開けなかった（窓を開くのを止められた）');
      return false;
    }
    const entry = { win, pos };
    entry.timer = setInterval(() => {
      if (win.closed) this.unpop(id);
    }, 500);
    this.popups.set(id, entry);
    // 真ん中で見ていたビューを出したなら、真ん中は図にする（別の窓で押した箱を、図とコードで見られるように）
    const st = this.wb.state;
    const r = st.place[id];
    if (st.active[r] === id && id !== 'graph' && st.place.graph === r && !this.wb.popped.has('graph')) st.active[r] = 'graph';
    this.wb.popped.add(id);
    this.wb.refresh();
    return true;
  }

  // 別の窓が閉じた（か閉じる）: 元の置き場所に戻す
  unpop(id, region, split) {
    const e = this.popups.get(id);
    if (e && e.group) {
      this.unpopGroup(e, id, region, split);
      return;
    }
    if (e) {
      clearInterval(e.timer);
      if (e.win && !e.win.closed) e.win.close();
      if (id === 'explain' && e.pos) this.explainPos = e.pos;
    }
    this.popups.delete(id);
    this.wb.popped.delete(id);
    // 固定したコードの窓を閉じた（戻したのではない）: その固定は消える
    if (!region && this.pins.has(id)) {
      this.closePin(id);
      return;
    }
    // 戻ってきたビューを、その置き場所で見えるようにする
    if (region) this.wb.place(id, region, split);
    else this.wb.activate(id);
  }

  // 置き場所のタブをまとめて 1 つの別の窓に出す（その窓の中でタブを切り替えて見る）。固定したコードは入れない
  popGroup(region) {
    const ids = this.wb.viewsIn(region).filter((id) => !this.pins.has(id));
    if (ids.length < 2) return ids.length ? this.popView(ids[0]) : false;
    const active = ids.includes(this.wb.state.active[region]) ? this.wb.state.active[region] : ids[0];
    const pos = ids.includes('explain') ? (this.explainView ? this.explainView.pos() : this.explainPos) : null;
    const url = `${location.href.split('#')[0]}#${this.paneHash(active, pos, ids)}`;
    const w = Math.max(900, Math.round(screen.availWidth * 0.6));
    const hh = Math.max(600, Math.round(screen.availHeight * 0.85));
    const win = window.open(url, `agentfindings-group-${region}-${Date.now()}`, `popup,width=${w},height=${hh}`);
    if (!win) {
      toast('別の窓を開けなかった（窓を開くのを止められた）');
      return false;
    }
    // 組の全部で 1 つの記録を共有する（どのタブから戻しても、組ごと戻る）
    const entry = { win, pos, group: ids, region, active };
    entry.timer = setInterval(() => {
      if (win.closed) this.unpop(ids[0]);
    }, 500);
    for (const id of ids) {
      this.popups.set(id, entry);
      this.wb.popped.add(id);
    }
    // 真ん中を丸ごと出したなら、空いた真ん中はしまい、下のコードを縦いっぱいに使う（戻すと開く）
    const st = this.wb.state;
    if (region === 'center' && !this.wb.viewsIn('center').length && this.wb.viewsIn('bottom').length) {
      st.closed.center = true;
      st.closed.bottom = false;
    }
    this.wb.refresh();
    return true;
  }

  // まとめて出した窓が閉じた（か戻す）: 組のビューを、戻す先（無ければ元の置き場所）に戻す。want を見えるようにする
  unpopGroup(e, want, region, split) {
    clearInterval(e.timer);
    if (e.win && !e.win.closed) e.win.close();
    if (e.pos) this.explainPos = e.pos;
    for (const id of e.group) {
      if (this.popups.get(id) === e) this.popups.delete(id);
      this.wb.popped.delete(id);
    }
    // 前に出すのは、戻すときに選んだタブか、その窓で最後に見ていたタブ
    const front = (region ? want : e.active) || want;
    const to = region || e.region;
    const st = this.wb.state;
    if (!to || !this.wb.views.has(front)) {
      this.wb.refresh();
      return;
    }
    // 組の並びはそのまま（出す前と同じ順）で、戻す先に置く
    if (to === 'center2' && split) st.split = split;
    for (const id of e.group) if (this.wb.views.has(id)) st.place[id] = to;
    st.active[to] = front;
    if (to in st.closed) st.closed[to] = false;
    st.max = null;
    this.wb.refresh();
    this.viewActivated(front);
  }

  // 別の窓に出しているビューの窓を前に出す（まとめて出した窓なら、そのタブに切り替える）
  focusPopup(id) {
    const p = this.popups.get(id);
    if (!p || !p.win || p.win.closed) return;
    if (p.group) p.win.postMessage({ agentfindings: 'pane', type: 'activate', view: id }, location.protocol === 'file:' ? '*' : location.origin);
    p.win.focus();
  }

  // 別の窓から戻す（窓の menu か、タブを元の窓へドラッグ）
  dockView(id, region, split) {
    if (this.solo) {
      this.toOpener({ type: 'dock', view: id, region, split });
      return;
    }
    this.unpop(id, region || this.wb.regionOf(id), split);
  }

  // 元の窓の側: 別の窓からの知らせ
  onPaneMessage(ev) {
    const d = ev.data;
    if (!d || d.agentfindings !== 'pane') return;
    if (location.protocol !== 'file:' && ev.origin !== location.origin) return;
    if (this.solo) {
      // 別の窓の側: 元の窓からの知らせ
      if (ev.source !== window.opener) return;
      // まとめて出した窓: 元の窓で選んだタブに切り替える
      if (d.type === 'activate' && this.soloIds.has(d.view)) {
        this.wb.activate(d.view);
        return;
      }
      // ここから先は、コードを出している窓だけが受ける
      if (!this.soloIds.has('code')) return;
      if (d.type === 'code' && d.sel) this.openCodeFor(d.sel);
      else if (d.type === 'codeAt' && typeof d.file === 'string') this.codeView.open(d.file, Number(d.line) || 1);
      else if (d.type === 'callouts' && Array.isArray(d.list)) this.codeView.setCallouts(d.list, d.focus || null);
      return;
    }
    const id = [...this.popups.entries()].find(([, e]) => e.win === ev.source)?.[0];
    if (!id) return;
    const e = this.popups.get(id);
    if (d.type === 'pos' && d.pos) e.pos = d.pos;
    else if (d.type === 'active' && e.group && e.group.includes(d.view)) e.active = d.view;
    else if (d.type === 'dock') {
      // まとめて出した窓からは組ごと戻る。前に出すのは、その窓で見ていたタブ
      const want = e.group && e.group.includes(d.view) ? d.view : id;
      this.unpop(want, d.region || this.wb.regionOf(want), d.split);
    }
    else if (d.type === 'select' && d.sel) this.select(d.sel);
    else if (d.type === 'pin' && d.place && typeof d.place.uri === 'string') this.pinCode(cleanPlace(d.place), d.how === 'window' ? 'window' : 'side');
    else if (d.type === 'pinAt' && d.place && typeof d.place.uri === 'string' && this.pins.has(id)) this.pins.get(id).moveTo(cleanPlace(d.place));
    else if (d.type === 'codeAt' && typeof d.file === 'string') this.openCodeAt(d.file, Number(d.line) || 1);
    else if (d.type === 'code' && d.sel) this.openCodeFor(d.sel);
    else if (d.type === 'callouts' && Array.isArray(d.list)) this.showCallouts(d.list, d.focus || null);
    else if (d.type === 'review') {
      // 別の窓で場面を隠した・名前を変えた
      this.review = this.loadReview();
      this.redrawExplain();
    }
  }

  // 解説の場面がコードに付けた吹き出しを、コードの欄に出す（コードが別の窓なら、そこへ。解説が別の窓なら元の窓に頼む）
  showCallouts(list, focus) {
    if (this.solo && !this.soloIds.has('code')) {
      this.toOpener({ type: 'callouts', list, focus });
      return;
    }
    const cp = this.popups.get('code');
    if (cp && cp.win && !cp.win.closed) {
      cp.win.postMessage({ agentfindings: 'pane', type: 'callouts', list, focus }, location.protocol === 'file:' ? '*' : location.origin);
      return;
    }
    if (focus) this.reveal('code');
    this.codeView.setCallouts(list, focus);
  }

  // 別の窓の側: 開いた元の窓（同じページ）にだけ知らせる。届けたら true
  toOpener(msg) {
    const o = window.opener;
    if (!o || o.closed) return false;
    const data = { agentfindings: 'pane', ...msg };
    if (location.protocol === 'file:') {
      // file の origin は宛先に書けない。手元のファイルの画面は、web のページからは開けないので、
      // 開いた元はこの画面自身（受ける側も、自分が開いた窓からの知らせだけを読む）
      o.postMessage(data, '*');
      return true;
    }
    try {
      if (o.location.origin !== location.origin) return false;
    } catch {
      return false; // 別の origin の窓には送らない
    }
    o.postMessage(data, location.origin);
    return true;
  }

  // 別の窓の側: 選んだものは元の窓で開く（コードを出している窓では、コードは自分で開く）
  bindSolo() {
    document.body.classList.add('wb-solo-page');
    const send = (msg) => {
      if (!this.toOpener(msg)) toast('元の窓が無いので、そこでは開けない');
    };
    const localSelect = this.select.bind(this);
    this.select = (sel) => {
      // 図をこの窓に出しているなら、この窓の図でも選ぶ（まとめて出した窓の概要・経路から押しても）
      if (this.soloIds.has('graph')) localSelect(sel);
      if (sel) send({ type: 'select', sel });
    };
    if (!this.soloIds.has('code')) this.openCodeFor = (sel) => sel && send({ type: 'code', sel });
    this.sendPane = send;
  }

  // 元の窓の側: コードを別の窓に出しているなら、そこで開く
  codeElsewhere(sel) {
    const cp = this.popups.get('code');
    if (!cp || !cp.win || cp.win.closed) return false;
    cp.win.postMessage({ agentfindings: 'pane', type: 'code', sel }, location.protocol === 'file:' ? '*' : location.origin);
    cp.win.focus();
    return true;
  }

  // ---- 図 ----

  graphDocs() {
    return this.model.docs.filter((d) => GRAPH_KINDS.has(d.kind));
  }

  visibleDocs() {
    return new Set(this.graphDocs().filter((d) => !this.hiddenDocs.has(d.id)).map((d) => d.id));
  }

  // 根拠の位置（file:line・関数名）に当たるノードと矢印
  evidenceTargets(evidence) {
    const m = this.model;
    const nodes = new Set();
    const edges = new Set();
    for (const e of evidence) {
      for (const n of m.nodes) {
        if ((e.func && e.func === n.name && (!e.file || !n.file || e.file === n.file)) || (e.file && n.file === e.file && e.line && n.line === e.line)) nodes.add(n.id);
      }
      for (const ed of m.edges) {
        if (e.file && e.line && ed.evidence.some((ev) => ev.file === e.file && (ev.line === e.line || (e.end && ev.line >= e.line && ev.line <= e.end)))) {
          edges.add(ed.id);
          nodes.add(ed.from);
          nodes.add(ed.to);
        }
      }
    }
    return { nodes, edges };
  }

  // 要点: 経路の上のノード、対象、主張の根拠、エージェントのメモがあるノード
  coreNodes() {
    const m = this.model;
    const core = new Set();
    for (const r of m.routes) for (const id of r.nodes) if (id) core.add(id);
    for (const n of m.nodes) {
      if (n.roles.length || n.notes.some((x) => x.by === 'agent')) core.add(n.id);
    }
    if (m.investigation) {
      for (const c of m.investigation.claims) for (const id of this.evidenceTargets(c.evidence).nodes) core.add(id);
    }
    return core;
  }

  visible() {
    const vd = this.visibleDocs();
    const inDocs = this.model.nodes.filter((n) => n.docs.some((d) => vd.has(d)));
    let nodes = inDocs.filter((n) => !(this.hideTrivial && n.flags.trivial));
    const hiddenTrivial = inDocs.length - nodes.length;
    let ids = new Set(nodes.map((n) => n.id));
    let edges = this.model.edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.docs.some((d) => vd.has(d)));
    let hiddenByCore = 0;
    if (this.coreOnly === undefined) this.coreOnly = nodes.length > 60 && this.coreNodes().size > 0;
    const hiddenAround = new Map();
    if (this.coreOnly) {
      const core = this.coreNodes();
      const keep = new Set([...core, ...this.forceShow].filter((id) => ids.has(id)));
      if (keep.size) {
        for (const e of edges) {
          const a = keep.has(e.from);
          const b = keep.has(e.to);
          if (a && !b) bump(hiddenAround, e.from, 'down');
          if (b && !a) bump(hiddenAround, e.to, 'up');
        }
        hiddenByCore = nodes.length - keep.size;
        nodes = nodes.filter((n) => keep.has(n.id));
        ids = keep;
        edges = edges.filter((e) => ids.has(e.from) && ids.has(e.to));
      }
    }
    return { nodes, edges, vd, hiddenByCore, hiddenAround, hiddenTrivial };
  }

  renderGraphTab(el = this.viewEls.graph) {
    clearEl(el);
    el.className = 'view graph-view';
    const m = this.model;
    // 図の設定は左の横の欄に置く
    const side = this.sideGraph;
    clearEl(side);
    const docs = this.graphDocs();
    side.appendChild(h('h3', null, '入力'));
    if (!docs.length) side.appendChild(h('div', { class: 'muted small' }, '図にできる入力が無い'));
    for (const d of docs) {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = !this.hiddenDocs.has(d.id);
      cb.addEventListener('change', () => {
        if (cb.checked) this.hiddenDocs.delete(d.id);
        else this.hiddenDocs.add(d.id);
        this.drawGraph();
        this.renderTrust();
      });
      side.appendChild(h('label', { title: d.title }, cb, h('span', { class: 'docname' }, d.title || d.name), h('span', { class: 'n' }, String(d.counts.edges))));
    }
    side.appendChild(h('h3', null, '見せ方'));
    this.visible(); // coreOnly の既定を決める
    const toggle = (label, key, after, title) => {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = !!this[key];
      cb.addEventListener('change', () => {
        this[key] = cb.checked;
        (after || (() => this.drawGraph()))();
      });
      return h('label', { title }, cb, label);
    };
    side.append(
      toggle('✂ 打ち切りの印', 'showCuts', null, 'ツールが上限で一覧を途中で止めた所の印'),
      toggle('未調査の印', 'showFrontier', null, 'その先（呼ぶ側・呼ばれる側）をまだツールで調べていない所の印'),
      toggle('矢印に条件を出す', 'labels', null, '矢印の上に、呼び出しの条件（if・#if）や種類を書く'),
      toggle('小さな関数を隠す', 'hideTrivial', null, 'ツールが「中身がほぼ無い」と印を付けた関数を隠す（隠した数は図の左下に出る）'),
      toggle('要点だけ表示', 'coreOnly', null, '経路の上・問いの対象・主張の根拠・エージェントのメモがある関数だけを出す（隠した数は図の左下に出る）')
    );
    const dirSel = h('select', { class: 'btn small' }, h('option', { value: 'LR' }, '左から右'), h('option', { value: 'TB' }, '上から下'));
    dirSel.value = this.dir;
    dirSel.addEventListener('change', () => {
      this.dir = dirSel.value;
      this.drawGraph();
    });
    side.appendChild(h('label', null, '向き ', dirSel));
    side.appendChild(h('h3', null, '矢印を絞る'));
    const fsel = h('select', { class: 'btn small' },
      h('option', { value: '' }, 'すべて'),
      h('option', { value: 'high' }, 'high だけ'),
      h('option', { value: 'medium' }, 'medium だけ'),
      h('option', { value: 'low' }, 'low だけ'),
      h('option', { value: 'unrated' }, '未評価だけ'),
      h('option', { value: 'weak' }, 'high 以外（未評価も）'),
      h('option', { value: 'pointer' }, 'ポインタ経由'),
      h('option', { value: 'off' }, '#if で無効らしい'));
    fsel.value = this.edgeFilter || '';
    this.filterSel = fsel;
    fsel.addEventListener('change', () => this.filterEdges(fsel.value || null));
    side.appendChild(fsel);
    side.appendChild(h('div', { class: 'small dim', style: { marginTop: '4px' } }, '絞ると、ほかは薄くなる（消えない）。'));
    side.appendChild(h('h3', null, '凡例'));
    side.appendChild(h('div', { class: 'small dim' }, '図の右下に出している（図の上の「凡例」で出し入れ）。ほかの言葉は右上の ?。'));
    side.appendChild(h('div', { class: 'small dim', style: { marginTop: '8px' } }, 'クリック: 詳細と根拠を右に出す。ダブルクリック: すぐ隣だけ強調。背景をドラッグ: 動かす。ホイール: 拡大・縮小。f: 全体を見る。'));

    const wrap = h('div', { class: 'canvas-wrap' });
    this.receiptEl = h('div', { class: 'receipt', hidden: true });
    const tools = h('div', { class: 'canvas-tools' },
      h('button', { class: 'btn small', onclick: () => this.graphView && this.graphView.zoom(1.25), title: '拡大' }, '＋'),
      h('button', { class: 'btn small', onclick: () => this.graphView && this.graphView.zoom(0.8), title: '縮小' }, '－'),
      h('button', { class: 'btn small', onclick: () => this.fitGraph(), title: '図の全体が入る大きさにする（f）' }, '全体'),
      (this.clearBtn = h('button', { class: 'btn small', title: '強調・絞り込みをやめて、全部を同じ濃さに戻す（Esc）', onclick: () => this.clearHighlights() }, '強調を戻す')),
      (this.lanesBtn = h('button', { class: 'btn small', title: '関数をフォルダ（モジュール）ごとの帯に分けて並べる・やめる。帯をまたぐ呼び出しには、移った先のフォルダの札が付く', 'aria-pressed': this.lanesOn ? 'true' : 'false', onclick: () => this.toggleLanes() }, 'フォルダ')),
      (this.legendBtn = h('button', { class: 'btn small', title: '線の形・印の意味を図の右下に出す・しまう', 'aria-pressed': this.legendOn ? 'true' : 'false', onclick: () => this.toggleLegend() }, '凡例')),
      (this.codeBtn = h('button', { class: 'btn small', title: '選んだ関数のコードを図の下に出す・しまう', 'aria-pressed': 'false', onclick: () => this.toggleCode(!this.codeShown) }, 'コード')));
    el.appendChild(wrap);
    // 初めて図を出すとき、コードのフォルダがあれば、対象の関数のコードを下に開いておく
    const firstCode = !!this.config.source && !this.codeInit;
    if (firstCode) this.codeInit = true;
    this.graphView = new GraphView(wrap, {
      // 拡大して見せている関数が変わったら、左下の「○○のまわりを拡大中」もその名前にする
      onCenter: (id) => {
        if (!this.partialView || !this.graphView || this.graphView.fitted) return;
        const n = this.model.nodes.find((x) => x.id === id);
        if (n && n.name !== this.partialView) {
          this.partialView = n.name;
          this.applyMarks();
        }
      },
      onNode: (id) => this.select({ type: 'node', id }),
      onNodePath: (id) => this.showPathTo(id),
      onNavEnd: (id, dir) => {
        const n = this.model.nodes.find((x) => x.id === id);
        toast(`${n ? n.name : ''} の${dir === 'down' ? '呼ばれる側' : '呼ぶ側'}は、図に描いた矢印には無い（未調査・打ち切りの印があれば、その先は調べていない）`);
      },
      onNodeDbl: (id) => this.focusNeighborhood(id),
      onEdge: (id) => this.select({ type: 'edge', id }),
      onCuts: (ids) => this.select({ type: 'cuts', ids }),
      onHidden: (id) => {
        this.coreOnly = false;
        this.renderGraphTab();
        this.focusNeighborhood(id);
        this.select({ type: 'node', id });
      },
      onBackground: () => {
        if (this.sel) this.select(null);
      },
    });
    this.legendEl = h('div', { class: 'canvas-legend', hidden: !this.legendOn },
      h('button', { class: 'wb-act legend-close', title: '凡例をしまう（「凡例」ボタンでまた出る）', 'aria-label': '凡例をしまう', onclick: () => this.toggleLegend() }, uiIcon('close')),
      legendHTML(), h('button', { class: 'btn small', onclick: () => openHelp() }, 'ほかの言葉の意味（?）'));
    wrap.append(tools, this.receiptEl, this.legendEl);
    this.drawGraph();
    if (firstCode && !this.codeView.cur) {
      const n = this.sel && this.sel.type === 'node' ? m.nodes.find((x) => x.id === this.sel.id) : m.nodes.find((x) => x.roles.includes('subject') && x.file && !x.ambiguous) || m.nodes.find((x) => x.file && !x.ambiguous);
      if (n && n.file) this.codeView.open(n.file, n.line || 1, {});
    }
  }

  drawGraph() {
    if (!this.graphView) return;
    const { nodes, edges, vd, hiddenByCore, hiddenAround, hiddenTrivial } = this.visible();
    this.hiddenByCore = hiddenByCore;
    this.hiddenTrivial = hiddenTrivial;
    // ほかの入力が先を聞いたので消した「未調査」も、その入力を隠しているなら戻す
    const extraCuts = (this.model.coveredFrontier || []).filter((c) => vd.has(c.doc) && !c.coveredBy.some((d) => vd.has(d)));
    const wrap = this.graphView.wrap;
    for (const el of wrap.querySelectorAll('.canvas-msg')) el.remove();
    if (!nodes.length) wrap.appendChild(this.emptyGraphMsg());
    // 描くものが無いときは、図の道具（拡大・全体など）をしまう
    wrap.classList.toggle('graph-empty', !nodes.length);
    this.renderTabs();
    this.graphView.draw(this.model, nodes, edges, { dir: this.dir, labels: this.labels, visibleDocs: vd, showCuts: this.showCuts, showFrontier: this.showFrontier, hiddenAround, extraCuts, lanes: this.lanesOn });
    this.graphView.fit();
    this.applyMarks();
    this.partialView = null;
    if (nodes.length && this.graphView.k < READABLE_K) {
      // 全体だと文字が読めない大きさなら、選んだ関数か経路の起点のまわりを読める大きさで見せる
      const ids = new Set(nodes.map((n) => n.id));
      const route = this.model.routes.find((r) => r.found && r.nodes[0] && ids.has(r.nodes[0]));
      const selId = this.sel && this.sel.type === 'node' && ids.has(this.sel.id) ? this.sel.id : null;
      const start = selId ? nodes.find((n) => n.id === selId) : (route && nodes.find((n) => n.id === route.nodes[0])) || nodes.find((n) => n.roles.includes('subject')) || nodes[0];
      this.graphView.k = 0.8;
      // 呼ぶ側の無い起点（左から右の図の左端）は左に寄せて、先の矢印を見せる
      const isSource = this.dir === 'LR' && !edges.some((e) => e.to === start.id);
      this.graphView.center(start.id, isSource ? 0.04 : 0.5);
      this.partialView = start.name;
      this.applyMarks();
    } else if (this.sel && this.sel.type === 'node') this.graphView.reveal(this.sel.id);
  }

  applyMarks() {
    if (!this.graphView) return;
    this.graphView.mark({
      selectedNode: this.sel && this.sel.type === 'node' ? this.sel.id : null,
      selectedEdge: this.sel && this.sel.type === 'edge' ? this.sel.id : null,
      focus: this.focus,
      reach: this.reachState,
      routeEdges: this.routeEdges,
    });
    if (this.receiptEl) {
      // 図の左下の「いま何を見ているか」。1 行ずつ、その場で戻せるボタンを付ける
      clearEl(this.receiptEl);
      const row = (kids, btnLabel, act, cls = '', tip = '') => h('div', { class: `receipt-row ${cls}`, title: tip || null }, h('span', { class: 'receipt-text' }, kids), btnLabel ? h('button', { class: 'btn small', onclick: act }, btnLabel) : null);
      const rows = [];
      const r = this.reachState;
      if (r) {
        const start = this.model.nodes.find((n) => n.id === r.start);
        rows.push(row([
          h('b', { style: { color: r.dir === 'up' ? 'var(--up)' : 'var(--down)' } }, r.dir === 'up' ? '▲ 呼ぶ側' : '▼ 呼ばれる側'),
          ` を ${start ? start.name : ''} からたどった: 関数 ${r.nodes.size - 1}・矢印 ${r.edges.size}・最大 ${r.maxHops} 段`,
          r.weak ? h('span', { class: 'warnline' }, `（うち ${r.weak} 本は確かでない）`) : '',
          h('span', { class: 'muted', title: '入力に出てきた矢印だけをたどった。変えたときに壊れる範囲の全部ではない。' }, ' ⓘ'),
        ], '戻す', () => this.clearHighlights()));
      } else if (this.focus && this.focus.label) {
        rows.push(row(this.focus.label, '戻す', () => this.clearHighlights()));
        // 道は文字でもコピーできる（段ごとの確かさ付き。レビューやメモに貼る）
        if (this.focus.pathText) rows.push(row('道を文字で', 'コピー', () => {
          const t = this.focus.pathText;
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => toast('道をコピーした（段ごとの確かさ付き）'), () => copyText(t));
          else copyText(t);
        }, '', this.focus.pathText));
      }
      // 図の上に重ねるので、短く 1 行に。くわしくは乗せたときに出す（隠した数は消さない）
      if (this.partialView && this.graphView && !this.graphView.fitted) rows.push(row(`${this.partialView} のまわりを拡大中`, '全体', () => this.fitGraph(), '', '全体を出すと文字が読めない大きさになるので、この関数のまわりを読める大きさで出している'));
      if (this.hiddenTrivial) rows.push(row(`小さな関数 ${this.hiddenTrivial} 個を隠している`, '出す', () => { this.hideTrivial = false; this.renderGraphTab(); }, 'warn', '中身がほぼ無いと印の付いた関数を隠している。その関数に付いた印も隠れている'));
      if (this.hiddenByCore) rows.push(row(`要点だけ（${this.hiddenByCore} 個を隠している）`, 'すべて出す', () => { this.coreOnly = false; this.renderGraphTab(); }, 'warn', '経路の上・問いの対象・主張の根拠・メモのある関数だけを出している。隠した関数の数はここに出したまま'));
      this.receiptEl.append(...rows);
      this.receiptEl.hidden = !rows.length;
    }
    if (this.clearBtn) this.clearBtn.disabled = !(this.focus || this.reachState || this.routeEdges);
  }

  fitGraph() {
    if (!this.graphView) return;
    this.partialView = null;
    this.graphView.fit();
    this.applyMarks();
  }

  toggleLanes() {
    this.lanesOn = !this.lanesOn;
    localStorage.setItem('agentfindings.lanes', this.lanesOn ? 'on' : 'off');
    if (this.lanesBtn) this.lanesBtn.setAttribute('aria-pressed', this.lanesOn ? 'true' : 'false');
    this.drawGraph();
  }

  toggleLegend() {
    const show = this.legendEl.hidden;
    this.legendOn = show;
    this.legendEl.hidden = !show;
    this.legendBtn.setAttribute('aria-pressed', show ? 'true' : 'false');
    localStorage.setItem('agentfindings.legend', show ? 'on' : 'off');
  }

  // 選んでいる関数から、Shift+クリックした関数までの道（図に描いた矢印だけを辿る）。
  // 道が何本あっても全部を強調し、一番弱い段の確かさを出す（道の確かさは一番弱い段の確かさ）
  showPathTo(id) {
    const from = this.sel && this.sel.type === 'node' ? this.sel.id : null;
    if (!from || from === id) {
      this.select({ type: 'node', id });
      toast('Shift+クリック: 先に関数を 1 つ選んでおくと、そこからこの関数までの道を出す');
      return;
    }
    const { edges } = this.visible();
    const name = (nid) => (this.model.nodes.find((x) => x.id === nid) || {}).name || '?';
    let found = pathsBetween(edges, from, id);
    let a = from;
    let b = id;
    if (!found.paths.length) {
      // 逆向き（Shift+クリックしたほうが呼ぶ側）
      const rev = pathsBetween(edges, id, from);
      if (rev.paths.length) {
        found = rev;
        a = id;
        b = from;
      }
    }
    if (!found.paths.length) {
      toast(`図に描いた矢印では、${name(from)} と ${name(id)} はつながらない（描いていない矢印や、関数ポインタの先は見えていない。「無い」ではない）`);
      return;
    }
    const nodes = new Set();
    const edgeIds = new Set();
    for (const p of found.paths) {
      for (const e of p) {
        edgeIds.add(e.id);
        nodes.add(e.from).add(e.to);
      }
    }
    const rank = (e) => (!e.rated ? 0 : { low: 1, medium: 2, high: 3 }[e.confidence] || 0);
    const all = [...edgeIds].map((eid) => edges.find((e) => e.id === eid));
    const weakest = all.reduce((w, e) => (rank(e) < rank(w) ? e : w), all[0]);
    const conf = weakest.rated ? weakest.confidence : '未評価';
    this.routeEdges = edgeIds;
    this.reachState = null;
    this.focus = {
      nodes,
      edges: edgeIds,
      label: `${name(a)} → ${name(b)} の道 ${found.paths.length}${found.capped ? '+' : ''} 本（${found.paths[0].length} 段から）。一番弱い段は ${name(weakest.from)} → ${name(weakest.to)}（${conf}）`,
      pathText: found.paths.slice(0, 20).map((p) => [name(p[0].from), ...p.map((e) => `${e.rated ? e.confidence : '未評価'}→ ${name(e.to)}`)].join(' ')).join('\n'),
    };
    this.select({ type: 'edge', id: weakest.id });
  }

  clearHighlights() {
    this.focus = null;
    this.reachState = null;
    this.routeEdges = null;
    this.edgeFilter = null;
    this.applyMarks();
    if (this.model) this.renderTrust();
  }

  filterEdges(f) {
    this.edgeFilter = f;
    const m = this.model;
    if (!f) {
      this.focus = null;
    } else {
      const pass = (e) =>
        f === 'unrated' ? !e.rated
          : f === 'weak' ? !e.rated || e.confidence !== 'high'
          : f === 'pointer' ? e.kind === 'pointer' || e.kind === 'table' || e.kind === 'callback'
          : f === 'off' ? e.condOff
          : e.rated && e.confidence === f;
      const edges = m.edges.filter(pass);
      const nodes = new Set();
      for (const e of edges) nodes.add(e.from).add(e.to);
      const names = { high: 'high', medium: 'medium', low: 'low', unrated: '未評価', weak: 'high 以外', pointer: 'ポインタ経由', off: '#if で無効らしい' };
      this.focus = { nodes, edges: new Set(edges.map((e) => e.id)), label: `${names[f]} の矢印 ${edges.length} 本を強調中（ほかは薄くしただけで、消していない）` };
    }
    this.reachState = null;
    this.renderTrust();
    if (!this.isShown('graph')) this.reveal('graph');
    else this.applyMarks();
  }

  focusNeighborhood(id) {
    const nodes = new Set([id]);
    const edges = new Set();
    for (const e of this.model.edges) {
      if (e.from === id || e.to === id) {
        nodes.add(e.from).add(e.to);
        edges.add(e.id);
      }
    }
    const n = this.model.nodes.find((x) => x.id === id);
    this.focus = { nodes, edges, label: `${n ? n.name : ''} とすぐ隣だけを強調中` };
    this.reachState = null;
    this.applyMarks();
  }

  showReach(id, dir) {
    const { vd } = this.visible();
    const hidden = new Set(this.model.edges.filter((e) => !e.docs.some((d) => vd.has(d))).map((e) => e.id));
    const r = reach(this.model, id, dir, { hidden });
    const weak = r.edges.map((eid) => this.model.edges.find((e) => e.id === eid)).filter((e) => !e.rated || e.confidence !== 'high').length;
    this.reachState = { dir, start: id, nodes: new Set(r.nodes), edges: new Set(r.edges), maxHops: r.maxHops, weak };
    this.focus = null;
    this.reveal('graph');
    this.applyMarks();
  }

  // 経路を、コードの上で 1 段ずつ見る（CodeQL の経路の手順と同じ）。段 j は「j 番目の関数が j+1 番目を呼ぶ行」。
  // 開いたファイルにある段には ①②③ の札を付け、今の段を目立たせる。図ではその経路を強調し、今の段を選ぶ
  startRouteWalk(routeId, j = 0) {
    const r = this.model.routes.find((x) => x.id === routeId);
    if (!r || !r.found || r.steps.length < 2) return;
    this.walk = { routeId, j: 0 };
    this.routeEdges = new Set(r.edges.filter(Boolean));
    this.focus = { nodes: new Set(r.nodes.filter(Boolean)), edges: this.routeEdges, label: `経路 ${r.from} → ${r.to}（確かさ ${r.confidence || '未評価'}）をコードで順に見ている` };
    this.reachState = null;
    this.walkTo(j);
  }

  walkTo(j) {
    const w = this.walk;
    const r = w && this.model.routes.find((x) => x.id === w.routeId);
    if (!r) return;
    const hops = r.steps.length - 1;
    if (j < 0 || j >= hops) {
      toast(j < 0 ? '経路の最初の段' : '経路の最後の段（ここから先は経路に無い）');
      return;
    }
    w.j = j;
    const s = r.steps[j];
    const eid = r.edges[j];
    this.keepBack = true;
    this.fromCode = true;
    try {
      if (eid) this.select({ type: 'edge', id: eid });
    } finally {
      this.fromCode = false;
      this.keepBack = false;
    }
    this.keepSelUntil = Date.now() + 1500;
    if (s.file) this.codeView.open(s.file, s.line || 1, {});
    else toast(`${s.func} のファイルが分からないので、コードは開けない`);
    this.codeView.applyWalk();
    this.codeView.renderBar();
  }

  stopRouteWalk() {
    this.walk = null;
    this.codeView.applyWalk();
    this.codeView.renderBar();
  }

  showRouteInGraph(routeId) {
    const r = this.model.routes.find((x) => x.id === routeId);
    if (!r) return;
    this.routeEdges = new Set(r.edges.filter(Boolean));
    this.focus = { nodes: new Set(r.nodes.filter(Boolean)), edges: this.routeEdges, label: `経路 ${r.from} → ${r.to}（確かさ ${r.confidence || '未評価'}）を強調中` };
    this.reachState = null;
    this.setTab('graph');
  }

  // ---- 選ぶ ----

  select(sel) {
    this.sel = sel;
    if (!this.keepBack) this.passBack = null;
    if (sel && sel.type === 'cuts') {
      // 一覧の関数を図で強調する（図に出ていない関数は数だけ言う）
      const ids = new Set(this.model.cuts.filter((c) => sel.ids.includes(c.id) && c.node).map((c) => c.node));
      const shown = this.graphView ? [...ids].filter((id) => this.graphView.layout && this.graphView.layout.nodes.has(id)).length : ids.size;
      const type = (this.model.cuts.find((c) => c.id === sel.ids[0]) || {}).type;
      this.focus = { nodes: ids, edges: new Set(), label: `${type === 'cut' ? '✂ 打ち切り' : '未調査'}の関数 ${ids.size} 個を強調中${shown < ids.size ? `（図に出ているのは ${shown} 個。名前を押すと図に出す）` : ''}` };
      this.reachState = null;
      this.renderTrust();
    } else if (this.trustCutsOn) this.renderTrust();
    if (sel && sel.type === 'claim') {
      const c = this.model.investigation && this.model.investigation.claims.find((x) => x.id === sel.id);
      if (c) {
        const t = this.evidenceTargets([...c.evidence, ...c.against]);
        this.focus = { nodes: t.nodes, edges: t.edges, label: `主張 ${c.id} の根拠を強調中（ノード ${t.nodes.size}・矢印 ${t.edges.size}）` };
        this.reachState = null;
      }
    }
    this.renderPassport();
    this.applyMarks();
    if (sel && sel.type === 'node' && this.graphView) this.graphView.reveal(sel.id);
    if (sel && !this.fromCode && this.isShown('graph')) this.openCodeFor(sel);
    // 呼び出し階層の欄を開いているなら、選んだ関数に合わせる
    if (sel && sel.type === 'node' && this.sideMode === 'calls' && this.config.source) {
      const n = this.model.nodes.find((x) => x.id === sel.id);
      if (n && n.file && !n.ambiguous) this.codeView.showCalls({ name: n.name, file: n.file, line: n.line });
    }
    this.writeHash();
  }

  // ---- コードの欄 ----

  toggleCode(show) {
    // 大きくしているときにコードを閉じたら、何も無い画面にしないで元の大きさに戻す
    if (!show && this.codeMax) this.toggleCodeMax(false);
    if (show) this.wb.reveal('code');
    else this.wb.hide('code');
    if (this.codeBtn) this.codeBtn.setAttribute('aria-pressed', this.codeShown ? 'true' : 'false');
    // 図の高さが変わるので、選んだノードを真ん中に戻す
    requestAnimationFrame(() => {
      if (this.graphView && this.sel && this.sel.type === 'node') this.graphView.reveal(this.sel.id);
    });
    if (this.codeShown && !this.codeView.cur && this.sel) this.openCodeFor(this.sel);
    else if (this.codeShown && !this.codeView.cur) this.codeView.showEmpty();
  }

  // 選んだものの場所を、コードの欄に出す
  openCodeFor(sel) {
    // コードを別の窓に出しているなら、そこで開く
    if (!this.solo && this.codeElsewhere(sel)) return;
    this.pendingNodeOpen = null;
    const m = this.model;
    let file = '';
    let line = 0;
    if (sel.type === 'node') {
      const n = m.nodes.find((x) => x.id === sel.id);
      if (n && !n.ambiguous && n.file) [file, line] = [n.file, n.line];
      // ツールの出力に定義の行が無い関数（path の段など）は、手元の索引でそのファイルの定義を探して開く。
      // 見つからなければファイルの頭（それまでは今の場所のまま）
      if (file && !line && this.codeView.live) {
        if (!this.codeShown) this.toggleCode(true);
        const want = { file, at: Date.now() };
        this.pendingNodeOpen = want;
        this.codeView.indexDefs(n.name, file).then((defs) => {
          if (this.pendingNodeOpen !== want) return; // その間にほかを選んだ
          const d = defs.find((x) => x.file === file && (x.kind === 'function' || !x.kind)) || defs.find((x) => x.file === file);
          this.codeView.open(file, d ? d.line : 1, {});
        });
        return;
      }
    } else if (sel.type === 'edge') {
      const e = m.edges.find((x) => x.id === sel.id);
      const ev = e && (e.evidence.find((x) => x.file && x.line) || e.evidence.find((x) => x.file));
      if (ev) [file, line] = [ev.file, ev.line];
    } else if (sel.type === 'claim') {
      const c = m.investigation && m.investigation.claims.find((x) => x.id === sel.id);
      const ev = c && c.evidence.find((x) => x.file);
      if (ev) [file, line] = [ev.file, ev.line];
    } else if (sel.type === 'loc') [file, line] = [sel.file, sel.line];
    if (!file) return;
    if (!this.codeShown) this.toggleCode(true);
    this.codeView.open(file, line || 1, {});
  }

  // 一覧や帯で押したもの: 選んで右に詳細を出し、図が隠れていても下のコードの欄でその行を開く。
  // file を渡せばその行を、無ければ選んだものの場所（主張なら最初の根拠）を開く
  showInCode(sel, file, line) {
    this.select(sel);
    this.wb.reveal('details');
    this.keepSelUntil = Date.now() + 1500;
    if (file) this.openCodeFor({ type: 'loc', file, line });
    else this.openCodeFor(sel);
  }

  // コードの欄から選ぶ（コードの欄は開き直さない）
  selectFromCode(sel) {
    this.fromCode = true;
    try {
      this.select(sel);
    } finally {
      this.fromCode = false;
    }
  }

  // 図に描くものが無いときの案内: 次にすること（コードを読む・入力を足す）を、押せるボタンで出す
  emptyGraphMsg() {
    const m = this.model;
    const btn = (label, fn, title) => h('button', { class: 'btn small', title, onclick: fn }, label);
    // 入力はあるが、図の設定で外している
    if (m.nodes.length) {
      return h('div', { class: 'canvas-msg' },
        h('div', { class: 'canvas-msg-title' }, '図の設定で、すべての入力を外している'),
        h('div', { class: 'canvas-msg-acts' }, btn('図の設定を開く', () => this.setSide('graph'))));
    }
    const code = this.config.live && this.rootInfo && this.rootInfo.ok;
    return h('div', { class: 'canvas-msg' },
      h('div', { class: 'canvas-msg-title' }, 'この調査には、まだ図にするものが無い'),
      code ? h('div', null, 'コードを読むだけなら、左のファイルか、上の検索欄（Ctrl+P）でファイル・関数を開く。') : null,
      h('div', null, '呼び出しの図は、コードを読むツールの出力（callers・callees・path などの ', h('code', { class: 'nowrap' }, '--json'), '）か、Mermaid の図を足すと描ける。'),
      h('div', { class: 'canvas-msg-acts' },
        code ? btn('ファイル・関数を探す（Ctrl+P）', () => this.finder.open()) : null,
        code ? btn('シンボルの一覧', () => this.reveal('symbols')) : null,
        btn('ファイルを足す…', () => this.pickFiles(), 'ツールの出力（JSON・Mermaid）や調査の記録。画面へドロップしてもよい')));
  }

  // 一覧などから関数へ: 図に出ていなければ出し、選んでコードも開く。右の欄に「一覧に戻る」を残す
  gotoNode(id) {
    // 図の中のノードへ行くので、図を隠していたら戻す
    if (this.codeMax) this.toggleCodeMax(false);
    const prev = this.sel;
    const back = prev && (prev.type === 'cuts' || prev.type === 'nodes') ? prev : this.passBack;
    if (this.coreOnly && !this.visible().nodes.some((n) => n.id === id)) this.forceShow.add(id);
    this.sel = { type: 'node', id };
    if (!this.isShown('graph')) this.reveal('graph');
    else this.drawGraph();
    this.passBack = back;
    this.keepBack = true;
    try {
      this.select({ type: 'node', id });
    } finally {
      this.keepBack = false;
    }
  }

  findAndSelect(name) {
    const n = this.model.nodes.find((x) => x.name === name);
    if (n) this.select({ type: 'node', id: n.id });
    else toast(`${name} は図に無い`);
  }

  // 詳細を描き、中身の有る無しが変わったら置き場所を合わせる（中身が無い間は右の欄を閉じておく）
  renderPassport() {
    const was = this.passEl.classList.contains('hidden');
    this.drawPassport();
    // 見出しごとに開閉できるように（たたんだ見出しは覚える）
    foldSections(this.passEl, 'agentfindings.passFolded');
    if (this.passEl.classList.contains('hidden') !== was) this.wb.refresh();
    else this.layoutChanged();
  }

  drawPassport() {
    const el = this.passEl;
    clearEl(el);
    const s = this.sel;
    if (!s || !this.model) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    el.appendChild(h('button', { class: 'btn small close', onclick: () => this.select(null), title: '閉じる（Esc）' }, '×'));
    if (this.passBack && s.type === 'node') {
      const b = this.passBack;
      const first = b.type === 'cuts' ? this.model.cuts.find((c) => c.id === b.ids[0]) : null;
      const label = b.type === 'cuts' ? `${first && first.type === 'cut' ? '✂ 打ち切り' : '未調査'}の一覧（${b.ids.length}）` : `${b.title || '一覧'}（${b.ids.length}）`;
      el.appendChild(h('button', { class: 'loc pass-back', onclick: () => this.select(b) }, `← ${label}に戻る`));
    }
    try {
      if (s.type === 'node') this.passNode(el, s.id);
      else if (s.type === 'edge') this.passEdge(el, s.id);
      else if (s.type === 'cuts') this.passCuts(el, s.ids);
      else if (s.type === 'nodes') this.passNodes(el, s.ids, s.title);
      else if (s.type === 'claim') this.passClaim(el, s.id);
      else if (s.type === 'loc') this.passLoc(el, s.file, s.line);
    } catch (e) {
      el.appendChild(h('div', { class: 'errline' }, '表示に失敗した: ', String(e && e.message)));
    }
  }

  passNode(el, id) {
    const m = this.model;
    const n = m.nodes.find((x) => x.id === id);
    if (!n) return;
    el.appendChild(h('h2', null, n.name));
    el.appendChild(h('div', { class: 'badges' }, nodeBadges(n).map((b) => h('span', { class: `badge ${b.c}` }, b.t)), n.kind === 'table' || n.kind === 'macro' ? null : h('span', { class: 'badge b-entry', title: `種類: ${n.kind}` }, KIND_NODE_JA[n.kind] || n.kind)));
    if (n.ambiguous) {
      el.appendChild(h('div', { class: 'errline small' }, `同じ名前の定義が ${n.candidates.length} 個あり、入力からはどれのことか決まらない。下の矢印は、そのどれかへのもの。`));
      el.appendChild(h('ul', { class: 'list' }, n.candidates.map((f) => h('li', null, this.locEl(f, 0)))));
    } else if (n.file) {
      el.appendChild(h('div', null, this.locEl(n.file, n.line, n.name)));
    } else {
      el.appendChild(h('div', { class: 'muted small' }, '定義のファイルは入力に無い'));
    }
    if (n.sig) el.appendChild(h('pre', { class: 'code' }, h('span', { class: 'ln' }, n.sig)));
    if (n.doc) el.appendChild(h('div', { class: 'why' }, n.doc));
    for (const note of n.notes) el.appendChild(h('div', { class: 'why' }, note.by === 'agent' ? 'エージェントのメモ: ' : '', note.text));
    if (n.preview) el.appendChild(h('div', { class: 'why mono' }, n.preview));

    el.appendChild(h('div', { class: 'badges', style: { marginTop: '10px' } },
      h('button', { class: 'btn small', disabled: !m.edges.some((e) => e.to === id), title: m.edges.some((e) => e.to === id) ? 'この関数を呼ぶ側を、図の矢印に沿って上へたどって強調する' : '入力に、この関数を呼ぶ側が無い', onclick: () => this.showReach(id, 'up') }, '▲ 呼ぶ側'),
      h('button', { class: 'btn small', disabled: !m.edges.some((e) => e.from === id), title: m.edges.some((e) => e.from === id) ? 'この関数が呼ぶ関数を、図の矢印に沿って下へたどって強調する' : '入力に、この関数が呼ぶものが無い', onclick: () => this.showReach(id, 'down') }, '▼ 呼ばれる側'),
      this.config.source && n.file && !n.ambiguous ? h('button', { class: 'btn small', title: '手元の索引から、呼ぶ側・呼ばれる側を 1 段ずつ調べる（ツールの出力に無いものも出る）', onclick: () => this.openCalls({ name: n.name, file: n.file, line: n.line }) }, '呼び出し階層') : null,
      h('button', { class: 'btn small', title: 'この関数と、すぐ隣の関数・矢印だけを強調する（ほかは薄くする）', onclick: () => { this.focusNeighborhood(id); if (!this.isShown('graph')) this.gotoNode(id); } }, '隣を強調'),
      !this.isShown('graph') ? h('button', { class: 'btn small', onclick: () => this.gotoNode(id) }, '図で見る') : null));

    const cuts = m.cuts.filter((c) => c.node === id);
    if (cuts.length) {
      el.appendChild(h('h3', { title: '打ち切り: ツールが上限で一覧を途中で止めた。未調査: その先をまだツールで調べていない' }, '打ち切り・未調査'));
      // 同じ入力のものは「出どころ」を 1 回だけ出す
      const byDoc = new Map();
      for (const c of cuts) {
        if (!byDoc.has(c.doc)) byDoc.set(c.doc, []);
        byDoc.get(c.doc).push(c);
      }
      for (const [doc, list] of byDoc) {
        el.appendChild(h('ul', { class: 'list' }, list.map((c) => h('li', null, h('span', { class: `badge ${c.type === 'cut' ? 'b-cut' : 'b-frontier'}` }, c.type === 'cut' ? '✂ 打ち切り' : '未調査'), ' ', this.cutDirLabel(c), c.reason))));
        el.appendChild(h('div', { class: 'small dim', style: { margin: '-2px 0 8px' } }, '出どころ: ', this.docName(doc)));
      }
    }
    const body = m.bodies.find((b) => b.node === id);
    if (body) {
      el.appendChild(h('h3', null, `本文（${body.lines || '?'} 行${body.chunks.some((c) => c.elided) ? '・一部省略' : ''}）`));
      el.appendChild(this.codeChunks(body.chunks, new Set(m.edges.filter((e) => e.from === id).flatMap((e) => e.evidence.map((ev) => ev.line)))));
    }
    if (n.reads.length) {
      el.appendChild(h('h3', null, 'エージェントが読んだと書いた範囲'));
      el.appendChild(h('ul', { class: 'list' }, n.reads.map((r) => h('li', null, this.locEl(r.file, r.start), r.end && r.end !== r.start ? `〜${r.end}` : '', r.purpose ? h('div', { class: 'small muted' }, r.purpose) : null))));
      el.appendChild(h('div', { class: 'small dim' }, '読んだことは、正しく読めた証明ではない。'));
    }
    const inE = m.edges.filter((e) => e.to === id);
    const outE = m.edges.filter((e) => e.from === id);
    const edgeLi = (e, other) => {
      const o = m.nodes.find((x) => x.id === other);
      const ev = e.evidence.find((x) => x.line) || e.evidence[0] || {};
      return h('li', null,
        h('span', { class: `badge ${e.rated ? 'b-' + e.confidence : 'b-unrated'}` }, e.rated ? e.confidence : '未評価'), ' ',
        e.kind !== 'call' ? h('span', { class: 'badge b-pointer', title: KIND_JA[e.kind] || e.kind }, KIND_SHORT[e.kind] || e.kind) : null, ' ',
        h('button', { class: 'loc', onclick: () => this.select({ type: 'edge', id: e.id }) }, o ? o.name : '?'),
        // 場所は 1 行に短く（ファイル名:行）。全部のパスは title とクリック先に
        ev.file ? h('span', { class: 'edge-at' }, ' ', this.locEl(ev.file, ev.line, null, true)) : null,
        ev.text && !(e.rated && e.confidence === 'high') ? h('div', { class: 'small mono dim' }, clip(ev.text, 90)) : null);
    };
    // 弱い矢印（low・未評価）を先に。high は 1 行にして、確かめたいものを埋もれさせない
    const rank = (e) => (!e.rated ? 1 : e.confidence === 'low' ? 0 : e.confidence === 'medium' ? 2 : 3);
    const byWeak = (list) => [...list].sort((a, b) => rank(a) - rank(b));
    el.appendChild(h('h3', null, `呼ぶ側（${inE.length}）`));
    el.appendChild(inE.length ? h('ul', { class: 'list' }, byWeak(inE).map((e) => edgeLi(e, e.from))) : h('div', { class: 'empty small' }, '入力には無い'));
    el.appendChild(h('h3', null, `呼ばれる側（${outE.length}）`, outE.length > 1 ? h('span', { class: 'small dim' }, '  弱い順') : null));
    el.appendChild(outE.length ? h('ul', { class: 'list' }, byWeak(outE).map((e) => edgeLi(e, e.to))) : h('div', { class: 'empty small' }, '入力には無い'));
    // 人のメモ
    el.appendChild(h('h3', null, 'あなたのメモ'));
    const ta = h('textarea', { rows: 3, style: { width: '100%', background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: '6px', padding: '4px 6px' }, placeholder: 'この関数についてのメモ（人の判断として保存。書き出しにも入る）' });
    ta.value = (this.review.nodes[n.key] || {}).comment || '';
    ta.addEventListener('change', () => this.setReviewNode(n.key, ta.value));
    el.appendChild(ta);
    el.appendChild(h('h3', null, 'この関数が出てくる入力'));
    el.appendChild(h('div', { class: 'small' }, n.docs.map((d) => h('div', null, this.docName(d)))));
  }

  passEdge(el, id) {
    const m = this.model;
    const e = m.edges.find((x) => x.id === id);
    if (!e) return;
    const a = m.nodes.find((x) => x.id === e.from);
    const b = m.nodes.find((x) => x.id === e.to);
    el.appendChild(h('h2', null,
      h('button', { class: 'loc', style: { font: 'inherit' }, onclick: () => this.select({ type: 'node', id: e.from }) }, a ? a.name : '?'), ' → ',
      h('button', { class: 'loc', style: { font: 'inherit' }, onclick: () => this.select({ type: 'node', id: e.to }) }, b ? b.name : '?')));
    el.appendChild(h('div', { class: 'badges' },
      h('span', { class: `badge ${e.rated ? 'b-' + e.confidence : 'b-unrated'}` }, e.rated ? `確かさ ${e.confidence}` : '確かさ 未評価'),
      h('span', { class: 'badge b-pointer' }, KIND_JA[e.kind] || e.kind),
      edgeMarks(e).map((mk) => h('span', { class: `badge b-${mk.cls.slice(2)}` }, mk.t)),
      e.stale ? h('span', { class: 'badge b-stale' }, '古い索引') : null));
    if (!e.rated) el.appendChild(h('div', { class: 'why' }, 'この矢印には入力に確かさが無い。確かとも推測とも言えない。'));
    else if (e.confidence === 'high') el.appendChild(h('div', { class: 'why' }, 'high は呼び先の定義が決まっていること。呼び出しが実行されるとは限らない。'));
    if (e.disagree) el.appendChild(h('div', { class: 'warnline small' }, '入力によって確かさが違う。弱いほうで描いている。'));
    for (const w of e.whys) el.appendChild(h('div', { class: 'why' }, '理由: ', toolText(w)));
    if (e.alternatives > 1) el.appendChild(h('div', { class: 'why' }, `同じ呼び出しの行き先の候補が ${e.alternatives} 個ある。これはその 1 つ。`));
    if (b && b.ambiguous) el.appendChild(h('div', { class: 'errline small' }, `${b.name} は同じ名前の定義が複数あり、どれに届くかは入力に無い。`));
    if (e.labels.length) el.appendChild(h('div', { class: 'small muted' }, 'ラベル: ', e.labels.join(', ')));
    if (e.routes.length) {
      el.appendChild(h('div', { class: 'small' }, '経路の段: ', e.routes.map((rr) => {
        const r = m.routes.find((x) => x.id === rr.id);
        const label = r ? `${r.from} → ${r.to}（${this.docName(r.doc).split(' — ')[0]}）の ${rr.hop} 段目` : `${rr.id} の ${rr.hop} 段目`;
        return h('div', null, h('button', { class: 'loc', onclick: () => this.setTab('routes', { route: rr.id }) }, label));
      })));
    }
    el.appendChild(h('h3', null, `根拠（${e.evidence.length}）`));
    for (const ev of e.evidence) {
      const box = h('div', { class: 'card', style: { padding: '8px 10px' } });
      if (ev.file) box.appendChild(this.locEl(ev.file, ev.line));
      if (ev.text) box.appendChild(h('pre', { class: 'code' }, h('span', { class: 'ln hit' }, h('span', { class: 'no' }, String(ev.line || '')), ev.text)));
      const kv = [];
      if (ev.when && ev.when.length) kv.push(['実行の条件', ev.when.join('; ')]);
      if (ev.cond) kv.push(['#if', condText(ev.cond)]);
      if (ev.via) kv.push(['ポインタ', ev.via]);
      if (ev.through) kv.push(['メンバー', ev.through]);
      if (ev.via_macro) kv.push(['マクロ', ev.via_macro]);
      if (ev.receiver) kv.push(['受け手（レシーバ）', ev.receiver]);
      if (ev.struct) kv.push(['構造体', ev.struct]);
      if (ev.slot) kv.push(['表', `${ev.slot.struct || ''} .${ev.slot.member || ''}`]);
      if (ev.param) kv.push(['引数', `#${ev.param}`]);
      if (ev.arg) kv.push(['渡す値', ev.arg]);
      if (ev.held && ev.held.length) kv.push(['持つロック', ev.held.join(', ')]);
      if (ev.reaches) kv.push(['届く定義', ev.reaches]);
      if (ev.how) kv.push(['つながり方', ev.how]);
      if (ev.from && ev.from.length) kv.push(['値の出どころ', ev.from.join(', ')]);
      if (kv.length) box.appendChild(h('dl', { class: 'kv' }, kv.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
      if (ev.more && ev.more.length) box.appendChild(h('div', { class: 'small muted' }, `同じ関数の中でほかに ${ev.more.length} か所: `, ev.more.map((x) => h('span', null, this.locEl(ev.file, x.line), ' '))));
      box.appendChild(h('div', { class: 'small dim' }, this.docName(ev.doc)));
      el.appendChild(box);
    }
  }

  passCuts(el, ids) {
    const m = this.model;
    const cuts = m.cuts.filter((c) => ids.includes(c.id));
    const type = cuts[0] ? cuts[0].type : 'cut';
    el.appendChild(h('h2', null, type === 'cut' ? `✂ 打ち切り（${cuts.length}）` : `未調査（${cuts.length}）`));
    el.appendChild(h('div', { class: 'why' }, type === 'cut' ? 'ツールが件数・時間・深さの上限で、一覧を途中で止めた所。この先は全部ではない。上限を上げてツールをもう一度実行すると残りが出る。' : 'その先（呼ぶ側・呼ばれる側）を、まだツールで調べていない所。その先を調べたツールの出力を入れると消える。'));
    // 同じ理由・同じ入力のものはまとめて、関数の名前を並べる（67 行同じ文が続くより読みやすい）
    const groups = new Map();
    for (const c of cuts) {
      const key = `${c.dir || ''}|${c.reason}|${c.doc}`;
      if (!groups.has(key)) groups.set(key, { c, list: [] });
      groups.get(key).list.push(c);
    }
    const sortedGroups = [...groups.values()].sort((x, y) => y.list.length - x.list.length);
    for (const { c, list } of sortedGroups) {
      const box = h('div', { class: 'cut-group' });
      box.appendChild(h('div', { class: 'cut-reason' },
        h('b', { class: 'cut-dir' }, this.cutDirLabel(c, true)),
        c.reason,
        list.length > 1 ? h('span', { class: 'dim' }, `（${list.length} 個）`) : null));
      const names = list.slice(0, 300).map((x) => {
        const n = x.node ? m.nodes.find((y) => y.id === x.node) : null;
        return n ? h('button', { class: 'loc cut-name', title: locText(n.file, n.line), onclick: () => this.gotoNode(n.id) }, n.name) : h('span', { class: 'muted' }, '（関数に結び付かない）');
      });
      box.appendChild(h('div', { class: 'cut-names' }, names, list.length > 300 ? h('span', { class: 'dim' }, `ほか ${list.length - 300} 個`) : null));
      box.appendChild(h('div', { class: 'small dim' }, '出どころ: ', this.docName(c.doc)));
      el.appendChild(box);
    }
  }

  // 打ち切り・未調査の向きの言い方。経路の探索（path）のものは「呼ばれる側」ではなく「経路の探索」
  cutDirLabel(c, arrow) {
    const d = this.model.docs.find((x) => x.id === c.doc);
    if (d && (d.kind === 'path' || d.kind === 'paths')) return '経路の探索: ';
    if (c.dir === 'up') return `${arrow ? '▲ ' : ''}呼ぶ側: `;
    if (c.dir === 'down') return `${arrow ? '▼ ' : ''}呼ばれる側: `;
    return '';
  }

  passNodes(el, ids, title) {
    el.appendChild(h('h2', null, `${title || 'ノード'}（${ids.length}）`));
    el.appendChild(h('ul', { class: 'list' }, ids.map((id) => {
      const n = this.model.nodes.find((x) => x.id === id);
      return n ? h('li', null, h('button', { class: 'loc', onclick: () => this.gotoNode(id) }, n.name), n.ambiguous ? h('div', { class: 'small muted' }, n.candidates.join(', ')) : null) : null;
    })));
  }

  passClaim(el, id) {
    const inv = this.model.investigation;
    const c = inv && inv.claims.find((x) => x.id === id);
    if (!c) {
      el.appendChild(h('div', { class: 'muted' }, `${id} は記録に無い`));
      return;
    }
    el.appendChild(h('h2', null, `主張 ${c.id}`));
    const t = this.evidenceTargets([...c.evidence, ...c.against]);
    el.appendChild(h('div', { class: 'badges' },
      t.nodes.size ? h('button', { class: 'btn small', onclick: () => { this.setTab('graph'); this.select({ type: 'claim', id }); } }, `図で根拠を見る（${t.nodes.size}）`) : h('span', { class: 'small dim' }, '根拠に当たるノードは図に無い')));
    el.appendChild(claimRow(this, c));
    for (const e of c.evidence) {
      if (!e.file || !e.line) continue;
      const snippet = this.snippetAt(e.file, e.line);
      el.appendChild(h('h3', null, locText(e.file, e.line)));
      el.appendChild(snippet || h('div', { class: 'empty small' }, 'この行の中身は入力に無い（ツールの出力に出ていない位置）'));
    }
  }

  passLoc(el, file, line) {
    el.appendChild(h('h2', null, locText(file, line)));
    if (this.model.freshness.state === 'stale') el.appendChild(h('div', { class: 'warnline small' }, '索引が古いので、この行はずれているかもしれない。'));
    const link = this.editorLink(file, line);
    el.appendChild(h('div', { class: 'badges' },
      h('button', { class: 'btn small', onclick: () => copyText(locText(file, line)) }, 'file:line をコピー'),
      h('button', { class: 'btn small', onclick: () => { this.reveal('graph'); this.openCodeFor({ type: 'loc', file, line }); } }, 'コードで見る'),
      link ? h('a', { class: 'btn small', href: link, title: link }, 'エディタで開く') : h('span', { class: 'small dim' }, '（調査の記録に root が無いので、エディタでは開けない）')));
    const snip = this.snippetAt(file, line);
    if (snip) el.appendChild(snip);
    const nodes = this.model.nodes.filter((n) => n.file === file && (!line || n.line === line));
    const edges = this.model.edges.filter((e) => e.evidence.some((ev) => ev.file === file && ev.line === line));
    if (nodes.length) {
      el.appendChild(h('h3', null, 'ここにある関数'));
      el.appendChild(h('ul', { class: 'list' }, nodes.map((n) => h('li', null, h('button', { class: 'loc', onclick: () => this.select({ type: 'node', id: n.id }) }, n.name)))));
    }
    if (edges.length) {
      el.appendChild(h('h3', null, 'この行の呼び出し'));
      el.appendChild(h('ul', { class: 'list' }, edges.map((e) => {
        const a = this.model.nodes.find((x) => x.id === e.from);
        const b = this.model.nodes.find((x) => x.id === e.to);
        return h('li', null, h('button', { class: 'loc', onclick: () => this.select({ type: 'edge', id: e.id }) }, `${a ? a.name : '?'} → ${b ? b.name : '?'}`));
      })));
    }
  }

  // ファイルのその行を、入力に入っている文から探して見せる
  snippetAt(file, line) {
    for (const b of this.model.bodies) {
      if (b.file !== file) continue;
      const c = b.chunks.find((x) => !x.elided && line >= x.start && line <= x.end);
      if (c) return this.codeChunks([c], new Set([line]), line);
    }
    for (const e of this.model.edges) {
      const ev = e.evidence.find((x) => x.file === file && x.line === line && x.text);
      if (ev) return h('pre', { class: 'code' }, h('span', { class: 'ln hit' }, h('span', { class: 'no' }, String(line)), ev.text));
    }
    return null;
  }

  codeChunks(chunks, hits, focusLine) {
    const pre = h('pre', { class: 'code' });
    for (const c of chunks) {
      if (c.elided) {
        pre.appendChild(h('span', { class: 'elided' }, `… ${c.start}〜${c.end} 行はツールが省略（${c.end - c.start + 1} 行）`));
        continue;
      }
      const lines = c.text.split('\n');
      let from = 0;
      let to = lines.length;
      if (focusLine && lines.length > 30) {
        from = Math.max(0, focusLine - c.start - 12);
        to = Math.min(lines.length, focusLine - c.start + 13);
      }
      if (from > 0) pre.appendChild(h('span', { class: 'elided' }, `… ${c.start}〜${c.start + from - 1}`));
      for (let i = from; i < to; i++) {
        const no = c.start + i;
        pre.appendChild(h('span', { class: `ln${hits.has(no) ? ' hit' : ''}` }, h('span', { class: 'no' }, String(no)), lines[i]));
      }
      if (to < lines.length) pre.appendChild(h('span', { class: 'elided' }, `… ${c.start + to}〜${c.end}`));
    }
    return pre;
  }

  locEl(file, line, label, short) {
    const stale = this.model.freshness.state === 'stale';
    const full = locText(file, line);
    const text = short && file ? locText(file.split('/').pop(), line) : full;
    return h('button', { class: `loc${stale ? ' stale' : ''}${short ? ' short' : ''}`, title: `${full}${stale ? '（索引が古い。この位置はずれているかもしれない）' : ''}。クリックで詳しく、コードの欄でその行を開く`, onclick: (ev) => { ev.stopPropagation(); this.showInCode({ type: 'loc', file, line }); } }, text || label || '?');
  }

  editorLink(file, line) {
    const root = this.model.root;
    if (!root || !file) return '';
    const tpl = this.config.editor || 'vscode://file/{path}:{line}';
    const path = /^([A-Za-z]:|\/)/.test(file) ? file : `${root.replace(/\/$/, '')}/${file}`;
    return tpl.replace('{path}', encodeURI(path)).replace('{line}', String(line || 1));
  }

  docName(id) {
    const d = this.model.docs.find((x) => x.id === id);
    return d ? (d.title ? `${d.name} — ${d.title}` : d.name) : id;
  }

  // ---- 検索（上の検索欄は finder.js） ----

  // すべてのファイルから探す欄を開く（選んでいる文字かカーソルの名前を入れて）
  // 図を隠してコードだけにする・図を戻す（コードの欄の高さは覚えたまま）
  // コードの置き場所を大きくする（ほかを隠す）・戻す
  toggleCodeMax(on = !this.codeMax) {
    const r = this.wb.regionOf('code');
    if (!!on !== this.codeMax && r !== 'center' && r !== 'center2') this.wb.toggleMax(r);
    else if (on && !this.isShown('code')) this.wb.reveal('code');
    this.codeView.renderBar();
    requestAnimationFrame(() => {
      if (this.codeView.reader) this.codeView.reader.layoutChanged();
      if (this.graphView && this.sel && this.sel.type === 'node') this.graphView.reveal(this.sel.id);
    });
  }

  get codeMax() {
    return !!this.wb.state.max && this.wb.state.max === this.wb.regionOf('code');
  }

  // 呼び出し階層を横の欄に出す（{ name, file, line } の関数から）
  openCalls(fn, direction) {
    this.setSide('calls');
    this.codeView.showCalls(fn, direction);
  }

  openSearch(query) {
    this.setSide('search');
    this.codeView.focusSearch(query);
  }

  onKey(ev) {
    // セッション: Ctrl+S で保存、Ctrl+Q で終了、Ctrl+O で開く（Ctrl+O はコードの欄では Vim の「戻る」なので、その外でだけ）
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && this.config.live && !this.solo) {
      const k = ev.key.toLowerCase();
      const inCode = ev.target && ev.target.closest && ev.target.closest('.cr-root');
      const act = k === 's' ? () => this.saveSessionFile() : k === 'q' ? () => this.quit() : k === 'o' && !inCode ? () => this.openSessionFile() : null;
      if (act) {
        ev.preventDefault();
        act();
        return;
      }
    }
    // 置き場所の出し入れ（VS Code と同じキー）。Ctrl+B は Vim の「1 画面上へ」と重なるので、コードの欄の外でだけ
    if (ev.ctrlKey && !ev.shiftKey && !ev.metaKey && !this.solo) {
      const k = ev.key.toLowerCase();
      const inCode = ev.target && ev.target.closest && ev.target.closest('.cr-root');
      const r = ev.altKey && k === 'b' ? 'right' : !ev.altKey && k === 'j' ? 'bottom' : !ev.altKey && k === 'b' && !inCode ? 'left' : '';
      if (r) {
        ev.preventDefault();
        this.toggleRegion(r);
        return;
      }
    }
    // Alt+数字 で調査のタブ、Ctrl+PageDown / Ctrl+PageUp で隣の調査
    if (this.invs.length > 1 && !ev.shiftKey) {
      const open = this.invs // 一覧の並びのまま（Alt+数字は一覧に出している番号）;
      if (ev.altKey && !ev.ctrlKey && /^[1-9]$/.test(ev.key) && open[Number(ev.key) - 1]) {
        ev.preventDefault();
        this.switchInv(open[Number(ev.key) - 1].id);
        return;
      }
      if (ev.ctrlKey && !ev.altKey && (ev.key === 'PageDown' || ev.key === 'PageUp')) {
        ev.preventDefault();
        const i = open.findIndex((x) => x.id === this.inv);
        const next = open[(i + (ev.key === 'PageDown' ? 1 : -1) + open.length) % open.length];
        if (next) this.switchInv(next.id);
        return;
      }
    }
    const tag = (ev.target && ev.target.tagName) || '';
    if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && (ev.key === 'F' || ev.key === 'f') && !(ev.target && ev.target.closest && ev.target.closest('.cr-root'))) {
      ev.preventDefault();
      this.openSearch();
      return;
    }
    // Ctrl+F: コードの欄が出ていればそこで探す、無ければ図の名前の検索へ（コードの中ではコードが受け取る）
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && (ev.key === 'f' || ev.key === 'F') && !(ev.target && ev.target.closest && ev.target.closest('.cr-root'))) {
      ev.preventDefault();
      if (this.codeShown && this.codeView.reader && this.codeView.reader.doc) {
        this.codeView.reader.focus();
        this.codeView.reader.runCommand('find');
      } else this.finder.open();
      return;
    }
    // Ctrl+P: 上の検索欄（ファイル・シンボル・図の関数・主張）。コードの中ではコードの欄が同じ欄を開く
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && (ev.key === 'p' || ev.key === 'P') && !(ev.target && ev.target.closest && ev.target.closest('.cr-root')) && ev.target !== this.searchInput) {
      ev.preventDefault();
      this.finder.open();
      return;
    }
    if (/INPUT|TEXTAREA|SELECT/.test(tag)) {
      // 検索欄などは Esc で抜ける。コードの欄の入力はコードが Esc を使う（ピークを閉じる・選択を外す）
      if (ev.key === 'Escape' && !(ev.target.closest && ev.target.closest('.cr-root'))) ev.target.blur();
      return;
    }
    if (ev.altKey && this.codeShown && this.isShown('graph') && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
      ev.preventDefault();
      if (ev.key === 'ArrowLeft') this.codeView.back();
      else this.codeView.forward();
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === '?') {
      ev.preventDefault();
      openHelp();
    } else if (ev.key === '/') {
      ev.preventDefault();
      this.finder.open();
    } else if (ev.key === 'Escape') {
      // フォーカスがコードの外にあっても、開いているピークを先に閉じる
      const rd = this.codeShown && this.codeView.reader;
      if (rd && rd.peekWidget) rd.closePeek();
      else if (this.sel) this.select(null);
      else this.clearHighlights();
    } else if (this.explainKeyView(ev) && ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' ', 'f', 'c', 'C', 'p'].includes(ev.key)) {
      ev.preventDefault();
      const exv = this.explainKeyView(ev);
      if (ev.key === 'f') exv.fit();
      else if (ev.key === 'p') exv.togglePlay();
      else if (ev.key === 'c') exv.nextCallout();
      else if (ev.key === 'C') this.codeView.toggleAllCallouts();
      else exv.step(['ArrowRight', 'PageDown', ' '].includes(ev.key) ? 1 : -1);
    } else if (ev.key === 'f' && this.graphView) {
      this.fitGraph();
    } else if (/^[1-9]$/.test(ev.key) && TABS[Number(ev.key) - 1] && this.model) {
      this.setTab(TABS[Number(ev.key) - 1][0]);
    }
  }

  // ---- 人の判断 ----

  reviewKey() {
    return `agentfindings.review:${this.model.title}`;
  }

  loadReview() {
    const base = { agentfindings: 'review/1', title: this.model.title, general: '', claims: {}, questions: {}, nodes: {}, scenes: {}, checked: {}, lines: {}, updated: '' };
    const fromModel = this.model.review;
    let local = null;
    try {
      local = JSON.parse(localStorage.getItem(this.reviewKey()) || 'null');
    } catch (e) {
      local = null;
    }
    // ファイルの判断を土台にし、この画面で後から付けたものを上に重ねる
    const r = { ...base, ...(fromModel || {}), claims: { ...((fromModel && fromModel.claims) || {}) }, questions: { ...((fromModel && fromModel.questions) || {}) }, nodes: { ...((fromModel && fromModel.nodes) || {}) }, scenes: { ...((fromModel && fromModel.scenes) || {}) }, checked: { ...((fromModel && fromModel.checked) || {}) }, lines: { ...((fromModel && fromModel.lines) || {}) } };
    if (local && (!fromModel || (local.updated || '') >= (fromModel.updated || ''))) {
      Object.assign(r.claims, local.claims || {});
      Object.assign(r.questions, local.questions || {});
      Object.assign(r.nodes, local.nodes || {});
      // 見た印: この画面で外したものは消す
      if (local.checked) r.checked = { ...local.checked };
      if (local.lines) r.lines = { ...local.lines };
      if (local.verdict) r.verdict = local.verdict;
      else delete r.verdict;
      // 場面: この画面で戻した（空にした）ものは消す
      for (const [k, v] of Object.entries(local.scenes || {})) {
        if (v && (v.hidden || v.title || v.verdict)) r.scenes[k] = v;
        else delete r.scenes[k];
      }
      if (local.general) r.general = local.general;
      r.updated = local.updated || r.updated;
    }
    return r;
  }

  getReview() {
    return this.review;
  }

  saveReview() {
    this.review.updated = new Date().toISOString();
    this.review.agentfindings = 'review/1';
    this.review.title = this.model.title;
    try {
      localStorage.setItem(this.reviewKey(), JSON.stringify(this.review));
    } catch (e) {
      /* 保存できなくても画面は動かす */
    }
    if (this.config.live) {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => {
        fetch(`/review${this.inv ? `?inv=${encodeURIComponent(this.inv)}` : ''}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(this.review, null, 2) })
          .then((r) => toast(r.ok ? '人の判断を保存した（agentfindings.review.json）' : '保存できなかった'))
          .catch(() => toast('保存できなかった'));
      }, 400);
    }
  }

  // 「自分で確かめたほうがいい所」の見た印。項目の文から作るキーで覚えるので、理由や数が変われば
  // 別の項目になり、印は外れる（見たあとで中身が変わったものを、見たことにしない）
  isChecked(item) {
    return !!this.review.checked[attentionKey(item)];
  }

  toggleChecked(item) {
    const k = attentionKey(item);
    if (this.review.checked[k]) delete this.review.checked[k];
    else this.review.checked[k] = { text: item.text, at: new Date().toISOString() };
    this.saveReview();
  }

  setReviewClaim(id, patch) {
    const cur = this.review.claims[id] || { verdict: '', comment: '' };
    // 判断を付けたときの主張の文も残す（あとで書き換わったら、見直す印を出す）
    const c = this.model.investigation && this.model.investigation.claims.find((x) => x.id === id);
    this.review.claims[id] = { ...cur, ...patch, ...(c ? { text: c.text } : {}), at: new Date().toISOString() };
    this.saveReview();
    if (this.isShown('summary')) {
      const old = document.getElementById(`claim-${id}`);
      const c = this.model.investigation.claims.find((x) => x.id === id);
      if (old && c) {
        // キーで付けたときは、置き換えた行にフォーカスを戻す（続けて j / k で進めるように）
        const had = document.activeElement === old;
        const row = claimRow(this, c);
        old.replaceWith(row);
        if (had) row.focus({ preventScroll: true });
      }
    }
    if (this.sel && this.sel.type === 'claim') this.renderPassport();
  }

  setReviewQuestion(id, answer) {
    if (answer) this.review.questions[id] = { answer, at: new Date().toISOString() };
    else delete this.review.questions[id];
    this.saveReview();
  }

  setReviewNode(key, comment) {
    if (comment) this.review.nodes[key] = { comment, at: new Date().toISOString() };
    else delete this.review.nodes[key];
    this.saveReview();
  }

  // 解説の場面に人が付けたこと: 隠す・名前・意図と違う（とその説明）。空になったら消す
  setReviewScene(key, patch) {
    const cur = this.review.scenes[key] || {};
    const next = { ...cur, ...patch, at: new Date().toISOString() };
    const keep = {};
    if (next.hidden) keep.hidden = true;
    if (next.title) keep.title = next.title;
    if (next.verdict) {
      keep.verdict = next.verdict;
      if (next.comment) keep.comment = next.comment;
    }
    // 戻したことも、ほかの窓とファイルに伝わるよう空のまま残す（読むときは空を無視する）
    this.review.scenes[key] = Object.keys(keep).length ? { ...keep, at: next.at } : { at: next.at };
    this.saveReview();
    if (this.solo) this.toOpener({ type: 'review' });
    this.redrawExplain();
  }

  // 人の判断が変わったので、出している解説を描き直す
  redrawExplain() {
    if (this.explainView && this.isShown('explain')) this.explainView.render(this.explainView.side);
  }

  // 結論を信じるか（{ value: 'trust' | 'caveats' | 'distrust', comment } か、null で外す）
  setReviewVerdict(v) {
    if (v) this.review.verdict = { ...v, at: new Date().toISOString() };
    else delete this.review.verdict;
    this.saveReview();
  }

  // コードの行への人のメモ（null で消す）
  setLineNote(key, note) {
    if (note) this.review.lines[key] = { ...note, at: new Date().toISOString() };
    else delete this.review.lines[key];
    this.saveReview();
    if (this.isShown('summary')) this.renderViewEl('summary');
  }

  setReviewGeneral(text) {
    this.review.general = text;
    this.saveReview();
  }

  // ---- 書き出し ----

  // 窓の題名: 短く「調査（フォルダ名） — AgentFindings」。調査の題（問いの文）は上の帯に出ているので、二重に長く出さない。
  // 調査が 1 つ（フォルダを直接開いた）なら題の頭だけ。別の窓は、何のビューかを頭に付ける
  updateDocTitle() {
    const inv = this.invs.find((x) => x.id === this.inv);
    const name = inv && inv.name && inv.name !== '.' ? inv.name : this.model ? clip(this.model.title || '', 40) : '';
    const view = this.solo ? `${(this.wb.views.get(this.solo) || {}).title || ''}`.replace(/（.*$/, '') : '';
    document.title = [view, name, 'AgentFindings'].filter(Boolean).join(' — ');
  }

  // ---- コードのフォルダ（調査ごと） ----

  // サーバーに、いまの調査のコードのフォルダを聞く。変わっていたら、コードの欄などを作り直す
  async loadRoot() {
    if (!this.config.live) return null;
    let info = null;
    try {
      info = await (await fetch(this.codeView.inv('/root'), { cache: 'no-store' })).json();
    } catch {
      return null;
    }
    // 最初の 1 回は、開いたときのフォルダ（画面に埋めた名前）と比べる。同じなら作り直さない
    const changed = this.rootInfo ? this.rootInfo.path !== info.path : (info.name || '') !== (this.config.sourceName || '');
    this.rootInfo = info;
    this.config.source = !!info.ok;
    this.config.sourceName = info.name || '';
    if (this.model && info.path) this.model.root = info.path;
    if (changed) this.codeView.rootChanged();
    this.renderTrust();
    // 図が空のときの案内は、コードのフォルダがあるかで変わる
    if (this.model && !this.model.nodes.length && this.isShown('graph')) this.renderViewEl('graph');
    return info;
  }

  // 「コードのフォルダを開く」: フォルダの場所を書いて選ぶ（この serve の間だけ。調査の記録は書き換えない）
  pickRoot() {
    if (!this.config.live) {
      toast('コードのフォルダは、agentfindings open <フォルダ> で開いたときに選べる');
      return;
    }
    const info = this.rootInfo || {};
    const from = { picked: '画面で選んだ', record: '調査の記録に書かれた', option: '--root で渡した' }[info.from] || '';
    const input = h('input', { type: 'text', class: 'root-input', value: info.path || '', placeholder: '例: C:/work/openssl', 'aria-label': 'コードのフォルダ' });
    const msg = h('div', { class: 'small root-msg' });
    const close = () => box.remove();
    const go = async (path) => {
      msg.textContent = '開いている…';
      try {
        const r = await fetch(this.codeView.inv('/root'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) });
        const v = await r.json();
        if (!r.ok) {
          msg.textContent = v.error || '開けなかった';
          return;
        }
        close();
        await this.loadRoot();
        toast(v.ok ? `コードのフォルダ: ${v.path}${v.index ? `（索引 ${v.index}）` : '（索引が無い。定義へ移る・シンボルは索引を作ると使える）'}` : 'コードのフォルダを外した');
      } catch (e) {
        msg.textContent = `開けなかった: ${e.message || e}`;
      }
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') go(input.value);
      else if (ev.key === 'Escape') close();
    });
    const box = h('div', { class: 'root-dialog', role: 'dialog', 'aria-label': 'コードのフォルダを開く' },
      h('div', { class: 'root-card' },
        h('h2', null, 'コードのフォルダを開く'),
        h('p', { class: 'small dim' }, `この調査（${(this.invs.find((x) => x.id === this.inv) || {}).title || this.model?.title || ''}）で読むコードのフォルダ。ファイル一覧・シンボル・コードの欄・定義へ移るが、このフォルダを読む。`),
        info.path ? h('p', { class: 'small' }, `いま: ${info.path}（${from}）${info.index ? ` 索引 ${info.index}` : ' 索引なし'}`) : h('p', { class: 'small' }, 'いま: コードのフォルダは無い'),
        info.recorded && !info.recordedHere ? h('p', { class: 'small dim' }, `調査の記録に書かれたフォルダ ${info.recorded} は、この PC に無い`) : null,
        input,
        msg,
        h('div', { class: 'root-row' },
          info.from === 'picked' ? h('button', { class: 'btn', onclick: () => go('') }, '選んだのをやめる') : null,
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn', onclick: close }, 'やめる'),
          h('button', { class: 'btn primary', onclick: () => go(input.value) }, '開く'))));
    box.addEventListener('mousedown', (ev) => {
      if (ev.target === box) close();
    });
    document.body.appendChild(box);
    input.focus();
    input.select();
  }

  // ---- 上のメニュー ----

  fileMenuItems() {
    const has = !!this.model;
    const r = this.rootInfo;
    const live = this.config.live && !this.solo;
    return [
      live ? { label: 'セッションを保存…', key: 'Ctrl+S', title: '見ていた状態（調査・タブ・解説の場面・図の位置・コードの場所・並び・行の印）を好きな場所にファイルで残す。agentfindings open そのファイル で続きから開ける', run: () => this.saveSessionFile() } : null,
      live ? { label: 'セッションを開く…', key: 'Ctrl+O', title: '保存したセッション（*.afsession.json）から続ける。同じフォルダのものだけ（別のフォルダなら agentfindings open で開く）', run: () => this.openSessionFile() } : null,
      live ? ['-'] : null,
      ['ファイルを足す…', () => this.pickFiles(), 'ツールの出力（JSON・Mermaid）や調査の記録。画面へドロップしてもよい'],
      this.config.live ? ['コードのフォルダを開く…', () => this.pickRoot(), r && r.path ? `いま: ${r.path}` : 'いま: 無い（調査ごとに選べる）'] : null,
      ['-'],
      has ? { label: '書き出す', items: [
        ['図（SVG）', () => this.exportSVG(), '確かさの印と凡例を付けたまま'],
        ['図（PNG）', () => this.exportPNG(), '同じものを画像で'],
        ['まとめ（Markdown）', () => downloadText(`${this.fileBase()}.md`, modelToMarkdown(this.model), 'text/markdown;charset=utf-8'), 'PR の説明やメモに貼る'],
        ['-'],
        ['人の判断（JSON）', () => downloadText('agentfindings.review.json', JSON.stringify(this.review, null, 2), 'application/json'), '次の build の入力に入れるとエージェントが読める'],
        ['画面のデータ（JSON）', () => downloadText(`${this.fileBase()}.model.json`, JSON.stringify(this.model, null, 2), 'application/json'), 'ほかの道具や調べ物で読む用'],
      ] } : null,
      ['-'],
      ['印刷…', () => window.print(), '概要などの紙面'],
      live ? ['-'] : null,
      live ? { label: '終了', key: 'Ctrl+Q', title: '見ていた状態を覚えてから閉じる。次に同じフォルダを開くと続きから', run: () => this.quit() } : null,
    ];
  }

  // 「表示」: 1 行 1 項目、ショートカットは右端、まとまりはサブメニュー（VS Code と同じ形）
  viewMenuItems() {
    const st = this.wb.state;
    const dark = document.documentElement.dataset.theme !== 'light';
    // ビューの出し入れ。ショートカットは、そのビューがいつもの置き場所にあるときだけ出す（キーは置き場所を出し入れする）
    const view = (id, label, region, key) => ({ label, checked: this.isShown(id), key: this.wb.regionOf(id) === region ? key : '', run: () => (this.isShown(id) ? this.wb.hide(id) : this.reveal(id)) });
    const font = codeFontSize() || CODE_FONT.base;
    return [
      { label: dark ? '明るい表示にする' : '暗い表示にする', run: () => this.toggleTheme() },
      ['-'],
      { label: '左の欄', checked: !st.closed.left, key: 'Ctrl+B', run: () => (st.closed.left ? this.wb.activate(st.active.left || 'files') : this.wb.close('left')) },
      view('code', 'コード', 'bottom', 'Ctrl+J'),
      view('details', '詳細', 'right', 'Ctrl+Alt+B'),
      this.model && !this.solo ? { label: '真ん中のタブ', items: this.tabMenuItems() } : null,
      ['-'],
      this.config.live ? { label: 'コードの文字', detail: `${font}px`, items: [
        { label: '大きく', key: 'Ctrl+ホイール', run: () => this.setCodeFont(font + 1) },
        { label: '小さく', run: () => this.setCodeFont(font - 1) },
        { label: '元の大きさに戻す', detail: `${CODE_FONT.base}px`, disabled: !codeFontSize(), run: () => this.setCodeFont(0) },
      ] } : null,
      this.config.live ? { label: 'コードを Vim のキーで動かす', checked: this.codeView.keymapName === 'vim', title: '下の端の「キー」でも切り替えられる', run: () => this.codeView.toggleKeymap() } : null,
      ['-'],
      { label: '並びを最初に戻す', title: 'すべてのビューを最初の置き場所と大きさに戻す', run: () => this.wb.reset() },
    ];
  }

  toggleExport() {
    const m = this.exportMenu;
    clearEl(m);
    const item = (title, sub, fn) => h('button', { onclick: () => { m.hidden = true; fn(); } }, title, h('span', { class: 'sub' }, sub));
    m.append(
      item('図を SVG で', '確かさの印と凡例を付けたまま', () => this.exportSVG()),
      item('図を PNG で', '同じものを画像で', () => this.exportPNG()),
      item('まとめを Markdown で', 'PR の説明やメモに貼る', () => downloadText(`${this.fileBase()}.md`, modelToMarkdown(this.model), 'text/markdown;charset=utf-8')),
      item('人の判断（JSON）', '次の build の入力に入れるとエージェントが読める', () => downloadText('agentfindings.review.json', JSON.stringify(this.review, null, 2), 'application/json')),
      item('画面のデータ（JSON）', 'ほかの道具や調べ物で読む用', () => downloadText(`${this.fileBase()}.model.json`, JSON.stringify(this.model, null, 2), 'application/json')),
      item('印刷', '概要などの紙面', () => window.print())
    );
    m.hidden = !m.hidden;
  }

  fileBase() {
    return (this.model.title || 'agentfindings').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
  }

  exportHeader() {
    const lines = [{ text: freshnessLine(this.model), warn: this.model.freshness.state !== 'fresh' }, { text: trustLine(this.model) }];
    if (this.focus && this.focus.label) lines.push({ text: `強調: ${this.focus.label}` });
    if (this.reachState) lines.push({ text: `${this.reachState.dir === 'up' ? '呼ぶ側' : '呼ばれる側'}をたどって強調（矢印をたどっただけ。壊れる範囲の全部ではない）` });
    if (this.hiddenDocs.size) lines.push({ text: `非表示にした入力が ${this.hiddenDocs.size} 個ある`, warn: true });
    if (this.hiddenTrivial) lines.push({ text: `小さな関数 ${this.hiddenTrivial} 個は描いていない`, warn: true });
    if (this.hiddenByCore) lines.push({ text: `要点だけを描いた。ほかの ${this.hiddenByCore} 個のノードは描いていない`, warn: true });
    return { title: this.model.title, lines };
  }

  ensureGraph() {
    this.reveal('graph');
    return this.graphView;
  }

  exportSVG() {
    const gv = this.ensureGraph();
    if (!gv) return;
    downloadText(`${this.fileBase()}.svg`, gv.exportSVG(this.exportHeader()), 'image/svg+xml');
  }

  exportPNG() {
    const gv = this.ensureGraph();
    if (!gv) return;
    const svgText = gv.exportSVG(this.exportHeader());
    const blob = new Blob([svgText], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(2, 16000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const ctx = c.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? downloadBlob(`${this.fileBase()}.png`, b) : toast('PNG にできなかった')), 'image/png');
    };
    img.onerror = () => toast('PNG にできなかった');
    img.src = url;
  }

  toggleTheme() {
    const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    localStorage.setItem('agentfindings.theme', t);
    this.codeView.setTheme(t);
    this.symbolPane.setTheme(t);
    for (const pin of this.pins.values()) pin.setTheme(t);
    if (this.finder.preview) this.finder.preview.setTheme(t);
    if (this.model) this.renderView();
    // 解説を横や下に置いていても、HTML の図に新しい明るさを渡す
    this.redrawExplain();
  }

  // ---- 入力を足す ----

  pickFiles() {
    this.fileInput.value = '';
    this.fileInput.click();
  }

  async addFiles(files) {
    // 画面の中に全部は入っていない大きな入力があると、作り直すとその入力が消える。黙って消さない
    const cut = this.model ? this.model.docs.filter((d) => d.rawCut) : [];
    if (cut.length) {
      toast(`${cut.map((d) => d.name).join('、')} は大きくて全文がこの画面に無いので、ファイルを足せない。CLI の build で一緒に読み込んでほしい`);
      return;
    }
    const texts = await Promise.all(files.map((f) => f.text().then((t) => ({ name: f.name, text: t }))));
    const docs = [];
    let i = 0;
    if (this.model) for (const d of this.model.docs) docs.push(normalizeText(`d${i++}`, d.name, d.rawText, { assets: d.assets }));
    for (const t of texts) docs.push(normalizeText(`d${i++}`, t.name, t.text));
    const model = buildModel(docs, { generated: new Date().toISOString(), root: this.model ? this.model.root : '', title: this.model ? this.model.titleOverride : '' });
    this.load(model);
    toast(`${texts.length} 個の入力を足した`);
  }

  showDrop() {
    this.wb.activate('summary');
    clearEl(this.viewEls.summary);
    this.viewEls.summary.appendChild(
      h('div', { class: 'drop' },
        h('h2', null, 'ファイルをここへドロップ'),
        h('p', null, 'コードを読む CLI の --json の出力、--format mermaid の出力、調査の記録（agentfindings investigation）を、ここへドロップするか、選ぶ。'),
        h('p', { class: 'small' }, 'ファイルはこのブラウザの中で読むだけで、どこにも送らない。'),
        h('button', { class: 'btn', onclick: () => this.pickFiles() }, 'ファイルを選ぶ'))
    );
    this.titleEl.textContent = 'AgentFindings';
  }

  // ---- ライブ更新 ----

  connectLive() {
    let es;
    const connect = () => {
      es = new EventSource('/events');
      const data = (ev) => {
        try {
          return JSON.parse(ev.data);
        } catch {
          return { error: String(ev.data || '') };
        }
      };
      es.addEventListener('model', (ev) => {
        const d = data(ev);
        // 開いていない調査が変わったときは、タブに印を付けるだけ（見ている画面は動かさない）
        if (d.inv && this.inv && d.inv !== this.inv) {
          this.invFresh.add(d.inv);
          this.invError.delete(d.inv);
          this.renderInvTabs();
          return;
        }
        this.invError.delete(this.inv);
        fetch(`/model.json${this.inv ? `?inv=${encodeURIComponent(this.inv)}` : ''}`, { cache: 'no-store' })
          .then((r) => r.json())
          .then((m) => {
            this.load(m, true);
            toast('入力が変わったので読み直した');
          })
          .catch(() => toast('読み直せなかった'));
      });
      es.addEventListener('list', (ev) => {
        const d = data(ev);
        if (!Array.isArray(d.investigations)) return;
        const before = new Set(this.invs.map((x) => x.id));
        this.invs = d.investigations;
        const added = this.invs.filter((x) => !before.has(x.id));
        for (const x of added) {
          this.invFresh.add(x.id);
          this.invClosed.delete(x.id);
        }
        if (added.length) toast(`調査が増えた: ${added.map((x) => x.title).join('、')}（上のタブ）`);
        if (this.inv && !this.invs.some((x) => x.id === this.inv)) toast('見ている調査のフォルダが無くなった。いま見えているのは前の内容');
        this.renderInvTabs();
      });
      es.addEventListener('builderror', (ev) => {
        const d = data(ev);
        if (d.inv && this.inv && d.inv !== this.inv) {
          this.invError.set(d.inv, d.error || '');
          this.renderInvTabs();
          return;
        }
        if (this.liveDot) this.liveDot.classList.add('off');
        clearEl(this.bannerEl);
        this.bannerEl.appendChild(h('div', { class: 'banner stale', role: 'alert' }, h('span', { class: 'tag' }, 'エラー'), h('span', null, `入力を読み直せなかった（${d.error || ''}）。いま見えているのは前の内容`)));
      });
      es.onopen = () => this.liveDot && this.liveDot.classList.remove('off');
      es.onerror = () => {
        if (this.liveDot) this.liveDot.classList.add('off');
      };
    };
    connect();
  }

  // ---- 調査のタブ ----

  // 調査の切り替え: 今の調査の題のボタンを押すと、縦の一覧が出る（調査が 1 つなら題だけ）
  renderInvTabs() {
    const el = this.invTabsEl;
    if (!el) return;
    clearEl(el);
    el.hidden = this.invs.length < 2;
    if (el.hidden) return;
    const cur = this.invs.find((x) => x.id === this.inv) || this.invs[0];
    const others = this.invs.filter((x) => x.id !== this.inv);
    const fresh = others.some((x) => this.invFresh.has(x.id));
    const bad = others.some((x) => x.error || this.invError.get(x.id));
    el.appendChild(h('button', { class: 'inv-pick', 'aria-haspopup': 'menu', title: `${cur.title}${cur.question ? `\n問い: ${cur.question}` : ''}\nフォルダ: ${cur.name}\n押すと調査を切り替える（Alt+1〜9）`, onclick: (ev) => this.invMenu(ev) },
      h('span', { class: 'inv-pick-label' }, '調査'),
      h('span', { class: 'inv-title' }, cur.title),
      fresh ? h('span', { class: 'inv-dot', title: 'ほかの調査が、開いていない間に増えた・変わった' }) : null,
      bad ? h('span', { class: 'inv-err', title: '読めなかった調査がある' }, '!') : null,
      h('span', { class: 'inv-count' }, `${this.invs.indexOf(cur) + 1}/${this.invs.length}`),
      uiIcon('down', 12)));
  }

  invMenu(ev) {
    const r = ev.currentTarget.getBoundingClientRect();
    popMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left, clientY: r.bottom + 2 }, this.invs.map((x, i) => {
      const err = x.error || this.invError.get(x.id);
      const changed = this.invFresh.has(x.id) && x.id !== this.inv;
      return { label: x.title, checked: x.id === this.inv, detail: err ? '読めなかった' : changed ? '変わった' : '', key: i < 9 ? `Alt+${i + 1}` : '', title: [x.name, err ? `読めなかった: ${err}` : ''].filter(Boolean).join(' · '), run: () => this.switchInv(x.id) };
    }));
  }

  saveClosed() {
    try {
      localStorage.setItem('agentfindings.closedInv', JSON.stringify([...this.invClosed]));
    } catch {
      /* 覚えられなくてもよい */
    }
  }

  closeInv(id) {
    const open = this.invs.filter((x) => !this.invClosed.has(x.id));
    if (open.length <= 1) return;
    this.invClosed.add(id);
    this.saveClosed();
    if (id === this.inv) {
      const i = open.findIndex((x) => x.id === id);
      const next = open[i + 1] || open[i - 1];
      if (next) this.switchInv(next.id);
    } else this.renderInvTabs();
  }

  // 見ていた状態を覚える（タブを戻したときに続きから見られるように）
  snapshotInv() {
    const gv = this.graphView;
    const r = this.codeView.reader;
    const at = r && r.doc ? r.getCursor() : null;
    return {
      tab: this.tab, tabOpts: this.tabOpts, sel: this.sel, focus: this.focus, reachState: this.reachState, routeEdges: this.routeEdges,
      edgeFilter: this.edgeFilter, hiddenDocs: this.hiddenDocs, coreOnly: this.coreOnly, forceShow: this.forceShow, passBack: this.passBack,
      hideTrivial: this.hideTrivial, showCuts: this.showCuts, showFrontier: this.showFrontier, labels: this.labels, dir: this.dir,
      view: gv ? { k: gv.k, tx: gv.tx, ty: gv.ty, fitted: gv.fitted } : null,
      code: r && r.uri ? { file: r.uri, line: at ? at.line : 1 } : null,
      explainPos: this.explainView && this.explainView.pos ? this.explainView.pos() : this.explainPos || null,
      codeRoot: this.rootInfo && this.rootInfo.from === 'picked' ? this.rootInfo.path : '',
    };
  }

  async switchInv(id) {
    if (!id || id === this.inv || this.switching) return;
    this.switching = true;
    try {
      const r = await fetch(`/model.json?inv=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const m = await r.json();
      if (!r.ok || m.error) {
        toast(`開けなかった: ${m.error || r.status}`);
        return;
      }
      if (this.inv && this.model) this.invState.set(this.inv, this.snapshotInv());
      this.inv = id;
      this.invFresh.delete(id);
      this.applyInvState(this.invState.get(id), m);
    } catch (e) {
      toast(`開けなかった: ${e && e.message}`);
    } finally {
      this.switching = false;
    }
  }

  // 覚えていた見ていた状態（無ければ最初の状態）で、調査を描く。調査の切り替えと、セッションを開いたときに使う
  applyInvState(st, m) {
    Object.assign(this, {
      tab: this.solo ? 'explain' : st ? st.tab : this.config.source ? 'graph' : 'summary', tabOpts: st ? st.tabOpts : {}, sel: st ? st.sel : null,
      focus: st ? st.focus : null, reachState: st ? st.reachState : null, routeEdges: st ? st.routeEdges : null, edgeFilter: st ? st.edgeFilter : null,
      hiddenDocs: st ? st.hiddenDocs : new Set(), coreOnly: st ? st.coreOnly : undefined, forceShow: st ? st.forceShow : new Set(), passBack: st ? st.passBack : null,
      hideTrivial: st ? st.hideTrivial : false, showCuts: st ? st.showCuts : true, showFrontier: st ? st.showFrontier : true, labels: st ? st.labels : false, dir: st ? st.dir : 'LR',
      partialView: null,
    });
    if (st && st.explainPos) this.explainPos = st.explainPos;
    // コードの欄は、前の調査の印を消してから、覚えていた場所か新しい調査の対象を開く
    this.codeView.cur = null;
    this.codeView.callsShown = false;
    this.load(m);
    // 調査ごとにコードのフォルダが違うので、聞き直す
    this.loadRoot();
    this.codeView.reset();
    const subject = m.nodes.find((x) => x.roles.includes('subject') && x.file && !x.ambiguous) || m.nodes.find((x) => x.file && !x.ambiguous);
    const code = st && st.code ? st.code : subject ? { file: subject.file, line: subject.line || 1 } : null;
    if (code && this.config.source) this.codeView.open(code.file, code.line);
    if (st && st.view && this.graphView) {
      requestAnimationFrame(() => {
        const gv = this.graphView;
        if (!gv) return;
        if (st.view.fitted) gv.fit();
        else {
          gv.k = st.view.k;
          gv.tx = st.view.tx;
          gv.ty = st.view.ty;
          gv.fitted = false;
          // 覚えたときと欄の大きさが違えば、図の外の空白を見せすぎないように寄せる
          gv.clampView(gv.svg.getBoundingClientRect());
          gv.applyTransform();
        }
      });
    }
    this.renderInvTabs();
    this.writeHash();
    // 画面で選んでいたコードのフォルダ（serve の間だけ覚えるもの）を、セッションから戻す
    if (st && st.codeRoot && this.config.live) this.restoreCodeRoot(st.codeRoot);
  }

  async restoreCodeRoot(path) {
    const info = this.rootInfo || (await this.loadRoot()) || {};
    if (sameFolderKey(info.path) === sameFolderKey(path)) return;
    try {
      const r = await fetch(this.codeView.inv('/root'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) });
      if (r.ok) await this.loadRoot();
    } catch {
      /* 戻せなくても、いまのコードのフォルダで見られる */
    }
  }

  // ---- セッション（見ていた状態を残して、あとで続きから開く） ----
  // 窓を閉じても、同じフォルダを次に開けば続きから（この PC の中に自動で覚える）。
  // 「セッションを保存」で好きな場所にファイルとして残し、`agentfindings open そのファイル` か「セッションを開く」で戻る

  get sessionKey() {
    return this.config.live && this.config.folder ? `agentfindings.session:${sameFolderKey(this.config.folder)}` : '';
  }

  sessionObject() {
    const states = {};
    for (const [id, st] of this.invState) states[id] = stateToPlain(st);
    if (this.model) states[this.inv || ''] = stateToPlain(this.snapshotInv());
    const json = (k) => {
      try {
        return JSON.parse(localStorage.getItem(k) || 'null');
      } catch {
        return null;
      }
    };
    return {
      agentfindings: SESSION_FORMAT,
      saved: new Date().toISOString(),
      folder: this.config.folder || '',
      root: this.config.rootOption || '',
      inv: this.inv || '',
      states,
      layout: json('agentfindings.layout'),
      marks: { lineMarks: json('agentfindings.lineMarks') || [], highlights: json('agentfindings.highlights') || [], rulers: json('agentfindings.rulers') || [] },
      closedInv: [...this.invClosed],
    };
  }

  // この PC の中に、フォルダごとに覚える（数秒ごとと、窓を閉じるとき）
  autosaveSession() {
    const key = this.sessionKey;
    if (!key || this.solo || !this.model) return;
    const s = this.sessionObject();
    const v = JSON.stringify({ ...s, saved: '' });
    if (v === this.lastSession) return;
    this.lastSession = v;
    try {
      localStorage.setItem(key, JSON.stringify(s));
    } catch {
      /* 覚えられなくても画面は動く */
    }
  }

  // 覚えていた・開いたセッションの状態を戻す（起動のとき）
  restoreSession(sess) {
    if (!sess || !this.model) return;
    for (const [id, p] of Object.entries(sess.states || {})) {
      const st = plainToState(p);
      if (st && (id === '' || this.invs.some((x) => x.id === id) || id === this.inv)) this.invState.set(id, st);
    }
    const want = sess.inv && this.invs.some((x) => x.id === sess.inv) ? sess.inv : this.inv;
    if (want !== this.inv) this.switchInv(want);
    else if (this.invState.has(this.inv || '')) this.applyInvState(this.invState.get(this.inv || ''), this.model);
  }

  saveSessionFile() {
    if (!this.config.live) {
      toast('セッションは、agentfindings open <フォルダ> で開いたときに保存できる');
      return;
    }
    downloadText(sessionFileName(this.config.folder), JSON.stringify(this.sessionObject(), null, 2), 'application/json');
  }

  openSessionFile() {
    const input = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      let sess = null;
      try {
        sess = cleanSession(JSON.parse(await f.text()));
      } catch {
        sess = null;
      }
      if (!sess) return toast('セッションのファイル（*.afsession.json）ではない');
      if (sameFolderKey(sess.folder) !== sameFolderKey(this.config.folder)) {
        toast(`別のフォルダのセッション（${sess.folder}）。agentfindings open "${f.name}" で開く`);
        return;
      }
      applySessionStorage(sess);
      this.wb.load();
      this.wb.refresh();
      this.restoreSession(sess);
      toast(`セッションを開いた（${sess.saved ? new Date(sess.saved).toLocaleString('ja-JP') : ''} に保存したもの）`);
    });
    document.body.appendChild(input);
    input.click();
  }

  // 終わる: 覚えてから窓を閉じる（専用の窓なら窓に頼む。ブラウザではタブを閉じられないことがある）
  quit() {
    this.autosaveSession();
    if (window.__agentfindingsHost === 'window' && window.chrome && window.chrome.webview) window.chrome.webview.postMessage('close');
    else {
      window.close();
      toast('ブラウザのタブは、ブラウザで閉じる（見ていた状態は覚えた）');
    }
  }

  // ---- URL の # ----

  readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const tab = p.get('tab');
    // #pane=ビュー: そのビューだけを出す別の窓
    const pane = p.get('pane') || '';
    // 固定したコードの窓: #pane=pin-番号&pin=ファイル:行
    const pinAt = /^(.+):(\d+)$/.exec(p.get('pin') || '');
    if (/^pin-\d+$/.test(pane) && pinAt && !this.pins.has(pane)) this.addPin(pane, { uri: pinAt[1], line: Number(pinAt[2]), name: p.get('pn') || '' });
    this.solo = this.wb.views.has(pane) ? pane : '';
    // まとめて出した窓: #group=概要,図,… （出したビューの組。pane はそのうち最初に見せるもの）
    const group = (p.get('group') || '').split(',').filter((x) => this.wb.views.has(x) && !/^pin-/.test(x));
    this.soloIds = new Set(this.solo ? (group.includes(this.solo) ? group : [this.solo]) : []);
    const ex = /^(\d+)\.(\d+)\.(\d+)$/.exec(p.get('ex') || '');
    if (ex) this.explainPos = { i: Number(ex[1]), s: Number(ex[2]), step: Number(ex[3]) };
    if (this.solo) this.tab = this.solo;
    else if (tab && TABS.some(([id]) => id === tab)) this.tab = tab;
    // コードの木があるときは、図とコードの欄から始める
    else if (this.config.source) this.tab = 'graph';
    this.pendingHash = { tab: this.tab, node: p.get('node') };
    this.pendingInv = p.get('inv') || '';
  }

  writeHash() {
    if (this.solo) {
      const pos = this.soloIds.has('explain') ? (this.explainView ? this.explainView.pos() : this.explainPos) : null;
      history.replaceState(null, '', '#' + this.paneHash(this.solo, pos, [...this.soloIds]));
      // 元の窓に、いまの場面を知らせる（戻したとき同じ場面から続ける）
      if (pos) this.toOpener({ type: 'pos', pos: { ...pos } });
      return;
    }
    const p = new URLSearchParams();
    if (this.inv && this.invs.length > 1) p.set('inv', this.inv);
    p.set('tab', this.tab);
    if (this.sel && this.sel.type === 'node') p.set('node', this.sel.id);
    history.replaceState(null, '', '#' + p.toString());
  }
}

// 別の窓から来た場所（固定したコード）: 使う値だけを、決まった形にして受け取る
function cleanPlace(p) {
  return { uri: String(p.uri), line: Math.max(1, Number(p.line) || 1), ch: Math.max(0, Number(p.ch) || 0), name: typeof p.name === 'string' ? p.name.slice(0, 200) : '' };
}

// 開いたセッションの並び・行の印・色の固定・縦線・閉じた調査を、画面が読む場所（localStorage）に入れる
function applySessionStorage(sess) {
  const put = (k, v) => {
    try {
      if (v != null) localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* 入れられなくても、調査の状態は戻る */
    }
  };
  if (sess.layout) put('agentfindings.layout', sess.layout);
  if (sess.marks) {
    put('agentfindings.lineMarks', sess.marks.lineMarks);
    put('agentfindings.highlights', sess.marks.highlights);
    put('agentfindings.rulers', sess.marks.rulers);
  }
  put('agentfindings.closedInv', sess.closedInv || []);
}

// 起動のときに戻す状態: agentfindings open で渡したセッションのファイル（この窓で 1 回だけ）か、
// このフォルダを前に閉じたときの状態
function pickSession(config) {
  if (!config.live || /(^|[#&])pane=/.test(location.hash)) return null;
  const given = config.session ? cleanSession(config.session) : null;
  if (given) {
    const flag = 'agentfindings.sessionApplied';
    if (sessionStorage.getItem(flag) !== given.saved) {
      sessionStorage.setItem(flag, given.saved);
      applySessionStorage(given);
      return given;
    }
  }
  if (!config.folder) return null;
  try {
    return cleanSession(JSON.parse(localStorage.getItem(`agentfindings.session:${sameFolderKey(config.folder)}`) || 'null'));
  } catch {
    return null;
  }
}

export function boot() {
  const read = (id) => {
    const el = document.getElementById(id);
    if (!el) return null;
    try {
      return JSON.parse(el.textContent);
    } catch (e) {
      return null;
    }
  };
  const model = read('av-model');
  const config = read('av-config') || {};
  config.restore = pickSession(config);
  window.agentfindings = new App(model, config);
  window.agentfindingsExplain = explainApi(window.agentfindings);
}

// from から to までの道（矢印の並び）。短い順に、20 本・12 段まで（それより先は数えたことにしない: capped）
function pathsBetween(edges, from, to) {
  const out = new Map();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e);
  }
  const paths = [];
  let capped = false;
  const queue = [[from, []]];
  while (queue.length) {
    const [at, path] = queue.shift();
    if (at === to && path.length) {
      paths.push(path);
      if (paths.length >= 20) {
        capped = queue.length > 0;
        break;
      }
      continue;
    }
    if (path.length >= 12) {
      capped = true;
      continue;
    }
    for (const e of out.get(at) || []) {
      if (path.some((p) => p.from === e.to) || e.to === from) continue;
      queue.push([e.to, [...path, e]]);
    }
    if (queue.length > 20000) {
      capped = true;
      break;
    }
  }
  return { paths, capped };
}
