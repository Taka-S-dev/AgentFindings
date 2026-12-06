// The right-click menu. Hosts add items in the 'contextMenu' event:
//   reader.on('contextMenu', (ev) => ev.items.push({ label: 'Open in editor', group: 'open', run: () => ... }));
// An item is { label, command?, args?, run?(ctx), key?, enabled?, group?, submenu?: [items] }.
//
// Items are shown by group, in MENU_GROUPS order, with a line between groups (an item without a
// group goes with 'other'); within a group they keep the order they were added. So a host names a
// group instead of counting positions. What does not depend on the place clicked (find, go to,
// fold) sits in a submenu, so the menu stays short and starts with what is about the word.
// An item with `submenu` opens it on hover, Enter or ArrowRight; ArrowLeft or Escape closes it.

import { el } from './dom.js';

export const MENU_GROUPS = ['navigation', 'open', 'highlight', 'mark', 'ruler', 'clipboard', 'other', 'more'];

// Place a menu in the window (not inside the reader, which may be short and clip it): below and to
// the right of (x, y) when it fits, else above or to the left (altX(width) gives the left side to use);
// a menu taller than the window gets the window's height and scrolls
function place(box, x, y, altX) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  box.style.position = 'fixed';
  box.style.maxHeight = `${vh - 8}px`;
  box.style.overflowY = 'auto';
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  let left = x;
  if (left + w > vw - 4) left = altX ? altX(w) : vw - w - 4;
  let top = y;
  if (top + h > vh - 4) top = y - h >= 4 && !altX ? y - h : vh - h - 4;
  box.style.left = `${Math.max(4, left)}px`;
  box.style.top = `${Math.max(4, top)}px`;
}

export class ContextMenu {
  constructor(reader) {
    this.r = reader;
    this.box = null;
    this.sub = null;
  }

  isOpen() {
    return !!this.box;
  }

  defaultItems(pos, word) {
    const r = this.r;
    const items = [];
    // About the word: where it is defined, used, called
    if (word) {
      if (r.hasProvider('definition')) {
        items.push({ label: r.t('goToDefinition'), command: 'goToDefinition', group: 'navigation' });
        items.push({ label: r.t('peekDefinition'), command: 'peekDefinition', group: 'navigation' });
      }
      if (r.hasProvider('references')) items.push({ label: r.t('findReferences'), command: 'findReferences', group: 'navigation' });
      if (r.events.has('callHierarchy')) items.push({ label: r.t('callHierarchy'), command: 'showCallHierarchy', group: 'navigation' });
    }
    // Pin a color on the word (or selection), in every file
    const target = r.highlightTarget();
    if (target) {
      const pinned = !!r.wordHighlights.find(target);
      items.push({ label: r.t(pinned ? 'unpinHighlight' : 'pinHighlight', target.length > 24 ? `${target.slice(0, 24)}…` : target), command: 'toggleWordHighlight', group: 'highlight' });
    }
    items.push({ label: r.t('manageHighlights'), command: 'manageHighlights', group: 'highlight' });
    if (r.wordHighlights.size) items.push({ label: r.t('clearHighlights', r.wordHighlights.size), command: 'clearWordHighlights', group: 'highlight' });
    // A mark on this line (a bookmark), the list of marks, removing them all
    const marked = !!r.lineMarks.find(r.uri, pos.line);
    items.push({ label: r.t(marked ? 'removeLineMark' : 'addLineMark'), command: 'toggleLineMark', group: 'mark' });
    items.push({ label: r.t('manageLineMarks'), command: 'manageLineMarks', group: 'mark' });
    if (r.lineMarks.size) items.push({ label: r.t('clearLineMarks', r.lineMarks.size), command: 'clearLineMarks', group: 'mark' });
    // A vertical line at the indent level here (0 = the left edge, 1 = one indent, ...)
    const level = r.rulerLevelAt();
    items.push({ label: r.t(r.columnRulers.has(level) ? 'removeRuler' : 'addRuler', level), command: 'toggleColumnRuler', group: 'ruler' });
    if (r.columnRulers.size) items.push({ label: r.t('clearRulers', r.columnRulers.size), command: 'clearColumnRulers', group: 'ruler' });
    items.push({ label: r.t('copy'), command: 'copy', group: 'clipboard', enabled: true });
    items.push({ label: r.t('copyPath'), command: 'copyPathLine', group: 'clipboard', enabled: !!r.uri });
    // Not about the place clicked (each has its own key): in a submenu
    const more = [
      { label: r.t('find'), command: 'find' },
      { label: r.t('goToLine'), command: 'goToLine' },
      { label: r.t('goToSymbol'), command: 'goToSymbol' },
      r.hasProvider('files') ? { label: r.t('quickOpen'), command: 'quickOpen' } : null,
      r.hasProvider('workspaceSymbols') ? { label: r.t('workspaceSymbols'), command: 'workspaceSymbols' } : null,
      { separator: true },
      { label: r.t('foldAll'), command: 'foldAll' },
      { label: r.t('unfoldAll'), command: 'unfoldAll' },
    ].filter(Boolean);
    items.push({ label: r.t('moreMenu'), submenu: more, group: 'more' });
    return items;
  }

  // Put items in group order with a line between groups. Items given with separators and no groups
  // (an older host) keep their order
  arrange(items) {
    const list = items.filter(Boolean);
    if (!list.some((it) => it.group)) return list;
    const groups = new Map(MENU_GROUPS.map((g) => [g, []]));
    for (const it of list) {
      if (it.separator) continue;
      const g = groups.has(it.group) ? it.group : 'other';
      groups.get(g).push(it);
    }
    const out = [];
    for (const g of MENU_GROUPS) {
      const its = groups.get(g);
      if (!its.length) continue;
      if (out.length) out.push({ separator: true });
      out.push(...its);
    }
    return out;
  }

  // Draw a list of items into a box. sub: the parent's button, for a submenu
  _build(items, ctx, parentBtn) {
    const r = this.r;
    const box = el('div', { class: `cr-widget cr-menu${parentBtn ? ' cr-submenu' : ''}`, role: 'menu' });
    let lastSep = true;
    for (const it of items) {
      if (!it) continue;
      if (it.separator) {
        if (!lastSep) box.appendChild(el('hr'));
        lastSep = true;
        continue;
      }
      const key = it.key || (it.command ? r.keymap.keysFor(it.command)[0] : '');
      const b = el('button', { role: 'menuitem', 'aria-haspopup': it.submenu ? 'menu' : null }, el('span', null, it.label), it.submenu ? el('span', { class: 'cr-key cr-sub-arrow' }, '▸') : key ? el('span', { class: 'cr-key' }, key) : null);
      if (it.submenu) {
        b.addEventListener('click', () => this._openSub(b, it.submenu, ctx, true));
        b.addEventListener('mouseenter', () => this._openSub(b, it.submenu, ctx, false));
      } else {
        b.addEventListener('click', () => {
          this.close();
          r.focus();
          if (it.run) it.run(ctx);
          else if (it.command) r.runCommand(it.command, it.args);
        });
        // Moving onto another item of the main menu closes an open submenu
        if (!parentBtn) b.addEventListener('mouseenter', () => this._closeSub());
      }
      if (it.enabled === false) b.disabled = true;
      box.appendChild(b);
      lastSep = false;
    }
    if (box.lastChild && box.lastChild.tagName === 'HR') box.lastChild.remove();
    box.addEventListener('mousedown', (ev) => ev.stopPropagation());
    // The pointer moves the selection, so only one item is ever highlighted (not one for the keys and one for the mouse)
    box.addEventListener('mouseover', (ev) => {
      const b = ev.target.closest('button');
      if (b && !b.disabled && b !== (r.root.getRootNode().activeElement || document.activeElement)) b.focus({ preventScroll: true });
    });
    box.addEventListener('keydown', (ev) => {
      const buttons = [...box.querySelectorAll(':scope > button:not(:disabled)')];
      const cur = r.root.getRootNode().activeElement || document.activeElement;
      const i = buttons.indexOf(cur);
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        buttons[(i + 1) % buttons.length].focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        buttons[(i - 1 + buttons.length) % buttons.length].focus();
      } else if ((ev.key === 'ArrowRight' || ev.key === 'Enter' || ev.key === ' ') && cur && cur.getAttribute('aria-haspopup')) {
        ev.preventDefault();
        cur.click();
      } else if ((ev.key === 'ArrowLeft' || ev.key === 'Escape') && parentBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        this._closeSub();
        parentBtn.focus();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        this.close();
        r.focus();
      }
    });
    return box;
  }

  // Open a submenu beside its item. focus: put the keys in it (Enter / ArrowRight / click)
  _openSub(btn, items, ctx, focus) {
    if (this.sub && this.sub.btn === btn) {
      if (focus) this._focusFirst(this.sub.box);
      return;
    }
    this._closeSub();
    const r = this.r;
    const box = this._build(items, ctx, btn);
    this._layer().appendChild(box);
    const br = btn.getBoundingClientRect();
    // To the right of the item; to the left if it would go past the window's edge
    place(box, br.right - 2, br.top - 4, (w) => br.left - w + 2);
    btn.setAttribute('aria-expanded', 'true');
    btn.classList.add('cr-sub-open');
    this.sub = { btn, box };
    if (focus) this._focusFirst(box);
  }

  _closeSub() {
    if (!this.sub) return;
    this.sub.box.remove();
    this.sub.btn.removeAttribute('aria-expanded');
    this.sub.btn.classList.remove('cr-sub-open');
    this.sub = null;
  }

  // Menus go in a layer at the top of the page (or of the shadow root), not inside the reader: the reader
  // may be short and its panes clip what overflows. The layer carries the reader's theme class, so the
  // menu keeps the reader's colors
  _layer() {
    const r = this.r;
    const top = r.root.getRootNode() instanceof ShadowRoot ? r.root.getRootNode() : document.body;
    if (!this.layerEl || this.layerEl.parentNode !== top) {
      this.layerEl = el('div', { class: 'cr-menu-layer' });
      top.appendChild(this.layerEl);
    }
    this.layerEl.className = `cr-menu-layer cr-theme-${r.options.theme === 'light' ? 'light' : 'dark'}`;
    // The fonts are set on the reader's root (.cr-root); carry them over
    const cs = getComputedStyle(r.root);
    for (const v of ['--cr-ui-font', '--cr-font']) this.layerEl.style.setProperty(v, cs.getPropertyValue(v));
    return this.layerEl;
  }

  _focusFirst(box) {
    const first = box.querySelector('button:not(:disabled)');
    if (first) first.focus();
  }

  show(x, y, items, pos) {
    this.close();
    const r = this.r;
    const ctx = r.contextAt(pos);
    const box = this._build(this.arrange(items), ctx, null);
    this._layer().appendChild(box);
    place(box, x, y);
    this.box = box;
    this._focusFirst(box);
    this._outside = (ev) => {
      if (this.box && !this.box.contains(ev.target) && !(this.sub && this.sub.box.contains(ev.target))) this.close();
    };
    setTimeout(() => window.addEventListener('mousedown', this._outside, true), 0);
  }

  close() {
    if (!this.box) return;
    this._closeSub();
    this.box.remove();
    this.box = null;
    window.removeEventListener('mousedown', this._outside, true);
  }
}
