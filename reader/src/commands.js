// Built-in commands and key maps. Hosts can rebind with reader.keymap.add(key, commandId)
// or replace a command with reader.commands.register(id, fn).

export const DEFAULT_KEYS = {
  ArrowUp: 'cursorUp',
  ArrowDown: 'cursorDown',
  ArrowLeft: 'cursorLeft',
  ArrowRight: 'cursorRight',
  'Shift+ArrowUp': 'cursorUpSelect',
  'Shift+ArrowDown': 'cursorDownSelect',
  'Shift+ArrowLeft': 'cursorLeftSelect',
  'Shift+ArrowRight': 'cursorRightSelect',
  'Mod+ArrowLeft': 'cursorWordLeft',
  'Mod+ArrowRight': 'cursorWordRight',
  'Mod+Shift+ArrowLeft': 'cursorWordLeftSelect',
  'Mod+Shift+ArrowRight': 'cursorWordRightSelect',
  'Ctrl+ArrowUp': 'scrollLineUp',
  'Ctrl+ArrowDown': 'scrollLineDown',
  PageUp: 'cursorPageUp',
  PageDown: 'cursorPageDown',
  'Shift+PageUp': 'cursorPageUpSelect',
  'Shift+PageDown': 'cursorPageDownSelect',
  Home: 'cursorHome',
  End: 'cursorEnd',
  'Shift+Home': 'cursorHomeSelect',
  'Shift+End': 'cursorEndSelect',
  'Mod+Home': 'cursorTop',
  'Mod+End': 'cursorBottom',
  'Mod+Shift+Home': 'cursorTopSelect',
  'Mod+Shift+End': 'cursorBottomSelect',
  'Mod+A': 'selectAll',
  'Mod+C': 'copy',
  'Mod+L': 'selectLine',
  'Mod+F': 'find',
  F3: 'findNext',
  'Shift+F3': 'findPrevious',
  'Mod+F3': 'findWordUnderCursor',
  'Mod+G': 'goToLine',
  'Mod+P': 'quickOpen',
  'Ctrl+]': 'goToDefinition',
  'Ctrl+T': 'popTag',
  'Mod+Shift+T': 'workspaceSymbols',
  'Shift+Alt+H': 'showCallHierarchy',
  'Mod+K Mod+H': 'toggleWordHighlight',
  'Mod+K Mod+Shift+H': 'manageHighlights',
  'Mod+K Mod+V': 'toggleColumnRuler',
  'Mod+K Mod+M': 'toggleLineMark',
  'Mod+K Mod+Shift+M': 'manageLineMarks',
  F2: 'nextLineMark',
  'Shift+F2': 'prevLineMark',
  F8: 'nextHighlight',
  'Shift+F8': 'prevHighlight',
  'Ctrl+;': 'flash',
  'Alt+Shift+T': 'workspaceSymbols',
  'Mod+Shift+O': 'goToSymbol',
  F12: 'goToDefinition',
  'Alt+F12': 'peekDefinition',
  'Shift+F12': 'findReferences',
  'Mod+K Mod+I': 'showHover',
  'Alt+ArrowLeft': 'goBack',
  'Alt+ArrowRight': 'goForward',
  'Mod+Shift+[': 'fold',
  'Mod+{': 'fold',
  'Mod+Shift+]': 'unfold',
  'Mod+}': 'unfold',
  'Mod+K Mod+L': 'toggleFold',
  'Mod+K Mod+0': 'foldAll',
  'Mod+K Mod+J': 'unfoldAll',
  'Mod+Shift+\\': 'jumpToBracket',
  'Mod+|': 'jumpToBracket',
  Escape: 'escape',
  'Shift+F10': 'contextMenu',
  ContextMenu: 'contextMenu',
};

// Vim-style keys for reading (no editing). Added on top of the default keys.
export const VIM_KEYS = {
  j: 'cursorDown',
  k: 'cursorUp',
  h: 'cursorLeft',
  l: 'cursorRight',
  w: 'cursorWordRight',
  b: 'cursorWordLeft',
  0: 'cursorLineStart',
  $: 'cursorEnd',
  '^': 'cursorHome',
  'g g': 'cursorTop',
  G: 'cursorBottom',
  'Ctrl+D': 'halfPageDown',
  'Ctrl+U': 'halfPageUp',
  // Ctrl+F stays "find" (what a viewer in a window is expected to do); Ctrl+D and PageDown scroll
  'Ctrl+B': 'cursorPageUp',
  'Ctrl+E': 'scrollLineDown',
  'Ctrl+Y': 'scrollLineUp',
  '/': 'find',
  n: 'findNext',
  N: 'findPrevious',
  '*': 'searchWordForward',
  '#': 'searchWordBackward',
  '%': 'jumpToBracket',
  s: 'flash',
  K: 'showHover',
  'g d': 'goToDefinition',
  'g D': 'peekDefinition',
  'g r': 'findReferences',
  'Ctrl+O': 'goBack',
  'Ctrl+I': 'goForward',
  '] h': 'nextHighlight',
  '[ h': 'prevHighlight',
  'z c': 'fold',
  'z o': 'unfold',
  'z a': 'toggleFold',
  'z M': 'foldAll',
  'z R': 'unfoldAll',
  'z z': 'centerCursor',
  'z t': 'cursorToTop',
  V: 'selectLine',
  y: 'copy',
  // Space keys: find (f) and search (s) follow LazyVim's defaults (Space f g searches text here);
  // highlight words and lines (h), jump while reading (j) and copy (y) are added for reading code.
  // After Space, a hint lists the keys that can follow
  'Space Space': 'quickOpen',
  'Space f f': 'quickOpen',
  'Space f r': 'recentFiles',
  'Space f o': 'openFromClipboard',
  'Space f g': 'grep',
  'Space /': 'grep',
  'Space s g': 'grep',
  'Space s w': 'grepWord',
  'Space s b': 'searchLines',
  'Space s s': 'goToSymbol',
  'Space s S': 'workspaceSymbols',
  'Space s j': 'jumpList',
  'Space s m': 'manageLineMarks',
  'Space s k': 'commandList',
  'Space s R': 'resumePicker',
  'Space h h': 'toggleWordHighlight',
  'Space h n': 'nextHighlight',
  'Space h p': 'prevHighlight',
  'Space h c': 'clearWordHighlights',
  'Space h o': 'manageHighlights',
  'Space h l': 'toggleLineMark',
  'Space h j': 'nextLineMark',
  'Space h k': 'prevLineMark',
  'Space h L': 'clearLineMarks',
  'Space j g': 'goToDefinition',
  'Space j p': 'peekDefinition',
  'Space j s': 'findReferences',
  'Space j c': 'showCallers',
  'Space j h': 'showCallHierarchy',
  'Space y p': 'copyPathLine',
};

// Names for the groups of Space keys, shown in the hint after Space
export const KEY_GROUPS = { 'Space f': 'groupFind', 'Space s': 'groupSearch', 'Space h': 'groupHighlight', 'Space j': 'groupJump', 'Space y': 'groupCopy' };

export function registerDefaultCommands(r) {
  const c = r.commands;
  const doc = () => r.doc;
  const move = (fn, select, reason = 'keyboard') => {
    if (!doc()) return;
    const head = fn(r.sel.head);
    if (!head) return;
    r.setSelection(select ? r.sel.anchor : head, head, { reason, keepGoal: true });
  };
  const collapseOr = (dir, select) => {
    const s = r.getSelection();
    if (!select && !s.empty) {
      const p = dir < 0 ? s.from : s.to;
      r.setSelection(p, p, { reason: 'keyboard' });
      return true;
    }
    return false;
  };
  const vertical = (lines, select) => {
    if (!doc()) return;
    const head = r.sel.head;
    if (r.goalCol == null) r.goalCol = colOf(doc().getLine(head.line), head.ch, r.options.tabSize);
    let line = head.line;
    for (let i = 0; i < Math.abs(lines); i++) {
      const next = r.layout.nextVisible(line, Math.sign(lines));
      if (next === line) break;
      line = next;
    }
    let ch = chAtCol(doc().getLine(line), r.goalCol, r.options.tabSize);
    if (lines < 0 && line === head.line) ch = 0;
    if (lines > 0 && line === head.line) ch = doc().getLine(line).length;
    const goal = r.goalCol;
    r.setSelection(select ? r.sel.anchor : { line, ch }, { line, ch }, { reason: 'keyboard', keepGoal: true });
    r.goalCol = goal;
  };
  const page = () => Math.max(1, Math.floor(r.scroller.clientHeight / r.lineHeight) - 1);

  c.register('cursorUp', () => vertical(-1, false));
  c.register('cursorDown', () => vertical(1, false));
  c.register('cursorUpSelect', () => vertical(-1, true));
  c.register('cursorDownSelect', () => vertical(1, true));
  c.register('cursorLeft', () => collapseOr(-1, false) || move((p) => stepCh(doc(), p, -1), false));
  c.register('cursorRight', () => collapseOr(1, false) || move((p) => stepCh(doc(), p, 1), false));
  c.register('cursorLeftSelect', () => move((p) => stepCh(doc(), p, -1), true));
  c.register('cursorRightSelect', () => move((p) => stepCh(doc(), p, 1), true));
  c.register('cursorWordLeft', () => move((p) => doc().wordBoundary(p, -1), false));
  c.register('cursorWordRight', () => move((p) => doc().wordBoundary(p, 1), false));
  c.register('cursorWordLeftSelect', () => move((p) => doc().wordBoundary(p, -1), true));
  c.register('cursorWordRightSelect', () => move((p) => doc().wordBoundary(p, 1), true));
  c.register('cursorPageUp', () => {
    r.scroller.scrollTop -= page() * r.lineHeight;
    vertical(-page(), false);
  });
  c.register('cursorPageDown', () => {
    r.scroller.scrollTop += page() * r.lineHeight;
    vertical(page(), false);
  });
  c.register('cursorPageUpSelect', () => vertical(-page(), true));
  c.register('cursorPageDownSelect', () => vertical(page(), true));
  c.register('halfPageDown', () => {
    const n = Math.max(1, Math.floor(page() / 2));
    r.scroller.scrollTop += n * r.lineHeight;
    vertical(n, false);
  });
  c.register('halfPageUp', () => {
    const n = Math.max(1, Math.floor(page() / 2));
    r.scroller.scrollTop -= n * r.lineHeight;
    vertical(-n, false);
  });
  // Home goes to the first non-blank character, then to column 0
  const home = (p) => {
    const t = doc().getLine(p.line);
    const first = t.search(/\S|$/);
    return { line: p.line, ch: p.ch === first ? 0 : first };
  };
  c.register('cursorHome', () => move(home, false));
  c.register('cursorHomeSelect', () => move(home, true));
  c.register('cursorLineStart', () => move((p) => ({ line: p.line, ch: 0 }), false));
  c.register('cursorEnd', () => move((p) => ({ line: p.line, ch: doc().getLine(p.line).length }), false));
  c.register('cursorEndSelect', () => move((p) => ({ line: p.line, ch: doc().getLine(p.line).length }), true));
  c.register('cursorTop', () => {
    r._pushHistory();
    move(() => ({ line: 1, ch: 0 }), false);
  });
  c.register('cursorBottom', () => {
    r._pushHistory();
    move(() => ({ line: doc().lineCount, ch: 0 }), false);
  });
  c.register('cursorTopSelect', () => move(() => ({ line: 1, ch: 0 }), true));
  c.register('cursorBottomSelect', () => move(() => ({ line: doc().lineCount, ch: doc().getLine(doc().lineCount).length }), true));
  c.register('scrollLineUp', () => {
    r.scroller.scrollTop -= r.lineHeight;
  });
  c.register('scrollLineDown', () => {
    r.scroller.scrollTop += r.lineHeight;
  });
  c.register('centerCursor', () => r.reveal(r.sel.head.line, { align: 'center' }));
  c.register('cursorToTop', () => r.reveal(r.sel.head.line, { align: 'top' }));
  c.register('selectAll', () => {
    if (!doc()) return;
    const last = doc().lineCount;
    r.setSelection({ line: 1, ch: 0 }, { line: last, ch: doc().getLine(last).length }, { reveal: false, reason: 'selectAll' });
  });
  c.register('selectLine', () => {
    if (!doc()) return;
    const s = r.getSelection();
    const a = s.from.line;
    const b = s.empty ? s.head.line : s.to.ch === 0 && s.to.line > s.from.line ? s.to.line - 1 : s.to.line;
    const end = b < doc().lineCount ? { line: b + 1, ch: 0 } : { line: b, ch: doc().getLine(b).length };
    const extend = !s.empty && s.from.ch === 0 && s.to.ch === 0;
    r.setSelection({ line: a, ch: 0 }, extend && end.line < doc().lineCount ? { line: end.line + 1, ch: 0 } : end, { reason: 'keyboard' });
  });
  c.register('copy', async () => {
    const t = r.getSelectedText() || (doc() ? doc().getLine(r.sel.head.line) + '\n' : '');
    const ev = r.emit('copy', { text: t });
    if (ev.defaultPrevented) return;
    try {
      await navigator.clipboard.writeText(ev.text);
    } catch {
      /* the native copy event handles keyboard copy */
    }
  });
  c.register('copyPathLine', async () => {
    const s = r.getSelection();
    const lines = s.empty || s.from.line === s.to.line ? `${s.from.line}` : `${s.from.line}-${s.to.ch === 0 ? s.to.line - 1 : s.to.line}`;
    const text = `${r.uri}:${lines}`;
    const ev = r.emit('copy', { text, kind: 'path' });
    if (ev.defaultPrevented) return;
    try {
      await navigator.clipboard.writeText(ev.text);
    } catch {
      /* clipboard not allowed */
    }
  });
  c.register('find', () => r.find.open());
  c.register('findNext', () => (r.find.hasQuery() ? r.find.next() : r.find.open()));
  c.register('findPrevious', () => (r.find.hasQuery() ? r.find.prev() : r.find.open()));
  const searchWord = (dir) => {
    const w = r.wordAt(r.sel.head);
    if (!w) return;
    r.find.setQuery(w.text, { wholeWord: true, caseSensitive: true, regex: false, show: false });
    if (dir > 0) r.find.next();
    else r.find.prev();
  };
  c.register('findWordUnderCursor', () => searchWord(1));
  c.register('searchWordForward', () => searchWord(1));
  c.register('searchWordBackward', () => searchWord(-1));
  c.register('goToLine', () => r.quick.goToLine());
  c.register('quickOpen', () => r.quick.quickOpen());
  c.register('workspaceSymbols', () => r.quick.workspaceSymbols());
  c.register('grep', () => r.quick.grep());
  c.register('recentFiles', () => r.quick.recentFiles());
  c.register('openFromClipboard', () => r.quick.openFromClipboard());
  c.register('showCallers', () => r.quick.callers());
  c.register('grepWord', () => r.quick.grepWord());
  c.register('searchLines', () => r.quick.lines());
  c.register('jumpList', () => r.quick.jumps());
  c.register('commandList', () => r.quick.commands());
  c.register('resumePicker', () => r.quick.resume());
  c.register('popTag', () => r.popTag());
  c.register('flash', () => r.flash.start());
  // The host shows the tree (CallTree): the reader says where and for which name
  c.register('showCallHierarchy', () => {
    const w = r.wordAt(r.sel.head);
    if (!w) return r.showMessage(r.t('noWord'), r.sel.head);
    r.emit('callHierarchy', { pos: { ...r.sel.head }, word: w.text, uri: r.uri, scopes: r.scopesAt(r.sel.head.line) });
    return undefined;
  });
  c.register('goToSymbol', () => r.quick.goToSymbol());
  c.register('goToDefinition', () => r.goToDefinition());
  c.register('peekDefinition', () => r.peekDefinition());
  c.register('findReferences', () => r.findReferences());
  c.register('showHover', () => r.showHover());
  // Pinned word highlights: color the word at the cursor (or the selection) in every file, or uncolor it
  c.register('toggleWordHighlight', () => r.toggleWordHighlight());
  c.register('clearWordHighlights', () => r.wordHighlights.clear());
  c.register('manageHighlights', () => r.manageHighlights());
  // A vertical line kept at the indent level of the cursor (to follow nested branches), or removed
  c.register('toggleColumnRuler', () => r.toggleColumnRuler());
  c.register('clearColumnRulers', () => r.columnRulers.clear());
  // Line marks (bookmarks): mark the cursor's line, list them, step through them, remove them
  c.register('toggleLineMark', () => r.toggleLineMark());
  c.register('manageLineMarks', () => r.manageLineMarks());
  c.register('nextLineMark', () => r.nextLineMark(1));
  c.register('prevLineMark', () => r.nextLineMark(-1));
  c.register('clearLineMarks', () => r.lineMarks.clear());
  c.register('nextHighlight', () => r.nextHighlight(null, 1));
  c.register('prevHighlight', () => r.nextHighlight(null, -1));
  c.register('goBack', () => r.goBack());
  c.register('goForward', () => r.goForward());
  c.register('fold', () => r.fold(r.sel.head.line) || r.fold(r._foldFor(r.sel.head.line)?.start));
  c.register('unfold', () => r.unfold(r.sel.head.line));
  c.register('toggleFold', () => r.toggleFold(r.sel.head.line));
  c.register('foldAll', () => r.foldAll(['brace', 'comment', 'region']));
  c.register('unfoldAll', () => r.unfoldAll());
  c.register('jumpToBracket', () => {
    const { line, ch } = r.sel.head;
    let m = r.structure.pairs.get(`${line}:${ch}`) || r.structure.pairs.get(`${line}:${ch - 1}`);
    if (!m) {
      // Not on a bracket: jump to the end of the enclosing block
      const sc = r.scopesAt(line).pop();
      if (sc) m = { line: sc.end, ch: Math.max(0, r.doc.getLine(sc.end).indexOf('}')) };
    }
    if (m) r.setSelection(m, m, { reason: 'keyboard' });
  });
  c.register('contextMenu', () => {
    const rect = r.rangeRect(r.sel.head.line, r.sel.head.ch, r.sel.head.ch + 1);
    if (!rect) return;
    const word = r.wordAt(r.sel.head);
    const items = r.menu.defaultItems(r.sel.head, word);
    const ev = r.emit('contextMenu', { pos: r.sel.head, word: word ? word.text : '', items });
    if (!ev.defaultPrevented) r.menu.show(rect.left, rect.bottom, ev.items, r.sel.head);
  });
  // Escape closes the innermost thing that is open
  c.register('escape', () => {
    if (r.menu.isOpen()) return r.menu.close();
    if (r.quick.isOpen()) return r.quick.close(true);
    if (r.hover.isVisible()) return r.hover.hide(true);
    if (r.find.isOpen()) return r.find.close();
    if (r.closePeek()) return undefined;
    if (r.parent && r.parent.closePeek()) return r.parent.focus();
    const s = r.getSelection();
    if (!s.empty) return r.setSelection(s.head, s.head, { reason: 'keyboard' });
    if (r.occurrences.length) {
      r.occurrences = [];
      r.occByLine = null;
      r._bump();
      if (r.scrollbar) r.scrollbar.invalidate();
    }
    return undefined;
  });
}

function stepCh(doc, p, dir) {
  if (dir < 0) {
    if (p.ch > 0) return { line: p.line, ch: p.ch - 1 };
    return p.line > 1 ? { line: p.line - 1, ch: doc.getLine(p.line - 1).length } : p;
  }
  if (p.ch < doc.getLine(p.line).length) return { line: p.line, ch: p.ch + 1 };
  return p.line < doc.lineCount ? { line: p.line + 1, ch: 0 } : p;
}

export function colOf(text, ch, tabSize) {
  let col = 0;
  for (let i = 0; i < ch && i < text.length; i++) col += text[i] === '\t' ? tabSize - (col % tabSize) : 1;
  return col;
}

export function chAtCol(text, col, tabSize) {
  let c = 0;
  for (let i = 0; i < text.length; i++) {
    const w = text[i] === '\t' ? tabSize - (c % tabSize) : 1;
    if (c + w / 2 > col) return i;
    c += w;
  }
  return text.length;
}
