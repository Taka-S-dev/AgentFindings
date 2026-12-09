// The reader's stylesheet. Everything is under .cr-root, and colors are CSS variables, so a
// host page can restyle it by setting --cr-* on the element (or a parent).

export const READER_CSS = `
.cr-root {
  --cr-font: "Cascadia Mono", "JetBrains Mono", "SF Mono", Consolas, Menlo, "BIZ UDGothic", "Noto Sans JP", monospace;
  --cr-ui-font: "Segoe UI Variable Text", "Segoe UI", system-ui, "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
  --cr-font-size: 13px;
  --cr-line-height: 20px;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  height: 100%;
  min-height: 0;
  background: var(--cr-bg);
  color: var(--cr-fg);
  font-family: var(--cr-font);
  font-size: var(--cr-font-size);
  line-height: var(--cr-line-height);
  font-variant-ligatures: none;
  tab-size: var(--cr-tab-size, 4);
  outline: none;
  contain: strict;
}
.cr-theme-dark {
  --cr-bg: #1b1d21; --cr-fg: #d4d4d4; --cr-muted: #9a9a9a; --cr-border: #2f3237;
  --cr-gutter-bg: var(--cr-bg); --cr-gutter-fg: #6e7681; --cr-gutter-fg-active: #c6c6c6;
  --cr-line-highlight: rgba(255, 255, 255, 0.045); --cr-selection: rgba(38, 79, 120, 0.85); --cr-selection-inactive: rgba(58, 61, 65, 0.9);
  --cr-find-bg: rgba(234, 92, 0, 0.33); --cr-find-current-bg: rgba(81, 92, 106, 0.9); --cr-find-current-border: #f8b26a;
  --cr-occ-bg: rgba(87, 87, 87, 0.72); --cr-bracket-match-bg: rgba(0, 100, 0, 0.12); --cr-bracket-match: #888;
  /* Line marks in magenta, and pinned words in eight colors without yellow or orange, so neither is
     mistaken for find matches (orange) or the word at the cursor (gray) */
  --cr-keyhint-cmd: #c099ff; --cr-keyhint-group: #7aa2f7; --cr-keyhint-border: #7aa2f7;
  --cr-mark-line: #e45fd8; --cr-mark-bg: rgba(228, 95, 216, 0.13);
  --cr-pin-0: #73c991; --cr-pin-1: #4fc1ff; --cr-pin-2: #c586f0; --cr-pin-3: #3ecfbf; --cr-pin-4: #b5d96a; --cr-pin-5: #9fa8ff; --cr-pin-6: #ff7a90; --cr-pin-7: #a0b4c8; --cr-pin-alpha: 0.28;
  --cr-caret: #aeafad; --cr-link: #4e94ce; --cr-guide: rgba(255, 255, 255, 0.07); --cr-guide-active: rgba(255, 255, 255, 0.22);
  --cr-widget-bg: #25272c; --cr-widget-border: #3c3f45; --cr-widget-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
  --cr-input-bg: #1b1d21; --cr-hover-row: rgba(255, 255, 255, 0.06); --cr-accent: #3794ff; --cr-match: #2aaaff;
  --cr-sticky-shadow: 0 3px 6px -3px rgba(0, 0, 0, 0.7); --cr-slider: rgba(121, 121, 121, 0.22); --cr-slider-hover: rgba(140, 140, 140, 0.45);
  --cr-peek-bg: #1a2331; --cr-peek-border: #3794ff; --cr-peek-match: rgba(234, 92, 0, 0.3);
  --cr-fold-bg: rgba(255, 255, 255, 0.07);
  --cr-tk-keyword: #569cd6; --cr-tk-control: #c586c0; --cr-tk-type: #4ec9b0; --cr-tk-type-keyword: #569cd6; --cr-tk-function: #dcdcaa;
  --cr-tk-variable: #9cdcfe; --cr-tk-member: #9cdcfe; --cr-tk-macro: #4fc1ff; --cr-tk-constant: #4fc1ff; --cr-tk-macro-def: #569cd6; --cr-tk-number: #b5cea8;
  --cr-tk-string: #ce9178; --cr-tk-escape: #d7ba7d; --cr-tk-comment: #6a9955; --cr-tk-doc-tag: #569cd6; --cr-tk-pre: #c586c0; --cr-tk-op: #d4d4d4;
  --cr-bracket-1: #ffd700; --cr-bracket-2: #da70d6; --cr-bracket-3: #179fff;
  color-scheme: dark;
}
.cr-theme-light {
  --cr-bg: #ffffff; --cr-fg: #1f1f1f; --cr-muted: #6a6a6a; --cr-border: #e1e1e1;
  --cr-gutter-bg: var(--cr-bg); --cr-gutter-fg: #9a9a9a; --cr-gutter-fg-active: #1f1f1f;
  --cr-line-highlight: rgba(0, 0, 0, 0.04); --cr-selection: #add6ff; --cr-selection-inactive: #e5ebf1;
  --cr-find-bg: rgba(234, 92, 0, 0.25); --cr-find-current-bg: #a8ac94; --cr-find-current-border: #b6720b;
  --cr-occ-bg: rgba(87, 87, 87, 0.18); --cr-bracket-match-bg: rgba(0, 100, 0, 0.1); --cr-bracket-match: #b9b9b9;
  --cr-keyhint-cmd: #7847bd; --cr-keyhint-group: #2e7de9; --cr-keyhint-border: #2e7de9;
  --cr-mark-line: #b5179e; --cr-mark-bg: rgba(181, 23, 158, 0.1);
  --cr-pin-0: #2f8f4e; --cr-pin-1: #0a7fd1; --cr-pin-2: #8a3fc0; --cr-pin-3: #0f8a80; --cr-pin-4: #5f8a12; --cr-pin-5: #4a56d0; --cr-pin-6: #d0335a; --cr-pin-7: #56708a; --cr-pin-alpha: 0.2;
  --cr-caret: #000; --cr-link: #0066bf; --cr-guide: rgba(0, 0, 0, 0.08); --cr-guide-active: rgba(0, 0, 0, 0.28);
  --cr-widget-bg: #f8f8f8; --cr-widget-border: #c8c8c8; --cr-widget-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
  --cr-input-bg: #fff; --cr-hover-row: rgba(0, 0, 0, 0.05); --cr-accent: #005fb8; --cr-match: #0066bf;
  --cr-sticky-shadow: 0 3px 6px -3px rgba(0, 0, 0, 0.25); --cr-slider: rgba(100, 100, 100, 0.25); --cr-slider-hover: rgba(100, 100, 100, 0.45);
  --cr-peek-bg: #f3f8fe; --cr-peek-border: #1a85ff; --cr-peek-match: rgba(245, 216, 2, 0.45);
  --cr-fold-bg: rgba(0, 0, 0, 0.06);
  --cr-tk-keyword: #0000ff; --cr-tk-control: #af00db; --cr-tk-type: #267f99; --cr-tk-type-keyword: #0000ff; --cr-tk-function: #795e26;
  --cr-tk-variable: #001080; --cr-tk-member: #001080; --cr-tk-macro: #0070c1; --cr-tk-constant: #0070c1; --cr-tk-macro-def: #0000ff; --cr-tk-number: #098658;
  --cr-tk-string: #a31515; --cr-tk-escape: #ee0000; --cr-tk-comment: #008000; --cr-tk-doc-tag: #0000ff; --cr-tk-pre: #af00db; --cr-tk-op: #1f1f1f;
  --cr-bracket-1: #0431fa; --cr-bracket-2: #319331; --cr-bracket-3: #7b3814;
  color-scheme: light;
}

.cr-root [hidden] { display: none !important; }
/* Thin scrollbars in lists and cards (the code area draws its own) */
.cr-ex-list, .cr-hover-body, .cr-hover-code, .cr-quick ul, .cr-peek-list, .cr-menu { scrollbar-width: thin; scrollbar-color: var(--cr-slider) transparent; }
.cr-ex-list:hover, .cr-hover-body:hover, .cr-quick ul:hover, .cr-peek-list:hover { scrollbar-color: var(--cr-slider-hover) transparent; }
.cr-input { position: absolute; left: 0; top: 0; width: 1px; height: 1px; opacity: 0; border: 0; padding: 0; margin: 0; resize: none; overflow: hidden; pointer-events: none; z-index: -1; }
.cr-crumbs { flex: none; display: flex; align-items: center; gap: 2px; padding: 3px 10px; min-height: 24px; font: 12px/18px var(--cr-ui-font); color: var(--cr-muted); border-bottom: 1px solid var(--cr-border); white-space: nowrap; overflow: hidden; }
.cr-crumbs button { border: 0; background: none; color: inherit; font: inherit; padding: 0 4px; border-radius: 3px; cursor: pointer; max-width: 40ch; overflow: hidden; text-overflow: ellipsis; }
.cr-crumbs button:hover { color: var(--cr-fg); background: var(--cr-hover-row); }
.cr-crumbs .cr-crumb-last { color: var(--cr-fg); }
.cr-crumbs .cr-crumb-sep { opacity: 0.55; }
.cr-crumbs .cr-nav { font-size: 13px; }
.cr-crumbs .cr-tagstack { color: var(--cr-accent); font: 600 12px var(--cr-ui-font); }
.cr-crumbs .cr-nav:disabled { opacity: 0.35; cursor: default; background: none; }
.cr-main { position: relative; flex: 1; min-height: 0; }
.cr-scroller { position: absolute; inset: 0; overflow: auto; overscroll-behavior: contain; scrollbar-color: auto; scrollbar-width: auto; }
/* scrollbar-color is inherited; when a page sets it, Chrome ignores ::-webkit-scrollbar, so it is reset here */
.cr-scroller::-webkit-scrollbar { width: 0; height: 10px; }
.cr-scroller::-webkit-scrollbar-thumb { background: var(--cr-slider); }
.cr-scroller::-webkit-scrollbar-thumb:hover { background: var(--cr-slider-hover); }
.cr-scroller::-webkit-scrollbar-corner, .cr-scroller::-webkit-scrollbar-track { background: transparent; }
.cr-sizer { position: relative; min-width: 100%; }
.cr-lines { position: absolute; left: 0; top: 0; min-width: 100%; }
.cr-line { position: absolute; left: 0; display: flex; min-width: 100%; white-space: pre; cursor: text; }
.cr-line.cr-current { background: var(--cr-line-highlight); }
.cr-line.cr-flash { animation: cr-flash 0.9s ease-out; }
@keyframes cr-flash { from { background: var(--cr-find-bg); } to { background: transparent; } }
.cr-gutter { position: sticky; left: 0; z-index: 3; flex: none; display: flex; background: var(--cr-gutter-bg); color: var(--cr-gutter-fg); user-select: none; cursor: default; }
.cr-line.cr-current .cr-gutter { background: linear-gradient(var(--cr-line-highlight), var(--cr-line-highlight)), var(--cr-gutter-bg); }
.cr-stripe { flex: none; width: 4px; }
.cr-glyph { flex: none; width: var(--cr-glyph-w, 0px); overflow: hidden; text-align: center; font: 11px/var(--cr-line-height) var(--cr-ui-font); }
.cr-ln { flex: none; width: var(--cr-ln-w, 4ch); text-align: right; padding-right: 10px; box-sizing: content-box; }
.cr-line.cr-current .cr-ln, .cr-ln.cr-ln-sel { color: var(--cr-gutter-fg-active); }
.cr-fold { flex: none; width: 16px; text-align: center; cursor: pointer; opacity: 0; transition: opacity 0.15s; font-size: 11px; }
.cr-main.cr-gutter-hot .cr-fold, .cr-fold.cr-folded { opacity: 1; }
.cr-code { position: relative; flex: none; padding: 0 48px 0 6px; }
.cr-guide { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--cr-guide); pointer-events: none; }
.cr-guide.cr-guide-active { background: var(--cr-guide-active); }
/* Column rulers: a colored line kept at an indent level */
.cr-ruler { --cr-pin-c: var(--cr-pin-0); position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -3px; background: var(--cr-pin-c); opacity: 0.55; pointer-events: none; }
.cr-sel { background: var(--cr-selection); }
.cr-root:not(.cr-focused) .cr-sel { background: var(--cr-selection-inactive); }
.cr-sel-eol { display: inline-block; width: 0.6ch; height: var(--cr-line-height); vertical-align: top; background: var(--cr-selection); }
.cr-root:not(.cr-focused) .cr-sel-eol { background: var(--cr-selection-inactive); }
.cr-find { background: var(--cr-find-bg); }
.cr-find-current { background: var(--cr-find-current-bg); box-shadow: 0 0 0 1px var(--cr-find-current-border); }
.cr-occ { background: var(--cr-occ-bg); border-radius: 2px; }
/* Marked lines (bookmarks): a tinted row and a bar in the gutter */
.cr-line.cr-line-marked { background: var(--cr-mark-bg); }
.cr-line.cr-line-marked .cr-stripe { background: var(--cr-mark-line); }
.cr-crumbs .cr-marks-chip { display: inline-flex; align-items: center; gap: 4px; flex: none; padding: 0 6px; }
.cr-crumbs .cr-marks-chip.cr-chip-first { margin-left: auto; }
.cr-mark-dot { display: inline-block; width: 8px; height: 8px; transform: rotate(45deg); background: var(--cr-mark-line); }
/* Pinned word highlights: a tinted background and an underline in the word's color */
.cr-pin { --cr-pin-c: var(--cr-pin-0); background: color-mix(in srgb, var(--cr-pin-c) calc(var(--cr-pin-alpha) * 100%), transparent); box-shadow: inset 0 -2px 0 var(--cr-pin-c); border-radius: 2px; }
.cr-pin-1 { --cr-pin-c: var(--cr-pin-1); } .cr-pin-2 { --cr-pin-c: var(--cr-pin-2); } .cr-pin-3 { --cr-pin-c: var(--cr-pin-3); }
.cr-qswatch { flex: none; display: inline-block; width: 10px; height: 10px; border-radius: 2px; background: var(--cr-pin-c, var(--cr-pin-0)); margin-right: 2px; }
.cr-qswatch.cr-pin-0 { --cr-pin-c: var(--cr-pin-0); }
.cr-quick li .cr-qbtn { flex: none; border: 1px solid transparent; background: none; color: var(--cr-muted); font: inherit; padding: 0 6px; border-radius: 3px; cursor: pointer; }
.cr-quick li .cr-qbtn-first { margin-left: auto; }
.cr-quick li .cr-qbtn:hover { color: var(--cr-fg); background: var(--cr-hover-row); border-color: var(--cr-widget-border); }
.cr-quick li .cr-qbtn-first ~ .cr-qremove { margin-left: 4px; }
.cr-quick li .cr-qremove { margin-left: auto; flex: none; border: 0; background: none; color: var(--cr-muted); font: inherit; padding: 0 6px; border-radius: 3px; cursor: pointer; }
.cr-quick li .cr-qremove:hover { color: var(--cr-fg); background: var(--cr-hover-row); }
.cr-s-enc-badge { flex: none; font-size: 10px; line-height: 14px; padding: 0 5px; border-radius: 7px; border: 1px solid var(--cr-muted); color: var(--cr-muted); }
.cr-crumbs .cr-pins-chip { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; flex: none; padding: 0 6px; }
.cr-pin-4 { --cr-pin-c: var(--cr-pin-4); } .cr-pin-5 { --cr-pin-c: var(--cr-pin-5); } .cr-pin-6 { --cr-pin-c: var(--cr-pin-6); } .cr-pin-7 { --cr-pin-c: var(--cr-pin-7); }
.cr-bm { background: var(--cr-bracket-match-bg); box-shadow: 0 0 0 1px var(--cr-bracket-match); }
.cr-link { text-decoration: underline; cursor: pointer; color: var(--cr-link) !important; }
.cr-caret { display: inline-block; position: relative; width: 0; height: var(--cr-line-height); vertical-align: top; }
.cr-caret::before { content: ""; position: absolute; left: -1px; top: 0; width: 2px; height: var(--cr-line-height); background: var(--cr-caret); }
.cr-root:not(.cr-focused) .cr-caret::before { opacity: 0; }
.cr-focused .cr-caret::before { animation: cr-blink 1.1s steps(1) infinite; }
@keyframes cr-blink { 50% { opacity: 0; } }
.cr-bd0 { color: var(--cr-bracket-1) !important; }
.cr-bd1 { color: var(--cr-bracket-2) !important; }
.cr-bd2 { color: var(--cr-bracket-3) !important; }
.cr-bunmatched { color: #f44747 !important; }
.cr-after { display: inline-flex; gap: 4px; margin-left: 2.5em; vertical-align: top; align-items: center; height: var(--cr-line-height); font: 11px/1 var(--cr-ui-font); user-select: none; }
.cr-after > * { cursor: pointer; }
.cr-fold-ph { display: inline-block; margin-left: 0.6em; padding: 0 0.5em; border-radius: 3px; background: var(--cr-fold-bg); color: var(--cr-muted); cursor: pointer; font: 11px/var(--cr-line-height) var(--cr-ui-font); user-select: none; }
.cr-flashing .cr-code > span:not(.cr-flash-match):not(.cr-caret) { opacity: 0.4; }
.cr-flash-match { background: rgba(255, 0, 124, 0.22); box-shadow: 0 0 0 1px rgba(255, 0, 124, 0.6); border-radius: 2px; }
.cr-flash-layer { position: absolute; inset: 0; pointer-events: none; z-index: 8; overflow: hidden; }
.cr-flash-label { position: absolute; display: inline-flex; align-items: center; padding: 0 2px; min-width: 1ch; justify-content: center; background: #ff007c; color: #fff; font: 700 var(--cr-font-size) var(--cr-font); border-radius: 2px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4); }
.cr-flash-prompt { left: 12px; bottom: 16px; padding: 3px 10px; display: flex; gap: 8px; align-items: baseline; border-color: #ff007c; }
.cr-flash-bolt { color: #ff007c; }
.cr-flash-q { font: 700 13px var(--cr-font); min-width: 1ch; }
.cr-flash-hint { font-size: 12px; color: var(--cr-muted); }
.cr-zone { position: absolute; left: 0; z-index: 4; overflow: hidden; }
.cr-sticky { position: absolute; top: 0; left: 0; right: 14px; z-index: 6; background: var(--cr-bg); box-shadow: var(--cr-sticky-shadow); overflow: hidden; }
.cr-sticky[hidden] { display: none; }
.cr-sticky .cr-line { position: relative; cursor: pointer; }
.cr-sticky .cr-line:hover { background: var(--cr-hover-row); }
.cr-vbar { position: absolute; top: 0; right: 0; bottom: 10px; width: 14px; z-index: 7; border-left: 1px solid color-mix(in srgb, var(--cr-border) 50%, transparent); }
.cr-vbar canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.cr-slider { position: absolute; left: 0; right: 0; background: var(--cr-slider); min-height: 18px; }
.cr-vbar:hover .cr-slider, .cr-slider.cr-dragging { background: var(--cr-slider-hover); }

.cr-widget { position: absolute; z-index: 30; background: var(--cr-widget-bg); color: var(--cr-fg); border: 1px solid var(--cr-widget-border); box-shadow: var(--cr-widget-shadow); border-radius: 6px; font: 13px/1.5 var(--cr-ui-font); }
.cr-widget button { font: inherit; color: inherit; }
.cr-hover { display: flex; flex-direction: column; max-width: min(600px, 90%); max-height: 380px; overflow: hidden; animation: cr-fade 0.1s ease-out; }
.cr-hover.cr-pinned { box-shadow: var(--cr-widget-shadow), 0 0 0 1px var(--cr-accent); }
.cr-hover-body { overflow: auto; padding: 4px 0; }
.cr-hover-section { padding: 4px 12px; }
.cr-hover-section + .cr-hover-section { border-top: 1px solid var(--cr-widget-border); }
.cr-hover-section p { margin: 4px 0; }
.cr-hover-section h1, .cr-hover-section h2, .cr-hover-section h3, .cr-hover-section h4 { font-size: 13px; margin: 6px 0 2px; }
.cr-hover-section ul, .cr-hover-section ol { margin: 2px 0; padding-left: 20px; }
.cr-hover-section code { font-family: var(--cr-font); font-size: 12px; background: var(--cr-hover-row); padding: 0 3px; border-radius: 3px; }
.cr-hover-section a { color: var(--cr-link); cursor: pointer; }
.cr-hover-code { margin: 2px 0; font: 12.5px/1.5 var(--cr-font); white-space: pre; overflow-x: auto; tab-size: 4; }
.cr-hover-code .cr-hover-ln { color: var(--cr-gutter-fg); display: inline-block; min-width: 4ch; text-align: right; padding-right: 10px; user-select: none; }
.cr-hover-code .cr-hover-hit { background: var(--cr-line-highlight); display: block; }
.cr-hover-meta { color: var(--cr-muted); font-size: 12px; }
.cr-hover-loading { color: var(--cr-muted); padding: 6px 12px; }
.cr-hover-actions { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 12px; padding: 3px 12px 4px; border-top: 1px solid var(--cr-widget-border); font-size: 12px; }
.cr-hover-actions button { border: 0; background: none; color: var(--cr-link); cursor: pointer; padding: 0; }
.cr-hover-actions button:hover { text-decoration: underline; }
.cr-hover-actions .cr-key { color: var(--cr-muted); margin-left: 3px; font-size: 11px; }
.cr-hover-actions .cr-spacer { flex: 1; }
.cr-hover-actions .cr-pin { color: var(--cr-muted); }
.cr-pinned .cr-hover-actions .cr-pin { color: var(--cr-accent); }
@keyframes cr-fade { from { opacity: 0; } to { opacity: 1; } }

.cr-findw { top: 0; right: 28px; display: flex; align-items: center; gap: 4px; padding: 4px 6px; border-radius: 0 0 6px 6px; border-top: 0; }
.cr-findw input { width: 230px; background: var(--cr-input-bg); color: var(--cr-fg); border: 1px solid var(--cr-widget-border); border-radius: 3px; padding: 2px 6px; font: 13px var(--cr-ui-font); outline: none; }
.cr-findw input:focus { border-color: var(--cr-accent); }
.cr-findw input.cr-bad { border-color: #f14c4c; }
.cr-findw .cr-toggle, .cr-findw .cr-iconbtn { border: 1px solid transparent; background: none; border-radius: 3px; padding: 0 5px; height: 22px; min-width: 22px; cursor: pointer; font: 12px var(--cr-font); }
.cr-findw .cr-toggle[aria-pressed="true"] { border-color: var(--cr-accent); background: rgba(55, 148, 255, 0.2); }
.cr-findw .cr-iconbtn:hover, .cr-findw .cr-toggle:hover { background: var(--cr-hover-row); }
.cr-findw .cr-count { min-width: 82px; font-size: 12px; color: var(--cr-muted); text-align: center; white-space: nowrap; }
.cr-findw .cr-count.cr-none { color: #f48771; }

.cr-quick { top: 6px; left: 50%; transform: translateX(-50%); width: min(620px, calc(100% - 40px)); padding: 6px; }
.cr-quick input { width: 100%; box-sizing: border-box; background: var(--cr-input-bg); color: var(--cr-fg); border: 1px solid var(--cr-accent); border-radius: 3px; padding: 4px 8px; font: 13px var(--cr-ui-font); outline: none; }
.cr-quick ul { list-style: none; margin: 6px 0 0; padding: 0; max-height: 340px; overflow: auto; }
.cr-quick li { display: flex; gap: 8px; align-items: baseline; padding: 2px 8px; border-radius: 3px; cursor: pointer; white-space: nowrap; }
.cr-quick li[aria-selected="true"] { background: rgba(55, 148, 255, 0.28); }
.cr-quick li .cr-qname { font-family: var(--cr-font); font-size: 12.5px; }
.cr-quick li .cr-qname b { color: var(--cr-match); font-weight: 700; }
.cr-quick li .cr-qdetail { color: var(--cr-muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
.cr-quick li .cr-qkind { color: var(--cr-muted); font-size: 11px; width: 7ch; flex: none; }
.cr-quick .cr-qempty { color: var(--cr-muted); padding: 4px 8px; }

.cr-menu { min-width: 220px; padding: 4px 0; }
.cr-menu button { display: flex; width: 100%; justify-content: space-between; gap: 24px; border: 0; background: none; padding: 3px 14px; cursor: pointer; text-align: left; font-size: 13px; }
.cr-menu button:focus { background: var(--cr-accent); color: #fff; outline: none; }
.cr-menu button:disabled { opacity: 0.45; cursor: default; background: none; color: inherit; }
.cr-menu .cr-key { color: inherit; opacity: 0.65; font-size: 12px; }
.cr-menu-layer { position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 1000; }
.cr-menu hr { border: 0; border-top: 1px solid var(--cr-widget-border); margin: 4px 0; }
.cr-menu button.cr-sub-open:not(:focus) { background: var(--cr-hover-row); }
.cr-menu .cr-sub-arrow { opacity: 0.7; }

.cr-message { padding: 3px 10px; font-size: 12px; border-color: var(--cr-accent); white-space: nowrap; }

.cr-peek { display: flex; flex-direction: column; background: var(--cr-peek-bg); border-top: 2px solid var(--cr-peek-border); border-bottom: 2px solid var(--cr-peek-border); box-sizing: border-box; font: 13px/1.5 var(--cr-ui-font); }
.cr-peek-head { flex: none; display: flex; align-items: center; gap: 10px; height: 30px; padding: 0 6px 0 12px; background: color-mix(in srgb, var(--cr-peek-border) 16%, var(--cr-widget-bg)); border-bottom: 1px solid color-mix(in srgb, var(--cr-peek-border) 40%, var(--cr-widget-border)); white-space: nowrap; overflow: hidden; box-sizing: border-box; }
.cr-peek-head .cr-peek-title { font-family: var(--cr-font); font-size: 13px; font-weight: 700; color: var(--cr-fg); overflow: hidden; text-overflow: ellipsis; }
.cr-peek-head .cr-peek-meta { color: var(--cr-muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
.cr-peek-head .cr-spacer { flex: 1; }
.cr-peek-head button { height: 22px; border: 1px solid transparent; border-radius: 4px; background: none; color: var(--cr-muted); cursor: pointer; padding: 0 8px; font: inherit; font-size: 12px; }
.cr-peek-head button:hover { color: var(--cr-fg); border-color: var(--cr-widget-border); background: var(--cr-widget-bg); }
.cr-peek-body { flex: 1; display: flex; min-height: 0; }
.cr-peek-preview { flex: 1; min-width: 0; position: relative; }
.cr-peek-list { flex: none; width: min(40%, 480px); overflow: auto; background: var(--cr-widget-bg); scrollbar-width: thin; scrollbar-color: var(--cr-slider) transparent; }
.cr-peek-split { flex: none; width: 5px; cursor: col-resize; border-left: 1px solid var(--cr-widget-border); background: var(--cr-widget-bg); }
.cr-peek-split:hover { background: var(--cr-accent); }
.cr-peek-list .cr-peek-file { padding: 2px 8px; font-size: 12px; font-weight: 600; cursor: default; display: flex; align-items: baseline; gap: 8px; white-space: nowrap; overflow: hidden; }
.cr-peek-list .cr-peek-fname { flex: none; }
.cr-peek-list .cr-peek-fdir { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--cr-muted); font-weight: 400; font-size: 11px; }
.cr-peek-list .cr-peek-fcount { flex: none; min-width: 18px; padding: 0 6px; border-radius: 9px; background: var(--cr-hover-row); font-weight: 400; font-size: 11px; text-align: center; }
.cr-peek-list .cr-peek-item { padding: 1px 8px 1px 20px; font: 12px/1.6 var(--cr-font); white-space: pre; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.cr-peek-list .cr-peek-item[aria-selected="true"] { background: rgba(55, 148, 255, 0.28); }
.cr-peek-list .cr-peek-item:hover { background: var(--cr-hover-row); }
/* How each reference uses the name (a guess from the text): write stands out, read stays quiet */
.cr-peek-uses { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px 8px; border-bottom: 1px solid var(--cr-widget-border); position: sticky; top: 0; background: var(--cr-widget-bg); z-index: 1; }
.cr-use-chip { font: 11px var(--cr-ui-font); padding: 0 7px; border-radius: 9px; border: 1px solid var(--cr-widget-border); background: none; color: var(--cr-fg); cursor: pointer; }
.cr-use-chip[aria-pressed="true"] { background: rgba(55, 148, 255, 0.28); border-color: var(--cr-accent); }
.cr-peek-item .cr-use { display: inline-block; width: 1.6em; margin-right: 4px; font: 600 10.5px var(--cr-ui-font); text-align: center; border-radius: 3px; }
.cr-use-write { color: #ff7a90; } .cr-peek-item .cr-use-write { background: rgba(255, 122, 144, 0.16); }
.cr-use-addr { color: #e8a25c; } .cr-peek-item .cr-use-addr { background: rgba(232, 162, 92, 0.16); }
.cr-use-call { color: #4fc1ff; }
.cr-use-read, .cr-use-decl { color: var(--cr-muted); }
.cr-theme-light .cr-use-write { color: #c4223f; } .cr-theme-light .cr-use-addr { color: #a35a0a; } .cr-theme-light .cr-use-call { color: #0a6fb8; }
.cr-peek-list .cr-peek-item .cr-peek-ln { color: var(--cr-muted); margin-right: 8px; }
.cr-peek-hit { background: var(--cr-peek-match); }
.cr-peek-current { box-shadow: inset 3px 0 0 var(--cr-peek-border); }
.cr-peek-list .cr-peek-item mark { background: var(--cr-peek-match); color: inherit; }

.cr-explorer {
  --cr-font: "Cascadia Mono", "JetBrains Mono", "SF Mono", Consolas, Menlo, "BIZ UDGothic", "Noto Sans JP", monospace;
  --cr-ui-font: "Segoe UI Variable Text", "Segoe UI", system-ui, "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
  display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; outline: none;
  background: var(--cr-widget-bg); color: var(--cr-fg); font: 13px/1.5 var(--cr-ui-font);
}
.cr-explorer [hidden] { display: none !important; }
.cr-ex-filter { flex: none; margin: 6px 8px; padding: 3px 8px; border: 1px solid var(--cr-widget-border); border-radius: 3px; background: var(--cr-input-bg); color: var(--cr-fg); font: 12.5px var(--cr-ui-font); outline: none; }
.cr-ex-filter:focus { border-color: var(--cr-accent); }
.cr-ex-list { flex: 1; overflow: auto; min-height: 0; padding-bottom: 12px; }
.cr-ex-section { display: flex; align-items: center; gap: 4px; padding: 5px 8px 3px; font-size: 12px; font-weight: 600; color: var(--cr-muted); cursor: pointer; user-select: none; position: sticky; top: 0; background: var(--cr-widget-bg); z-index: 1; }
.cr-ex-section:hover { color: var(--cr-fg); }
.cr-ex-count { margin-left: auto; font-weight: 400; font-variant-numeric: tabular-nums; }
.cr-ex-row { display: flex; align-items: center; gap: 5px; padding-right: 8px; height: 24px; white-space: nowrap; cursor: pointer; user-select: none; }
.cr-ex-row:hover { background: var(--cr-hover-row); }
.cr-ex-row { scroll-margin-top: 28px; }
.cr-ex-row.cr-ex-active { background: rgba(55, 148, 255, 0.22); }
.cr-explorer:focus .cr-ex-row.cr-ex-focus { box-shadow: inset 0 0 0 1px var(--cr-accent); }
.cr-ex-chev { flex: none; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; color: var(--cr-muted); transition: transform 0.1s; }
.cr-ex-chev svg { width: 16px; height: 16px; }
.cr-ex-chev.cr-ex-open { transform: rotate(90deg); }
.cr-ex-c { fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.cr-ex-row:hover .cr-ex-chev, .cr-ex-section:hover .cr-ex-chev { color: var(--cr-fg); }
.cr-ex-icon { flex: none; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; }
.cr-ex-icon svg { display: block; }
.cr-ex-folder .cr-ex-f-front { fill: #dcb67a; }
.cr-ex-folder .cr-ex-f-back { fill: #b8954f; }
.cr-theme-light .cr-ex-folder .cr-ex-f-front { fill: #d9a53e; }
.cr-theme-light .cr-ex-folder .cr-ex-f-back { fill: #b88a2f; }
.cr-ex-page .cr-ex-p { fill: none; stroke: var(--cr-muted); stroke-width: 1.1; stroke-linejoin: round; }
.cr-ex-mark { font: 700 11px/18px var(--cr-ui-font); letter-spacing: -0.4px; border-radius: 3px; }
.cr-ex-k-c, .cr-ex-k-cpp { color: #519aba; }
.cr-ex-k-h, .cr-ex-k-hpp { color: #a074c4; }
.cr-ex-k-js { color: #cbcb41; }
.cr-ex-k-ts { color: #519aba; }
.cr-ex-k-py { color: #4b8bbe; }
.cr-ex-k-go { color: #519aba; }
.cr-ex-k-rs { color: #dea584; }
.cr-ex-k-java, .cr-ex-k-rb, .cr-ex-k-git { color: #cc3e44; }
.cr-ex-k-cs { color: #8dc149; }
.cr-ex-k-php { color: #a074c4; }
.cr-ex-k-sh { color: #8dc149; }
.cr-ex-k-json, .cr-ex-k-yaml { color: #cbcb41; }
.cr-ex-k-xml, .cr-ex-k-html { color: #e37933; }
.cr-ex-k-css { color: #519aba; }
.cr-ex-k-md { color: #519aba; }
.cr-ex-k-txt { color: var(--cr-muted); }
.cr-ex-k-asm, .cr-ex-k-grammar { color: #e37933; }
.cr-ex-k-sql { color: #f55385; }
.cr-ex-k-make { color: #e37933; }
.cr-ex-k-docker { color: #519aba; }
.cr-theme-light .cr-ex-k-js, .cr-theme-light .cr-ex-k-json, .cr-theme-light .cr-ex-k-yaml { color: #a8a800; }
.cr-ex-name { font-family: var(--cr-font); font-size: 13px; overflow: hidden; text-overflow: ellipsis; }
.cr-ex-dir { color: var(--cr-fg); }
.cr-ex-detail { flex: 1; min-width: 0; font-size: 11px; color: var(--cr-muted); overflow: hidden; text-overflow: ellipsis; }
.cr-ex-badges { margin-left: auto; display: flex; gap: 3px; flex: none; }
.cr-ex-badge { font-size: 10.5px; line-height: 15px; padding: 0 5px; border-radius: 8px; border: 1px solid currentColor; font-variant-numeric: tabular-nums; }
.cr-ex-empty { padding: 2px 12px; font-size: 12px; color: var(--cr-muted); }
.cr-ex-error { color: #f48771; }
.cr-search {
  --cr-font: "Cascadia Mono", "JetBrains Mono", "SF Mono", Consolas, Menlo, "BIZ UDGothic", "Noto Sans JP", monospace;
  --cr-ui-font: "Segoe UI Variable Text", "Segoe UI", system-ui, "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
  display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden;
  background: var(--cr-widget-bg); color: var(--cr-fg); font: 13px/1.5 var(--cr-ui-font);
}
.cr-search [hidden], .cr-scope [hidden] { display: none !important; }
.cr-search button, .cr-scope button { font: inherit; color: inherit; }
.cr-s-box { display: flex; align-items: center; gap: 2px; margin: 8px 8px 0; padding: 0 2px 0 0; border: 1px solid var(--cr-widget-border); border-radius: 3px; background: var(--cr-input-bg); }
.cr-s-box:focus-within { border-color: var(--cr-accent); }
.cr-s-box .cr-s-input { border: 0; background: none; }
.cr-s-input { flex: 1; min-width: 0; padding: 4px 8px; border: 1px solid var(--cr-widget-border); border-radius: 3px; background: var(--cr-input-bg); color: var(--cr-fg); font: 13px var(--cr-ui-font); outline: none; }
.cr-s-input:focus { border-color: var(--cr-accent); }
.cr-search .cr-toggle, .cr-scope .cr-toggle { flex: none; border: 1px solid transparent; background: none; border-radius: 3px; padding: 0 5px; height: 22px; min-width: 22px; cursor: pointer; font: 12px var(--cr-font); color: var(--cr-muted); }
.cr-search .cr-toggle:hover, .cr-scope .cr-toggle:hover { background: var(--cr-hover-row); color: var(--cr-fg); }
.cr-search .cr-toggle[aria-pressed="true"], .cr-scope .cr-toggle[aria-pressed="true"] { border-color: var(--cr-accent); background: rgba(55, 148, 255, 0.2); color: var(--cr-fg); }
/* A FolderScope on its own (in a search view it takes the view's font and colors) */
.cr-scope { color: var(--cr-fg); font-family: var(--cr-ui-font, system-ui, sans-serif); }
.cr-s-scope-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 5px 8px 0; font-size: 12px; }
.cr-s-scope-label { color: var(--cr-muted); margin-right: 2px; }
.cr-s-path { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; border: 1px solid var(--cr-widget-border); border-radius: 10px; padding: 0 2px 0 8px; height: 21px; background: none; cursor: pointer; font: 12px var(--cr-font); color: var(--cr-fg); }
.cr-s-path.cr-s-all { padding: 0 9px; color: var(--cr-muted); font-family: var(--cr-ui-font); }
.cr-s-path-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cr-s-path-x { border: 0; background: none; cursor: pointer; color: var(--cr-muted); padding: 0 4px; border-radius: 8px; }
.cr-s-path-x:hover { background: var(--cr-hover-row); color: var(--cr-fg); }
.cr-scope .cr-s-pick { height: 21px; }
.cr-s-picker { margin: 4px 8px 0; padding: 6px; border: 1px solid var(--cr-accent); border-radius: 4px; background: var(--cr-bg); box-shadow: var(--cr-widget-shadow); }
.cr-s-picker .cr-s-input { width: 100%; box-sizing: border-box; }
.cr-s-plist { max-height: 260px; overflow: auto; margin-top: 4px; scrollbar-width: thin; scrollbar-color: var(--cr-slider) transparent; }
.cr-s-prow { display: flex; align-items: center; gap: 5px; height: 22px; padding: 0 6px; border-radius: 3px; cursor: pointer; white-space: nowrap; overflow: hidden; }
.cr-s-prow:hover { background: var(--cr-hover-row); }
.cr-s-prow.cr-s-pcur { background: rgba(55, 148, 255, 0.28); }
.cr-s-prow .cr-ex-name b { color: var(--cr-match); }
.cr-s-pmark { width: 10px; flex: none; color: var(--cr-accent); font-size: 10px; }
.cr-s-pfoot { margin-top: 4px; font-size: 11px; color: var(--cr-muted); }
.cr-calls {
  --cr-font: "Cascadia Mono", "JetBrains Mono", "SF Mono", Consolas, Menlo, "BIZ UDGothic", "Noto Sans JP", monospace;
  --cr-ui-font: "Segoe UI Variable Text", "Segoe UI", system-ui, "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
  display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden;
  background: var(--cr-widget-bg); color: var(--cr-fg); font: 13px/1.5 var(--cr-ui-font);
}
.cr-calls button { font: inherit; color: inherit; }
.cr-c-head { display: flex; align-items: center; gap: 4px; padding: 8px 8px 4px; }
.cr-c-spacer { flex: 1; }
.cr-c-dir { border: 1px solid var(--cr-widget-border); background: none; border-radius: 3px; padding: 1px 10px; cursor: pointer; font-size: 12px; color: var(--cr-muted); }
.cr-c-dir[aria-pressed="true"] { border-color: var(--cr-accent); background: rgba(55, 148, 255, 0.2); color: var(--cr-fg); }
.cr-calls .cr-toggle { border: 1px solid transparent; background: none; border-radius: 3px; height: 22px; min-width: 22px; cursor: pointer; color: var(--cr-muted); }
.cr-calls .cr-toggle:hover { background: var(--cr-hover-row); color: var(--cr-fg); }
.cr-c-root { display: flex; align-items: center; gap: 6px; padding: 4px 10px; margin: 0 8px; border-radius: 3px; cursor: pointer; background: var(--cr-hover-row); white-space: nowrap; overflow: hidden; }
.cr-c-root .cr-c-name { font-weight: 700; }
.cr-c-notes { margin: 4px 10px 2px; font-size: 11.5px; color: var(--cr-muted); }
.cr-c-notes > div { margin: 1px 0; }
.cr-c-list { flex: 1; min-height: 0; overflow: auto; margin-top: 4px; padding-bottom: 12px; outline: none; scrollbar-width: thin; scrollbar-color: var(--cr-slider) transparent; }
.cr-c-row { display: flex; align-items: center; gap: 5px; height: 24px; padding-right: 8px; cursor: pointer; white-space: nowrap; overflow: hidden; }
.cr-c-row:hover { background: var(--cr-hover-row); }
.cr-c-row.cr-ex-focus { box-shadow: inset 0 0 0 1px var(--cr-accent); }
.cr-sym-icon { flex: none; display: inline-flex; width: 16px; height: 16px; align-items: center; justify-content: center; color: #b180d7; }
.cr-sym-icon svg { display: block; }
.cr-sym-pointer, .cr-sym-reference { color: #d7ba7d; }
.cr-sym-macro { color: var(--cr-tk-macro); }
.cr-sym-external, .cr-sym-outside { color: var(--cr-muted); }
.cr-theme-light .cr-sym-call { color: #652d90; }
.cr-theme-light .cr-sym-pointer, .cr-theme-light .cr-sym-reference { color: #9a6700; }
.cr-calls .cr-toggle { display: inline-flex; align-items: center; justify-content: center; }
.cr-c-qbox { position: relative; margin: 2px 8px 4px; }
.cr-c-query { width: 100%; box-sizing: border-box; height: 24px; padding: 0 8px; border: 1px solid var(--cr-widget-border); border-radius: 3px; background: var(--cr-input-bg); color: var(--cr-fg); font: 13px var(--cr-font); outline: none; }
.cr-c-query:focus { border-color: var(--cr-accent); }
.cr-c-sugg { position: absolute; left: 0; right: 0; top: 26px; z-index: 5; max-height: 260px; overflow: auto; background: var(--cr-widget-bg); border: 1px solid var(--cr-widget-border); border-radius: 3px; box-shadow: var(--cr-widget-shadow); scrollbar-width: thin; }
.cr-c-sugg[hidden] { display: none; }
.cr-c-sugg-row { display: flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px; cursor: pointer; white-space: nowrap; overflow: hidden; }
.cr-c-sugg-row:hover { background: var(--cr-hover-row); }
.cr-c-sugg-row.cr-ex-focus { background: rgba(55, 148, 255, 0.25); }
.cr-c-def { flex: none; display: none; margin-left: 2px; padding: 0 6px; height: 18px; border: 1px solid var(--cr-widget-border); border-radius: 3px; background: var(--cr-widget-bg); color: var(--cr-muted); font-size: 11px; cursor: pointer; }
.cr-c-row:hover .cr-c-def, .cr-c-row.cr-ex-focus .cr-c-def { display: inline-block; }
.cr-c-def:hover { color: var(--cr-fg); border-color: var(--cr-accent); }
.cr-c-site { display: flex; box-sizing: border-box; max-width: 100%; gap: 8px; height: 20px; align-items: center; padding-right: 8px; cursor: pointer; white-space: nowrap; overflow: hidden; font: 12px var(--cr-font); color: var(--cr-muted); }
.cr-c-site:hover { background: var(--cr-hover-row); color: var(--cr-fg); }
.cr-c-site-ln { flex: none; min-width: 34px; text-align: right; font-variant-numeric: tabular-nums; }
.cr-c-site-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.cr-c-site-cur { color: var(--cr-fg); background: rgba(55, 148, 255, 0.14); box-shadow: inset 2px 0 0 var(--cr-accent); }
.cr-c-name { font: 13px var(--cr-font); overflow: hidden; text-overflow: ellipsis; }
.cr-c-k-external .cr-c-name, .cr-c-k-macro .cr-c-name { color: var(--cr-muted); }
.cr-c-tag { flex: none; font-size: 10.5px; padding: 0 5px; border-radius: 8px; border: 1px dashed var(--cr-muted); color: var(--cr-muted); }
.cr-s-more { display: flex; flex-direction: column; gap: 4px; margin: 4px 8px 0; }
.cr-s-enc { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--cr-muted); }
.cr-s-select { background: var(--cr-input-bg); color: var(--cr-fg); border: 1px solid var(--cr-widget-border); border-radius: 3px; font: 12px var(--cr-ui-font); padding: 1px 4px; }
.cr-s-tabs { display: flex; flex-wrap: wrap; gap: 3px; margin: 6px 8px 0; }
.cr-s-tab { display: inline-flex; align-items: center; gap: 4px; max-width: 160px; border: 1px solid var(--cr-widget-border); background: none; border-radius: 10px; padding: 0 4px 0 8px; height: 20px; cursor: pointer; font-size: 11.5px; color: var(--cr-muted); }
.cr-s-tab span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--cr-font); }
.cr-s-tab[aria-pressed="true"] { color: var(--cr-fg); border-color: var(--cr-accent); }
.cr-s-tabx { padding: 0 3px; border-radius: 6px; }
.cr-s-tabx:hover { background: var(--cr-hover-row); }
.cr-s-status { margin: 6px 10px 2px; font-size: 12px; color: var(--cr-muted); }
.cr-s-status.cr-s-error { color: #f48771; }
.cr-s-tools { display: flex; align-items: center; gap: 2px; margin: 2px 8px 0; }
.cr-s-filter { padding: 2px 8px; font-size: 12px; }
.cr-s-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 8px 0; }
.cr-s-chip { border: 1px solid var(--cr-widget-border); background: none; border-radius: 10px; padding: 0 9px; height: 21px; cursor: pointer; font-size: 11.5px; color: var(--cr-muted); }
.cr-s-chip[aria-pressed="true"] { border-color: var(--cr-accent); background: rgba(55, 148, 255, 0.2); color: var(--cr-fg); }
.cr-s-chip[aria-pressed="true"]::before { content: '✓ '; }
.cr-s-list { flex: 1; min-height: 0; overflow: auto; margin-top: 6px; padding-bottom: 12px; outline: none; scrollbar-width: thin; scrollbar-color: var(--cr-slider) transparent; }
.cr-s-row { display: flex; align-items: center; gap: 5px; min-height: 22px; padding: 0 8px 0 6px; cursor: pointer; white-space: nowrap; overflow: hidden; }
.cr-s-row:hover { background: var(--cr-hover-row); }
.cr-s-list:focus .cr-s-row.cr-ex-focus, .cr-s-row.cr-ex-focus { box-shadow: inset 0 0 0 1px var(--cr-accent); }
.cr-s-file { font-weight: 600; height: 24px; }
.cr-s-file .cr-ex-name { font-weight: 600; }
.cr-s-count { margin-left: auto; flex: none; min-width: 18px; padding: 0 6px; border-radius: 9px; background: var(--cr-hover-row); font-size: 11px; text-align: center; font-variant-numeric: tabular-nums; }
.cr-s-scope { padding-left: 30px; color: var(--cr-tk-function); font: 12px var(--cr-font); }
.cr-s-scope .cr-sym-icon { width: 14px; height: 14px; }
.cr-toggle .cr-sym-icon { color: inherit; }
.cr-s-outside { color: var(--cr-muted); cursor: default; }
.cr-s-match { padding-left: 30px; font: 12.5px var(--cr-font); }
.cr-s-match.cr-s-in { padding-left: 44px; }
.cr-s-ln { flex: none; min-width: 4ch; text-align: right; color: var(--cr-gutter-fg); font-size: 11.5px; }
.cr-s-text { overflow: hidden; text-overflow: ellipsis; white-space: pre; }
.cr-s-text mark { background: var(--cr-find-bg); color: inherit; border-radius: 2px; box-shadow: 0 0 0 1px var(--cr-find-current-border); }
.cr-s-marks { margin-left: auto; display: flex; gap: 3px; flex: none; padding-left: 6px; }
.cr-quick.cr-quick-wide { width: min(1100px, calc(100% - 40px)); }
.cr-quick-body { display: flex; gap: 8px; min-height: 0; }
.cr-quick-body > ul { flex: 1; min-width: 0; }
.cr-quick-wide ul { max-height: var(--cr-quick-h, 340px); }
.cr-quick-preview { flex: 1.4; min-width: 0; height: var(--cr-quick-h, 340px); overflow: auto; margin-top: 6px; padding: 0 0 4px; border-left: 1px solid var(--cr-widget-border); position: relative; }
.cr-quick-preview .cr-hover-code { font-size: 12px; }
.cr-quick-nopreview .cr-quick-preview { display: none; }
.cr-quick li .cr-qdetail mark { background: var(--cr-find-bg); color: inherit; border-radius: 2px; }
.cr-quick li.cr-qstatus { font-size: 11.5px; cursor: default; }
/* Keys that can follow, after Space: a column at the bottom right, as which-key (helix) draws it.
   The keys in the editor's text color, commands in violet, groups in blue with a + */
.cr-keyhint { min-width: 300px; max-width: min(520px, calc(100vw - 24px)); overflow: auto; padding: 12px 14px 8px; font: 13px/1.75 var(--cr-font); border-color: var(--cr-keyhint-border); z-index: 40; }
.cr-keyhint-head { position: sticky; top: -12px; margin: -12px -4px 2px; padding: 4px 4px 0; background: var(--cr-widget-bg); color: var(--cr-keyhint-group); font-weight: 600; }
.cr-keyhint-row { display: flex; align-items: center; gap: 7px; white-space: nowrap; }
.cr-keyhint-row kbd { width: 2.2ch; flex: none; font: inherit; color: var(--cr-fg); text-align: right; }
.cr-keyhint-arrow { color: var(--cr-muted); flex: none; }
.cr-keyhint-text { color: var(--cr-keyhint-cmd); overflow: hidden; text-overflow: ellipsis; }
.cr-keyhint-group .cr-keyhint-text { color: var(--cr-keyhint-group); }
.cr-ki { width: 1.05em; height: 1.05em; flex: none; display: inline-flex; align-items: center; color: var(--cr-keyhint-cmd); }
.cr-ki-search { color: #4fc1ff; } .cr-ki-file { color: #73c991; } .cr-ki-mark { color: #e45fd8; } .cr-ki-code { color: #e8a25c; } .cr-ki-copy { color: #9fa8ff; } .cr-ki-list { color: #3ecfbf; } .cr-ki-back { color: #c586f0; } .cr-ki-jump { color: #b5d96a; }
.cr-theme-light .cr-ki-search { color: #0a7fd1; } .cr-theme-light .cr-ki-file { color: #2f8f4e; } .cr-theme-light .cr-ki-mark { color: #b5179e; } .cr-theme-light .cr-ki-code { color: #b86a12; } .cr-theme-light .cr-ki-copy { color: #4a56d0; } .cr-theme-light .cr-ki-list { color: #0f8a80; } .cr-theme-light .cr-ki-back { color: #8a3fc0; } .cr-theme-light .cr-ki-jump { color: #5f8a12; }
.cr-keyhint-foot { display: flex; justify-content: center; align-items: baseline; gap: 4px; margin-top: 6px; color: var(--cr-muted); font-size: 0.9em; }
.cr-keyhint-foot kbd { font: 0.85em var(--cr-font); padding: 0 4px; border-radius: 3px; background: var(--cr-hover-row); color: var(--cr-keyhint-group); margin-left: 10px; }
.cr-quick-preview .cr-qp-head { position: sticky; top: 0; z-index: 1; background: var(--cr-widget-bg); padding: 4px 8px; font-size: 11.5px; color: var(--cr-muted); font-family: var(--cr-font); }
.cr-qk { display: inline-block; width: 18px; text-align: center; border-radius: 3px; font: 700 10.5px/16px var(--cr-ui-font); flex: none; }
.cr-qk-f { color: #b180d7; }
.cr-qk-d { color: #4fc1ff; }
.cr-qk-t, .cr-qk-s, .cr-qk-u, .cr-qk-g { color: #4ec9b0; }
.cr-qk-v, .cr-qk-e { color: #9cdcfe; }
.cr-theme-light .cr-qk-f { color: #652d90; }
.cr-theme-light .cr-qk-d { color: #0070c1; }
.cr-theme-light .cr-qk-t, .cr-theme-light .cr-qk-s, .cr-theme-light .cr-qk-u, .cr-theme-light .cr-qk-g { color: #267f99; }
.cr-theme-light .cr-qk-v, .cr-theme-light .cr-qk-e { color: #001080; }
.tk-keyword { color: var(--cr-tk-keyword); }
.tk-keyword-control { color: var(--cr-tk-control); }
.tk-type { color: var(--cr-tk-type); }
.tk-type-keyword { color: var(--cr-tk-type-keyword); }
.tk-function { color: var(--cr-tk-function); }
.tk-variable { color: var(--cr-tk-variable); }
.tk-variable-member { color: var(--cr-tk-member); }
.tk-macro, .tk-constant { color: var(--cr-tk-macro); }
.tk-constant { color: var(--cr-tk-constant); }
/* The name a #define introduces: the preprocessor blue, which stands apart from the variable color */
.tk-macro-definition { color: var(--cr-tk-macro-def); }
.tk-number { color: var(--cr-tk-number); }
.tk-string { color: var(--cr-tk-string); }
.tk-string-escape { color: var(--cr-tk-escape); }
.tk-comment { color: var(--cr-tk-comment); font-style: italic; }
.tk-comment-doc-tag { color: var(--cr-tk-doc-tag); }
.tk-preprocessor { color: var(--cr-tk-pre); }
.tk-operator, .tk-delimiter { color: var(--cr-tk-op); }
.tk-delimiter-bracket { color: var(--cr-tk-op); }
@media (prefers-reduced-motion: reduce) {
  .cr-focused .cr-caret::before, .cr-hover { animation: none; }
  .cr-fold, .cr-ex-chev { transition: none; }
  .cr-line.cr-flash { animation: none; }
}
`;

const installed = new WeakSet();

// Adds the stylesheet once per document (or shadow root). Uses a constructable stylesheet,
// which strict Content-Security-Policy allows; falls back to a <style> element.
export function installStyles(root) {
  const target = root || document;
  if (installed.has(target)) return;
  installed.add(target);
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(READER_CSS);
    target.adoptedStyleSheets = [...target.adoptedStyleSheets, sheet];
  } catch {
    const s = document.createElement('style');
    s.textContent = READER_CSS;
    (target.head || target).appendChild(s);
  }
}
