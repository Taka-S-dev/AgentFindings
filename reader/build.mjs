#!/usr/bin/env node
// Builds the single-file versions in dist/:
//   dist/code-reader.js         an ES module
//   dist/code-reader.global.js  a classic script that sets window.CodeReaderLib
// No tools are needed: the modules are joined in order, import lines removed, and the result
// wrapped in one function. A name defined in two modules stops the build.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));

export const ORDER = [
  'src/events.js',
  'src/highlights.js',
  'src/text.js',
  'src/monarch.js',
  'src/languages.js',
  'src/registry.js',
  'src/structure.js',
  'src/layout.js',
  'src/keymap.js',
  'src/dom.js',
  'src/fuzzy.js',
  'src/markdown.js',
  'src/i18n.js',
  'src/styles.js',
  'src/hover.js',
  'src/find.js',
  'src/quick.js',
  'src/menu.js',
  'src/peek.js',
  'src/scrollbar.js',
  'src/flash.js',
  'src/commands.js',
  'src/reader.js',
  'src/element.js',
  'src/icons.js',
  'src/explorer.js',
  'src/folderscope.js',
  'src/searchview.js',
  'src/calltree.js',
];

export const PUBLIC = [
  'CodeReader', 'dedupeLocations', 'registerLanguage', 'getLanguage', 'detectLanguage', 'languageIds',
  'TextDocument', 'cmpPos', 'Disposable', 'ReaderEvent', 'Emitter', 'WordHighlights', 'ColumnRulers', 'LineMarks', 'HIGHLIGHT_COLORS',
  'compileLanguage', 'tokenizeLine', 'LineTokenizer', 'tokenClass', 'BUILTIN_LANGUAGES',
  'MESSAGES_EN', 'MESSAGES_JA', 'format', 'parseBinding', 'eventStroke', 'Keymap', 'Commands',
  'DEFAULT_KEYS', 'VIM_KEYS', 'fuzzyMatch', 'fuzzyFilter', 'parseMarkdown', 'READER_CSS', 'installStyles',
  'defineCodeReaderElement', 'analyzeStructure', 'FileExplorer', 'fileKind', 'symbolIcon', 'FolderScope', 'SearchView', 'parseResultFilter', 'matchesFilter', 'parseFileLine', 'CallTree',
];

export function readerVersion() {
  return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
}

// `const CodeReaderLib = (() => { ... return { ... }; })();`
export function bundleReader() {
  const declared = new Map();
  const parts = [];
  for (const rel of ORDER) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    const kept = [];
    for (const line of src.split(/\r?\n/)) {
      if (/^\s*import\s[^;]*from\s+['"][^'"]+['"];?\s*$/.test(line)) continue;
      if (/^\s*export\s*\{[^}]*\}(\s*from\s+['"][^'"]+['"])?;?\s*$/.test(line)) continue;
      const m = /^(export\s+)?(?:async\s+)?(function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (m) {
        if (declared.has(m[3])) throw new Error(`${m[3]} is defined in both ${declared.get(m[3])} and ${rel}`);
        declared.set(m[3], rel);
      }
      kept.push(line.replace(/^export\s+(?=(async\s+)?(function|class|const|let|var)\b)/, ''));
    }
    parts.push(`// ---- ${rel} ----\n${kept.join('\n')}`);
  }
  for (const name of PUBLIC) if (!declared.has(name)) throw new Error(`public name ${name} is not defined`);
  const version = readerVersion();
  return `const CodeReaderLib = (() => {\n'use strict';\n${parts.join('\n')}\nconst VERSION = ${JSON.stringify(version)};\nreturn { VERSION, ${PUBLIC.join(', ')} };\n})();\n`;
}

const HEADER = (v) => `// code-reader ${v} — a read-only code viewer for reading and navigating code. MIT License.\n`;

export function buildDist() {
  const v = readerVersion();
  const body = bundleReader();
  mkdirSync(join(ROOT, 'dist'), { recursive: true });
  const esm = `${HEADER(v)}${body}export const { VERSION, ${PUBLIC.join(', ')} } = CodeReaderLib;\nexport default CodeReaderLib;\n`;
  const global = `${HEADER(v)}(function () {\n${body}globalThis.CodeReaderLib = CodeReaderLib;\n})();\n`;
  writeFileSync(join(ROOT, 'dist', 'code-reader.js'), esm, 'utf8');
  writeFileSync(join(ROOT, 'dist', 'code-reader.global.js'), global, 'utf8');
  return { esm: esm.length, global: global.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = buildDist();
  process.stderr.write(`dist/code-reader.js ${(r.esm / 1024).toFixed(1)} KB, dist/code-reader.global.js ${(r.global / 1024).toFixed(1)} KB\n`);
}
