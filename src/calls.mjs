// 呼び出し階層: ある関数を呼ぶ側（incoming）と、その関数が呼ぶ側（outgoing）を、木の索引と
// 関数の範囲から 1 段ずつ調べる。エージェントの答えではない（索引と文字から言えることだけ）。
//
// - 呼ぶ側: 名前を使っている所（global -rx、無ければ文字の一致）のうち「名前(」の行を、どの関数の
//   中かでまとめる。関数ポインタの表への登録（.x = name、&name など）は「登録」として別に出す。
//   static 関数を、別の .c から使っている行は同じ名前の別物なので外し、外した数を言う
// - 呼ばれる側: 関数の本文の「名前(」を拾い、定義を索引から引く。->x( や (*fp)( のような関数
//   ポインタを通す呼び出しは行き先が分からないので、そう出す

import { readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { decodeSource, MAX_SOURCE } from './source.mjs';
import { functionRanges, scopeOfLine } from './grep.mjs';

const C_EXT = new Set(['.c', '.h', '.cc', '.cpp', '.cxx', '.hh', '.hpp', '.hxx', '.inl', '.y', '.l']);
const NOT_CALLS = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'defined', 'catch', 'case', 'else', 'do', 'goto', 'typeof', '__typeof__', 'alignof', '_Alignof', '__attribute__', 'offsetof', 'va_arg', 'asm', '__asm__', 'static_assert', '_Static_assert']);

export class CallIndex {
  constructor(src) {
    this.src = src; // SourceRoot
    this.files = new Map(); // rel -> { mtime, lines, ranges }
  }

  file(rel) {
    const abs = join(this.src.real, rel);
    let st;
    try {
      st = statSync(abs);
    } catch {
      return null;
    }
    const hit = this.files.get(rel);
    if (hit && hit.mtime === st.mtimeMs) return hit;
    if (st.size > MAX_SOURCE) return null;
    const text = decodeSource(readFileSync(abs)).text;
    const v = { mtime: st.mtimeMs, lines: text.split(/\r?\n/), ranges: C_EXT.has(extname(rel).toLowerCase()) ? functionRanges(text) : [] };
    this.files.set(rel, v);
    if (this.files.size > 400) this.files.delete(this.files.keys().next().value);
    return v;
  }

  // 名前の関数の定義（file を優先）
  resolve(name, file, line) {
    const defs = this.src.defs(name, file || '').filter((d) => d.kind === 'function' || d.kind === '');
    if (file && line) {
      const f = this.file(file);
      const r = f && f.ranges.find((x) => x.name === name && Math.abs(x.line - line) <= 3);
      if (r) return { name, file, line: r.line, end: r.end, static: /^\s*static\b/.test(f.lines[r.line - 1] || '') || /^\s*static\b/.test(f.lines[r.line - 2] || ''), candidates: defs.length };
    }
    const d = defs.find((x) => x.file === file) || defs[0];
    if (!d) return null;
    const f = this.file(d.file);
    const r = f && (f.ranges.find((x) => x.name === name && Math.abs(x.line - d.line) <= 3) || null);
    return { name, file: d.file, line: r ? r.line : d.line, end: r ? r.end : 0, static: !!d.static, candidates: defs.length };
  }

  incoming(root) {
    const re = new RegExp(`(?<![A-Za-z0-9_$])${root.name}(?![A-Za-z0-9_$])`);
    const call = new RegExp(`(?<![A-Za-z0-9_$>.])${root.name}\\s*\\(`);
    const { how, refs, capped } = this.src.refs(root.name, { limit: 5000 });
    const byFn = new Map();
    let skippedStatic = 0;
    let skippedOther = 0;
    const rootIsCFile = /\.(c|cc|cpp|cxx)$/i.test(root.file);
    for (const ref of refs) {
      if (ref.file === root.file && ref.line >= root.line && ref.line <= (root.end || root.line)) {
        // 自分の中の呼び出し（再帰）だけ残す
        const f = this.file(ref.file);
        const text = f ? f.lines[ref.line - 1] || '' : ref.text || '';
        if (!(ref.line > root.line && call.test(text))) continue;
      }
      // static 関数は、その .c の外からは呼べない（別のファイルの同じ名前は別物）
      if (root.static && rootIsCFile && ref.file !== root.file) {
        skippedStatic++;
        continue;
      }
      const f = this.file(ref.file);
      const text = f ? f.lines[ref.line - 1] || '' : ref.text || '';
      if (!re.test(text)) continue;
      const isCall = call.test(text);
      // 宣言（プロトタイプ）は飛ばす
      if (!isCall && /^\s*(?:extern\s+|static\s+)?[\w\s*]+\b\w+\s*\([^)]*\)\s*;\s*$/.test(text)) continue;
      const sc = f ? scopeOfLine(f.ranges, ref.line) : null;
      const kind = isCall ? 'call' : 'reference';
      if (!sc && isCall) {
        // 関数の外の呼び出しは、マクロの中などに限られる
        skippedOther++;
      }
      const key = sc ? `${ref.file}:${sc.line}` : `${ref.file}:outside`;
      if (!byFn.has(key)) {
        byFn.set(key, {
          name: sc ? sc.name : '',
          file: ref.file,
          line: sc ? sc.line : ref.line,
          outside: !sc,
          calls: [],
          kinds: new Set(),
          recursive: !!sc && sc.name === root.name && ref.file === root.file,
        });
      }
      const it = byFn.get(key);
      it.kinds.add(kind);
      const ch = Math.max(0, text.search(re));
      it.calls.push({ line: ref.line, ch, endCh: ch + root.name.length, text: text.trim().slice(0, 200), kind });
    }
    const items = [...byFn.values()].map((x) => ({ ...x, kinds: [...x.kinds], kind: x.kinds.has('call') ? 'call' : 'reference' }));
    items.sort((a, b) => (a.outside - b.outside) || (a.kind === 'call' ? 0 : 1) - (b.kind === 'call' ? 0 : 1) || a.file.localeCompare(b.file) || a.line - b.line);
    const notes = [];
    notes.push(how === 'index' ? '索引（GTAGS）の参照から見つけた' : '索引が無いので文字の一致で探した（同じ名前の別物も入る）');
    if (skippedStatic) notes.push(`static 関数なので、ほかのファイルの ${skippedStatic} か所は外した（同じ名前の別の関数）`);
    if (capped) notes.push('使っている所が多いので途中まで');
    notes.push('関数ポインタを通して呼ぶ所は、名前が出ないので見つからない（「登録」の所から辿る）');
    return { items, notes };
  }

  outgoing(root) {
    const f = this.file(root.file);
    if (!f) return { items: [], notes: ['ファイルを読めなかった'] };
    const r = f.ranges.find((x) => x.name === root.name && x.line === root.line) || f.ranges.find((x) => x.name === root.name);
    if (!r) return { items: [], notes: ['関数の範囲が分からなかった（マクロで書かれた関数など）'] };
    const calls = new Map(); // name -> [{ line, ch, text }]
    const pointers = [];
    const callRe = /([A-Za-z_]\w*)\s*\(/g;
    let inComment = false;
    for (let l = r.line; l <= r.end; l++) {
      let text = f.lines[l - 1] || '';
      // コメントと文字列を空白にして数えない（位置は変えない）
      let clean = '';
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inComment) {
          if (c === '*' && text[i + 1] === '/') {
            inComment = false;
            clean += '  ';
            i++;
          } else clean += ' ';
          continue;
        }
        if (c === '/' && text[i + 1] === '*') {
          inComment = true;
          clean += '  ';
          i++;
          continue;
        }
        if (c === '/' && text[i + 1] === '/') {
          clean += ' '.repeat(text.length - i);
          break;
        }
        if (c === '"' || c === "'") {
          let j = i + 1;
          while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
          clean += ' '.repeat(Math.min(text.length, j + 1) - i);
          i = j;
          continue;
        }
        clean += c;
      }
      if (/^\s*#/.test(clean)) continue;
      // 頭の行は、関数の名前そのものを数えない
      let m;
      callRe.lastIndex = 0;
      while ((m = callRe.exec(clean))) {
        const name = m[1];
        if (NOT_CALLS.has(name)) continue;
        if (l === r.line && name === root.name) continue;
        const before = clean.slice(0, m.index).trimEnd();
        if (before.endsWith('->') || before.endsWith('.')) {
          pointers.push({ name, line: l, ch: m.index, text: text.trim().slice(0, 200), how: before.endsWith('->') ? '->' : '.' });
          continue;
        }
        // 型の宣言（int foo(...) の形の局所宣言）は数えない
        if (/\b(?:struct|union|enum)\s*$/.test(before)) continue;
        if (!calls.has(name)) calls.set(name, []);
        calls.get(name).push({ line: l, ch: m.index, endCh: m.index + name.length, text: text.trim().slice(0, 200) });
      }
      // (*fp)( の形
      const fp = /\(\s*\*\s*([A-Za-z_]\w*)\s*\)\s*\(/g;
      while ((m = fp.exec(clean))) pointers.push({ name: m[1], line: l, ch: m.index, text: text.trim().slice(0, 200), how: '(*)' });
    }
    // 定義をまとめて引く
    const items = [];
    const allDefs = this.src.defsMany([...calls.keys()]);
    for (const [name, sites] of calls) {
      const defs = allDefs.get(name) || [];
      const fn = defs.filter((d) => d.kind === 'function' || d.kind === '');
      const macro = defs.find((d) => d.kind === 'macro');
      let target = null;
      let ambiguous = 0;
      const sameStatic = fn.filter((d) => d.file === root.file);
      if (sameStatic.length === 1) target = sameStatic[0];
      else if (fn.length === 1) target = fn[0];
      else if (fn.length > 1) {
        const nonStatic = fn.filter((d) => !d.static);
        if (nonStatic.length === 1) target = nonStatic[0];
        else {
          target = fn[0];
          ambiguous = fn.length;
        }
      }
      items.push({
        name,
        file: target ? target.file : macro ? macro.file : '',
        line: target ? target.line : macro ? macro.line : 0,
        kind: target ? 'call' : macro ? 'macro' : 'external',
        ambiguous,
        candidates: ambiguous ? fn.map((d) => ({ file: d.file, line: d.line })) : undefined,
        recursive: name === root.name,
        calls: sites,
      });
    }
    for (const p of pointers) {
      items.push({ name: p.how === '(*)' ? `(*${p.name})` : `${p.how}${p.name}`, file: '', line: 0, kind: 'pointer', calls: [{ line: p.line, ch: p.ch, text: p.text }] });
    }
    items.sort((a, b) => a.calls[0].line - b.calls[0].line);
    const notes = ['関数の本文の「名前(」から見つけ、定義は索引から引いた'];
    if (pointers.length) notes.push(`関数ポインタを通す呼び出しが ${pointers.length} か所ある（行き先はここからは分からない）`);
    if (items.some((x) => x.ambiguous)) notes.push('同じ名前の定義が複数あるものは、どれのことか決めずに候補として出す');
    return { items, notes };
  }
}
