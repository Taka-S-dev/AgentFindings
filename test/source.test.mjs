// コードの欄のための、木のファイルを読む部分と定義を引く部分。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { SourceRoot, decodeSource, parseCtags } from '../src/source.mjs';
import { startServer } from '../src/serve.mjs';
import { driftOf } from '../viewer/code.js';

function tree() {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-src-'));
  mkdirSync(join(dir, 'root', 'lib'), { recursive: true });
  writeFileSync(join(dir, 'secret.txt'), 'outside');
  writeFileSync(join(dir, 'root', 'lib', 'a.c'), 'int foo(int x) { return bar(x); }\nstatic int bar(int x) { return x; }\n');
  writeFileSync(join(dir, 'root', 'lib', 'b.c'), 'static int bar(int x) { return -x; }\n');
  writeFileSync(join(dir, 'root', 'bin.dat'), Buffer.from([1, 0, 2, 3]));
  writeFileSync(join(dir, 'root', 'tags'), [
    '!_TAG_FILE_FORMAT\t2\t/extended format/',
    'bar\tlib/a.c\t/^static int bar(int x) { return x; }$/;"\tf\tline:2\tfile:',
    'bar\tlib/b.c\t/^static int bar(int x) { return -x; }$/;"\tf\tfile:',
    'foo\tlib/a.c\t/^int foo(int x) { return bar(x); }$/;"\tf\tline:1',
  ].join('\n') + '\n');
  return dir;
}

test('ルートの外・テキストでないファイルは読まない', () => {
  const dir = tree();
  try {
    const s = new SourceRoot(join(dir, 'root'));
    assert.equal(s.read('lib/a.c').path, 'lib/a.c');
    assert.equal(s.read(join(dir, 'root', 'lib', 'a.c')).path, 'lib/a.c', 'ルートの中の絶対パスは読む');
    assert.throws(() => s.read('../secret.txt'), (e) => e.status === 403);
    assert.throws(() => s.read(join(dir, 'secret.txt')), (e) => e.status === 403);
    assert.throws(() => s.read('bin.dat'), (e) => e.status === 415);
    assert.throws(() => s.read('lib'), (e) => e.status === 400);
    assert.throws(() => new SourceRoot(join(dir, 'nope')).read('a.c'), (e) => e.status === 404);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tags から定義を引き、同じファイルのものを先に並べる。行の無いものは文から探す', () => {
  const dir = tree();
  try {
    const s = new SourceRoot(join(dir, 'root'));
    assert.equal(s.indexInfo().kind, 'ctags');
    const d = s.defs('bar', 'lib/b.c');
    assert.deepEqual(d.map((x) => `${x.file}:${x.line}`), ['lib/b.c:1', 'lib/a.c:2']);
    assert.ok(d.every((x) => x.static));
    assert.deepEqual(s.defs('../x', ''), [], '名前でないものは引かない');
    assert.deepEqual(s.read('lib/a.c').defs.map((x) => x.name), ['foo', 'bar']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('文字コード: UTF-8 で読めなければ Shift_JIS', () => {
  assert.equal(decodeSource(Buffer.from('日本', 'utf8')).encoding, 'utf-8');
  const sjis = Buffer.from([0x93, 0xfa, 0x96, 0x7b]); // 日本
  const r = decodeSource(sjis);
  assert.equal(r.encoding, 'shift_jis');
  assert.equal(r.text, '日本');
});

test('ctags の形（Exuberant の文の形・行の欄）', () => {
  const t = parseCtags('x\ta.c\t/^int x(void) \\/* c *\\/$/;"\tkind:function\tline:7\n');
  const e = t.byName.get('x')[0];
  assert.equal(e.kind, 'function');
  assert.equal(e.line, 7);
  assert.equal(e.pattern, 'int x(void) /* c */');
});

test('ずれ: ツールの答えの文と今の行を比べ、近くに同じ文があればその行を返す', () => {
  const lines = ['int a;', '  foo(x);', 'int b;', '  bar(y);'];
  assert.equal(driftOf(lines, { line: 2, text: 'foo(x);' }), null, '空白の違いは無視');
  assert.deepEqual(driftOf(lines, { line: 2, text: 'bar(y);' }), { moved: 4 });
  assert.deepEqual(driftOf(lines, { line: 2, text: 'baz();' }), { moved: 0 });
  assert.equal(driftOf(lines, { line: 2 }), null, '文が無ければ比べない');
});

test('使っている所: 索引が無ければ文字の一致で探し、そう返す', () => {
  const dir = tree();
  try {
    const s = new SourceRoot(join(dir, 'root'));
    const r = s.refs('bar');
    assert.equal(r.how, 'text');
    assert.deepEqual(r.refs.map((x) => `${x.file}:${x.line}`).sort(), ['lib/a.c:1', 'lib/a.c:2', 'lib/b.c:1']);
    assert.deepEqual(s.refs('../x').refs, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('serve: /source はルートの中だけを返し、/defs は索引から引く', async () => {
  const dir = tree();
  const inputs = join(dir, 'inputs');
  mkdirSync(inputs);
  writeFileSync(join(inputs, 'c.json'), JSON.stringify({ word: 'bar', depth: 1, callers: [{ func: 'foo', file: 'lib/a.c', line: 1, call_line: 1 }] }));
  const s = await startServer(inputs, { port: 0, root: join(dir, 'root'), log: () => {} });
  try {
    const get = async (p) => {
      const r = await fetch(`http://127.0.0.1:${s.port}${p}`);
      return { status: r.status, body: await r.json() };
    };
    const a = await get('/source?path=lib%2Fa.c');
    assert.equal(a.status, 200);
    assert.match(a.body.text, /int foo/);
    assert.equal(a.body.index.kind, 'ctags');
    assert.equal((await get('/source?path=..%2Fsecret.txt')).status, 403);
    const d = await get('/defs?name=bar&from=lib%2Fa.c');
    assert.equal(d.body.defs[0].file, 'lib/a.c');
    const list = await get('/list?path=');
    assert.deepEqual(list.body.entries.map((e) => `${e.name}${e.dir ? '/' : ''}`).sort(), ['bin.dat', 'lib/', 'tags']);
    assert.deepEqual((await get('/list?path=lib')).body.entries.map((e) => e.path).sort(), ['lib/a.c', 'lib/b.c']);
    assert.equal((await get('/list?path=..')).status, 403, 'ルートの外は一覧にしない');
    assert.ok((await get('/files')).body.files.includes('lib/a.c'));
    const refs = await get('/refs?name=bar');
    assert.equal(refs.body.how, 'text');
    assert.equal(refs.body.refs.length, 3);
    // fetch は Host を差し替えられないので http で送る
    const status = await new Promise((res, rej) => {
      const req = request({ host: '127.0.0.1', port: s.port, path: '/source?path=lib%2Fa.c', headers: { host: 'evil.example' } }, (r) => {
        r.resume();
        res(r.statusCode);
      });
      req.on('error', rej);
      req.end();
    });
    assert.equal(status, 403, 'Host を確かめる');
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('関数の範囲: コメント・文字列・# の行の括弧を数えず、複数行の頭は名前の行', async () => {
  const { functionRanges, scopeOfLine } = await import('../src/grep.mjs');
  const t = ['/* c { */', 'static int', 'foo(int a,', '    char *b)', '{', '  if (a) { x("}"); }', '  return 0;', '}', 'struct s { int x; };', 'int tbl[] = { 1, 2 };', '#define M(x) { x }', 'void bar(void) { }'].join('\n');
  const r = functionRanges(t);
  assert.deepEqual(r.map((x) => `${x.name}:${x.line}-${x.end}`), ['foo:3-8', 'bar:12-12']);
  assert.equal(scopeOfLine(r, 6).name, 'foo');
  assert.equal(scopeOfLine(r, 9), null, 'struct の本体は関数でない');
});

test('記号の当たり具合: 空白で区切ると順に含む、一語なら頭から当たるものを先に', async () => {
  const { scoreSymbol } = await import('../src/source.mjs');
  assert.ok(scoreSymbol('recipe_save', ['recipe', 'save']) > 0);
  assert.equal(scoreSymbol('save_recipe', ['recipe', 'save']), 0, '順が逆なら外れ');
  assert.ok(scoreSymbol('heap_insert', ['heap_insert']) > scoreSymbol('heap_insert_x', ['heap_insert']));
  assert.ok(scoreSymbol('heap_insert', ['heap']) > scoreSymbol('xheap', ['heap']));
  assert.ok(scoreSymbol('heap_prepare_insert', ['hpi']) > 0, '一語なら略しても当たる');
});

test('探す場所: ルートの中のフォルダだけを受け付ける', async () => {
  const { safePaths } = await import('../src/grep.mjs');
  const dir = tree();
  try {
    const root = join(dir, 'root');
    assert.deepEqual(safePaths(root, ['lib', 'lib/', './lib', '../x', '/etc', 'C:/Windows', 'lib/../..', 'nope', 'tags']), ['lib']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('呼び出し階層: static 関数はほかの .c からは呼べないので外し、呼ばれる側は同じファイルの定義へ', async () => {
  const { CallIndex } = await import('../src/calls.mjs');
  const dir = tree();
  try {
    const s = new SourceRoot(join(dir, 'root'));
    const ci = new CallIndex(s);
    const bar = ci.resolve('bar', 'lib/a.c', 2);
    assert.equal(bar.file, 'lib/a.c');
    const inc = ci.incoming(bar);
    assert.deepEqual(inc.items.map((x) => `${x.name}@${x.file}:${x.line}`), ['foo@lib/a.c:1']);
    assert.ok(inc.notes.some((n) => /static/.test(n)), 'b.c の同じ名前は外したと言う');
    const foo = ci.resolve('foo', 'lib/a.c', 1);
    const out = ci.outgoing(foo);
    assert.deepEqual(out.items.map((x) => `${x.name}@${x.file}:${x.line}:${x.kind}`), ['bar@lib/a.c:2:call']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('シンボル検索: 種類のまとまりで絞る（絞ってから上位を返す）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-sym-'));
  try {
    mkdirSync(join(dir, 'root'), { recursive: true });
    writeFileSync(join(dir, 'root', 'a.c'), 'x\n');
    writeFileSync(join(dir, 'root', 'tags'), [
      '!_TAG_FILE_FORMAT\t2\t/extended format/',
      'heap_insert\ta.c\t/^void heap_insert(void)$/;"\tf\tline:1',
      'heap_insert_t\ta.c\t/^typedef int heap_insert_t;$/;"\tt\tline:2',
      'HEAP_INSERT_FLAG\ta.c\t/^#define HEAP_INSERT_FLAG 1$/;"\td\tline:3',
      'heap_insert_count\ta.c\t/^int heap_insert_count;$/;"\tv\tline:4',
      'HEAP_INSERT_A\ta.c\t/^  HEAP_INSERT_A,$/;"\te\tline:5',
    ].join('\n') + '\n');
    const s = new SourceRoot(join(dir, 'root'));
    const names = (kinds) => s.symbols('heap_insert', { kinds }).symbols.map((x) => x.name).sort();
    assert.equal(names().length, 5, '絞らなければすべて');
    assert.deepEqual(names(['func']), ['heap_insert']);
    assert.deepEqual(names(['type']), ['heap_insert_t']);
    assert.deepEqual(names(['macro']), ['HEAP_INSERT_FLAG']);
    assert.deepEqual(names(['var']), ['heap_insert_count']);
    assert.deepEqual(names(['other']), ['HEAP_INSERT_A'], '列挙子などは「その他」');
    // 上限は絞ったあとに掛かる（関数がたくさんあっても型が埋もれない）
    assert.deepEqual(s.symbols('heap', { kinds: ['type'], limit: 1 }).symbols.map((x) => x.name), ['heap_insert_t']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('シンボル検索: フォルダで絞る（名前を選ぶ前に絞るので、ほかのフォルダの名前に埋もれない）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-symdir-'));
  try {
    mkdirSync(join(dir, 'root', 'net', 'tcp'), { recursive: true });
    mkdirSync(join(dir, 'root', 'fs'), { recursive: true });
    mkdirSync(join(dir, 'root', 'network'), { recursive: true });
    writeFileSync(join(dir, 'root', 'tags'), [
      '!_TAG_FILE_FORMAT\t2\t/extended format/',
      ...Array.from({ length: 30 }, (_, i) => `fs_read_${i}\tfs/r.c\t/^int fs_read_${i}(void)$/;"\tf\tline:${i + 1}`),
      'read_frame\tnet/tcp/in.c\t/^int read_frame(void)$/;"\tf\tline:5',
      'READ_MAX\tnet/n.h\t/^#define READ_MAX 9$/;"\td\tline:2',
      'read_other\tnetwork/o.c\t/^int read_other(void)$/;"\tf\tline:1',
    ].join('\n') + '\n');
    const s = new SourceRoot(join(dir, 'root'));
    const at = (o) => s.symbols('read', { limit: 5, ...o }).symbols.map((x) => `${x.name} ${x.file}`).sort();
    assert.deepEqual(at({ paths: ['net'] }), ['READ_MAX net/n.h', 'read_frame net/tcp/in.c'], 'net の下だけ（network は別のフォルダ）');
    assert.deepEqual(at({ paths: ['net/tcp', 'network'] }), ['read_frame net/tcp/in.c', 'read_other network/o.c'], '複数のフォルダ');
    assert.deepEqual(at({ paths: ['net'], kinds: ['macro'] }), ['READ_MAX net/n.h'], '種類とも組み合わせる');
    assert.equal(at({}).length, 5, '絞らなければ上限まで');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('シンボル検索の並び: 打ったとおりの名前を先に、「.」で始まるフォルダの写しは後ろに', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-symord-'));
  try {
    mkdirSync(join(dir, 'root'), { recursive: true });
    writeFileSync(join(dir, 'root', 'tags'), [
      '!_TAG_FILE_FORMAT\t2\t/extended format/',
      'SSL_new\tssl/.history/ssl_lib_1.c\t/^SSL *SSL_new(SSL_CTX *ctx)$/;"\tf\tline:678',
      'SSL_new\tssl/ssl_lib.c\t/^SSL *SSL_new(SSL_CTX *ctx)$/;"\tf\tline:678',
      'ssl_new\tssl/bio_ssl.c\t/^static int ssl_new(BIO *bi)$/;"\tf\tline:56\tfile:',
    ].join('\n') + '\n');
    const s = new SourceRoot(join(dir, 'root'));
    assert.deepEqual(s.symbols('SSL_new').symbols.map((x) => `${x.name} ${x.file}`), ['SSL_new ssl/ssl_lib.c', 'SSL_new ssl/.history/ssl_lib_1.c', 'ssl_new ssl/bio_ssl.c']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('カードに出す定義のまとまり: マクロの続き・構造体の中身・複数行の引数・上のコメント', async () => {
  const { defSnippet } = await import('../src/snippet.mjs');
  const src = [
    '#define ONE 1', //                                     1
    '#define TWO(a, b) do_two((a), \\', //                  2
    '                          (b))', //                    3
    '/* A point. */', //                                    4
    'struct point {', //                                    5
    '    int x;', //                                        6
    '    int y;', //                                        7
    '};', //                                                8
    '// Adds two numbers.', //                              9
    '// Returns the sum.', //                               10
    'static int add(int a,', //                             11
    '               int b) {', //                           12
    '    return a + b;', //                                 13
    '}', //                                                 14
    'USE_MACRO(one,', //                                    15
    '          two)', //                                    16
    'int after_macro;', //                                  17
    'static const char *names[] = {', //                    18
    '    "a",', //                                          19
    '};', //                                                20
    '    RED = 3,', //                                      21
  ];
  assert.equal(defSnippet(src, 1).text, '#define ONE 1');
  assert.equal(defSnippet(src, 2).text, '#define TWO(a, b) do_two((a), \\\n                          (b))', 'マクロは \\ の続きまで（値まで見える）');
  assert.deepEqual(defSnippet(src, 5), { start: 4, text: '/* A point. */\nstruct point {\n    int x;\n    int y;\n};', cut: false }, '構造体は中身まで。上のコメントも');
  assert.deepEqual(defSnippet(src, 11), { start: 9, text: '// Adds two numbers.\n// Returns the sum.\nstatic int add(int a,\n               int b)', cut: false }, '関数は本体の { の前まで');
  assert.equal(defSnippet(src, 15).text, 'USE_MACRO(one,\n          two)', '括弧が閉じたら止める（次の行まで読まない）');
  assert.equal(defSnippet(src, 18).text, 'static const char *names[] = {\n    "a",\n};', '初期値の { } の中は続ける');
  assert.equal(defSnippet(src, 21).text, 'RED = 3,', 'enum の値は 1 行。字下げは外す');
  const long = ['struct big {', ...Array.from({ length: 40 }, (_, i) => `    int f${i};`), '};'];
  const big = defSnippet(long, 1);
  assert.equal(big.cut, true);
  assert.match(big.text, /\n…$/, '長いものは切ったことを書く');
  assert.equal(defSnippet(src, 99), null);
});

test('メンバー: ctags の索引から構造体の名前つきで引き、近い所を先に。ふだんの定義には混ぜない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-member-'));
  try {
    mkdirSync(join(dir, 'net'), { recursive: true });
    mkdirSync(join(dir, 'other'), { recursive: true });
    writeFileSync(join(dir, 'net', 'conn.h'), ['struct conn {', '    /* bytes left */', '    int length;', '    int (*read)(struct conn *c,', '                char *buf);', '};', ''].join('\n'));
    writeFileSync(join(dir, 'net', 'conn.c'), 'int use(struct conn *c) { return c->length; }\n');
    writeFileSync(join(dir, 'other', 'buf.h'), ['struct {', '    int length;', '} anon;', ''].join('\n'));
    writeFileSync(join(dir, 'tags'), [
      '!_TAG_FILE_FORMAT\t2\t/extended format/',
      'length\tother/buf.h\t/^    int length;$/;"\tm\tline:2\tstruct:__anon1a2b',
      'length\tnet/conn.h\t/^    int length;$/;"\tm\tline:3\tstruct:conn',
      'read\tnet/conn.h\t/^    int (*read)(struct conn *c,$/;"\tm\tline:4\tstruct:conn',
      'use\tnet/conn.c\t/^int use(struct conn *c) { return c->length; }$/;"\tf\tline:1',
    ].join('\n') + '\n');
    const s = new SourceRoot(dir);
    const ms = s.defs('length', 'net/conn.c', { members: true });
    assert.deepEqual(ms.map((d) => d.scope), ['struct conn', '名前の無い struct'], '同じフォルダを先に。名前の無い構造体は仮の名前を出さない');
    assert.equal(ms[0].snippet.text, '/* bytes left */\nint length;', '上のコメントも');
    assert.equal(s.defs('read', 'net/conn.c', { members: true })[0].snippet.text, 'int (*read)(struct conn *c,\n            char *buf);', '複数行の宣言も最後まで');
    assert.deepEqual(s.defs('length', 'net/conn.c'), [], 'ふだんの定義（定義へ移る）にはメンバーを混ぜない');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
