// 文字コード: UTF-8 でないコード（Shift_JIS・EUC-JP・UTF-16）を、読む・索引の行・探す、のどこでも正しく読む。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SourceRoot, decodeSource } from '../src/source.mjs';
import { grep } from '../src/grep.mjs';

// 日本語 = Shift_JIS 93FA 967B 8CEA / EUC-JP C6FC CBDC B8EC。表示 = Shift_JIS 955C 8EA6（2 バイト目が \）
const SJ = { 日本語: [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea], 表示: [0x95, 0x5c, 0x8e, 0xa6] };
const EU = { 日本語: [0xc6, 0xfc, 0xcb, 0xdc, 0xb8, 0xec], 表示: [0xc9, 0xbd, 0xbc, 0xa8] };
const bytes = (parts) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));
const source = (t) => bytes(['/* ', t.日本語, ' */\n', 'int show_text(int n)  /* ', t.表示, ' */\n', '{\n', '    return n;\n', '}\n', 'int caller(void) { return show_text(2); } /* ', t.日本語, ' */\n']);

test('文字コードを決める: BOM・UTF-8・Shift_JIS と EUC-JP は読めない文字の少ないほう', () => {
  assert.equal(decodeSource(Buffer.from('int x; /* 日本語 */', 'utf8')).encoding, 'utf-8');
  assert.deepEqual(decodeSource(Buffer.from([0xef, 0xbb, 0xbf, 0x41])), { text: 'A', encoding: 'utf-8' });
  const sj = decodeSource(source(SJ));
  assert.equal(sj.encoding, 'shift_jis');
  assert.match(sj.text, /\/\* 表示 \*\//);
  const eu = decodeSource(source(EU));
  assert.equal(eu.encoding, 'euc-jp', '読めない文字の少ないほう');
  assert.match(eu.text, /日本語/);
  // EUC-JP の「表示」（C9BD BCA8）は 4 バイトとも Shift_JIS の半角カタカナの範囲なので、Shift_JIS として
  // エラーなく読めてしまう（ﾉｽｼｨ）。読めない文字の数は同じなので、半角カタカナの少ないほうで EUC-JP にする
  const kana = decodeSource(bytes(['/* ', EU.表示, ' */\nint x;\n']));
  assert.equal(kana.encoding, 'euc-jp');
  assert.match(kana.text, /表示/);
  const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('int 表示;', 'utf16le')]);
  assert.deepEqual(decodeSource(u16), { text: 'int 表示;', encoding: 'utf-16le' });
});

test('Shift_JIS のコード: 読む・UTF-16 は中身として読む・索引の行の文字・日本語で探す', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-enc-'));
  try {
    writeFileSync(join(dir, 'sj.c'), source(SJ));
    writeFileSync(join(dir, 'u16.c'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('int wide; /* 表示 */\n', 'utf16le')]));
    // tags ファイルは CLI が元のバイトのまま書く（パターンに Shift_JIS が入る）
    writeFileSync(join(dir, 'tags'), bytes([
      '!_TAG_FILE_FORMAT\t2\t/extended format/\n',
      'show_text\tsj.c\t/^int show_text(int n)  \\/* ', SJ.表示, ' *\\/$/;"\tf\tline:2\n',
    ]));
    const s = new SourceRoot(dir);
    assert.equal(s.read('sj.c').encoding, 'shift_jis');
    assert.equal(s.read('u16.c').encoding, 'utf-16le', 'UTF-16 は NUL を含むが、BOM があれば中身として読む');
    const d = s.defs('show_text', '')[0];
    assert.equal(d.text, 'int show_text(int n)  /* 表示 */', '索引の行の文字は、ファイルを文字コードを決めて読んだ行にする');
    assert.equal(s.symbols('show_text').symbols[0].text, 'int show_text(int n)  /* 表示 */');

    const found = [];
    const r = await grep(dir, { query: '表示', paths: [] }, (f) => found.push(f));
    const sj = found.find((f) => f.path === 'sj.c');
    assert.ok(sj, `自動のまま日本語で探しても、Shift_JIS のファイルに当たる（${r.engine}）`);
    assert.equal(sj.encoding, 'shift_jis', 'ファイルに文字コードの印');
    assert.equal(sj.matches[0].text, 'int show_text(int n)  /* 表示 */');
    assert.deepEqual(sj.matches[0].ranges, [{ start: 25, end: 27 }], '当たった位置は文字で数える');

    const ascii = [];
    await grep(dir, { query: 'caller', paths: [] }, (f) => ascii.push(f));
    const line = ascii.find((f) => f.path === 'sj.c').matches[0].text;
    assert.match(line, /日本語/, 'ASCII で探して当たった行の日本語も読める');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
