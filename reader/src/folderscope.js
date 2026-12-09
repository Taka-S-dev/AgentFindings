// FolderScope: where to look, as a row of chosen folders ("all folders" when none) and a
// fzf-like picker to choose them. SearchView uses it; a host can put one above any list that
// searches by folder.
//
//   const scope = new FolderScope({ dirs: async () => ['src', 'src/backend'], messages, theme });
//   host.append(scope.root);
//   scope.on('change', (ev) => run(ev.paths));
//
// - dirs() is called when the picker opens; folders chosen before come first as "recent"
// - In the picker: type to narrow (letters in order), Up/Down, Tab marks several, Enter applies,
//   Escape closes, Ctrl+Backspace on an empty box goes back to all folders

import { Emitter } from './events.js';
import { el, clear } from './dom.js';
import { installStyles } from './styles.js';
import { MESSAGES_EN, format } from './i18n.js';
import { defaultIcon } from './icons.js';
import { fuzzyMatch } from './fuzzy.js';

const MAX_RECENT_FOLDERS = 12;
const MAX_FOLDER_ROWS = 300;

// The folder's name and the matched letters in bold
function highlightPositions(text, positions) {
  if (!positions || !positions.length) return [text];
  const set = new Set(positions);
  const out = [];
  let run = '';
  let bold = false;
  for (let i = 0; i < text.length; i++) {
    const b = set.has(i);
    if (b !== bold && run) {
      out.push(bold ? el('b', null, run) : run);
      run = '';
    }
    bold = b;
    run += text[i];
  }
  if (run) out.push(bold ? el('b', null, run) : run);
  return out;
}

export class FolderScope {
  constructor(opts = {}) {
    this.opts = opts;
    this.msg = { ...MESSAGES_EN, ...(opts.messages || {}) };
    this.events = new Emitter((e) => console.error(e));
    this.paths = [];
    this.recentPaths = [];
    this.picker = null;
    this.root = el('div', { class: `cr-scope${opts.theme ? ` cr-theme-${opts.theme}` : ''}` });
    this.row = el('div', { class: 'cr-s-scope-row' });
    this.root.appendChild(this.row);
    if (opts.styles !== false) installStyles(document);
    this._render();
  }

  t(key, ...args) {
    return format(this.msg[key] ?? key, ...args);
  }

  // 'change' ({ paths }) when the chosen folders change
  on(type, fn, o) {
    return this.events.on(type, fn, o);
  }

  setTheme(theme) {
    this.root.classList.toggle('cr-theme-dark', theme === 'dark');
    this.root.classList.toggle('cr-theme-light', theme === 'light');
  }

  setPaths(paths, notify = true) {
    this.paths = [...new Set((paths || []).filter(Boolean))];
    if (this.paths.length) this.recentPaths = [...this.paths, ...this.recentPaths.filter((p) => !this.paths.includes(p))].slice(0, MAX_RECENT_FOLDERS);
    this._render();
    if (notify) this.events.emit('change', { paths: [...this.paths] });
  }

  _render() {
    clear(this.row);
    this.row.appendChild(el('span', { class: 'cr-s-scope-label' }, this.t('searchIn')));
    if (!this.paths.length) this.row.appendChild(el('button', { class: 'cr-s-path cr-s-all', title: this.t('pickFolders'), onclick: () => this.pick() }, this.t('allFolders')));
    for (const p of this.paths) {
      this.row.appendChild(el('span', { class: 'cr-s-path', title: p },
        el('span', { class: 'cr-s-path-name', onclick: () => this.pick() }, p.split('/').slice(-2).join('/')),
        el('button', { class: 'cr-s-path-x', title: this.t('close'), 'aria-label': this.t('close'), onclick: () => this.setPaths(this.paths.filter((x) => x !== p)) }, '×')));
    }
    this.row.appendChild(el('button', { class: 'cr-toggle cr-s-pick', title: this.t('pickFolders'), 'aria-label': this.t('pickFolders'), onclick: () => this.pick() }, '⌕'));
  }

  async pick() {
    if (this.picker) {
      this.picker.input.focus();
      return;
    }
    const box = el('div', { class: 'cr-s-picker', role: 'dialog' });
    const input = el('input', { type: 'text', class: 'cr-s-input', placeholder: this.t('folderPlaceholder'), 'aria-label': this.t('pickFolders'), spellcheck: 'false' });
    const list = el('div', { class: 'cr-s-plist', role: 'listbox' });
    const foot = el('div', { class: 'cr-s-pfoot' });
    box.append(input, list, foot);
    this.root.appendChild(box);
    const marked = new Set(this.paths);
    const state = { input, box, rows: [], index: 0, all: null };
    this.picker = state;
    const render = () => {
      const q = input.value.trim();
      clear(list);
      let rows;
      if (!state.all) rows = [];
      else if (!q) {
        const recent = this.recentPaths.filter((p) => state.all.includes(p));
        rows = [...recent.map((p) => ({ p, pos: [], recent: true })), ...state.all.filter((p) => !recent.includes(p)).slice(0, MAX_FOLDER_ROWS).map((p) => ({ p, pos: [] }))];
      } else {
        rows = [];
        for (const p of state.all) {
          const name = p.split('/').pop();
          const a = fuzzyMatch(q, name);
          const b = a ? null : fuzzyMatch(q, p);
          if (!a && !b) continue;
          const off = p.length - name.length;
          rows.push({ p, score: a ? a.score + 40 - p.split('/').length : b.score - p.split('/').length, pos: a ? a.positions.map((x) => x + off) : b.positions });
        }
        rows.sort((x, y) => y.score - x.score || x.p.length - y.p.length);
        rows = rows.slice(0, MAX_FOLDER_ROWS);
      }
      state.rows = rows;
      state.index = Math.min(state.index, Math.max(0, rows.length - 1));
      if (!state.all) list.appendChild(el('div', { class: 'cr-ex-empty' }, this.t('loading')));
      else if (!rows.length) list.appendChild(el('div', { class: 'cr-ex-empty' }, this.t('noResults')));
      rows.forEach((r, i) => {
        const row = el('div', { class: `cr-s-prow${i === state.index ? ' cr-s-pcur' : ''}`, role: 'option', 'aria-selected': String(marked.has(r.p)), onmousedown: (ev) => {
          ev.preventDefault();
          state.index = i;
          if (ev.ctrlKey || ev.metaKey) {
            toggle(r.p);
            render();
          } else apply(r.p);
        } },
        el('span', { class: 'cr-s-pmark' }, marked.has(r.p) ? '●' : ''),
        defaultIcon({ name: r.p.split('/').pop(), dir: true }),
        el('span', { class: 'cr-ex-name' }, highlightPositions(r.p, r.pos)),
        r.recent ? el('span', { class: 'cr-ex-detail' }, this.t('recent')) : null);
        list.appendChild(row);
      });
      foot.textContent = this.t('pickerHelp', marked.size);
      const cur = list.querySelector('.cr-s-pcur');
      if (cur) cur.scrollIntoView({ block: 'nearest' });
    };
    const toggle = (p) => {
      if (marked.has(p)) marked.delete(p);
      else marked.add(p);
    };
    const close = () => {
      box.remove();
      this.picker = null;
      if (this.opts.onClose) this.opts.onClose();
    };
    const apply = (p) => {
      const chosen = marked.size ? [...marked] : p ? [p] : [];
      close();
      this.setPaths(chosen);
    };
    input.addEventListener('input', () => {
      state.index = 0;
      render();
    });
    input.addEventListener('keydown', (ev) => {
      const cur = state.rows[state.index];
      if (ev.key === 'ArrowDown' || (ev.ctrlKey && ev.key === 'n')) {
        ev.preventDefault();
        state.index = Math.min(state.rows.length - 1, state.index + 1);
        render();
      } else if (ev.key === 'ArrowUp' || (ev.ctrlKey && ev.key === 'p')) {
        ev.preventDefault();
        state.index = Math.max(0, state.index - 1);
        render();
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        if (cur) toggle(cur.p);
        state.index = Math.min(state.rows.length - 1, state.index + (ev.shiftKey ? -1 : 1));
        render();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        apply(cur ? cur.p : null);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        close();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Backspace' && !input.value) {
        ev.preventDefault();
        close();
        this.setPaths([]);
      }
    });
    input.addEventListener('blur', () => setTimeout(() => {
      if (this.picker === state && !box.contains(document.activeElement)) close();
    }, 150));
    render();
    input.focus();
    try {
      state.all = (await this.opts.dirs()) || [];
    } catch {
      state.all = [];
    }
    if (this.picker === state) render();
  }

  dispose() {
    if (this.picker) this.picker.box.remove();
    this.picker = null;
    this.events.clear();
    this.root.remove();
  }
}
