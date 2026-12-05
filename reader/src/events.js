// Events, disposables and cancelable event objects.

export class Disposable {
  constructor(fn) {
    this._fn = typeof fn === 'function' ? fn : null;
  }

  dispose() {
    const f = this._fn;
    this._fn = null;
    if (f) f();
  }

  static from(...items) {
    return new Disposable(() => {
      for (const d of items.flat()) if (d && typeof d.dispose === 'function') d.dispose();
    });
  }
}

export class ReaderEvent {
  constructor(type, detail) {
    this.type = type;
    if (detail) Object.assign(this, detail);
    this.defaultPrevented = false;
    this.propagationStopped = false;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.propagationStopped = true;
  }
}

// Handlers run in priority order (higher first, then registration order).
// A handler may call event.stopPropagation() to stop later handlers, and
// event.preventDefault() to cancel the reader's default action.
// The '*' type receives every event.
export class Emitter {
  constructor(onError) {
    this._handlers = new Map();
    this._seq = 0;
    this._onError = onError || ((e) => console.error(e));
  }

  on(type, fn, opts = {}) {
    if (typeof fn !== 'function') throw new TypeError('handler must be a function');
    const entry = { fn, priority: opts.priority || 0, once: !!opts.once, seq: this._seq++ };
    const list = this._handlers.get(type) || [];
    list.push(entry);
    list.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    this._handlers.set(type, list);
    return new Disposable(() => this._remove(type, entry));
  }

  once(type, fn, opts = {}) {
    return this.on(type, fn, { ...opts, once: true });
  }

  _remove(type, entry) {
    const list = this._handlers.get(type);
    if (!list) return;
    const i = list.indexOf(entry);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) this._handlers.delete(type);
  }

  has(type) {
    return this._handlers.has(type) || this._handlers.has('*');
  }

  emit(type, detail) {
    const ev = detail instanceof ReaderEvent ? detail : new ReaderEvent(type, detail);
    const list = [...(this._handlers.get(type) || []).map((h) => [type, h]), ...(type === '*' ? [] : (this._handlers.get('*') || []).map((h) => ['*', h]))];
    for (const [t, h] of list) {
      if (h.once) this._remove(t, h);
      try {
        h.fn(ev);
      } catch (e) {
        this._onError(e);
      }
      if (ev.propagationStopped) break;
    }
    return ev;
  }

  clear() {
    this._handlers.clear();
  }
}
