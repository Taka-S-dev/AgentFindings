// コードのフォルダ全体を探す。ripgrep（rg）があればそれに任せ、無ければ Node で同じことをする。
// 見つけたものはファイルごとにまとめて渡す（onFile）。C のファイルでは、一致した行がどの関数の
// 中かも付ける（関数ごとに区切って見せるため）。
//
// 守ること: ルートの外は探さない（rg はルートで動かし、絶対パスやリンクは辿らない）。
// 件数・時間に上限がある。中断（signal）できる。

import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { decodeSource, looksBinary, MAX_SOURCE } from './source.mjs';

const C_EXT = new Set(['.c', '.h', '.cc', '.cpp', '.cxx', '.hh', '.hpp', '.hxx', '.inl', '.y', '.l']);
const BACKSLASH = String.fromCharCode(92);
const RESERVED = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'defined', 'catch']);

let rgChecked;
function hasRg() {
  if (rgChecked === undefined) {
    try {
      const r = spawn('rg', ['--version'], { stdio: 'ignore', windowsHide: true });
      rgChecked = new Promise((res) => {
        r.on('error', () => res(false));
        r.on('exit', (c) => res(c === 0));
      });
    } catch {
      rgChecked = Promise.resolve(false);
    }
  }
  return rgChecked;
}

// C の関数の範囲: [{ name, line（名前の行）, end（閉じ括弧の行） }]。
// コメント・文字列・文字定数・# の行の中の括弧は数えない。トップレベルの { の前に「名前(」があれば関数。
export function functionRanges(text) {
  const out = [];
  let depth = 0;
  let line = 1;
  let stmt = ''; // トップレベルで、前の ; か } から今までの文字（改行も残す）
  let stmtLine = 1; // stmt の最初の文字の行
  let cur = null;
  const n = text.length;
  let i = 0;
  let atLineStart = true;
  const reset = () => {
    stmt = '';
    stmtLine = line;
  };
  const add = (ch) => {
    stmt += ch;
    if (stmt.length > 4000) {
      const cut = stmt.length - 2000;
      for (let k = 0; k < cut; k++) if (stmt[k] === '\n') stmtLine++;
      stmt = stmt.slice(cut);
    }
  };
  while (i < n) {
    const c = text[i];
    if (c === '\n') {
      if (depth === 0) add('\n');
      line++;
      atLineStart = true;
      i++;
      continue;
    }
    if (atLineStart && (c === ' ' || c === '\t' || c === '\r')) {
      if (depth === 0) add(' ');
      i++;
      continue;
    }
    if (atLineStart && c === '#') {
      // 前処理の行は飛ばす（\ で続く行も）。行は数える
      while (i < n && text[i] !== '\n') {
        if (text[i] === BACKSLASH && (text[i + 1] === '\n' || (text[i + 1] === '\r' && text[i + 2] === '\n'))) {
          i += text[i + 1] === '\r' ? 3 : 2;
          if (depth === 0) add('\n');
          line++;
          continue;
        }
        i++;
      }
      continue;
    }
    atLineStart = false;
    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') {
          if (depth === 0) add('\n');
          line++;
        }
        i++;
      }
      i += 2;
      if (depth === 0) add(' ');
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < n && text[i] !== c && text[i] !== '\n') i += text[i] === BACKSLASH ? 2 : 1;
      i++;
      if (depth === 0) add(c === '"' ? '""' : "''");
      continue;
    }
    if (c === '{') {
      if (depth === 0) {
        const h = headerName(stmt);
        if (h) {
          let l = stmtLine;
          for (let k = 0; k < h.index; k++) if (stmt[k] === '\n') l++;
          cur = { name: h.name, line: l, end: 0 };
        }
        stmt = '';
      }
      depth++;
    } else if (c === '}') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        if (cur) {
          cur.end = line;
          out.push(cur);
          cur = null;
        }
        reset();
      }
    } else if (depth === 0) {
      if (c === ';') reset();
      else add(c);
    }
    i++;
  }
  return out;
}

// 「static int\nfoo(int a)」の foo と、stmt の中での位置。= で終われば初期化子、struct などの本体は関数でない
function headerName(stmt) {
  const flat = stmt.replace(/\s+/g, ' ').trim();
  if (!flat || /=\s*$/.test(flat) || /^(?:typedef\s+)?(?:struct|union|enum|class|namespace)\b[^(]*$/.test(flat)) return null;
  if (!/\)\s*(?:const\s*)?(?:__attribute__\s*\(\(.*\)\)\s*)?[A-Za-z_\s]*$/.test(flat)) return null;
  const p = stmt.indexOf('(');
  if (p < 0) return null;
  let e = p;
  while (e > 0 && /\s/.test(stmt[e - 1])) e--;
  let s = e;
  while (s > 0 && /[\w:~]/.test(stmt[s - 1])) s--;
  const name = stmt.slice(s, e);
  if (!/^[A-Za-z_~]/.test(name) || RESERVED.has(name)) return null;
  return { name, index: s };
}

export function scopeOfLine(ranges, line) {
  let lo = 0;
  let hi = ranges.length - 1;
  let best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid].line <= line) {
      best = ranges[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best && line <= best.end ? best : null;
}

const byteToChar = (s, b) => Buffer.from(s, 'utf8').subarray(0, b).toString('utf8').length;

// opts: { query, regex, caseSensitive, wholeWord, include: [], exclude: [], encoding, maxMatches, maxPerFile, timeoutMs }
// 探す場所（ルートからの相対のフォルダ）。ルートの外・絶対パス・.. は捨てる
export function safePaths(root, paths) {
  const out = [];
  for (const p of paths || []) {
    const s = String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (!s || s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split('/').some((x) => x === '..' || x === '.')) continue;
    try {
      if (!statSync(join(root, s)).isDirectory()) continue;
    } catch {
      continue;
    }
    out.push(s);
  }
  return [...new Set(out)];
}

export async function grep(root, opts, onFile, signal) {
  opts = { ...opts, paths: safePaths(root, opts.paths) };
  const q = String(opts.query || '');
  if (!q) return { done: true, matches: 0, files: 0, capped: false, engine: '' };
  const maxMatches = opts.maxMatches || 5000;
  const state = { matches: 0, files: 0, capped: false };
  const scopeCache = new Map();
  const withScopes = (file, matches) => {
    if (!C_EXT.has(extname(file).toLowerCase())) return matches;
    let ranges = scopeCache.get(file);
    if (!ranges) {
      try {
        const buf = readFileSync(join(root, file));
        ranges = buf.length <= MAX_SOURCE ? functionRanges(decodeSource(buf).text) : [];
      } catch {
        ranges = [];
      }
      scopeCache.set(file, ranges);
    }
    for (const m of matches) {
      const sc = scopeOfLine(ranges, m.line);
      if (sc) m.scope = { name: sc.name, line: sc.line };
    }
    return matches;
  };
  const seen = new Set();
  // encoding: UTF-8 でないファイルの文字コード（画面が札にする）
  const emit = (file, matches, encoding) => {
    if (!matches.length) return;
    state.files++;
    state.matches += matches.length;
    seen.add(file);
    onFile({ path: file, matches: withScopes(file, matches), ...(encoding ? { encoding } : {}) });
  };
  if (!(await hasRg())) return { ...(await nodeSearch(root, opts, emit, state, maxMatches, signal)), engine: 'node' };
  const r = await rgSearch(root, opts, emit, state, maxMatches, signal);
  // 文字コードが「自動」で、探す言葉に ASCII でない文字（日本語など）があるとき: rg は UTF-8 として探すので、
  // Shift_JIS・EUC-JP のファイルの日本語には当たらない。その文字コードとしても探し直し、本当にその文字コードの
  // ファイルの結果だけを足す（UTF-8 のファイルをほかの文字コードで読んで偶然当たったものは捨てる）
  const auto = !opts.encoding || opts.encoding === 'auto';
  if (auto && /[^\x00-\x7f]/.test(q) && !r.error && !state.capped && !(signal && signal.aborted)) {
    for (const enc of ['shift_jis', 'euc-jp']) {
      await rgSearch(root, { ...opts, encoding: enc }, (file, matches) => {
        if (seen.has(file) || fileEncoding(root, file) !== enc) return;
        emit(file, matches, enc);
      }, state, maxMatches, signal);
      if (state.capped || (signal && signal.aborted)) break;
    }
  }
  return { ...r, matches: state.matches, files: state.files, capped: state.capped || r.capped, engine: 'rg' };
}

// ファイルの文字コード（読めなければ ''）
function fileEncoding(root, file) {
  try {
    return decodeSource(readFileSync(join(root, file))).encoding;
  } catch {
    return '';
  }
}

// 文字コードの名前から読み手を作る（分からないものは latin1）
function decoderFor(enc) {
  try {
    return new TextDecoder(enc && !enc.startsWith('unknown') ? enc : 'windows-1252');
  } catch {
    return new TextDecoder('windows-1252');
  }
}

function rgSearch(root, opts, emit, state, maxMatches, signal) {
  return new Promise((resolve) => {
    const args = ['--json', '--max-columns', '1000', '--max-count', String(opts.maxPerFile || 300), '--no-config'];
    args.push(opts.caseSensitive ? '--case-sensitive' : '--ignore-case');
    if (opts.wholeWord) args.push('--word-regexp');
    if (!opts.regex) args.push('--fixed-strings');
    if (opts.encoding && opts.encoding !== 'auto') args.push('--encoding', opts.encoding);
    for (const g of opts.include || []) if (g) args.push('--glob', g);
    for (const g of opts.exclude || []) if (g) args.push('--glob', `!${g}`);
    args.push('--', opts.query, ...(opts.paths.length ? opts.paths : ['.']));
    const child = spawn('rg', args, { cwd: root, windowsHide: true });
    let buf = '';
    let cur = null;
    let err = '';
    let finished = false;
    const done = (extra) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ done: true, matches: state.matches, files: state.files, capped: state.capped, ...extra });
    };
    const stop = (extra) => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
      done(extra);
    };
    const timer = setTimeout(() => stop({ capped: true, timedOut: true }), opts.timeoutMs || 30000);
    if (signal) signal.addEventListener('abort', () => stop({ aborted: true }), { once: true });
    const decoder = opts.encoding && opts.encoding !== 'auto' ? new TextDecoder(opts.encoding) : null;
    const handle = (msg) => {
      if (msg.type === 'begin') cur = { path: msg.data.path.text.replace(/\\/g, '/').replace(/^\.\//, ''), matches: [] };
      else if (msg.type === 'match' && cur) {
        const d = msg.data;
        let text;
        let ranges;
        if (d.lines.text != null) {
          text = d.lines.text.replace(/\r?\n$/, '');
          ranges = d.submatches.map((s) => ({ start: byteToChar(d.lines.text, s.start), end: byteToChar(d.lines.text, s.end) }));
        } else {
          // UTF-8 でない行: 指定の文字コードか、その行から決めた文字コードで読む。ファイルにも印を付ける
          const bytes = Buffer.from(d.lines.bytes, 'base64');
          const enc = decoder ? '' : decodeSource(bytes).encoding;
          const dec = decoder || decoderFor(enc);
          if (enc) cur.encoding = enc;
          text = dec.decode(bytes).replace(/\r?\n$/, '');
          ranges = d.submatches.map((s) => ({ start: dec.decode(bytes.subarray(0, s.start)).length, end: dec.decode(bytes.subarray(0, s.end)).length }));
        }
        if (text.length > 1000) text = text.slice(0, 1000);
        cur.matches.push({ line: d.line_number, text, ranges });
      } else if (msg.type === 'end' && cur) {
        const room = maxMatches - state.matches;
        if (cur.matches.length > room) {
          cur.matches = cur.matches.slice(0, Math.max(0, room));
          state.capped = true;
        }
        emit(cur.path, cur.matches, cur.encoding);
        cur = null;
        if (state.matches >= maxMatches) {
          state.capped = true;
          stop({});
        }
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let k;
      while ((k = buf.indexOf('\n')) >= 0) {
        const lineText = buf.slice(0, k);
        buf = buf.slice(k + 1);
        if (!lineText) continue;
        try {
          handle(JSON.parse(lineText));
        } catch {
          /* 壊れた行は飛ばす */
        }
        if (finished) return;
      }
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('error', (e) => done({ error: String(e.message || e) }));
    child.on('close', (code) => {
      // 1 は「見つからなかった」。2 は誤り（正規表現の書き間違いなど）
      done(code === 2 && !state.matches ? { error: err.trim().split(/\r?\n/).slice(-3).join(' ') || '探せなかった' } : {});
    });
  });
}

function globToRe(g) {
  let s = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      s += '.*';
      i++;
      if (g[i + 1] === '/') i++;
    } else if (c === '*') s += '[^/]*';
    else if (c === '?') s += '[^/]';
    else s += /[.+^${}()|[\]\\]/.test(c) ? `\\${c}` : c;
  }
  return new RegExp(g.includes('/') ? `^${s}$` : `(^|/)${s}$`);
}

async function nodeSearch(root, opts, emit, state, maxMatches, signal) {
  let re;
  try {
    const src = opts.regex ? opts.query : opts.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(opts.wholeWord ? `(?<![A-Za-z0-9_])(?:${src})(?![A-Za-z0-9_])` : src, opts.caseSensitive ? 'g' : 'gi');
  } catch (e) {
    return { done: true, matches: 0, files: 0, capped: false, error: String(e.message || e) };
  }
  const inc = (opts.include || []).filter(Boolean).map(globToRe);
  const exc = (opts.exclude || []).filter(Boolean).map(globToRe);
  const started = Date.now();
  const timeout = opts.timeoutMs || 30000;
  const walk = async (dir, base) => {
    let ents;
    try {
      ents = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (signal && signal.aborted) return;
      if (state.matches >= maxMatches || Date.now() - started > timeout) {
        state.capped = true;
        return;
      }
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const rel = base ? `${base}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await walk(join(dir, e.name), rel);
        continue;
      }
      if (!e.isFile()) continue;
      if (inc.length && !inc.some((r) => r.test(rel))) continue;
      if (exc.some((r) => r.test(rel))) continue;
      let buf;
      try {
        if (statSync(join(dir, e.name)).size > MAX_SOURCE) continue;
        buf = readFileSync(join(dir, e.name));
      } catch {
        continue;
      }
      if (looksBinary(buf)) continue;
      const auto = !opts.encoding || opts.encoding === 'auto';
      const got = auto ? decodeSource(buf) : { text: new TextDecoder(opts.encoding).decode(buf), encoding: '' };
      const text = got.text;
      const lines = text.split(/\r?\n/);
      const matches = [];
      for (let i = 0; i < lines.length && matches.length < (opts.maxPerFile || 300); i++) {
        re.lastIndex = 0;
        const ranges = [];
        let m;
        while ((m = re.exec(lines[i]))) {
          if (!m[0].length) {
            re.lastIndex++;
            continue;
          }
          ranges.push({ start: m.index, end: m.index + m[0].length });
        }
        if (ranges.length) matches.push({ line: i + 1, text: lines[i].slice(0, 1000), ranges });
      }
      emit(rel, matches.slice(0, Math.max(0, maxMatches - state.matches)), got.encoding && got.encoding !== 'utf-8' ? got.encoding : '');
      // 大きな木でも、ほかの要求に応えられるように
      if (state.files % 50 === 0) await new Promise((r) => setImmediate(r));
    }
  };
  if (opts.paths.length) for (const p of opts.paths) await walk(join(root, p), p);
  else await walk(root, '');
  return { done: true, matches: state.matches, files: state.files, capped: state.capped, aborted: !!(signal && signal.aborted) };
}
