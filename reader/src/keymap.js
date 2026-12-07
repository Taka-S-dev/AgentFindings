// Key bindings and commands.
// A binding is 'Ctrl+K Ctrl+I' (a chord of two strokes), 'Mod+F' (Ctrl, or Cmd on macOS),
// 'Shift+F12', 'g g' or 'N' (a bare capital letter means Shift+letter).

import { Disposable } from './events.js';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const ALIASES = { esc: 'Escape', escape: 'Escape', enter: 'Enter', return: 'Enter', space: ' ', spacebar: ' ', tab: 'Tab', backspace: 'Backspace', del: 'Delete', delete: 'Delete', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End', plus: '+' };

function canonKey(k) {
  if (!k) return '';
  const a = ALIASES[k.toLowerCase()];
  if (a) return a;
  if (/^f\d{1,2}$/i.test(k)) return k.toUpperCase();
  if (k.length === 1) return k;
  return k[0].toUpperCase() + k.slice(1);
}

// One stroke 'Ctrl+Shift+O' -> canonical 'Ctrl+Shift+O'
export function parseStroke(s, isMac = IS_MAC) {
  const parts = s.split('+');
  let key = parts.pop();
  if (key === '' && parts.length) {
    // 'Ctrl++'
    parts.pop();
    key = '+';
  }
  const mods = new Set();
  for (const p of parts) {
    const m = p.toLowerCase();
    if (m === 'mod') mods.add(isMac ? 'Meta' : 'Ctrl');
    else if (m === 'ctrl' || m === 'control') mods.add('Ctrl');
    else if (m === 'alt' || m === 'option') mods.add('Alt');
    else if (m === 'shift') mods.add('Shift');
    else if (m === 'meta' || m === 'cmd' || m === 'command' || m === 'win') mods.add('Meta');
    else throw new Error(`unknown modifier '${p}' in '${s}'`);
  }
  key = canonKey(key);
  if (/^[a-zA-Z]$/.test(key)) {
    if (!parts.length && key === key.toUpperCase()) mods.add('Shift');
    key = key.toUpperCase();
  }
  return [...MOD_ORDER.filter((m) => mods.has(m)), key].join('+');
}

export function parseBinding(s, isMac) {
  return String(s).trim().split(/\s+/).map((x) => parseStroke(x, isMac));
}

// Canonical stroke for a keyboard event
export function eventStroke(ev) {
  let key = ev.key;
  if (!key || key === 'Unidentified' || key === 'Dead') return '';
  if (key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta' || key === 'OS') return '';
  key = canonKey(key);
  const mods = [];
  if (ev.ctrlKey) mods.push('Ctrl');
  if (ev.altKey) mods.push('Alt');
  // Shift is part of a symbol ('?', '*'), so it is not a separate modifier there
  if (ev.shiftKey && (key.length > 1 || /^[a-zA-Z]$/.test(key))) mods.push('Shift');
  if (ev.metaKey) mods.push('Meta');
  if (/^[a-zA-Z]$/.test(key)) key = key.toUpperCase();
  // With Alt, Ctrl or Cmd, a non-Latin layout (or Alt on macOS) gives another character for a
  // letter key: use the physical key, so Ctrl+F works on a Cyrillic or Greek layout too
  if ((ev.altKey || ev.ctrlKey || ev.metaKey) && ev.code && /^Key[A-Z]$/.test(ev.code) && key.length === 1 && !/^[A-Z]$/.test(key)) key = ev.code.slice(3);
  if (ev.code && /^Digit\d$/.test(ev.code) && (ev.ctrlKey || ev.altKey) && key.length === 1 && !/\d/.test(key)) key = ev.code.slice(5);
  return [...mods, key].join('+');
}

export function strokeLabel(stroke, isMac = IS_MAC) {
  if (!isMac) return stroke;
  return stroke.replace(/Meta\+/g, '⌘').replace(/Ctrl\+/g, '⌃').replace(/Alt\+/g, '⌥').replace(/Shift\+/g, '⇧');
}

export class Commands {
  constructor() {
    this.map = new Map();
  }

  register(id, run, info = {}) {
    if (typeof run !== 'function') throw new TypeError(`command ${id} needs a function`);
    const prev = this.map.get(id);
    this.map.set(id, { id, run, ...info });
    return new Disposable(() => {
      if (prev) this.map.set(id, prev);
      else this.map.delete(id);
    });
  }

  has(id) {
    return this.map.has(id);
  }

  get(id) {
    return this.map.get(id);
  }

  run(id, args, ctx) {
    const c = this.map.get(id);
    if (!c) throw new Error(`unknown command '${id}'`);
    return c.run(args, ctx);
  }
}

export class Keymap {
  constructor(opts = {}) {
    this.bindings = [];
    this.pending = [];
    this.pendingTimer = null;
    this.chordTimeout = opts.chordTimeout || 1500;
    this.isMac = opts.isMac ?? IS_MAC;
    this.seq = 0;
  }

  // add('F12', 'goToDefinition') or add({ key, command, args, when, priority })
  add(key, command, opts = {}) {
    const spec = typeof key === 'object' ? key : { key, command, ...opts };
    const list = (Array.isArray(spec.key) ? spec.key : [spec.key]).map((k) => ({
      keys: parseBinding(k, this.isMac),
      source: k,
      command: spec.command,
      args: spec.args,
      when: spec.when,
      priority: spec.priority || 0,
      seq: this.seq++,
    }));
    this.bindings.push(...list);
    return new Disposable(() => {
      this.bindings = this.bindings.filter((b) => !list.includes(b));
    });
  }

  addAll(map, opts = {}) {
    return Disposable.from(Object.entries(map).map(([k, c]) => this.add(k, c, opts)));
  }

  keysFor(command) {
    return this.bindings.filter((b) => b.command === command).map((b) => this.label(b.keys));
  }

  // 'Space f f', 'Space s S', 'Ctrl+K Ctrl+M' for a list of strokes: a letter alone is written as
  // it is typed (f, and S for Shift+S), as Vim keys are
  label(keys) {
    return keys.map((s) => {
      if (/^[A-Z]$/.test(s)) return s.toLowerCase();
      if (/^Shift\+[A-Z]$/.test(s)) return s.slice(6);
      return strokeLabel(s, this.isMac).replace(/(^|\+) $/, '$1Space');
    }).join(' ');
  }

  // What can follow the strokes typed so far: [{ stroke, label, binding }] (binding is null where
  // more strokes are needed), for a hint of the keys after Space
  continuations(seq, ctx) {
    const out = new Map();
    for (const b of this.bindings) {
      if (b.keys.length <= seq.length || (b.when && !b.when(ctx))) continue;
      if (!seq.every((s, i) => b.keys[i] === s)) continue;
      const next = b.keys[seq.length];
      const full = b.keys.length === seq.length + 1;
      const had = out.get(next);
      if (!had || (full && (!had.binding || b.priority > had.binding.priority || (b.priority === had.binding.priority && b.seq > had.binding.seq)))) out.set(next, { stroke: next, label: this.label([next]), binding: full ? b : had ? had.binding : null });
    }
    return [...out.values()];
  }

  reset() {
    const had = this.pending.length;
    this.pending = [];
    clearTimeout(this.pendingTimer);
    if (had && this.onReset) this.onReset();
  }

  // Wait longer for the next stroke of the chord typed so far
  hold(ms) {
    if (!this.pending.length) return;
    clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => this.reset(), ms);
  }

  // Returns { binding } for a full match, { pending: true } inside a chord, or null.
  resolve(stroke, ctx) {
    if (!stroke) return null;
    const ok = (b) => !b.when || b.when(ctx);
    const pick = (seq) => {
      let best = null;
      let prefix = false;
      for (const b of this.bindings) {
        if (b.keys.length < seq.length) continue;
        let same = true;
        for (let i = 0; i < seq.length; i++) if (b.keys[i] !== seq[i]) same = false;
        if (!same || !ok(b)) continue;
        if (b.keys.length === seq.length) {
          if (!best || b.priority > best.priority || (b.priority === best.priority && b.seq > best.seq)) best = b;
        } else prefix = true;
      }
      return { best, prefix };
    };
    if (this.pending.length) {
      const seq = [...this.pending, stroke];
      const r = pick(seq);
      clearTimeout(this.pendingTimer);
      this.pending = [];
      if (r.prefix && !r.best) {
        // one level deeper: still inside the chord (onReset is not told)
        this.pending = seq;
        this.pendingTimer = setTimeout(() => this.reset(), this.chordTimeout);
        return { pending: true };
      }
      if (this.onReset) this.onReset();
      if (r.best) return { binding: r.best };
      // fall through: try the stroke on its own
    }
    const r = pick([stroke]);
    // A chord that starts with this stroke wins over a single-stroke binding of the same key
    // (as in VS Code: binding Ctrl+K alone would make every Ctrl+K chord unreachable)
    if (r.prefix) {
      this.pending = [stroke];
      this.pendingTimer = setTimeout(() => this.reset(), this.chordTimeout);
      return { pending: true };
    }
    return r.best ? { binding: r.best } : null;
  }
}
