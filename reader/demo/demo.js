// Demo: a small C project kept in memory, with providers written the way a host would.
/* global CodeReaderLib */
(function () {
  'use strict';
  const { CodeReader, FileExplorer, SearchView, CallTree, TextDocument, LineTokenizer, getLanguage, analyzeStructure, MESSAGES_JA, MESSAGES_EN } = CodeReaderLib;

  const FILES = {
    'src/main.c': `/*
 * A tiny key-value store, used to show the reader.
 * Hover a name, Ctrl+click it, or press F12 / Alt+F12 / Shift+F12.
 */
#include <stdio.h>
#include "store.h"
#include "ops.h"

#define MAX_KEYS 128

static int verbose = 0;

/* Print a message when verbose output is on. */
static void log_msg(const char *fmt, int value)
{
\tif (verbose)
\t\tprintf(fmt, value);
}

int run(struct ops *o, int x)
{
\tif (x > 0)
\t\treturn o->read(x);
\treturn helper(x);
}

int main(int argc, char **argv)
{
\tstruct store *s = store_open("data.db");
\tint i;

\tverbose = argc > 1;
\tfor (i = 0; i < MAX_KEYS; i++) {
\t\tint v = store_get(s, i);
\t\tif (v < 0) {
\t\t\tlog_msg("missing %d\\n", i);
\t\t\tcontinue;
\t\t}
\t\tstore_put(s, i, run(pick_ops(i), v));
\t}
\tstore_commit(s);
\tstore_close(s);
\treturn 0;
}
`,
    'src/store.h': `#ifndef STORE_H
#define STORE_H

struct store;

/* Open a store file. Returns NULL when the file cannot be read. */
struct store *store_open(const char *path);
int store_get(struct store *s, int key);
void store_put(struct store *s, int key, int value);
int store_commit(struct store *s);
void store_close(struct store *s);

#endif
`,
    'src/store.c': `#include <stdlib.h>
#include "store.h"

struct store {
\tconst char *path;
\tint values[128];
\tint dirty;
};

/**
 * Open a store file.
 * @param path  the file to read
 * @return a new store, or NULL
 */
struct store *store_open(const char *path)
{
\tstruct store *s = calloc(1, sizeof(*s));
\tif (!s)
\t\treturn NULL;
\ts->path = path;
\treturn s;
}

int store_get(struct store *s, int key)
{
\treturn key >= 0 && key < 128 ? s->values[key] : -1;
}

void store_put(struct store *s, int key, int value)
{
\ts->values[key] = value;
\ts->dirty = 1;
}

/* Write the values back. The real thing would fsync here. */
int store_commit(struct store *s)
{
\tif (!s->dirty)
\t\treturn 0;
\ts->dirty = 0;
\treturn 1;
}

void store_close(struct store *s)
{
\tfree(s);
}
`,
    'src/ops.h': `#ifndef OPS_H
#define OPS_H

struct ops {
\tint (*read)(int x);
\tint (*write)(int x);
};

struct ops *pick_ops(int n);
int helper(int x);

#endif
`,
    'src/ops.c': `#include "ops.h"

static int file_read(int x) { return helper(x) + 1; }
static int file_write(int x) { return x; }
static int mem_read(int x) { return x * 2; }

static struct ops file_ops = { .read = file_read, .write = file_write };
static struct ops mem_ops = { mem_read, 0 };

struct ops *pick_ops(int n)
{
\treturn n ? &file_ops : &mem_ops;
}

/* Shared by every backend. */
int helper(int x)
{
\tif (x < 0) {
\t\treturn -x;
\t}
\treturn x;
}
`,
  };

  // A big generated file, to feel the speed
  const big = ['/* generated: 30000 lines */', '#include "ops.h"', ''];
  for (let i = 0; i < 3000; i++) {
    big.push(`/* step ${i} */`, `static int step_${i}(int x)`, '{', `\tif (x > ${i})`, `\t\treturn helper(x - ${i});`, `\treturn step_${i + 1 < 3000 ? i + 1 : 0}(x + 1);`, '}', '', '');
  }
  FILES['gen/steps.c'] = big.join('\n');

  // ---- a tiny "index": function definitions found by a regex, like a host might use ctags
  const defs = new Map();
  for (const [uri, text] of Object.entries(FILES)) {
    const lines = text.split('\n');
    lines.forEach((l, i) => {
      const m = /^(?:static\s+)?(?:const\s+)?(?:struct\s+)?[A-Za-z_][\w]*[\s*]+\**([A-Za-z_]\w*)\s*\(/.exec(l) || /^([A-Za-z_]\w*)\s*\(/.exec(l);
      const s = /^struct\s+([A-Za-z_]\w*)\s*\{/.exec(l);
      const d = /^#define\s+([A-Za-z_]\w*)/.exec(l);
      const v = /^static\s+(?:int|struct\s+\w+)\s+(\w+)\s*=/.exec(l);
      const name = (m && m[1]) || (s && s[1]) || (d && d[1]) || (v && v[1]);
      if (!name) return;
      const isProto = /;\s*$/.test(l) && !/\{/.test(l) && !v && !d;
      if (!defs.has(name)) defs.set(name, []);
      defs.get(name).push({ uri, line: i + 1, ch: Math.max(0, l.indexOf(name)), proto: isProto, text: l.trim(), kind: s ? 'struct' : d ? 'macro' : v ? 'variable' : 'function' });
    });
  }
  const definitionsOf = (name) => {
    const all = defs.get(name) || [];
    const real = all.filter((d) => !d.proto);
    return real.length ? real : all;
  };
  const commentAbove = (uri, line) => {
    const lines = FILES[uri].split('\n');
    const out = [];
    let i = line - 2;
    if (i >= 0 && /\*\/\s*$/.test(lines[i])) {
      while (i >= 0) {
        out.unshift(lines[i]);
        if (/^\s*\/\*/.test(lines[i])) break;
        i--;
      }
    }
    return out.map((l) => l.replace(/^\s*\/?\*+\/?\s?/, '').replace(/\s*\*\/\s*$/, '')).filter((l) => l.trim()).join('\n');
  };

  const host = document.getElementById('reader');
  const reader = new CodeReader(host, {
    theme: 'dark',
    messages: MESSAGES_EN,
    providers: {
      files: () => Object.keys(FILES),
      workspaceSymbols: ({ query }) => {
        const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
        const out = [];
        for (const [name, list] of defs) {
          const low = name.toLowerCase();
          let pos = 0;
          let ok = true;
          for (const t of terms) {
            const i = low.indexOf(t, pos);
            if (i < 0) {
              ok = false;
              break;
            }
            pos = i + t.length;
          }
          if (!ok && terms.length === 1) ok = !!CodeReaderLib.fuzzyMatch(terms[0], name);
          if (ok) for (const d of list) if (!d.proto) out.push({ name, kind: d.kind, uri: d.uri, line: d.line, detail: d.text });
        }
        return out.sort((a, b) => a.name.length - b.name.length).slice(0, 100);
      },
      document: ({ uri }) => (FILES[uri] != null ? { text: FILES[uri] } : null),
      definition: ({ word }) => definitionsOf(word).map((d) => ({ uri: d.uri, line: d.line, ch: d.ch })),
      references: ({ word }) => {
        const out = [];
        const re = new RegExp(`\\b${word.replace(/[^\w]/g, '')}\\b`);
        for (const [uri, text] of Object.entries(FILES)) {
          if (uri === 'gen/steps.c' && out.length > 50) continue;
          text.split('\n').forEach((l, i) => {
            const m = re.exec(l);
            if (m) out.push({ uri, line: i + 1, ch: m.index, preview: l });
          });
        }
        return out.slice(0, 500);
      },
      hover: ({ word, token }) => {
        if (token && /^(comment|string|number)/.test(token.type || '')) return null;
        const ds = definitionsOf(word);
        if (!ds.length) return null;
        const d = ds[0];
        const doc = commentAbove(d.uri, d.line);
        const contents = [{ code: d.text.replace(/\s*\{?\s*$/, ''), language: 'c' }];
        if (doc) contents.push({ markdown: doc });
        contents.push({ meta: `${d.kind} · ${d.uri}:${d.line}${ds.length > 1 ? ` · ${ds.length} definitions` : ''}` });
        return { contents };
      },
    },
  });

  // A decoration provider: notes on some lines, like a review tool would add
  reader.registerProvider('decorations', ({ uri }) => {
    if (uri !== 'src/main.c') return [];
    return [
      { line: 23, gutterClassName: 'demo-stripe-low', after: { text: 'low → o->read', className: 'demo-badge demo-low', hover: { markdown: 'Call through a **function pointer**: the target depends on `pick_ops()`.' } }, overview: { color: '#f2788a', lane: 'left' } },
      { line: 39, gutterClassName: 'demo-stripe-high', after: [{ text: 'high → store_put', className: 'demo-badge' }, { text: 'c1 checked', className: 'demo-badge demo-ok', hover: 'Claim c1: every key is written back.' }] },
      { line: 13, glyph: { text: '✎', title: 'note' }, hover: 'A note on this line.' },
    ];
  });

  reader.on('decorationClick', (ev) => {
    if (ev.item) document.getElementById('log').textContent = `decorationClick: ${ev.item.text}`;
  });
  reader.on('documentChange', (ev) => explorer.reveal(ev.uri));
  reader.on('*', (ev) => {
    if (['render', 'scroll', 'cursorChange', 'selectionChange'].includes(ev.type)) return;
    const log = document.getElementById('events');
    const li = document.createElement('li');
    li.textContent = ev.type + (ev.word ? ` (${ev.word})` : '');
    log.prepend(li);
    while (log.children.length > 12) log.lastChild.remove();
  });
  reader.on('contextMenu', (ev) => {
    ev.items.push({ separator: true }, { label: 'Log word to the page', run: (ctx) => {
      document.getElementById('log').textContent = `context menu on: ${ctx.word || '(nothing)'}`;
    } });
  });

  // The file tree: folders are listed from the in-memory files
  const explorer = new FileExplorer(document.getElementById('files'), {
    rootLabel: 'demo',
    list: (dir) => {
      const prefix = dir ? dir + '/' : '';
      const seen = new Map();
      for (const uri of Object.keys(FILES)) {
        if (!uri.startsWith(prefix)) continue;
        const rest = uri.slice(prefix.length);
        const name = rest.split('/')[0];
        const isDir = rest.includes('/');
        seen.set(name, { name, path: prefix + name, dir: isDir });
      }
      return [...seen.values()];
    },
  });
  // A group above the tree, the way a host shows the files that matter
  explorer.setGroup('notes', { title: 'Files with notes', items: [{ path: 'src/main.c', line: 23, badges: [{ text: 'low 1', className: 'demo-low' }, { text: 'c1', className: 'demo-ok' }] }] });
  explorer.on('open', (ev) => reader.open(ev.path, ev.line ? { line: ev.line } : {}));
  document.getElementById('theme').addEventListener('click', () => {
    const t = reader.options.theme === 'dark' ? 'light' : 'dark';
    reader.setTheme(t);
    explorer.setTheme(t);
    search.setTheme(t);
    calls.setTheme(t);
    document.body.className = t;
  });
  document.getElementById('lang').addEventListener('click', () => {
    reader.setOptions({ messages: reader.msg === MESSAGES_JA || reader.msg.loading === MESSAGES_JA.loading ? MESSAGES_EN : MESSAGES_JA });
  });
  reader.open('src/main.c', { line: 1, history: false });
  window.explorer = explorer;

  // Search in all files. Function ranges come from the reader's own structure analysis.
  const scopesOf = new Map();
  const functionsIn = (uri) => {
    if (!scopesOf.has(uri)) {
      const doc = new TextDocument(FILES[uri], { uri, language: 'c' });
      const st = analyzeStructure(doc, new LineTokenizer(getLanguage('c'), doc));
      scopesOf.set(uri, st.scopes.filter((s) => s.kind === 'function'));
    }
    return scopesOf.get(uri);
  };
  const allDirs = [...new Set(Object.keys(FILES).flatMap((u) => u.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))];
  const search = new SearchView(document.getElementById('search'), {
    dirs: () => allDirs,
    toggles: [{ id: 'calls', label: 'Calls only', title: 'Lines where the name is followed by (', test: (m) => m.ranges.some((r) => /^\s*\(/.test(m.text.slice(r.end))) }],
    marks: (f, m) => (f.path === 'src/main.c' && m.line === 23 ? [{ text: 'note', className: 'demo-low' }] : []),
    search: async ({ query, regex, caseSensitive, wholeWord, signal, onFile, paths }) => {
      let re;
      try {
        const src = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        re = new RegExp(wholeWord ? `\\b(?:${src})\\b` : src, caseSensitive ? 'g' : 'gi');
      } catch (e) {
        return { error: String(e.message) };
      }
      for (const [uri, text] of Object.entries(FILES)) {
        if (signal.aborted) return {};
        if (paths && paths.length && !paths.some((p) => uri.startsWith(p + '/'))) continue;
        const matches = [];
        text.split('\n').forEach((line, i) => {
          re.lastIndex = 0;
          const ranges = [];
          let m;
          while ((m = re.exec(line))) {
            if (!m[0]) {
              re.lastIndex++;
              continue;
            }
            ranges.push({ start: m.index, end: m.index + m[0].length });
          }
          if (ranges.length) {
            const sc = functionsIn(uri).find((s) => s.start <= i + 1 && s.end >= i + 1);
            matches.push({ line: i + 1, text: line, ranges, scope: sc ? { name: sc.name, line: sc.start } : undefined });
          }
        });
        onFile({ path: uri, matches: matches.slice(0, 300) });
        await new Promise((r) => setTimeout(r, 0));
      }
      return {};
    },
  });
  search.on('open', (ev) => reader.open(ev.path, { line: ev.line, ch: ev.ch, endCh: ev.endCh, select: ev.endCh != null }));
  // Call hierarchy from the same in-memory files: callers are functions whose body has "name(",
  // callees are the "name(" in the function's body
  const fnAt = (uri, line) => functionsIn(uri).find((s) => s.start <= line && s.end >= line);
  const defOf = (name) => (defs.get(name) || []).find((d) => !d.proto && d.kind === 'function');
  const calls = new CallTree(document.getElementById('calls'), {
    marks: (item) => (item.name === 'helper' ? [{ text: 'note', className: 'demo-low' }] : []),
    provider: ({ item, direction }) => {
      const out = new Map();
      if (direction === 'incoming') {
        const re = new RegExp(`\\b${item.name}\\s*\\(`);
        for (const [uri, text] of Object.entries(FILES)) {
          text.split('\n').forEach((l, i) => {
            if (!re.test(l)) return;
            const sc = fnAt(uri, i + 1);
            if (!sc || (sc.name === item.name && sc.start === i + 1)) return;
            const key = `${uri}:${sc.start}`;
            if (!out.has(key)) out.set(key, { name: sc.name, uri, line: sc.start, calls: [] });
            out.get(key).calls.push({ line: i + 1, ch: l.search(re), endCh: l.search(re) + item.name.length, text: l.trim() });
          });
        }
      } else {
        const sc = fnAt(item.uri, item.line);
        if (!sc) return { items: [] };
        const lines = FILES[item.uri].split('\n');
        for (let l = sc.start + 1; l <= sc.end; l++) {
          const re = /([A-Za-z_]\w*)\s*\(/g;
          let m;
          while ((m = re.exec(lines[l - 1]))) {
            const name = m[1];
            if (['if', 'for', 'while', 'return', 'sizeof', 'switch'].includes(name)) continue;
            const pointer = /(->|\.)\s*$/.test(lines[l - 1].slice(0, m.index));
            const d = pointer ? null : defOf(name);
            const key = pointer ? `p:${name}:${l}` : name;
            if (!out.has(key)) out.set(key, { name: pointer ? `->${name}` : name, uri: d ? d.uri : '', line: d ? d.line : 0, kind: pointer ? 'pointer' : d ? 'call' : 'external', calls: [] });
            out.get(key).calls.push({ line: l, ch: m.index, endCh: m.index + name.length, text: lines[l - 1].trim() });
          }
        }
      }
      return { items: [...out.values()], notes: ['Found from the text of the in-memory files'] };
    },
  });
  calls.on('open', (ev) => reader.open(ev.uri, { line: ev.line, ch: ev.ch, endCh: ev.endCh, name: ev.definition ? ev.name : undefined, select: ev.endCh != null, history: !ev.preview }));
  reader.on('callHierarchy', (ev) => {
    const d = defOf(ev.word) || (fnAt(ev.uri, ev.pos.line) && { uri: ev.uri, line: fnAt(ev.uri, ev.pos.line).start, name: fnAt(ev.uri, ev.pos.line).name });
    if (!d) return reader.showMessage(`No function named ${ev.word}`, ev.pos);
    show('calls');
    calls.show({ name: d.name || ev.word, uri: d.uri, line: d.line });
    return undefined;
  });
  const show = (which) => {
    for (const id of ['files', 'search', 'calls']) {
      document.getElementById(id).hidden = which !== id;
      document.getElementById(`show-${id}`).className = which === id ? 'on' : '';
    }
    if (which === 'search') search.focus();
  };
  document.getElementById('show-calls').addEventListener('click', () => show('calls'));
  window.calls = calls;
  document.getElementById('show-files').addEventListener('click', () => show('files'));
  document.getElementById('show-search').addEventListener('click', () => show('search'));
  reader.keymap.add('Mod+Shift+F', 'showSearch');
  reader.commands.register('showSearch', () => {
    show('search');
    const w = reader.wordAt(reader.getCursor());
    search.focus(reader.getSelectedText() || (w ? w.text : ''));
  });
  window.search = search;
  window.showPane = show;
  window.reader = reader;
})();
