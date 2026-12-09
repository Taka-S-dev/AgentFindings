// 入力を読んで 1 枚の HTML にする（Node だけで動く。外のパッケージは使わない）。

import { readFileSync, readdirSync, statSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, basename, relative, extname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeText } from '../core/normalize.js';
import { buildModel } from '../core/model.js';
import { formatOf } from '../core/util.js';
import { bundleReader } from '../reader/build.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

// 画面のスクリプトをつなぐ順（後のものが前のものを使う）
export const BUNDLE_ORDER = [
  'core/util.js',
  'core/mermaid.js',
  'core/investigation.js',
  'core/explain.js',
  'core/lint.js',
  'core/normalize.js',
  'core/model.js',
  'core/markdown.js',
  'core/session.js',
  'viewer/dom.js',
  'viewer/workbench.js',
  'viewer/layout.js',
  'viewer/graph.js',
  'viewer/views.js',
  'viewer/code.js',
  'viewer/pinned.js',
  'viewer/symbols.js',
  'viewer/finder.js',
  'viewer/explain.js',
  'viewer/help.js',
  'viewer/app.js',
];

function stripBom(t) {
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}

export const INPUT_EXT = new Set(['.json', '.mmd', '.mermaid']);

export function packageVersion() {
  try {
    return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

// ファイルとフォルダを、読む入力の一覧にする。フォルダは中の .json / .mmd / .mermaid を読む
// （下のフォルダには降りない。書き出した HTML や model の JSON は読まない）。
export function collectInputs(paths, opts = {}) {
  const out = [];
  const seen = new Set();
  const add = (p) => {
    const abs = resolve(p);
    if (seen.has(abs)) return;
    seen.add(abs);
    out.push({ path: abs, name: opts.base ? relative(opts.base, abs).replace(/\\/g, '/') : basename(abs), text: stripBom(readFileSync(abs, 'utf8')) });
  };
  for (const p of paths) {
    if (p === '-') {
      out.push({ path: '-', name: 'stdin', text: readFileSync(0, 'utf8') });
      continue;
    }
    if (!existsSync(p)) throw new Error(`見つからない: ${p}`);
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const f of readdirSync(p).sort()) {
        const full = join(p, f);
        if (!statSync(full).isFile()) continue;
        if (!INPUT_EXT.has(extname(f).toLowerCase())) continue;
        if (f.endsWith('.model.json') || f === 'package.json' || f === 'package-lock.json') continue;
        add(full);
      }
    } else {
      add(p);
    }
  }
  // 記録が挙げている入力で、まだ読んでいないものを足す（記録のフォルダから見た位置）
  for (const inp of [...out]) {
    let v;
    try {
      v = JSON.parse(inp.text);
    } catch {
      continue;
    }
    if (!formatOf(v).startsWith('investigation/') || !Array.isArray(v.inputs)) continue;
    const dir = inp.path === '-' ? process.cwd() : dirname(inp.path);
    for (const i of v.inputs) {
      const f = typeof i === 'string' ? i : i && i.file;
      if (!f) continue;
      const abs = resolve(dir, f);
      // 記録のフォルダの中の、入力の拡張子のファイルだけを読む（記録に書かれた任意のファイルを HTML に入れない）
      const rel = relative(dir, abs);
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue;
      if (!INPUT_EXT.has(extname(abs).toLowerCase())) continue;
      if (existsSync(abs) && statSync(abs).isFile()) add(abs);
    }
  }
  // 解説の場面が指す図（draw.io で書き出した SVG、HTML の図）を読む。解説のフォルダの中の .svg・.html だけ
  for (const inp of out) {
    let v;
    try {
      v = JSON.parse(inp.text);
    } catch {
      continue;
    }
    if (!formatOf(v).startsWith('explain/') || !Array.isArray(v.scenes)) continue;
    const dir = inp.path === '-' ? process.cwd() : dirname(inp.path);
    const wanted = [];
    for (const s of v.scenes) {
      if (s && typeof s.drawio === 'string' && s.drawio) wanted.push([s.drawio, ['.svg']]);
      if (s && typeof s.html === 'string' && s.html) wanted.push([s.html, ['.html', '.htm']]);
    }
    for (const [f, exts] of wanted) {
      const abs = resolve(dir, f);
      if (!exts.includes(extname(abs).toLowerCase()) || !existsSync(abs)) continue;
      // 中にあるかは、リンクをたどった先の本当の場所で見る（フォルダの外を指すリンクで外のファイルを読まない）
      let real;
      try {
        real = realpathSync(abs);
      } catch {
        continue;
      }
      const rel = relative(realpathSync(dir), real);
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue;
      if (!statSync(real).isFile() || statSync(real).size > 8e6) continue;
      (inp.assets || (inp.assets = {}))[f] = stripBom(readFileSync(real, 'utf8'));
    }
  }
  return out;
}

export function modelFromInputs(inputs, opts = {}) {
  const docs = inputs.map((inp, i) => normalizeText(`d${i}`, inp.name, inp.text, { assets: inp.assets }));
  return buildModel(docs, { title: opts.title, root: opts.root, generated: opts.generated || new Date().toISOString() });
}

// 画面のスクリプトを 1 つにつなぐ。import の行を外し、export の語を外す。
// 同じ名前を 2 つのファイルで決めていれば止める（つないだときに壊れるので）。
export function bundleScript() {
  const declared = new Map();
  const parts = [];
  for (const rel of BUNDLE_ORDER) {
    let src = readFileSync(join(ROOT, rel), 'utf8');
    const lines = src.split(/\r?\n/);
    const kept = [];
    for (const line of lines) {
      if (/^\s*import\s[^;]*from\s+['"][^'"]+['"];?\s*$/.test(line)) continue;
      if (/^\s*export\s*\{[^}]*\};?\s*$/.test(line)) continue;
      const m = /^(export\s+)?(?:async\s+)?(function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (m) {
        const name = m[3];
        if (declared.has(name)) throw new Error(`同じ名前 ${name} を ${declared.get(name)} と ${rel} で決めている`);
        declared.set(name, rel);
      }
      kept.push(line.replace(/^export\s+(?=(async\s+)?(function|class|const|let|var)\b)/, '').replace(/^export\s+default\s+/, ''));
    }
    parts.push(`// ---- ${rel} ----\n${kept.join('\n')}`);
  }
  // コードを読む部品（reader/）を先に置く。画面の側は CodeReader などの名前で使う
  const reader = `${bundleReader()}const { CodeReader, FileExplorer, SearchView, FolderScope, CallTree, MESSAGES_JA, fuzzyFilter, fuzzyMatch, parseFileLine, WordHighlights, ColumnRulers, LineMarks, symbolIcon } = CodeReaderLib;\n`;
  const js = `(function () {\n'use strict';\n${reader}${parts.join('\n')}\nboot();\n})();\n`;
  return js.replace(/<\/(script)/gi, '<\\/$1');
}

const BS = String.fromCharCode(92);
const LINE_SEP = String.fromCharCode(0x2028);
const PARA_SEP = String.fromCharCode(0x2029);

// <script> の中に JSON を置く。< と行区切りの文字は \uXXXX にする（</script> で切れないように）。
function jsonForScript(v) {
  return JSON.stringify(v)
    .split('<').join(BS + 'u003c')
    .split(LINE_SEP).join(BS + 'u2028')
    .split(PARA_SEP).join(BS + 'u2029');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

export function renderHTML(model, config = {}) {
  const tpl = readFileSync(join(ROOT, 'viewer/template.html'), 'utf8');
  const css = readFileSync(join(ROOT, 'viewer/viewer.css'), 'utf8');
  const js = bundleScript();
  const parts = {
    __VERSION__: packageVersion(),
    __TITLE__: escapeHtml(model ? `${model.title} — AgentFindings` : 'AgentFindings'),
    __CSS__: css.replace(/<\/(style)/gi, '<\\/$1'),
    __CONFIG__: jsonForScript(config),
    __MODEL__: model ? jsonForScript(model) : 'null',
    __JS__: js,
  };
  // 置き換えた中身の中の印は、もう一度置き換えない
  return tpl.replace(/__(VERSION|TITLE|CSS|CONFIG|MODEL|JS)__/g, (k) => parts[k]);
}
