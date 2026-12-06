// The right-click menu. Hosts add items in the 'contextMenu' event:
//   reader.on('contextMenu', (ev) => ev.items.push({ label: 'Open in editor', run: () => ... }));
// An item is { label, command?, args?, run?(ctx), key?, enabled?, group? } or { separator: true }.

import { el } from './dom.js';

export class ContextMenu {
  constructor(reader) {
    this.r = reader;
    this.box = null;
  }

  isOpen() {
    return !!this.box;
  }

  defaultItems(pos, word) {
    const r = this.r;
    const items = [];
    if (word) {
      if (r.hasProvider('definition')) {
        items.push({ label: r.t('goToDefinition'), command: 'goToDefinition', group: 'navigation' });
        items.push({ label: r.t('peekDefinition'), command: 'peekDefinition', group: 'navigation' });
      }
      if (r.hasProvider('references')) items.push({ label: r.t('findReferences'), command: 'findReferences', group: 'navigation' });
      if (r.events.has('callHierarchy')) items.push({ label: r.t('callHierarchy'), command: 'showCallHierarchy', group: 'navigation' });
      if (items.length) items.push({ separator: true });
    }
    // Pin a color on the word (or selection), in every file
    const target = r.highlightTarget();
    if (target) {
      const pinned = !!r.wordHighlights.find(target);
      items.push({ label: r.t(pinned ? 'unpinHighlight' : 'pinHighlight', target.length > 24 ? `${target.slice(0, 24)}…` : target), command: 'toggleWordHighlight', group: 'highlight' });
    }
    items.push({ label: r.t('manageHighlights'), command: 'manageHighlights', group: 'highlight' });
    // A vertical line at the indent level here (0 = the left edge, 1 = one indent, ...)
    const level = r.rulerLevelAt();
    items.push({ label: r.t(r.columnRulers.has(level) ? 'removeRuler' : 'addRuler', level), command: 'toggleColumnRuler', group: 'highlight' });
    if (r.columnRulers.size) items.push({ label: r.t('clearRulers', r.columnRulers.size), command: 'clearColumnRulers', group: 'highlight' });
    if (r.wordHighlights.size) items.push({ label: r.t('clearHighlights', r.wordHighlights.size), command: 'clearWordHighlights', group: 'highlight' });
    items.push({ separator: true });
    items.push({ label: r.t('copy'), command: 'copy', group: 'clipboard', enabled: true });
    items.push({ label: r.t('copyPath'), command: 'copyPathLine', group: 'clipboard', enabled: !!r.uri });
    items.push({ separator: true });
    items.push({ label: r.t('find'), command: 'find', group: 'find' });
    items.push({ label: r.t('goToLine'), command: 'goToLine', group: 'find' });
    items.push({ label: r.t('goToSymbol'), command: 'goToSymbol', group: 'find' });
    if (r.hasProvider('files')) items.push({ label: r.t('quickOpen'), command: 'quickOpen', group: 'find' });
    if (r.hasProvider('workspaceSymbols')) items.push({ label: r.t('workspaceSymbols'), command: 'workspaceSymbols', group: 'find' });
    items.push({ separator: true });
    items.push({ label: r.t('foldAll'), command: 'foldAll', group: 'fold' });
    items.push({ label: r.t('unfoldAll'), command: 'unfoldAll', group: 'fold' });
    return items;
  }

  show(x, y, items, pos) {
    this.close();
    const r = this.r;
    const ctx = r.contextAt(pos);
    const box = el('div', { class: 'cr-widget cr-menu', role: 'menu' });
    let lastSep = true;
    for (const it of items) {
      if (!it) continue;
      if (it.separator) {
        if (!lastSep) box.appendChild(el('hr'));
        lastSep = true;
        continue;
      }
      const key = it.key || (it.command ? r.keymap.keysFor(it.command)[0] : '');
      const b = el('button', { role: 'menuitem', onclick: () => {
        this.close();
        r.focus();
        if (it.run) it.run(ctx);
        else if (it.command) r.runCommand(it.command, it.args);
      } }, el('span', null, it.label), key ? el('span', { class: 'cr-key' }, key) : null);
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
      const buttons = [...box.querySelectorAll('button:not(:disabled)')];
      const i = buttons.indexOf(r.root.getRootNode().activeElement || document.activeElement);
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        buttons[(i + 1) % buttons.length].focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        buttons[(i - 1 + buttons.length) % buttons.length].focus();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        this.close();
        r.focus();
      }
    });
    r.root.appendChild(box);
    const rr = r.root.getBoundingClientRect();
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    box.style.left = `${Math.max(2, Math.min(x - rr.left, rr.width - w - 4))}px`;
    box.style.top = `${Math.max(2, y - rr.top + h > rr.height ? y - rr.top - h : y - rr.top)}px`;
    this.box = box;
    const first = box.querySelector('button:not(:disabled)');
    if (first) first.focus();
    this._outside = (ev) => {
      if (this.box && !this.box.contains(ev.target)) this.close();
    };
    setTimeout(() => window.addEventListener('mousedown', this._outside, true), 0);
  }

  close() {
    if (!this.box) return;
    this.box.remove();
    this.box = null;
    window.removeEventListener('mousedown', this._outside, true);
  }
}
