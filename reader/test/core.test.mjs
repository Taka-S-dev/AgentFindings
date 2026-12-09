import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Emitter, Disposable } from '../src/events.js';
import { TextDocument, useKind, nearestLocation } from '../src/text.js';
import { compileLanguage, LineTokenizer, tokenizeLine } from '../src/monarch.js';
import { C_LANGUAGE, PYTHON_LANGUAGE, JS_LANGUAGE, languageForPath } from '../src/languages.js';
import { analyzeStructure, scopesAt } from '../src/structure.js';
import { Layout } from '../src/layout.js';
import { parseStroke, parseBinding, eventStroke, Keymap, Commands } from '../src/keymap.js';
import { fuzzyMatch, fuzzyFilter } from '../src/fuzzy.js';
import { parseMarkdown, parseInline } from '../src/markdown.js';
import { format, MESSAGES_EN, MESSAGES_JA } from '../src/i18n.js';
import { colOf, chAtCol } from '../src/commands.js';
import { bundleReader, PUBLIC } from '../build.mjs';

const C = compileLanguage(C_LANGUAGE);
const types = (line, state) => {
  const r = C.tokenize(line, state);
  return { toks: r.tokens.map((t) => [line.slice(t.start, t.end), t.type]), state: r.state };
};
const typeOf = (line, word, state) => {
  const { toks } = types(line, state);
  const hit = toks.find(([t]) => t === word);
  return hit ? hit[1] : undefined;
};

test('events: priority, once, stopPropagation, preventDefault, dispose, wildcard', () => {
  const e = new Emitter();
  const seen = [];
  e.on('x', () => seen.push('low'));
  e.on('x', () => seen.push('high'), { priority: 10 });
  const once = e.once('x', () => seen.push('once'));
  e.on('*', (ev) => seen.push(`*${ev.type}`));
  const ev = e.emit('x', { a: 1 });
  assert.deepEqual(seen, ['high', 'low', 'once', '*x']);
  assert.equal(ev.a, 1);
  seen.length = 0;
  e.emit('x');
  assert.deepEqual(seen, ['high', 'low', '*x']);
  once.dispose();
  seen.length = 0;
  const d = e.on('y', (ev2) => {
    ev2.preventDefault();
    ev2.stopPropagation();
  }, { priority: 5 });
  e.on('y', () => seen.push('later'));
  const r = e.emit('y');
  assert.equal(r.defaultPrevented, true);
  assert.deepEqual(seen, []);
  d.dispose();
  e.emit('y');
  assert.deepEqual(seen, ['later', '*y']);
  let n = 0;
  const all = Disposable.from(e.on('z', () => n++), e.on('z', () => n++));
  all.dispose();
  e.emit('z');
  assert.equal(n, 0);
});

test('a handler that throws does not stop the others', () => {
  const errors = [];
  const e = new Emitter((err) => errors.push(err.message));
  let ran = false;
  e.on('x', () => {
    throw new Error('boom');
  });
  e.on('x', () => {
    ran = true;
  });
  e.emit('x');
  assert.equal(ran, true);
  assert.deepEqual(errors, ['boom']);
});

test('document: lines, words, boundaries, search', () => {
  const d = new TextDocument('int foo_bar(void) {\r\n\treturn foo_bar2 + 1;\n}\n');
  assert.equal(d.lineCount, 3);
  assert.equal(d.getLine(2), '\treturn foo_bar2 + 1;');
  assert.deepEqual(d.wordAt({ line: 1, ch: 6 }), { text: 'foo_bar', line: 1, start: 4, end: 11 });
  assert.deepEqual(d.wordAt({ line: 1, ch: 11 }), { text: 'foo_bar', line: 1, start: 4, end: 11 }, 'just after a word');
  assert.equal(d.wordAt({ line: 1, ch: 3 }).text, 'int');
  assert.equal(d.wordAt({ line: 3, ch: 0 }), null);
  assert.deepEqual(d.wordBoundary({ line: 1, ch: 0 }, 1), { line: 1, ch: 3 });
  assert.deepEqual(d.wordBoundary({ line: 1, ch: 3 }, 1), { line: 1, ch: 11 });
  assert.deepEqual(d.wordBoundary({ line: 2, ch: 0 }, -1), { line: 1, ch: 19 });
  assert.equal(d.search('foo_bar').matches.length, 2);
  assert.equal(d.search('foo_bar', { wholeWord: true }).matches.length, 1);
  assert.equal(d.search('FOO', { caseSensitive: true }).matches.length, 0);
  assert.equal(d.search('FOO').matches.length, 2);
  assert.deepEqual(d.search('fo+_\\w+', { regex: true }).matches.map((m) => m.end - m.start), [7, 8]);
  assert.ok(d.search('(', { regex: true }).error);
  assert.equal(d.search('z*', { regex: true }).matches.length, 0, 'empty matches are skipped');
  assert.equal(d.getText({ line: 1, ch: 4 }, { line: 2, ch: 7 }), 'foo_bar(void) {\n\treturn');
  assert.equal(d.indentOf(2, 4), 4);
  assert.equal(d.indentOf(3, 4), 0);
  assert.equal(new TextDocument('a\n\nb').indentOf(2, 4), -1);
});

test('C tokens: calls, members, macros, types, keywords', () => {
  assert.equal(typeOf('  heap_insert(rel, tup);', 'heap_insert'), 'function');
  assert.equal(typeOf('  x = rel->rd_tableam->tuple_insert(a);', 'tuple_insert'), 'function.member');
  assert.equal(typeOf('  x = rel->rd_tableam;', 'rd_tableam'), 'variable.member');
  assert.equal(typeOf('  if (x) return;', 'if'), 'keyword.control');
  assert.equal(typeOf('  if (x) return;', 'return'), 'keyword.control');
  assert.equal(typeOf('static int x;', 'static'), 'keyword');
  assert.equal(typeOf('static int x;', 'int'), 'type.keyword');
  assert.equal(typeOf('  List *l = NIL;', 'List'), 'type');
  assert.equal(typeOf('  List *l = NIL;', 'NIL'), 'macro');
  assert.equal(typeOf('  Assert(x);', 'Assert'), 'function');
  assert.equal(typeOf('  elog(ERROR, "bad %d", x);', 'ERROR'), 'macro');
  assert.equal(typeOf('  size_t n = sizeof(x);', 'size_t'), 'type.keyword');
  assert.equal(typeOf('  uint32_t n;', 'uint32_t'), 'type.keyword');
  assert.equal(typeOf('  my_t n;', 'my_t'), 'type');
  assert.equal(typeOf('  x = NULL;', 'NULL'), 'constant');
  assert.equal(typeOf('  x = 0x1F;', '0x1F'), 'number');
  assert.equal(typeOf('  x = 1.5e3f;', '1.5e3f'), 'number');
  assert.equal(typeOf('  s = "a\\nb";', '\\n'), 'string.escape');
  assert.equal(typeOf("  c = 'x';", "'x'"), 'string');
});

test('C tokens: preprocessor, include paths, defines', () => {
  assert.equal(typeOf('#include <stdio.h>', '#include'), 'preprocessor');
  assert.equal(typeOf('#include <stdio.h>', '<stdio.h>'), 'string.include');
  assert.equal(typeOf('#include "postgres.h"', '"postgres.h"'), 'string.include');
  assert.equal(typeOf('#define MAX(a, b) ((a) > (b))', 'MAX'), 'macro.definition');
  assert.equal(typeOf('  #ifdef USE_SSL', '#ifdef'), 'preprocessor');
});

test('C tokens: comments across lines keep their state', () => {
  const a = types('int x; /* start');
  assert.equal(a.toks[a.toks.length - 1][1], 'comment');
  assert.match(a.state, /comment/);
  const b = types('still comment', a.state);
  assert.deepEqual(b.toks, [['still comment', 'comment']]);
  const c = types('end */ int y;', b.state);
  assert.equal(c.toks[0][1], 'comment');
  assert.equal(typeOf('end */ int y;', 'int', b.state), 'type.keyword');
  assert.doesNotMatch(c.state, /comment/);
  const d = types('/** doc @param x */');
  assert.ok(d.toks.some(([t, k]) => t === '@param' && k === 'comment.doc.tag'));
  assert.equal(types('// line').toks[0][1], 'comment');
  const e = types('x = "a // not a comment";');
  assert.ok(!e.toks.some(([, k]) => k === 'comment'));
});

test('tokens cover the whole line and an empty line keeps the state', () => {
  const lines = ['static void', 'foo(int a, char *b) /* x', '', ' y */ { return; }'];
  let st;
  for (const l of lines) {
    const r = C.tokenize(l, st);
    let p = 0;
    for (const t of r.tokens) {
      assert.equal(t.start, p, `gap in "${l}"`);
      p = t.end;
    }
    assert.equal(p, l.length);
    st = r.state;
  }
});

test('end-of-line rules run on a non-empty line', () => {
  const py = compileLanguage(PYTHON_LANGUAGE);
  const a = tokenizeLine(py, "x = 'abc", undefined);
  assert.equal(a.state, 'root', 'an unterminated string ends at the line end');
  assert.doesNotMatch(C.tokenize('#define', undefined).state, /define/);
  assert.doesNotMatch(C.tokenize('#include', undefined).state, /include/);
  // zero-width push/pop pairs do not swallow the line
  const L = compileLanguage({ tokenizer: { root: [[/(?=x)/, { token: '', next: '@a' }], [/\w/, 'w']], a: [[/(?=x)/, { token: '', next: '@pop' }]] } });
  const r = tokenizeLine(L, 'xyz', undefined);
  let p = 0;
  for (const t of r.tokens) {
    assert.equal(t.start, p);
    p = t.end;
  }
  assert.equal(p, 3);
});

test('other languages tokenize', () => {
  const py = compileLanguage(PYTHON_LANGUAGE);
  const r = tokenizeLine(py, 'def foo(self, x):  # c', undefined);
  assert.ok(r.tokens.some((t) => t.type === 'function'));
  assert.ok(r.tokens.some((t) => t.type === 'comment'));
  const js = compileLanguage(JS_LANGUAGE);
  const s = tokenizeLine(js, 'const a = `x ${b + 1} y`;', undefined);
  assert.ok(s.tokens.some((t) => t.type === 'string'));
  assert.doesNotMatch(s.state, /tpl/);
  assert.equal(languageForPath('src/a.h'), 'c');
  assert.equal(languageForPath('x.HPP'), 'cpp');
  assert.equal(languageForPath('Makefile'), 'plaintext');
});

test('monarch: cases, groups, @rematch, include and bad definitions', () => {
  const def = {
    name: 't',
    kw: ['a'],
    tokenizer: {
      root: [
        { include: '@ws' },
        [/(x)(y)/, ['one', 'two']],
        [/\w+/, { cases: { '@kw': 'keyword', '~z.*': 'zed', '@default': 'id' } }],
        [/\[/, { token: 'open', next: '@inner' }],
      ],
      ws: [[/\s+/, '']],
      inner: [[/\]/, { token: 'close', next: '@pop' }], [/./, { token: '@rematch', next: '@pop' }]],
    },
  };
  const L = compileLanguage(def);
  const r = tokenizeLine(L, 'a xy zz b [] [q', undefined);
  const got = r.tokens.filter((t) => t.type).map((t) => t.type);
  assert.deepEqual(got, ['keyword', 'one', 'two', 'zed', 'id', 'open', 'close', 'open', 'id']);
  assert.throws(() => compileLanguage({ tokenizer: { root: [{ include: '@missing' }] } }), /unknown state/);
  assert.throws(() => compileLanguage({ tokenizer: { root: [['(', 'x']] } }), /bad regex/);
});

test('line tokenizer caches state and tokenizes on demand', () => {
  const doc = new TextDocument('a /* 1\n2\n3 */ b\nc');
  const t = new LineTokenizer(C, doc);
  assert.equal(t.tokens(4).find((x) => doc.getLine(4).slice(x.start, x.end) === 'c').type, 'variable');
  assert.equal(t.tokens(2)[0].type, 'comment');
  assert.equal(t.tokenAt(3, 0).type, 'comment');
  assert.equal(t.tokenAt(3, 5).type, 'variable');
});

test('structure: bracket pairs, folds, scopes and their headers', () => {
  const src = [
    '/* a block',
    '   comment */',
    'static int',
    'foo(int a,',
    '    char *b)',
    '{',
    '    if (a) {',
    '        call("}");',
    '    }',
    '    return 0;',
    '}',
    'struct point {',
    '  int x;',
    '};',
    '#ifdef X',
    'int y;',
    '#endif',
  ].join('\n');
  const doc = new TextDocument(src);
  const tok = new LineTokenizer(C, doc);
  const s = analyzeStructure(doc, tok);
  assert.ok(s.done);
  assert.deepEqual(s.pairs.get('6:0'), { line: 11, ch: 0 }, 'brace in a string is ignored');
  assert.deepEqual(s.pairs.get('11:0'), { line: 6, ch: 0 });
  const folds = s.folds.map((f) => `${f.start}-${f.end}:${f.kind}`);
  assert.ok(folds.includes('1-2:comment'), folds.join(' '));
  assert.ok(folds.includes('6-11:brace'));
  assert.ok(folds.includes('7-9:brace'));
  assert.ok(folds.includes('15-17:region'));
  const fn = s.scopes.find((x) => x.open === 6);
  assert.equal(fn.start, 4, 'header is the line with the name');
  assert.equal(fn.kind, 'function');
  assert.equal(fn.name, 'foo');
  const st = s.scopes.find((x) => x.kind === 'type');
  assert.equal(st.name, 'point');
  assert.equal(s.scopes.find((x) => x.open === 7).kind, 'control');
  assert.deepEqual(scopesAt(s, 8).map((x) => x.name), ['foo', 'if']);
  const depth = s.brackets.get(7).map((b) => `${b.char}${b.depth}`);
  assert.deepEqual(depth, ['(1', ')1', '{1']);
});

test('layout: folds hide lines, zones add height, hit testing', () => {
  const L = new Layout();
  L.update({ lineCount: 10, lineHeight: 10, collapsed: [{ start: 2, end: 6 }], zones: [{ id: 'z', afterLine: 7, height: 35 }] });
  assert.deepEqual([...L.visible], [1, 2, 6, 7, 8, 9, 10]);
  assert.equal(L.isHidden(3), true);
  assert.equal(L.shownLine(4), 2);
  assert.equal(L.lineTop(6), 20);
  assert.equal(L.zoneTops.get('z'), 40);
  assert.equal(L.lineTop(8), 75);
  assert.equal(L.height, 105);
  assert.equal(L.lineAtY(45), 7, 'inside the zone: the line above');
  assert.equal(L.hitAtY(45).inLine, false);
  assert.equal(L.hitAtY(78).line, 8);
  assert.equal(L.nextVisible(2, 1), 6);
  assert.equal(L.nextVisible(6, -1), 2);
  L.update({ zones: [{ id: 'h', afterLine: 4, height: 5 }] });
  assert.equal(L.zoneTops.get('h'), 20, 'a zone after a hidden line follows the fold line');
});

test('keymap: parsing, event strokes, chords, conditions, priority', () => {
  assert.equal(parseStroke('Mod+F', false), 'Ctrl+F');
  assert.equal(parseStroke('Mod+F', true), 'Meta+F');
  assert.equal(parseStroke('shift+alt+f12', false), 'Alt+Shift+F12');
  assert.equal(parseStroke('G'), 'Shift+G');
  assert.equal(parseStroke('g'), 'G');
  assert.equal(parseStroke('Ctrl++'), 'Ctrl++');
  assert.deepEqual(parseBinding('Ctrl+K Ctrl+I', false), ['Ctrl+K', 'Ctrl+I']);
  assert.throws(() => parseStroke('Hyper+K'));
  assert.equal(eventStroke({ key: 'k', ctrlKey: true }), 'Ctrl+K');
  assert.equal(eventStroke({ key: 'G', shiftKey: true }), 'Shift+G');
  assert.equal(eventStroke({ key: '?', shiftKey: true }), '?');
  assert.equal(eventStroke({ key: 'ArrowLeft', altKey: true }), 'Alt+ArrowLeft');
  assert.equal(eventStroke({ key: 'Shift', shiftKey: true }), '');
  const km = new Keymap({ isMac: false });
  km.add('Ctrl+K Ctrl+I', 'hover');
  km.add('F12', 'def');
  km.add('g g', 'top');
  km.add('F12', 'def2', { when: (c) => c.inPeek, priority: 5 });
  assert.equal(km.resolve('F12', {}).binding.command, 'def');
  assert.equal(km.resolve('F12', { inPeek: true }).binding.command, 'def2');
  assert.deepEqual(km.resolve('Ctrl+K', {}), { pending: true });
  assert.equal(km.resolve('Ctrl+I', {}).binding.command, 'hover');
  assert.deepEqual(km.resolve('G', {}), { pending: true });
  assert.equal(km.resolve('F12', {}).binding.command, 'def', 'a broken chord falls back to the stroke alone');
  km.add('Ctrl+K', 'single');
  assert.deepEqual(km.resolve('Ctrl+K', {}), { pending: true }, 'a chord wins over a single key with the same start');
  km.reset();
  assert.equal(eventStroke({ key: 'а', code: 'KeyF', ctrlKey: true }), 'Ctrl+F', 'a non-Latin layout uses the physical key');
  assert.equal(km.resolve('X', {}), null);
  assert.deepEqual(km.keysFor('hover'), ['Ctrl+K Ctrl+I']);
  km.add('Space f f', 'files');
  km.add('Space s S', 'allSymbols');
  km.add('Space /', 'grep');
  assert.deepEqual(km.keysFor('allSymbols'), ['Space s S'], 'letters are written as typed, Space by name');
  const next = km.continuations([' '], {}).map((c) => [c.label, c.binding ? c.binding.command : null]);
  assert.deepEqual(next.sort(), [['/', 'grep'], ['f', null], ['s', null]].sort(), 'after Space: one key runs, the others lead on');
  let resets = 0;
  km.onReset = () => resets++;
  assert.deepEqual(km.resolve(' ', {}), { pending: true });
  km.hold(10000);
  assert.equal(km.resolve('F', {}).pending, true);
  assert.equal(km.resolve('F', {}).binding.command, 'files');
  assert.ok(resets >= 1, 'leaving a chord tells the hint to close');
  const cmds = new Commands();
  let got = null;
  const d = cmds.register('a', (args) => (got = args));
  cmds.run('a', 7);
  assert.equal(got, 7);
  d.dispose();
  assert.throws(() => cmds.run('a'));
});

test('fuzzy: substring first, word starts and camelCase rank higher', () => {
  assert.ok(fuzzyMatch('hi', 'heap_insert'));
  assert.deepEqual(fuzzyMatch('hi', 'heap_insert').positions, [0, 5]);
  assert.equal(fuzzyMatch('xz', 'heap_insert'), null);
  const r = fuzzyFilter('ins', ['ExecInsert', 'heap_insert', 'winsock', 'insert'], (x) => x).map((x) => x.item);
  assert.equal(r[0], 'insert');
  assert.ok(r.indexOf('heap_insert') < r.indexOf('winsock'));
  assert.ok(fuzzyMatch('eI', 'ExecInsert').score > fuzzyMatch('eI', 'executeit').score);
});

test('markdown: blocks and inline, never HTML', () => {
  const b = parseMarkdown('# Title\n\nSome **bold** and `code` <b>x</b>.\n\n```c\nint x;\n```\n- a\n- b\n\n---');
  assert.deepEqual(b.map((x) => x.type), ['h', 'p', 'code', 'list', 'hr']);
  assert.equal(b[2].language, 'c');
  assert.equal(b[2].text, 'int x;');
  assert.ok(b[1].inline.some((i) => i.type === 'text' && i.text.includes('<b>x</b>')), 'HTML stays text');
  assert.deepEqual(parseInline('[docs](https://x.y)')[0], { type: 'link', text: 'docs', href: 'https://x.y' });
});

test('messages: same keys in every language, placeholders', () => {
  assert.deepEqual(Object.keys(MESSAGES_JA).sort(), Object.keys(MESSAGES_EN).sort());
  assert.equal(format(MESSAGES_EN.matchOf, 2, 9), '2 of 9');
  assert.equal(format('{0} {1} {2}', 'a'), 'a {1} {2}');
});

test('columns with tabs', () => {
  assert.equal(colOf('\tab', 1, 4), 4);
  assert.equal(colOf('a\tb', 2, 4), 4);
  assert.equal(chAtCol('\tab', 4, 4), 1);
  assert.equal(chAtCol('\tab', 1, 4), 0);
  assert.equal(chAtCol('ab', 9, 4), 2);
});

test('bundle: one file, every public name defined, no name clash', () => {
  const js = bundleReader();
  assert.match(js, /^const CodeReaderLib = /);
  // eslint-disable-next-line no-new-func
  new Function(js);
  for (const n of PUBLIC) assert.ok(js.includes(n));
});

test('pasted file:line forms', async () => {
  const { parseFileLine } = await import('../src/quick.js');
  assert.deepEqual(parseFileLine('ssl/ssl_lib.c:1034'), { path: 'ssl/ssl_lib.c', line: 1034, ch: 0 });
  assert.deepEqual(parseFileLine('ssl_lib.c:1034:5'), { path: 'ssl_lib.c', line: 1034, ch: 4 });
  assert.deepEqual(parseFileLine('ddd.c(76)'), { path: 'ddd.c', line: 76, ch: 0 });
  assert.deepEqual(parseFileLine('ddd.c#L76'), { path: 'ddd.c', line: 76, ch: 0 });
  assert.deepEqual(parseFileLine('ddd.c l76'), { path: 'ddd.c', line: 76, ch: 0 });
  assert.deepEqual(parseFileLine('ddd.c の 76 行目'), { path: 'ddd.c', line: 76, ch: 0 });
  assert.deepEqual(parseFileLine('heapam'), { path: 'heapam' });
});

test('result filter: and, or, not, file:, path:', async () => {
  const { parseResultFilter, matchesFilter } = await import('../src/searchview.js');
  const f = (q, path, text) => matchesFilter(parseResultFilter(q), path, text);
  assert.equal(f('foo bar', 'a.c', 'x foo y bar'), true);
  assert.equal(f('foo bar', 'a.c', 'x foo y'), false);
  assert.equal(f('foo|baz', 'a.c', 'only baz'), true);
  assert.equal(f('-test', 'a.c', 'a test line'), false);
  assert.equal(f('file:bio', 'src/ssl/bio_lib.c', 'x'), true);
  assert.equal(f('file:ssl', 'src/ssl/bio_lib.c', 'x'), false, 'file: looks at the name only');
  assert.equal(f('path:ssl', 'src/ssl/bio_lib.c', 'x'), true);
  assert.equal(f('-file:test', 'src/test_a.c', 'x'), false);
  assert.equal(f('FOO', 'a.c', 'foo'), true, 'case-insensitive');
});

test('WordHighlights: colors in order, reuse a freed color, toggle, replace, and tell listeners', async () => {
  const { WordHighlights, HIGHLIGHT_COLORS } = await import('../src/highlights.js');
  const w = new WordHighlights([{ text: 'buf', color: 3 }, { text: '' }, null]);
  assert.deepEqual(w.items, [{ text: 'buf', color: 3, whole: true }], 'empty and broken items are dropped');
  let changes = 0;
  w.on('change', () => changes++);
  assert.equal(w.add('len').color, 0, 'the first free color');
  assert.equal(w.add('s->rbio').whole, false, 'text with other characters matches as written');
  assert.equal(w.toggle('len'), false, 'toggle removes a pinned word');
  assert.equal(w.add('n').color, 0, 'a freed color is used again');
  assert.equal(w.toggle('n'), false);
  w.set([{ text: 'a' }, { text: 'a' }, { text: 'b', color: 99 }]);
  assert.deepEqual(w.items.map((x) => [x.text, x.color]), [['a', 0], ['b', 1]], 'set drops duplicates and bad colors');
  const before = changes;
  w.set([{ text: 'a', color: 0 }, { text: 'b', color: 1 }]);
  assert.equal(changes, before, 'setting the same list tells nobody');
  w.clear();
  assert.equal(w.size, 0);
  assert.ok(changes > before);
  const many = new WordHighlights(Array.from({ length: HIGHLIGHT_COLORS + 2 }, (_, i) => ({ text: 'w' + i })));
  assert.ok(many.items.every((x) => x.color >= 0 && x.color < HIGHLIGHT_COLORS), 'colors repeat after the last one');
});

test('ColumnRulers: toggle a level with the next free color, keep them sorted, replace and clear', async () => {
  const { ColumnRulers } = await import('../src/highlights.js');
  const r = new ColumnRulers([{ level: 3, color: 2 }, { level: -1 }, { level: 3 }, { level: 1.5 }]);
  assert.deepEqual(r.items, [{ level: 3, color: 2 }], 'bad and repeated levels are dropped');
  let n = 0;
  r.on('change', () => n++);
  assert.equal(r.toggle(1), true);
  assert.deepEqual(r.items.map((x) => [x.level, x.color]), [[1, 0], [3, 2]], 'sorted by level, the first free color');
  assert.equal(r.toggle(3), false, 'toggling a level that has a line removes it');
  assert.equal(r.toggle(99), false, 'out of range');
  r.set([{ level: 2 }]);
  assert.deepEqual(r.items, [{ level: 2, color: 0 }]);
  r.clear();
  assert.equal(r.size, 0);
  assert.equal(n, 4);
});

test('LineMarks: toggle a line with its text, list by file, move a mark, clear one file or all', async () => {
  const { LineMarks } = await import('../src/highlights.js');
  const m = new LineMarks([{ uri: 'b.c', line: 3, text: 'x' }, { uri: 'a.c', line: 0 }, { uri: 'b.c', line: 3 }]);
  assert.deepEqual(m.items, [{ uri: 'b.c', line: 3, text: 'x' }], 'bad and repeated marks are dropped');
  let changes = 0;
  let moves = 0;
  m.on('change', () => changes++);
  m.on('moved', () => moves++);
  assert.equal(m.toggle('a.c', 10, 'if (n == 0)'), true);
  assert.equal(m.toggle('a.c', 2, 'int x;'), true);
  assert.deepEqual(m.inFile('a.c').map((x) => x.line), [2, 10]);
  assert.deepEqual(m.items.map((x) => x.uri), ['a.c', 'a.c', 'b.c'], 'sorted by file, then line');
  m.move(m.find('a.c', 10), 12);
  assert.ok(m.find('a.c', 12) && !m.find('a.c', 10));
  assert.equal(moves, 1);
  assert.equal(m.toggle('a.c', 2), false, 'toggling a marked line removes it');
  m.clear('a.c');
  assert.deepEqual(m.items.map((x) => x.uri), ['b.c']);
  m.clear();
  assert.equal(m.size, 0);
  assert.equal(changes, 5);
});

test('useKind: how a line uses a name, from its text', () => {
  const cases = [
    ['  state = 3;', 'state', 'write'],
    ['  s->state = ERR;', 'state', 'write'],
    ['  len += n;', 'len', 'write'],
    ['  count++;', 'count', 'write'],
    ['  ++count;', 'count', 'write'],
    ['  buf[i] = 0;', 'buf', 'write'],
    ['  if (state == 3) return;', 'state', 'read'],
    ['  x = a + count;', 'count', 'read'],
    ['  init(&cfg);', 'cfg', 'addr'],
    ['  p = &cfg;', 'cfg', 'addr'],
    ['  if (a && cfg) {', 'cfg', 'read'],
    ['  y = mask & flags;', 'flags', 'read'],
    ['  return helper(x);', 'helper', 'call'],
    ['  x = i++ + count;', 'count', 'read'],
    ['  int len, left;', 'left', 'decl'],
    ['  static struct ops *o = pick(n);', 'o', 'decl'],
    ['int foo(int left)', 'left', 'decl'],
    ['  else left = 3;', 'left', 'write'],
    ['  return left;', 'left', 'read'],
    ['  f(x, left);', 'left', 'read'],
  ];
  for (const [line, name, want] of cases) assert.equal(useKind(line, name), want, line);
  // the column picks which occurrence counts
  assert.equal(useKind('  a = a + 1;', 'a', 2), 'write');
  assert.equal(useKind('  a = a + 1;', 'a', 6), 'read');
});

test('nearestLocation prefers the same file, then the closest folder', () => {
  const locs = [{ uri: 'a/x/f.c', line: 1 }, { uri: 'b/y/g.c', line: 2 }, { uri: 'b/y/h.c', line: 3 }];
  assert.equal(nearestLocation('b/y/h.c', locs), 2);
  assert.equal(nearestLocation('b/y/z.c', locs), 1);
  assert.equal(nearestLocation('c/q.c', locs), 0);
  assert.equal(nearestLocation('c/q.c', []), -1);
});
