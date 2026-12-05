// Structure found from the tokens: bracket pairs, fold ranges and scopes.
// Brackets inside comments and strings are ignored. Runs in steps so a large file does not
// block the page (see analyzeSteps); analyzeStructure runs it all at once.

const OPEN = { '(': ')', '[': ']', '{': '}' };
const CLOSE = { ')': '(', ']': '[', '}': '{' };
const NOT_CODE = /^(comment|string)/;
const CONTROL_HEADER = /^\s*(?:\}\s*)?(if|else|for|while|do|switch|case|default|try|catch)\b/;
const RESERVED = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'catch', 'defined']);

export function emptyStructure() {
  return { done: false, brackets: new Map(), pairs: new Map(), folds: [], scopes: [], lines: 0 };
}

export function* analyzeSteps(doc, tok, opts = {}) {
  const chunk = opts.chunk || 3000;
  const s = emptyStructure();
  const stack = [];
  const ppStack = [];
  let commentStart = 0;
  const isCommentState = (st) => typeof st === 'string' && /comment/i.test(st.split('/').pop() || '');
  for (let line = 1; line <= doc.lineCount; line++) {
    const text = doc.getLine(line);
    const tokens = tok.tokens(line);
    const startState = tok.states ? tok.states[line - 1] : '';
    const endState = tok.states ? tok.states[line] : '';
    // Block comments that span lines
    if (!isCommentState(startState) && isCommentState(endState)) commentStart = line;
    if (commentStart && isCommentState(startState) && !isCommentState(endState)) {
      if (line > commentStart) s.folds.push({ start: commentStart, end: line, kind: 'comment' });
      commentStart = 0;
    }
    // Preprocessor regions
    const pp = /^\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b/.exec(text);
    if (pp) {
      const d = pp[1];
      if (d === 'if' || d === 'ifdef' || d === 'ifndef') ppStack.push(line);
      else if (d === 'endif') {
        const st = ppStack.pop();
        if (st && line - st >= 2) s.folds.push({ start: st, end: line, kind: 'region' });
      }
    }
    // Brackets
    for (const t of tokens) {
      if (NOT_CODE.test(t.type || '')) continue;
      for (let ch = t.start; ch < t.end; ch++) {
        const c = text[ch];
        if (OPEN[c]) {
          const b = { line, ch, char: c, depth: stack.length, open: true, match: null };
          stack.push(b);
          addBracket(s, b);
        } else if (CLOSE[c]) {
          let k = stack.length - 1;
          // Allow a few unmatched brackets in between (half-written or macro code)
          while (k >= 0 && stack[k].char !== CLOSE[c] && stack.length - k <= 3) k--;
          if (k >= 0 && stack[k].char === CLOSE[c]) {
            const o = stack[k];
            stack.length = k;
            const b = { line, ch, char: c, depth: o.depth, open: false, match: { line: o.line, ch: o.ch } };
            o.match = { line, ch };
            addBracket(s, b);
            s.pairs.set(`${o.line}:${o.ch}`, { line, ch });
            s.pairs.set(`${line}:${ch}`, { line: o.line, ch: o.ch });
            if (line > o.line && (c === '}' || c === ']' || line - o.line >= 2)) {
              s.folds.push({ start: o.line, end: line, kind: c === '}' ? 'brace' : 'bracket' });
              if (c === '}') s.scopes.push(scopeFor(doc, o.line, o.ch, line));
            }
          } else addBracket(s, { line, ch, char: c, depth: stack.length, open: false, match: null, unmatched: true });
        }
      }
    }
    s.lines = line;
    if (line % chunk === 0) yield s;
  }
  // One fold per start line (the widest), sorted
  const byStart = new Map();
  for (const f of s.folds) {
    const cur = byStart.get(f.start);
    if (!cur || f.end > cur.end) byStart.set(f.start, f);
  }
  s.folds = [...byStart.values()].sort((a, b) => a.start - b.start);
  s.scopes.sort((a, b) => a.start - b.start || b.end - a.end);
  s.done = true;
  return s;
}

export function analyzeStructure(doc, tok, opts) {
  const it = analyzeSteps(doc, tok, opts);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

function addBracket(s, b) {
  if (!s.brackets.has(b.line)) s.brackets.set(b.line, []);
  s.brackets.get(b.line).push(b);
}

// The line that names a block: the brace line itself, or the line before when the brace is
// alone (K&R vs Allman), walking back over a parameter list that spans lines.
function headerLine(doc, braceLine, braceCh) {
  const own = doc.getLine(braceLine).slice(0, braceCh).trim();
  let h = braceLine;
  if (!own || own === '}' || /^\)\s*$/.test(own)) {
    h = braceLine - 1;
    while (h > 1 && !doc.getLine(h).trim()) h--;
  }
  // Walk back while parentheses are unbalanced (a declaration over several lines)
  let bal = 0;
  for (let l = h, steps = 0; l >= 1 && steps < 12; l--, steps++) {
    const t = doc.getLine(l);
    for (const c of t) {
      if (c === '(') bal++;
      else if (c === ')') bal--;
    }
    if (bal >= 0) return l;
  }
  return h;
}

function scopeFor(doc, openLine, openCh, closeLine) {
  const header = headerLine(doc, openLine, openCh);
  const text = doc.getLine(header).trim();
  let kind = 'block';
  let name = '';
  const ty = /\b(struct|union|enum|class|namespace)\s+([A-Za-z_]\w*)/.exec(text);
  const ctl = CONTROL_HEADER.exec(text);
  if (ctl) {
    kind = 'control';
    name = ctl[1];
  } else if (ty && !/\(/.test(text.slice(0, ty.index))) {
    kind = 'type';
    name = ty[2];
  } else {
    const re = /([A-Za-z_~][\w:~]*)\s*\(/g;
    let m;
    while ((m = re.exec(text))) {
      if (!RESERVED.has(m[1])) {
        kind = 'function';
        name = m[1];
        break;
      }
    }
    if (!name && /=\s*\{?\s*$/.test(text)) {
      kind = 'initializer';
      const v = /([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*=\s*\{?\s*$/.exec(text);
      name = v ? v[1] : '';
    }
  }
  return { start: header, open: openLine, end: closeLine, kind, name, label: text.length > 120 ? text.slice(0, 119) + '…' : text };
}

// Scopes containing a line, outermost first.
export function scopesAt(structure, line, filter) {
  const out = [];
  for (const sc of structure.scopes) {
    if (sc.start > line) break;
    if (sc.start <= line && sc.end >= line && (!filter || filter(sc))) out.push(sc);
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

export function foldAt(structure, line) {
  return structure.folds.find((f) => f.start === line) || null;
}
