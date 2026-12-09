// The document: lines of text, positions and search.
// Positions are { line, ch }: line is 1-based, ch is a 0-based UTF-16 offset in the line.

export function cmpPos(a, b) {
  return a.line - b.line || a.ch - b.ch;
}

export function minPos(a, b) {
  return cmpPos(a, b) <= 0 ? a : b;
}

export function maxPos(a, b) {
  return cmpPos(a, b) >= 0 ? a : b;
}

export function samePos(a, b) {
  return !!a && !!b && a.line === b.line && a.ch === b.ch;
}

const WORD_CHAR = /[A-Za-z0-9_$]/;

export function isWordChar(c) {
  return !!c && (WORD_CHAR.test(c) || c.charCodeAt(0) > 0x7f);
}

export class TextDocument {
  constructor(text, opts = {}) {
    const s = String(text == null ? '' : text);
    this.lines = s.split(/\r\n|\r|\n/);
    // A trailing newline does not make an extra visible line
    if (this.lines.length > 1 && this.lines[this.lines.length - 1] === '') this.lines.pop();
    this.uri = opts.uri || '';
    this.language = opts.language || 'plaintext';
    this.version = 1;
    this.meta = opts.meta || {};
  }

  get lineCount() {
    return this.lines.length;
  }

  getLine(line) {
    return this.lines[line - 1] ?? '';
  }

  clampPos(pos) {
    const line = Math.max(1, Math.min(this.lineCount, Math.floor(pos.line) || 1));
    const ch = Math.max(0, Math.min(this.getLine(line).length, Math.floor(pos.ch) || 0));
    return { line, ch };
  }

  getText(from, to) {
    if (!from || !to) return this.lines.join('\n');
    const a = minPos(from, to);
    const b = maxPos(from, to);
    if (a.line === b.line) return this.getLine(a.line).slice(a.ch, b.ch);
    const out = [this.getLine(a.line).slice(a.ch)];
    for (let l = a.line + 1; l < b.line; l++) out.push(this.getLine(l));
    out.push(this.getLine(b.line).slice(0, b.ch));
    return out.join('\n');
  }

  // The word around pos: { text, line, start, end } or null.
  wordAt(pos, isWord = isWordChar) {
    const text = this.getLine(pos.line);
    let s = pos.ch;
    let e = pos.ch;
    if (!isWord(text[s]) && isWord(text[s - 1])) s = e = pos.ch - 1;
    if (!isWord(text[s])) return null;
    while (s > 0 && isWord(text[s - 1])) s--;
    while (e < text.length && isWord(text[e])) e++;
    return { text: text.slice(s, e), line: pos.line, start: s, end: e };
  }

  // Next / previous word boundary for Ctrl+Arrow movement.
  wordBoundary(pos, dir) {
    let { line, ch } = pos;
    const text = () => this.getLine(line);
    if (dir > 0) {
      if (ch >= text().length) return line < this.lineCount ? { line: line + 1, ch: 0 } : pos;
      const t = text();
      while (ch < t.length && /\s/.test(t[ch])) ch++;
      if (isWordChar(t[ch])) while (ch < t.length && isWordChar(t[ch])) ch++;
      else if (ch < t.length) ch++;
      return { line, ch };
    }
    if (ch <= 0) return line > 1 ? { line: line - 1, ch: this.getLine(line - 1).length } : pos;
    const t = text();
    while (ch > 0 && /\s/.test(t[ch - 1])) ch--;
    if (isWordChar(t[ch - 1])) while (ch > 0 && isWordChar(t[ch - 1])) ch--;
    else if (ch > 0) ch--;
    return { line, ch };
  }

  // Find matches. Returns { matches: [{ line, start, end }], error, capped }.
  search(query, opts = {}) {
    const limit = opts.limit || 20000;
    const out = { matches: [], error: '', capped: false };
    if (!query) return out;
    let re;
    try {
      const src = opts.regex ? query : escapeRegExp(query);
      const body = opts.wholeWord ? `(?<![A-Za-z0-9_$])(?:${src})(?![A-Za-z0-9_$])` : src;
      re = new RegExp(body, opts.caseSensitive ? 'g' : 'gi');
    } catch (e) {
      out.error = String(e.message || e);
      return out;
    }
    for (let i = 0; i < this.lines.length; i++) {
      const t = this.lines[i];
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(t))) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        out.matches.push({ line: i + 1, start: m.index, end: m.index + m[0].length });
        if (out.matches.length >= limit) {
          out.capped = true;
          return out;
        }
      }
    }
    return out;
  }

  // Leading indentation width in columns (tabs expanded).
  indentOf(line, tabSize) {
    const t = this.getLine(line);
    let col = 0;
    for (const c of t) {
      if (c === ' ') col++;
      else if (c === '\t') col += tabSize - (col % tabSize);
      else return col;
    }
    return -1; // blank line
  }
}

export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// How a line uses a name, read from the text alone (no compiler): 'decl' (int x;), 'write' (x = …,
// x += …, x++, ++x), 'addr' (&x), 'call' (x(…)), or 'read'. Member names (p->x = 1) count as the name.
// A guess: writes inside a macro or through a pointer passed elsewhere are not seen.
export function useKind(line, name, ch) {
  const text = String(line || '');
  const re = new RegExp(`(?<![A-Za-z0-9_$])${escapeRegExp(name)}(?![A-Za-z0-9_$])`, 'g');
  let m = null;
  let hit;
  while ((hit = re.exec(text))) {
    if (!m || (ch != null && Math.abs(hit.index - ch) < Math.abs(m.index - ch))) m = hit;
    if (ch == null) break;
  }
  if (!m) return 'read';
  const before = text.slice(0, m.index).replace(/\s+$/, '');
  // skip an index or a member after the name: a[i] = …, s.x = …
  let after = text.slice(m.index + name.length);
  for (;;) {
    const a = after.replace(/^\s+/, '');
    const idx = /^\[[^\][]*\]/.exec(a);
    if (idx) {
      after = a.slice(idx[0].length);
      continue;
    }
    after = a;
    break;
  }
  // A declaration: a type (and earlier names of the same declaration) right before the name, at the
  // start of the line or of a parameter: int len, left;  static struct ops *o = …;  f(int left)
  const decl = /(?:^|[(,])\s*((?:(?:static|extern|const|volatile|register|unsigned|signed|struct|union|enum)\s+)*[A-Za-z_]\w*(?:\s*\*+\s*|\s+)(?:\**\s*[A-Za-z_]\w*\s*(?:\[[^\]]*\])?\s*(?:=[^,;()]*)?,\s*)*\**)\s*$/.exec(text.slice(0, m.index));
  if (decl && /^(?:[;,=)[]|$)/.test(after) && !/^(?:return|else|case|goto|sizeof|do|if|while|for|switch)\b/.test(decl[1])) return 'decl';
  if (/^(?:=(?!=)|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<=|>>=|\+\+|--)/.test(after)) return 'write';
  if (/(?:\+\+|--)$/.test(before) && !/[A-Za-z0-9_)\]]\s*(?:\+\+|--)$/.test(before)) return 'write';
  if (/(?:^|[(,=;{}?:!|^~+\-*/%<>]|\breturn)\s*&$/.test(before) && !/&&$/.test(before)) return 'addr';
  if (/^\(/.test(after)) return 'call';
  return 'read';
}

// Of several definitions, the one closest to the file being read: the same file first, then the
// one sharing the most leading folders. Ties keep the providers' order. Returns -1 for none.
export function nearestLocation(fromUri, locations) {
  const parts = (u) => String(u || '').split(/[\/]/);
  const from = parts(fromUri);
  let best = -1;
  let bestScore = -1;
  locations.forEach((l, i) => {
    let score;
    if (!l.uri || l.uri === fromUri) score = Infinity;
    else {
      const p = parts(l.uri);
      score = 0;
      while (score < p.length - 1 && score < from.length - 1 && p[score] === from[score]) score++;
    }
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}
