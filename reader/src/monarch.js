// A tokenizer that reads Monarch-style language definitions (the declarative format used by
// Monaco). Definitions are plain data, so a language can be added without code.
//
// Supported: tokenizer states with rules [regex, action, next?] / { regex, action } /
// { include: '@state' }; @attribute expansion inside regexes; actions as a token string,
// an object { token, next, switchTo, cases, bracket }, or an array (one action per capture
// group); cases keys '@array', '@default', '@eos', '~regex' and plain strings; next values
// '@push', '@pop', '@popall', '@state'; token '@rematch'; dotted state fallback
// ('comment.block' falls back to 'comment'); ignoreCase; defaultToken.

const MAX_LINE_TOKENIZE = 20000; // longer lines are not tokenized (shown as plain text)

function expandRegex(src, def, depth = 0) {
  if (depth > 5) return src;
  return src.replace(/@(\w+)/g, (all, name) => {
    const v = def[name];
    if (v instanceof RegExp) return expandRegex(v.source, def, depth + 1);
    if (typeof v === 'string') return expandRegex(v, def, depth + 1);
    return all;
  });
}

function compileRule(raw, def, flags) {
  let regex;
  let action;
  let next;
  if (Array.isArray(raw)) [regex, action, next] = raw;
  else ({ regex, action, next } = raw);
  const src = expandRegex(regex instanceof RegExp ? regex.source : String(regex), def);
  let re;
  try {
    re = new RegExp(src, flags);
  } catch (e) {
    throw new Error(`bad regex in language '${def.name || '?'}': ${src}: ${e.message}`);
  }
  if (next !== undefined) {
    if (typeof action === 'string') action = { token: action, next };
    else if (action && typeof action === 'object' && !Array.isArray(action)) action = { ...action, next };
  }
  return { re, action };
}

function lookupState(states, name) {
  let n = name;
  while (n) {
    if (states[n]) return n;
    const i = n.lastIndexOf('.');
    if (i < 0) break;
    n = n.slice(0, i);
  }
  return null;
}

export function compileLanguage(def) {
  if (!def || !def.tokenizer) throw new Error('language definition needs a tokenizer');
  const flags = 'y' + (def.ignoreCase ? 'i' : '');
  const states = {};
  const expand = (name, seen) => {
    const key = lookupState(def.tokenizer, name);
    if (!key) throw new Error(`unknown state '${name}' in language '${def.name || '?'}'`);
    if (seen.has(key)) return [];
    seen.add(key);
    const out = [];
    for (const r of def.tokenizer[key]) {
      if (r && !Array.isArray(r) && r.include) out.push(...expand(r.include.replace(/^@/, ''), seen));
      else out.push(compileRule(r, def, flags));
    }
    seen.delete(key);
    return out;
  };
  for (const name of Object.keys(def.tokenizer)) states[name] = expand(name, new Set());
  const start = def.start || Object.keys(def.tokenizer)[0];
  const lower = def.ignoreCase ? (s) => s.toLowerCase() : (s) => s;
  const arrays = {};
  for (const [k, v] of Object.entries(def)) if (Array.isArray(v) && v.every((x) => typeof x === 'string')) arrays[k] = new Set(v.map(lower));
  return {
    name: def.name || '',
    def,
    initialState: start,
    states,
    arrays,
    lower,
    defaultToken: def.defaultToken === undefined ? '' : def.defaultToken,
    tokenize(line, state) {
      return tokenizeLine(this, line, state);
    },
  };
}

// Resolve 'cases' against the matched text.
function resolveAction(lang, action, text, atEos) {
  let guard = 0;
  while (action && typeof action === 'object' && !Array.isArray(action) && action.cases && guard++ < 10) {
    let chosen;
    for (const [key, val] of Object.entries(action.cases)) {
      if (key === '@default') continue;
      if (key === '@eos') {
        if (atEos) {
          chosen = val;
          break;
        }
        continue;
      }
      if (key.startsWith('@')) {
        const set = lang.arrays[key.slice(1)];
        if (set && set.has(lang.lower(text))) {
          chosen = val;
          break;
        }
        continue;
      }
      if (key.startsWith('~')) {
        if (new RegExp('^(?:' + key.slice(1) + ')$').test(text)) {
          chosen = val;
          break;
        }
        continue;
      }
      if (key === text) {
        chosen = val;
        break;
      }
    }
    if (chosen === undefined) chosen = action.cases['@default'];
    // Keep next/switchTo from the outer action unless the case sets its own
    if (chosen && typeof chosen === 'object' && !Array.isArray(chosen)) action = { next: action.next, switchTo: action.switchTo, ...chosen, cases: chosen.cases };
    else action = action.next || action.switchTo ? { token: chosen, next: action.next, switchTo: action.switchTo } : chosen;
  }
  return action;
}

function tokenOf(lang, action) {
  if (action == null) return lang.defaultToken;
  if (typeof action === 'string') return action;
  if (typeof action === 'object' && !Array.isArray(action)) return action.token == null ? lang.defaultToken : action.token;
  return lang.defaultToken;
}

function applyNext(stack, action) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) return stack;
  let s = stack;
  if (action.switchTo) s = [...s.slice(0, -1), action.switchTo.replace(/^@/, '')];
  const next = action.next;
  if (!next) return s;
  if (next === '@pop') return s.length > 1 ? s.slice(0, -1) : s;
  if (next === '@popall') return [s[0]];
  if (next === '@push') return [...s, s[s.length - 1]];
  return [...s, next.replace(/^@/, '')];
}

export function tokenizeLine(lang, line, state) {
  let stack = state ? state.split('/') : [lang.initialState];
  const tokens = [];
  const push = (start, end, type) => {
    if (end <= start) return;
    const last = tokens[tokens.length - 1];
    if (last && last.type === type && last.end === start) last.end = end;
    else tokens.push({ start, end, type });
  };
  if (line.length > MAX_LINE_TOKENIZE) {
    push(0, line.length, '');
    return { tokens, state: stack.join('/') };
  }
  let pos = 0;
  let guard = 0;
  let zeroRun = 0;
  // At the end of the line zero-width rules still run (for example '$' to pop a state), until
  // none matches. A run of zero-width matches that only push and pop is cut off.
  for (;;) {
    if (guard++ > line.length * 4 + 100) break;
    const atEnd = pos >= line.length;
    const stateName = lookupState(lang.states, stack[stack.length - 1]) || lang.initialState;
    const rules = lang.states[stateName] || [];
    let matched = false;
    for (const rule of rules) {
      rule.re.lastIndex = pos;
      const m = rule.re.exec(line);
      if (!m) continue;
      const len = m[0].length;
      const atEos = pos + len >= line.length;
      let action = rule.action;
      if (Array.isArray(action)) {
        // One action per capture group
        let p = pos;
        let newStack = stack;
        for (let g = 0; g < action.length; g++) {
          const text = m[g + 1] ?? '';
          const a = resolveAction(lang, action[g], text, p + text.length >= line.length);
          push(p, p + text.length, tokenOf(lang, a));
          newStack = applyNext(newStack, a);
          p += text.length;
        }
        if (p < pos + len) push(p, pos + len, lang.defaultToken);
        if (len === 0 && newStack.join('/') === stack.join('/')) continue;
        stack = newStack;
        pos += len;
        zeroRun = len === 0 ? zeroRun + 1 : 0;
        matched = true;
        break;
      }
      action = resolveAction(lang, action, m[0], atEos);
      const tok = tokenOf(lang, action);
      const newStack = applyNext(stack, action);
      if (tok === '@rematch') {
        if (newStack.join('/') === stack.join('/')) continue;
        stack = newStack;
        zeroRun++;
        matched = true;
        break;
      }
      if (len === 0 && newStack.join('/') === stack.join('/')) continue;
      push(pos, pos + len, tok);
      stack = newStack;
      pos += len;
      zeroRun = len === 0 ? zeroRun + 1 : 0;
      matched = true;
      break;
    }
    if (!matched || zeroRun > 8) {
      if (atEnd) break;
      push(pos, pos + 1, lang.defaultToken);
      pos++;
      zeroRun = 0;
    }
  }
  return { tokens, state: stack.join('/') };
}

// 'keyword.control' -> 'tk-keyword tk-keyword-control'
const classCache = new Map();
export function tokenClass(type) {
  if (!type) return '';
  let c = classCache.get(type);
  if (c === undefined) {
    const parts = String(type).split('.').filter(Boolean);
    const out = [];
    for (let i = 0; i < parts.length; i++) out.push('tk-' + parts.slice(0, i + 1).join('-').replace(/[^A-Za-z0-9_-]/g, '_'));
    c = out.join(' ');
    classCache.set(type, c);
  }
  return c;
}

// Caches line tokens and the state at the start of each line, so a file is tokenized once
// and a jump to the middle only tokenizes up to that line.
export class LineTokenizer {
  constructor(lang, doc) {
    this.lang = lang;
    this.doc = doc;
    this.states = [lang ? lang.initialState : '']; // states[i] = state at the start of line i+1
    this.cache = new Map();
  }

  tokens(line) {
    const hit = this.cache.get(line);
    if (hit) return hit;
    if (!this.lang) {
      const t = this.doc.getLine(line);
      const r = t ? [{ start: 0, end: t.length, type: '' }] : [];
      this.cache.set(line, r);
      return r;
    }
    this.ensureState(line);
    const r = this.lang.tokenize(this.doc.getLine(line), this.states[line - 1]);
    this.states[line] = r.state;
    this.cache.set(line, r.tokens);
    if (this.cache.size > 20000) this.cache.delete(this.cache.keys().next().value);
    return r.tokens;
  }

  ensureState(line) {
    for (let l = this.states.length; l < line; l++) {
      const r = this.lang.tokenize(this.doc.getLine(l), this.states[l - 1]);
      this.states[l] = r.state;
    }
  }

  // Token covering ch on a line
  tokenAt(line, ch) {
    for (const t of this.tokens(line)) if (ch >= t.start && ch < t.end) return t;
    return null;
  }
}
