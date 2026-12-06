// 名前に乗せたときのカードに出す、定義のまとまり。索引は定義の 1 行しか返さないので、
// その行の前後を読んで、エディタのカードと同じくらいの範囲を切り出す:
//   - すぐ上の説明のコメント（/* */ か // の続き。空行をはさまない）
//   - マクロ: 行末の \ で続く行まで（値まで見える）
//   - 構造体・共用体・enum: 閉じる } と ; まで
//   - 関数: 本体の { の前まで（複数行にわたる引数も）
//   - 変数・enum の値: ; か , まで
// 長すぎるものは途中で切り、切ったことを書く。文字列やコメントの中の { } も数えてしまうが、
// カードに出すだけなので、切る所が少しずれても困らない。

const MAX_COMMENT = 12;
const MAX_MACRO = 20;
const MAX_BLOCK = 24;
const MAX_SIG = 10;
const MAX_VAR = 6;

// lines: ファイルの行（0 から）。line: 定義の行（1 から）。{ start（1 から）, text, cut } か null
export function defSnippet(lines, line) {
  const at = line - 1;
  if (!Array.isArray(lines) || at < 0 || at >= lines.length) return null;
  const first = lines[at];
  const body = [];
  let cut = false;
  const take = (max, done) => {
    for (let i = at; i < lines.length; i++) {
      if (body.length >= max) {
        cut = true;
        return;
      }
      body.push(lines[i]);
      if (done(lines[i], i)) return;
    }
  };
  if (/^\s*#\s*define\b/.test(first)) {
    take(MAX_MACRO, (l) => !/\\\s*$/.test(l));
  } else if (/\b(struct|union|enum)\b/.test(first) && !/\(/.test(first.split('{')[0]) && !/;\s*$/.test(first)) {
    // 構造体・共用体・enum の定義（typedef も）。{ と } を数えて閉じるまで
    let depth = 0;
    let opened = false;
    take(MAX_BLOCK, (l) => {
      for (const ch of l) {
        if (ch === '{') {
          depth++;
          opened = true;
        } else if (ch === '}') depth--;
      }
      return opened && depth <= 0 && /;\s*$/.test(l);
    });
  } else if (/\(/.test(first) || /^\s*[A-Za-z_][\w\s*]*$/.test(first) && /^\s*\(|^\s*[A-Za-z_]\w*\s*\(/.test(lines[at + 1] || '')) {
    // 関数: 本体の { の前まで。; で終われば宣言。引数の ( ) が閉じたらそこまで（マクロを呼ぶ行で読み進めない）
    let paren = 0;
    let opened = false;
    take(MAX_SIG, (l) => {
      if (/[{;]/.test(l)) return true;
      for (const ch of l) {
        if (ch === '(') {
          paren++;
          opened = true;
        } else if (ch === ')') paren--;
      }
      return opened && paren <= 0;
    });
    const last = body.length - 1;
    if (last >= 0 && body[last].includes('{')) {
      body[last] = body[last].slice(0, body[last].indexOf('{')).replace(/\s+$/, '');
      if (!body[last].trim()) body.pop();
    }
  } else {
    // 変数・enum の値: { } の外の ; か ,（行末）まで。初期値の { } の中は続ける
    let depth = 0;
    take(MAX_VAR, (l) => {
      for (const ch of l) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      return depth <= 0 && /[;,]\s*(\/[/*].*)?$/.test(l);
    });
  }
  // すぐ上の説明のコメント
  const comment = [];
  let i = at - 1;
  if (i >= 0 && /\*\/\s*$/.test(lines[i])) {
    // /* ... */ の終わりから、始まりまで戻る
    for (; i >= 0 && comment.length < MAX_COMMENT; i--) {
      comment.unshift(lines[i]);
      if (/\/\*/.test(lines[i])) break;
    }
    if (!/\/\*/.test(comment[0] || '')) comment.length = 0; // 始まりが遠すぎる
  } else {
    for (; i >= 0 && /^\s*\/\//.test(lines[i]) && comment.length < MAX_COMMENT; i--) comment.unshift(lines[i]);
  }
  const all = [...comment, ...body];
  // 共通の字下げを外す
  const indent = Math.min(...all.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)[0].length));
  const text = all.map((l) => l.slice(Number.isFinite(indent) ? indent : 0).replace(/\s+$/, '')).join('\n') + (cut ? '\n…' : '');
  return { start: line - comment.length, text, cut };
}
