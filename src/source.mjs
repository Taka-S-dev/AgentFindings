// コードの木（ルート）の中のファイルを、読むだけで返す。定義の場所は木の索引から引く。
//
// - ルートの外は読まない（.. や絶対パス、シンボリックリンクで外へ出るものも）
// - 大きすぎるもの・テキストでないものは返さない
// - 定義は、ルートに ctags の tags ファイルがあればそれを、無ければ GTAGS と global コマンドを使う。
//   索引から引いた定義は「エージェントの答え」ではないので、画面はそう書いて区別する

import { readFileSync, statSync, realpathSync, existsSync, readdirSync } from 'node:fs';
import { resolve, relative, isAbsolute, sep, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fuzzyMatch } from '../reader/src/fuzzy.js';
import { defSnippet } from './snippet.mjs';

export const MAX_SOURCE = 4 * 1024 * 1024;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SOURCE_EXT = /\.(c|h|cc|cpp|cxx|hh|hpp|hxx|inl|ipp|y|l|s|py|js|mjs|ts|go|rs|java|cs|m|mm|sh)$/i;

export class SourceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ファイルの文字コードを決めて読む。順に:
//   1. BOM（UTF-8・UTF-16 LE・UTF-16 BE）
//   2. 正しい UTF-8 なら UTF-8
//   3. Shift_JIS と EUC-JP の両方で読み、読めない文字（U+FFFD）の少ないほう。同じなら、半角カタカナの
//      少ないほう（それも同じなら Shift_JIS）。どちらも半分より多く読めなければ、分からない（latin1 で出す）
// 「最初にエラーなく読めたもの」にしないのは、EUC-JP の「表示」（C9BD BCA8）のように、バイトがどれも Shift_JIS の
// 半角カタカナの範囲に入る文字は Shift_JIS としてエラーなく読めてしまい（ﾉｽｼｨ）、取り違えるため。読めない文字の数だけでも
// 同点になるので、本物の Shift_JIS のコードではまれな半角カタカナの数で決める。
// Shift_JIS は Windows-31J（CP932。NEC・IBM の拡張文字を含む）として読む
const REPLACEMENT = String.fromCharCode(0xfffd);
const countBad = (s) => {
  let n = 0;
  for (let i = s.indexOf(REPLACEMENT); i >= 0; i = s.indexOf(REPLACEMENT, i + 1)) n++;
  return n;
};
export function decodeSource(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'utf-8' };
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf-16be' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    /* 日本語の古い文字コードを比べる */
  }
  const sj = new TextDecoder('shift_jis').decode(buf);
  const eu = new TextDecoder('euc-jp').decode(buf);
  const bs = countBad(sj);
  const be = countBad(eu);
  if (bs * 2 > sj.length && be * 2 > eu.length) return { text: new TextDecoder('windows-1252').decode(buf), encoding: 'unknown（latin1 で表示）' };
  const euc = be < bs || (be === bs && countHalfKana(eu) < countHalfKana(sj));
  return euc ? { text: eu, encoding: 'euc-jp' } : { text: sj, encoding: 'shift_jis' };
}

// 半角カタカナ（U+FF61〜U+FF9F）の数
function countHalfKana(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xff61 && c <= 0xff9f) n++;
  }
  return n;
}

// 索引（global・tags ファイル）は UTF-8 として読むので、ほかの文字コードの行は読めない文字（U+FFFD）になる
export function hasBadChars(s) {
  return typeof s === 'string' && s.includes(REPLACEMENT);
}

// 中身でないファイル。NUL を含むもの（ただし UTF-16 は NUL を含むので、BOM があれば中身として読む）
export function looksBinary(buf) {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) return false;
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

// ctags の tags ファイルを読む（Exuberant / Universal のどちらの形でも）
export function parseCtags(text) {
  const byName = new Map();
  const byFile = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('!_TAG_')) continue;
    const t1 = line.indexOf('\t');
    const t2 = line.indexOf('\t', t1 + 1);
    if (t1 < 0 || t2 < 0) continue;
    const name = line.slice(0, t1);
    const file = line.slice(t1 + 1, t2).replace(/\\/g, '/').replace(/^\.\//, '');
    const rest = line.slice(t2 + 1);
    const semi = rest.lastIndexOf(';"');
    const addr = semi >= 0 ? rest.slice(0, semi) : rest;
    const fields = semi >= 0 ? rest.slice(semi + 2).split('\t').filter(Boolean) : [];
    let kind = '';
    let lineNo = 0;
    let isStatic = false;
    let scope = '';
    for (const f of fields) {
      const c = f.indexOf(':');
      if (c < 0) kind = f;
      else if (f.startsWith('kind:')) kind = f.slice(5);
      else if (f.startsWith('line:')) lineNo = Number(f.slice(5)) || 0;
      else if (f.startsWith('file:')) isStatic = true;
      // メンバーが入っている構造体・共用体・enum（struct:ssl_method_st など）
      else if (/^(struct|union|enum|class|typedef):/.test(f)) scope = f;
    }
    let pattern = '';
    if (/^\d+$/.test(addr)) lineNo = lineNo || Number(addr);
    else {
      const m = /^[/?]\^?(.*?)\$?[/?]$/.exec(addr);
      if (m) pattern = m[1].replace(/\\([/\\?])/g, '$1');
    }
    const e = { name, file, line: lineNo, kind: kindName(kind), static: isStatic, pattern };
    // 名前の無い構造体は ctags が仮の名前（__anon…）を付ける。人に見せる名前にする
    if (scope) e.scope = scope.replace(':', ' ').replace(/^(\w+) __anon\w*$/, '名前の無い $1');
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(e);
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file).push(e);
  }
  return { byName, byFile };
}

const KIND = { f: 'function', p: 'prototype', d: 'macro', s: 'struct', u: 'union', t: 'typedef', e: 'enumerator', g: 'enum', v: 'variable', m: 'member', x: 'extern' };
function kindName(k) {
  return KIND[k] || k || '';
}

// 種類のまとまり（シンボル検索の絞り込み）: func・type・macro・var・other
export const SYMBOL_GROUPS = ['func', 'type', 'macro', 'var', 'other'];
export function symbolGroup(kind) {
  if (kind === 'function') return 'func';
  if (kind === 'struct' || kind === 'union' || kind === 'typedef' || kind === 'enum') return 'type';
  if (kind === 'macro') return 'macro';
  if (kind === 'variable' || kind === 'extern') return 'var';
  return 'other';
}

export class SourceRoot {
  constructor(root, opts = {}) {
    this.root = root ? resolve(root) : '';
    this.ok = !!this.root && existsSync(this.root) && statSync(this.root).isDirectory();
    this.real = this.ok ? realpathSync(this.root) : '';
    this.globalCmd = opts.globalCmd || 'global';
    this._ctags = null;
    this._ctagsMtime = 0;
    this._globalOk = undefined;
  }

  // 入力のパス（ルートからの相対が基本）を、ルートの中の本当の場所にする
  locate(p) {
    if (!this.ok) throw new SourceError(404, this.root ? `ルートが無い: ${this.root}（--root でコードのフォルダを渡す）` : 'ルートが分からない（--root でコードのフォルダを渡す）');
    const s = String(p || '').replace(/\\/g, '/');
    if (!s || s.includes('\0')) throw new SourceError(400, 'パスが無い');
    const abs = isAbsolute(s) || /^[A-Za-z]:/.test(s) ? resolve(s) : resolve(this.root, s);
    if (!existsSync(abs)) throw new SourceError(404, `ファイルが無い: ${s}`);
    const real = realpathSync(abs);
    const rel = relative(this.real, real);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new SourceError(403, `ルートの外は読まない: ${s}`);
    return { abs: real, rel: rel.split(sep).join('/') };
  }

  read(p) {
    const { abs, rel } = this.locate(p);
    const st = statSync(abs);
    if (!st.isFile()) throw new SourceError(400, `ファイルでない: ${rel}`);
    if (st.size > MAX_SOURCE) throw new SourceError(413, `大きすぎる（${(st.size / 1024 / 1024).toFixed(1)} MB）: ${rel}`);
    const buf = readFileSync(abs);
    if (looksBinary(buf)) throw new SourceError(415, `テキストでない: ${rel}`);
    const { text, encoding } = decodeSource(buf);
    const index = this.indexInfo();
    return {
      path: rel,
      text,
      encoding,
      size: st.size,
      mtime: st.mtimeMs,
      index,
      newerThanIndex: !!(index.mtime && st.mtimeMs > index.mtime),
      defs: this.fileDefs(rel),
    };
  }

  indexInfo() {
    if (!this.ok) return { kind: '', mtime: 0 };
    const tags = join(this.real, 'tags');
    if (existsSync(tags)) return { kind: 'ctags', mtime: statSync(tags).mtimeMs };
    const g = join(this.real, 'GTAGS');
    if (existsSync(g) && this.hasGlobal()) return { kind: 'gtags', mtime: statSync(g).mtimeMs };
    return { kind: '', mtime: 0 };
  }

  hasGlobal() {
    if (this._globalOk === undefined) {
      try {
        execFileSync(this.globalCmd, ['--version'], { stdio: 'ignore', timeout: 5000, windowsHide: true });
        this._globalOk = true;
      } catch {
        this._globalOk = false;
      }
    }
    return this._globalOk;
  }

  ctags() {
    const f = join(this.real, 'tags');
    const m = statSync(f).mtimeMs;
    if (!this._ctags || this._ctagsMtime !== m) {
      this._ctags = parseCtags(readFileSync(f, 'utf8'));
      this._ctagsMtime = m;
    }
    return this._ctags;
  }

  runGlobal(args, o = {}) {
    const out = execFileSync(this.globalCmd, args, { cwd: this.real, encoding: 'utf8', timeout: o.timeout || 10000, maxBuffer: o.maxBuffer || 16 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const res = [];
    for (const line of out.split(/\r?\n/)) {
      const m = /^(\S+)\s+(\d+)\s+(\S+)\s?(.*)$/.exec(line);
      if (m) res.push(this.fixText({ name: m[1], line: Number(m[2]), file: m[3].replace(/\\/g, '/').replace(/^\.\//, ''), kind: guessKind(m[4]), static: /^\s*static\b/.test(m[4]), text: m[4] }));
    }
    return res;
  }

  // 索引の行の文字が読めない（UTF-8 でないファイル）なら、そのファイルを文字コードを決めて読んだ行に差し替える
  fixText(e) {
    if (!e || !hasBadChars(e.text) || !e.file || !e.line) return e;
    const lines = this.fileLines(e.file);
    if (lines && lines[e.line - 1] != null) e.text = lines[e.line - 1];
    return e;
  }

  // 索引にあるすべての名前（記号の検索のため。60 秒は覚えておく）
  allNames() {
    const kind = this.indexInfo().kind;
    const now = Date.now();
    if (this._names && this._namesKind === kind && now - this._namesAt < 60000) return this._names;
    let names = [];
    if (kind === 'ctags') names = [...this.ctags().byName.keys()];
    else if (kind === 'gtags') {
      const out = execFileSync(this.globalCmd, ['-c'], { cwd: this.real, encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      names = out.split(/\r?\n/).filter(Boolean);
    }
    this._names = names;
    this._namesKind = kind;
    this._namesAt = now;
    return names;
  }

  // フォルダの下にある定義（ルートからの相対のフォルダ。確かめてから渡す）。30 秒は覚えておく
  // GTAGS は global -S でフォルダに絞って全部引く。ctags は索引の中から拾う
  defsUnder(dir) {
    const kind = this.indexInfo().kind;
    const now = Date.now();
    const cache = this._under || (this._under = new Map());
    const hit = cache.get(dir);
    if (hit && hit.kind === kind && now - hit.at < 30000) return hit.defs;
    let defs = [];
    if (kind === 'ctags') {
      for (const es of this.ctags().byName.values()) for (const e of es) if (e.file === dir || e.file.startsWith(dir + '/')) defs.push(e);
    } else if (kind === 'gtags') {
      try {
        defs = this.runGlobal(['-x', '-S', dir, '--', '.*'], { timeout: 20000, maxBuffer: 128 * 1024 * 1024 });
      } catch {
        throw new Error(`${dir} の定義を索引から引けなかった（多すぎるか、時間がかかりすぎた。もっと下のフォルダを選ぶ）`);
      }
    }
    if (cache.size > 20) cache.clear();
    cache.set(dir, { kind, at: now, defs });
    return defs;
  }

  // 記号の検索: 空白で区切ると、その順に含むもの（recipe save → recipe_save）。
  // 一語なら略して打ってもよい（ファイル名と同じ探し方）。定義の場所と種類を付けて返す
  // opts.paths: ルートからの相対のフォルダ。あれば、その下にある定義だけから探す（名前を選ぶ前に絞る）
  symbols(query, opts = {}) {
    const q = String(query || '').trim();
    const limit = opts.limit || 100;
    if (!q || !this.ok) return { symbols: [], how: this.indexInfo().kind };
    // opts.kinds: 種類のまとまりで絞る（無ければすべて）
    const groups = opts.kinds && opts.kinds.length ? new Set(opts.kinds) : null;
    const inGroup = (k) => !groups || groups.has(symbolGroup(k));
    // フォルダで絞るときは、その下の定義を先に集めて、そこから名前を選ぶ
    let scoped = null;
    if (opts.paths && opts.paths.length) {
      scoped = new Map();
      const seen = new Set();
      for (const dir of opts.paths) {
        for (const e of this.defsUnder(dir)) {
          const key = `${e.name}|${e.file}|${e.line}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!scoped.has(e.name)) scoped.set(e.name, []);
          scoped.get(e.name).push(e);
        }
      }
    }
    let names = scoped ? [...scoped.keys()] : this.allNames();
    // ctags か、フォルダで絞ったときは、名前を選ぶ前に種類で絞れる（絞ったあとの上位を返す）
    if (groups && scoped) names = names.filter((n) => scoped.get(n).some((e) => inGroup(e.kind)));
    else if (groups && this.indexInfo().kind === 'ctags') {
      const t = this.ctags();
      names = names.filter((n) => (t.byName.get(n) || []).some((e) => inGroup(e.kind)));
    }
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const scored = [];
    for (const name of names) {
      const s = scoreSymbol(name, terms, opts.fuzzy);
      if (s > 0) scored.push({ name, s });
    }
    // 打ったとおり（大文字小文字も）に一致する名前を一番前に
    scored.sort((a, b) => (b.name === q ? 1 : 0) - (a.name === q ? 1 : 0) || b.s - a.s || a.name.length - b.name.length || a.name.localeCompare(b.name));
    // GTAGS は種類が引くまで分からないので、絞るときは多めに引いてから絞る
    const top = scored.slice(0, groups && !scoped && this.indexInfo().kind !== 'ctags' ? Math.min(limit * 4, 400) : limit);
    const kind = this.indexInfo().kind;
    let defs = [];
    if (scoped) {
      for (const { name } of top) for (const e of scoped.get(name) || []) defs.push(kind === 'ctags' ? this.withLine(e) : e);
    } else if (kind === 'ctags') {
      const t = this.ctags();
      for (const { name } of top) for (const e of t.byName.get(name) || []) defs.push(this.withLine(e));
    } else if (kind === 'gtags' && top.length) {
      // 一度に引く（名前を正規表現でつなぐ）
      // global は 512 文字までの型しか受けないので、長さで分けて引く
      const esc = top.map((x) => x.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      let part = [];
      let len = 0;
      const flush = () => {
        if (!part.length) return;
        try {
          defs.push(...this.runGlobal(['-x', '--', `^(${part.join('|')})$`]));
        } catch {
          /* 引けなかったものは出さない */
        }
        part = [];
        len = 0;
      };
      for (const n of esc) {
        if (len + n.length + 1 > 440) flush();
        part.push(n);
        len += n.length + 1;
      }
      flush();
    }
    const rank = new Map(top.map((x, i) => [x.name, i]));
    defs = defs.filter((d) => rank.has(d.name) && d.kind !== 'prototype' && d.kind !== 'member' && inGroup(d.kind));
    // 「.」で始まるフォルダ（.history・.git などの写し）の中は、本物より後ろに
    const hidden = (f) => (/(^|\/)\.[^/]/.test(f) ? 1 : 0);
    defs.sort((a, b) => rank.get(a.name) - rank.get(b.name) || hidden(a.file) - hidden(b.file) || a.file.localeCompare(b.file) || a.line - b.line);
    return { symbols: defs.slice(0, limit * 2).map((d) => this.fixText({ ...d })).map((d) => ({ name: d.name, kind: d.kind, file: d.file, line: d.line, static: !!d.static, text: String(d.text || '').trim().slice(0, 200) })), how: kind, total: scored.length, paths: scoped ? [...opts.paths] : [] };
  }

  // 名前の定義（索引から）。同じファイルのものを先に、関数を先に並べる。
  // members: 構造体のメンバーだけを返す（s->x の x に乗せたとき。メンバーは ctags の索引にしか無い）
  defs(name, fromFile, opts = {}) {
    if (!NAME_RE.test(String(name || ''))) return [];
    const kind = this.indexInfo().kind;
    let list = [];
    if (kind === 'ctags') list = (this.ctags().byName.get(name) || []).map((e) => this.withLine(e));
    else if (kind === 'gtags') list = this.runGlobal(['-x', '--', name]);
    list = opts.members ? list.filter((e) => e.kind === 'member') : list.filter((e) => e.kind !== 'prototype' && e.kind !== 'member' && e.kind !== 'extern');
    // メンバーは同じ名前が多い（length など）。近い所から: 同じファイル → 同じフォルダ → ヘッダー → ほか
    const dirOf = (f) => String(f || '').replace(/[^/]*$/, '');
    const rank = opts.members
      ? (e) => (e.file === fromFile ? 0 : dirOf(e.file) === dirOf(fromFile) ? 1 : /\.h(h|pp|xx)?$/i.test(e.file) ? 2 : 3)
      : (e) => (e.file === fromFile ? 0 : 2) + (e.kind === 'function' ? 0 : 1);
    list.sort((a, b) => rank(a) - rank(b) || a.file.localeCompare(b.file) || a.line - b.line);
    // カードに出す定義のまとまり（コメント・マクロの続き・構造体の中身・複数行の引数）。上の 3 つだけ
    for (const d of list.slice(0, 3)) {
      const lines = this.fileLines(d.file);
      const s = lines ? defSnippet(lines, d.line) : null;
      if (s) d.snippet = s;
    }
    return list;
  }

  // ファイルの行（ルートの中だけ。読めなければ null）。変わるまで覚えておく
  fileLines(rel) {
    try {
      const { abs } = this.locate(rel);
      const st = statSync(abs);
      if (!st.isFile() || st.size > MAX_SOURCE) return null;
      const cache = this._lines || (this._lines = new Map());
      const hit = cache.get(abs);
      if (hit && hit.mtime === st.mtimeMs) return hit.lines;
      const buf = readFileSync(abs);
      if (looksBinary(buf)) return null;
      const lines = decodeSource(buf).text.split(/\r?\n/);
      if (cache.size > 200) cache.clear();
      cache.set(abs, { mtime: st.mtimeMs, lines });
      return lines;
    } catch {
      return null;
    }
  }

  // フォルダの中身（ルートの中だけ）。'.' で始まるものと node_modules は出さない
  list(rel) {
    const dir = rel ? this.locate(rel).abs : this.real;
    if (!this.ok) throw new SourceError(404, 'ルートが無い');
    if (!statSync(dir).isDirectory()) throw new SourceError(400, `フォルダでない: ${rel}`);
    const base = rel ? relative(this.real, dir).split(sep).join('/') : '';
    const out = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      if (!e.isDirectory() && !e.isFile()) continue;
      out.push({ name: e.name, path: base ? `${base}/${e.name}` : e.name, dir: e.isDirectory() });
    }
    return out;
  }

  // ルートの下のフォルダを全部（探す場所を選ぶため）。30 秒は覚えておく
  dirs(limit = 50000) {
    const now = Date.now();
    if (this._dirs && now - this._dirsAt < 30000) return this._dirs;
    const out = [];
    const walk = (dir, base) => {
      let ents;
      try {
        ents = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        if (out.length >= limit) return;
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
        const p = base ? `${base}/${e.name}` : e.name;
        out.push(p);
        walk(join(dir, e.name), p);
      }
    };
    if (this.ok) walk(this.real, '');
    this._dirs = { dirs: out, capped: out.length >= limit };
    this._dirsAt = now;
    return this._dirs;
  }

  // ルートの下のファイルを全部（名前で開くため）。多ければ途中まで。30 秒は覚えておく
  files(limit = 100000) {
    const now = Date.now();
    if (this._files && now - this._filesAt < 30000) return this._files;
    const out = [];
    const walk = (dir, base) => {
      let ents;
      try {
        ents = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        if (out.length >= limit) return;
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const p = base ? `${base}/${e.name}` : e.name;
        if (e.isDirectory()) walk(join(dir, e.name), p);
        else if (e.isFile()) out.push(p);
      }
    };
    if (this.ok) walk(this.real, '');
    this._files = { files: out, capped: out.length >= limit };
    this._filesAt = now;
    return this._files;
  }

  // 多くの名前の定義をまとめて引く（name -> 定義の配列）。gtags では正規表現でつないで数回で引く
  defsMany(names) {
    const out = new Map(names.map((n) => [n, []]));
    const kind = this.indexInfo().kind;
    const valid = names.filter((n) => NAME_RE.test(n));
    if (kind === 'ctags') {
      const t = this.ctags();
      for (const n of valid) out.set(n, (t.byName.get(n) || []).map((e) => this.withLine(e)));
    } else if (kind === 'gtags') {
      let part = [];
      let len = 0;
      const flush = () => {
        if (!part.length) return;
        try {
          for (const d of this.runGlobal(['-x', '--', `^(${part.join('|')})$`])) if (out.has(d.name)) out.get(d.name).push(d);
        } catch {
          /* 引けなかったものは空のまま */
        }
        part = [];
        len = 0;
      };
      for (const n of valid) {
        if (len + n.length + 1 > 440) flush();
        part.push(n);
        len += n.length + 1;
      }
      flush();
    }
    for (const [n, list] of out) out.set(n, list.filter((e) => e.kind !== 'prototype' && e.kind !== 'member' && e.kind !== 'extern'));
    return out;
  }

  // 名前を使っている所。GTAGS があれば global -rx（索引の参照）。定義の無い名前（構造体のメンバー・
  // ローカル変数・引数など）は -rx に出ないので、global -sx（索引のほかの名前）を引き、それも空なら文字の一致で探す。
  // 返す how は 'index'（索引の参照）・'symbol'（索引のほかの名前。同じ名前の別物も入る）・'text'（文字の一致）
  refs(name, opts = {}) {
    if (!NAME_RE.test(String(name || ''))) return { how: '', refs: [], capped: false };
    const limit = opts.limit || 2000;
    const g = this.ok && existsSync(join(this.real, 'GTAGS')) && this.hasGlobal();
    if (g) {
      try {
        const list = this.runGlobal(['-rx', '--', name]).map((e) => ({ file: e.file, line: e.line, text: e.text }));
        if (list.length) return { how: 'index', refs: list.slice(0, limit), capped: list.length > limit };
        const other = this.runGlobal(['-sx', '--', name]).map((e) => ({ file: e.file, line: e.line, text: e.text }));
        if (other.length) return { how: 'symbol', refs: other.slice(0, limit), capped: other.length > limit };
      } catch {
        /* 下の文字の一致へ */
      }
    }
    return this.grepWord(name, limit);
  }

  grepWord(name, limit) {
    const re = new RegExp(`(?<![A-Za-z0-9_$])${name}(?![A-Za-z0-9_$])`);
    const out = [];
    let files = 0;
    const walk = (dir) => {
      let ents;
      try {
        ents = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        if (out.length >= limit || files >= 20000) return;
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.isFile() && SOURCE_EXT.test(e.name)) {
          files++;
          let buf;
          try {
            if (statSync(p).size > MAX_SOURCE) continue;
            buf = readFileSync(p);
          } catch {
            continue;
          }
          if (looksBinary(buf)) continue;
          const lines = decodeSource(buf).text.split(/\r?\n/);
          const rel = relative(this.real, p).split(sep).join('/');
          for (let i = 0; i < lines.length; i++) {
            if (re.test(lines[i])) {
              out.push({ file: rel, line: i + 1, text: lines[i] });
              if (out.length >= limit) return;
            }
          }
        }
      }
    };
    if (this.ok) walk(this.real);
    return { how: 'text', refs: out, capped: out.length >= limit };
  }

  // そのファイルの中の定義（関数を移るための一覧）
  fileDefs(rel) {
    const kind = this.indexInfo().kind;
    try {
      if (kind === 'ctags') return (this.ctags().byFile.get(rel) || []).filter((e) => e.kind !== 'member').map((e) => this.withLine(e)).sort((a, b) => a.line - b.line);
      if (kind === 'gtags') return this.runGlobal(['-f', '--', rel]).sort((a, b) => a.line - b.line);
    } catch {
      /* 索引が読めなければ一覧は出さない */
    }
    return [];
  }

  // tags に行番号が無く文の形だけあるときは、ファイルからその行を探す
  withLine(e) {
    if (e.line || !e.pattern) return this.fixText({ name: e.name, file: e.file, line: e.line, kind: e.kind, static: e.static, text: e.pattern, ...(e.scope ? { scope: e.scope } : {}) });
    let line = 0;
    try {
      const { text } = decodeSource(readFileSync(join(this.real, e.file)));
      const i = text.split(/\r?\n/).findIndex((l) => l === e.pattern || l.startsWith(e.pattern));
      line = i >= 0 ? i + 1 : 0;
    } catch {
      /* 見つからなければ 0 */
    }
    e.line = line;
    return this.fixText({ name: e.name, file: e.file, line, kind: e.kind, static: e.static, text: e.pattern, ...(e.scope ? { scope: e.scope } : {}) });
  }
}

// 名前の当たり具合（0 は外れ）。順に含むこと、頭から当たること、短いことを高く
export function scoreSymbol(name, terms, fuzzy) {
  const low = name.toLowerCase();
  if (terms.length === 1) {
    const t = terms[0];
    if (low === t) return 1000;
    if (low.startsWith(t)) return 800 - low.length;
    const i = low.indexOf(t);
    if (i >= 0) return 600 - i - low.length * 0.5 + (/[_A-Z]/.test(name[i]) || name[i - 1] === '_' ? 50 : 0);
    if (fuzzy === false) return 0;
    const m = fuzzyMatch(t, name);
    return m ? Math.max(1, 200 + m.score - low.length * 0.3) : 0;
  }
  let pos = 0;
  let score = 500;
  for (const t of terms) {
    const i = low.indexOf(t, pos);
    if (i < 0) return 0;
    score -= i - pos;
    if (i === 0 || low[i - 1] === '_' || (name[i] !== low[i] && name[i - 1] === low[i - 1])) score += 20;
    pos = i + t.length;
  }
  return score - (low.length - pos) * 0.5;
}

function guessKind(text) {
  if (/^\s*#\s*define\b/.test(text)) return 'macro';
  if (/^\s*(typedef\b)/.test(text)) return 'typedef';
  if (/^\s*(struct|union|enum)\b[^(]*\{?\s*$/.test(text)) return 'struct';
  if (/\(/.test(text)) return 'function';
  return '';
}
