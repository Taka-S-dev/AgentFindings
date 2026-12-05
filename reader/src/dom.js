// Small DOM helpers. Styles are set through the CSSOM (el.style), never through a style
// attribute, so pages with a strict Content-Security-Policy work.

export function el(tag, attrs, ...children) {
  const e = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') Object.assign(e.style, v);
      else if (k === 'dataset') Object.assign(e.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (k === 'text') e.textContent = v;
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, String(v));
    }
  }
  appendAll(e, children);
  return e;
}

export function appendAll(parent, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    parent.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return parent;
}

export function clear(e) {
  while (e.firstChild) e.removeChild(e.firstChild);
  return e;
}

export function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// caretPositionFromPoint / caretRangeFromPoint, whichever the browser has. Inside a shadow
// root, the root is passed so the browser looks into it (where supported).
export function caretFromPoint(root, x, y) {
  const doc = document;
  if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot && doc.caretPositionFromPoint) {
    try {
      const p = doc.caretPositionFromPoint(x, y, { shadowRoots: [root] });
      if (p) return { node: p.offsetNode, offset: p.offset };
    } catch {
      /* older browsers: fall through */
    }
  }
  if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  if (doc.caretRangeFromPoint) {
    const r = doc.caretRangeFromPoint(x, y);
    return r ? { node: r.startContainer, offset: r.startOffset } : null;
  }
  return null;
}
