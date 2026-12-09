# code-reader

コードを**読む**ための表示部品。編集はしない。そのぶん、読んで辿る使い心地に力を注いだ。

- 依存なし。1 つのファイル（ES モジュール、または `<script>` で読む版）で動く
- 厳しい CSP（`style-src 'self'`、`script-src 'self'`）のページでも動く（`eval` を使わない。見た目は構築可能スタイルシートで入れる）
- 中身の出どころを知らない。ファイルの中身・定義・使っている所・説明は、組み込む側が「答える役（プロバイダ）」として渡す

![名前に乗せたときのカード](docs/hover.png)

![Ctrl を押しながら乗せると定義の本文](docs/ctrl-hover.png)

![使っている所（Shift+F12）](docs/references.png)

## 何ができるか

| 機能 | 操作 | 参考にしたもの |
|---|---|---|
| 名前に乗せると説明のカード | 300 ms で出る。出ている間は隣の名前へ 90 ms で切り替わる。カードの上にポインタを動かしても消えず、離れて 300 ms で閉じる | VS Code（hover の delay / sticky / hidingDelay） |
| Ctrl を押しながら乗せる | 名前に下線、カードに定義の本文（関数の終わりまで）。Ctrl+クリックでそこへ | VS Code |
| カードの操作 | 定義へ・ピーク・使っている所、組み込む側が足した操作、開いたままにする（固定） | Sourcegraph |
| キーで説明 | Ctrl+K Ctrl+I（vim の割り当てなら K） | VS Code / Vim |
| 定義へ | F12、Ctrl+クリック。複数あれば並べて選ばせる（`multipleDefinitions: 'goto'` なら、同じファイル・近いフォルダの定義へ飛び、ほかの数を知らせる）。押したときに Ctrl で出たカードは閉じる | VS Code |
| 定義をここに表示（ピーク） | Alt+F12。行の下に開く小窓。元のコードをダブルクリックするか Esc で閉じる。中は完全な表示部品（中でも hover・F12・vim の割り当てが効く）。Tab で中と一覧を行き来、F4 / Shift+F4 と Ctrl+N / Ctrl+P で次・前の場所、Ctrl+W w（h・l）で中と一覧を行き来（vim の窓と同じ）。vim のときは一覧で `j k`・`g g`・`G`・`o`（開く）・`l`（中へ）、どちらでも `q` で閉じる、中から `] q` / `[ q` | VS Code（Peek）/ Vim（quickfix） |
| 使っている所 | Shift+F12。ファイルごとにまとめた一覧と、その場の表示。各行に使い方（書く・読む・アドレス・呼ぶ・宣言。行の字面から推定）を付け、一覧の上の札で絞れる | VS Code / CLion の Find Usages |
| 戻る・進む | Alt+← / Alt+→、マウスの戻る・進むボタン | VS Code |
| 定義へ飛んだ元へ戻る | **Ctrl+T**（タグの積み重ね）。F12・**Ctrl+]**・Ctrl+クリック・ピークから開く・記号の検索で積み、途中の移動に関係なく飛ぶ前の場所へ 1 段ずつ戻る。段数はパンくずに `⤒2` と出る（押しても戻る）。`navigate(loc, { tag: true })` で組み込む側も積める | Vim（Ctrl+] / Ctrl+T） |
| 探す | Ctrl+F。大文字小文字・単語・正規表現、「17 件中 3」、Enter / Shift+Enter、F3 | VS Code |
| 行へ | Ctrl+G。打つ間に移って見せ、Esc で元に戻る | VS Code |
| ファイルへ | Ctrl+P。名前を略して打ってよい（`sth` で `store.h`）。`a.c:12`・`a.c(12)`・`a.c#L12`・`a.c の 12 行目` を貼るとその行で開く（前に付いたフォルダ名は落として探す）。右に中身を出す | VS Code |
| ファイルの木 | `FileExplorer`。開いたフォルダだけ読む。木の上に組み込む側の「まとまり」（印つき）。↑↓←→・Enter・頭文字で移る・絞り込み | VS Code |
| すべてのファイルから探す | `SearchView`。結果は見つけたそばから並び、ファイルごと・**関数ごと**（関数の印と名前）に区切る。UTF-8 でないファイルには文字コードの札（`onFile` の `encoding`）。大文字小文字・単語・正規表現、含める／除くファイル、文字コード（UTF-8・Shift_JIS・EUC-JP・UTF-16）。結果の絞り込み（`foo bar` 両方・`foo\|bar` どちらか・`-foo` 除く・`file:` `path:`）。検索を 10 件までタブで持つ。組み込む側の印と切り替え | VS Code / grep を中心にした読み方 |
| 単語の色の固定 | `WordHighlights`。カーソルの単語（か 1 行の選択）を 8 色から順に色付けし、外すまで残す（Ctrl+K Ctrl+H・右クリック）。同じ一覧を `wordHighlights` で渡した読み手（ピークも）が色を共有する。スクロールバーにも印。一覧（Ctrl+K Ctrl+Shift+H・パンくずの右端の色のボタン）で、打って足す・Delete で外す。各行の ↑↓ は一覧を閉じずにその単語の前・次へ進む（行のボタンは QuickPick の item.buttons）。F8・Shift+F8（Vim は ] h・[ h）とパンくずの ↑↓ で次・前の場所へ移り、何番目か（2/33）を出す。一覧が変わると `change` を出すので、組み込む側が覚えておける | VS Code の単語ハイライトの拡張 |
| 行の印 | `LineMarks`。行に印を付ける（Ctrl+K Ctrl+M・行番号の Alt+クリック・右クリック）。行の背景・行番号の横・スクロールバーに色。一覧（Ctrl+K Ctrl+Shift+M・パンくずの ◆）で移る・Delete で外す・このファイルの分やすべてを外す。F2・Shift+F2 で次・前へ。行の文字も覚え、ファイルが変わって行がずれたら近くの同じ文字の行に付け直す（`moved`）。`lineMarks` で渡した読み手が共有する | VS Code の Bookmarks の拡張 |
| 字下げの縦線 | `ColumnRulers`。カーソルの行の字下げの段（字下げの中ならカーソルの段）に、色付きの縦線を引いて残す（Ctrl+K Ctrl+V・右クリック）。すべての行に描くので上から下まで途切れない。`columnRulers` で渡した読み手が共有する | エディタの字下げの目印・定規 |
| 呼び出し階層 | `CallTree`。呼ぶ側・呼ばれる側を切り替え、1 段ずつ開く（開いたときに答える役へ聞く）。行を押すとその段を開いて呼んでいる行を出す（もう一度押すと次の呼び出し。閉じない）。選んだ行の下に呼んでいる行を全部並べ（押すとそこへ）、数を 1/2・2/2 と出す。↑↓ は開かずに見せる（preview の印付きで出すので、組み込む側は履歴に積まずに済む）。定義へは行の「定義」ボタンか Alt+クリック・Alt+Enter（ダブルクリックでは飛ばない）。関数名を打つ欄と候補（query・suggest）。再帰は止めて印。関数ポインタへの登録・ポインタ経由・候補が複数の印。組み込む側の印。読み手の Shift+Alt+H は `callHierarchy` の出来事を出すので、組み込む側が木を出す | VS Code（Call Hierarchy） |
| すべてのファイルの記号へ | Ctrl+Shift+T（Alt+Shift+T）。空白で区切ると順に含む（`recipe save` → `recipe_save`）、一語なら略してよい。種類の印（f 関数・d マクロ・t 型…）と、選んだ記号のコードを右に出す | VS Code / Sublime Text |
| 関数・型へ | Ctrl+Shift+O。あいまい検索（`lgm` で `log_msg`）、選ぶ間に移って見せる | Sublime Text / Zed |
| 同じ名前を全部強調 | カーソルの名前、選んだ文字 | VS Code |
| 括弧 | 対応する括弧の強調、深さごとの色、Ctrl+Shift+\ で移る | VS Code |
| 字下げの線 | 今いるブロックの線を濃く | VS Code |
| 関数の頭を残す | スクロールしても、いる関数・ブロックの頭の行を上に残す。押すとそこへ | VS Code（Sticky Scroll） |
| 畳む | `{}`・複数行のコメント・`#if`〜`#endif`。行番号の横、Ctrl+K Ctrl+0 / J | VS Code |
| パンくず | パスと、いる関数・型。押すとそこへ | VS Code |
| スクロールバー | 探した結果・同じ名前・カーソル・飾りの印。押すとそこへ | Monaco |
| 行の範囲を選ぶ | 行番号を押す・Shift+押す・ドラッグ | GitHub |
| 右クリックのメニュー | まとまり（`group`）の順に並べ、まとまりの間に線を引く: 言葉について調べる（navigation）・ほかで開く（open）・色の固定（highlight）・縦線（ruler）・コピー（clipboard）・その他（other）・押した所によらない操作のサブメニュー「移動・表示」（more）。組み込む側は `group` を付けて足すだけ。サブメニューは `submenu`（乗せる・→・Enter で開き、←・Esc で戻る）。メニューはページのいちばん外側に置くので、低い欄でも切れない | VS Code |
| vim の割り当て | `j k h l w b 0 $ gg G Ctrl+D/U Ctrl+B / n N * # % K gd gr Ctrl+O/I zc zo zM zR s`。`reader.setKeymap('vim' \| 'default')` で切り替え （Ctrl+F は vim の 1 画面送りにせず「探す」のまま） | Vim |
| Space のキー（vim） | `Space f`・`Space s` は LazyVim の既定にそろえた（`Space f g` だけは、既定の git のファイル一覧ではなく文字を探す）。`Space h`（色の固定・行の印）・`Space j`（読みながら移る）・`Space y`（コピー）・`Space f o` は、コードを読むためにこの部品で足したもの。`Space Space`・`Space f f` ファイル、`Space f r` 前に開いたファイル（`recentFiles` で前の分を渡し、`reader.recentFiles` を読んで覚えておける）、`Space f o` コピーしたパス:行を開く、`Space /`・`Space s g` すべてのファイルを探す（打つたびに探し、見つかった分から出る。打ったとおりの文字で、大文字を入れると大文字・小文字を区別）、`Space s w` カーソルの単語で探す、`Space s b` このファイルの行、`Space s s`・`Space s S` 関数・型（このファイル・すべて）、`Space s j` 戻る・進むでたどる場所、`Space s m` 行の印、`Space s k` コマンドとキー、`Space s R` 前の一覧をもう一度（打った文字と選んでいた行も戻る）。`Space h` は色の固定（`h` 付ける・外す、`n p` 次・前、`c` すべて外す、`o` 一覧）と行の印（`l` 付ける・外す、`j k` 次・前、`L` すべて外す）、`Space j` は `g` 定義・`p` ピーク・`s` 使っている所・`c` この関数を呼ぶ関数（呼んでいる行ごと）・`h` 呼び出し階層、`Space y p` パスと行をコピー。Space（ほかの続きのあるキーも）を押して少し待つと、続けて打てるキーの一覧が出る | LazyVim / which-key |
| 一覧の中のキー | Ctrl+J・Ctrl+N / Ctrl+K・Ctrl+P で次・前、Ctrl+D / Ctrl+U で半分ずつ、Ctrl+F / Ctrl+B で右の中身を縦に、Ctrl+H / Ctrl+L で横に送る。Ctrl+← / Ctrl+→ で右の中身を狭く・広く、Alt+P で隠す・出す（この 2 つは次に開く一覧にも残る） | snacks.nvim の picker |
| 一気に飛ぶ | `s`（vim）/ `Ctrl+;`。打った文字の、画面に見えている一致すべてに 1 文字の札。札を打つと飛ぶ。札は「次に打つかもしれない文字」を使わない。1 つに絞れたらすぐ飛ぶ。周りを暗くする | flash.nvim / leap / EasyMotion |
| 大きなファイル | 見えている行だけを描く。3 万行でも開くのは一瞬、構造の解析は裏で少しずつ | Monaco / CodeMirror |

色分けは Monaco と同じ形（Monarch）の言語定義で書く。C / C++、JavaScript / TypeScript、Python、JSON、シェルが入っている。
`registerLanguage(id, 定義, { extensions })` で足せる。Monarch で書かれた既存の定義もそのまま読める（扱える範囲は [src/monarch.js](src/monarch.js) の頭）。

## 使い方

```js
import { CodeReader, MESSAGES_JA } from './code-reader/dist/code-reader.js';

const reader = new CodeReader(document.getElementById('code'), {
  theme: 'dark',                 // 'dark' | 'light'
  messages: MESSAGES_JA,         // 画面の言葉（既定は英語）
  keymap: 'default',             // 'default' | 'vim' | false
  providers: {
    document: async ({ uri }) => ({ text: await (await fetch(`/files/${uri}`)).text() }),
    definition: async ({ word, uri, pos }) => [{ uri: 'src/a.c', line: 12, name: word }],
    references: async ({ word }) => [{ uri: 'src/b.c', line: 40, ch: 8, preview: '  foo(x);' }],
    hover: async ({ word, token, signal }) => ({ contents: [{ code: 'int foo(int x)', language: 'c' }, { markdown: 'Does **foo**.' }] }),
  },
});
await reader.open('src/main.c', { line: 120 });
```

`<script>` で読むなら `dist/code-reader.global.js`（`window.CodeReaderLib`）。要素で置くなら:

```html
<code-reader language="c" theme="light">int main(void) { return 0; }</code-reader>
<script type="module">
  import { defineCodeReaderElement } from './dist/code-reader.js';
  defineCodeReaderElement();
</script>
```

置く要素には高さが要る（中身に合わせて伸びはしない）。

## 答える役（プロバイダ）

`providers` で渡すか、`reader.registerProvider(種類, 関数, { priority, name })` で足す（戻り値の `dispose()` で外す）。
同じ種類を複数足すと、答えを合わせて出す。投げた例外は `error` の出来事になり、表示は止まらない。

| 種類 | 受け取るもの | 返すもの |
|---|---|---|
| `document` | `{ uri, signal }` | 文字列か `{ text, language?, meta? }`。`meta` は `reader.doc.meta` に残る |
| `definition` | 文脈（下） | 場所の配列 |
| `references` | 文脈 | 場所の配列 |
| `hover` | 文脈 + `modifier`（Ctrl を押しているか） | 中身、中身の配列、または `{ contents, actions }` |
| `symbols` | `{ doc, uri }` | `[{ name, kind, line, endLine?, detail? }]`（無ければ括弧から見つけた関数・型） |
| `decorations` | `{ doc, uri }` | 飾りの配列（文書を開くたびに呼ぶ） |
| `files` | `{ query }` | パスの配列（Ctrl+P の候補） |
| `workspaceSymbols` | `{ query, signal }` | `[{ name, kind, uri, line, detail?, static? }]`（Ctrl+T） |
| `callers` | `{ name, uri, line, signal }` | `[{ name, uri, line, calls: [{ line, ch? }], note? }]`（Vim の Space j c） |
| `textSearch` | `{ query, caseSensitive, max, signal, onFile }` | 見つけたファイルごとに `onFile({ path, matches: [{ line, text, ranges }] })` を呼び、終わったら `{ capped? }`（Vim の Space s g） |

文脈: `{ reader, doc, uri, pos, word, wordRange, token, lineText, scopes, signal }`。`signal` はポインタが動いたら止まる（`AbortSignal`）。

場所: `{ uri, line, ch?, endCh?, name?, endLine?, preview? }`。`name` を渡すと、着いた行でその名前を選ぶ。`endLine` を渡すと、Ctrl+hover の本文をそこまで出す。

中身: 文字列、`{ markdown }`、`{ code, language }`、`{ meta }`（小さな説明）、DOM の要素。Markdown は安全な範囲だけ（HTML は文字のまま）。リンクは `linkClick` の出来事になる。

操作: `{ label, run(文脈) }` か `{ label, command, args }`。

## 出来事

`reader.on(種類, 関数, { priority, once })`。戻り値の `dispose()` で外す。`'*'` で全部を受ける。
止められるもの（★）は `ev.preventDefault()` で、表示部品が続けてすることを止める。

| 種類 | 中身 |
|---|---|
| `click` ★ | `pos, word, wordRange, token, area, overText, detail, originalEvent` |
| `dblclick` | `pos, word` |
| `gutterClick` ★ | `line, decorations` |
| `decorationClick` ★ | `decoration, item, line` |
| `contextMenu` ★ | `pos, word, items`（`items` に `{ label, group, run }` を足すと、そのまとまりに出る） |
| `hover` ★ | `pos, word, token, decorations, contents, actions, modifier, signal`（`contents` / `actions` に足すとカードに出る） |
| `hoverShow` / `hoverHide` | |
| `definition` ★ / `references` ★ | `pos, word, locations`（止めて自分で扱える） |
| `navigate` ★ / `navigated` | `from, to, reason`（`reason`: `definition` `history` `peek` `goToLine` `goToSymbol` など） |
| `keydown` ★ | `stroke`（`Ctrl+K` の形）`, originalEvent` |
| `command` ★ | `id, args` |
| `cursorChange` / `selectionChange` / `selectionEnd` | `pos` / `selection`, `text` |
| `scopeChange` | `scopes`（いる関数・ブロック。外から順） |
| `documentChange` / `structure` / `fold` ★ | |
| `find` / `findOpen` / `findClose` / `peekOpen` / `peekClose` | |
| `copy` ★ | `text`（書き換えるとコピーされる文字が変わる） |
| `scroll` / `render` / `focus` / `blur` / `error` / `linkClick` / `breadcrumbClick` | |

## 飾り

`reader.setDecorations(持ち主, [...])` で、持ち主ごとに丸ごと入れ替える（別の部品の飾りを消さない）。

```js
reader.setDecorations('review', [{
  line: 23,
  endLine: 23,                         // 複数行にかけるとき
  className: 'my-line',                // 行全体
  gutterClassName: 'my-stripe',        // 行番号の左の細い帯
  lineNumberClassName: 'my-ln',
  glyph: { text: '✎', title: 'メモ' },  // 行番号の左の記号
  ranges: [{ start: 4, end: 10, className: 'my-mark' }],   // 文字の範囲（from/to で複数行も可）
  after: [{ text: 'low → read', className: 'badge', title: '…', hover: { markdown: '**…**' }, data: { id: 7 } }],
  hover: '行の説明',                    // glyph・範囲に乗せたときのカード
  overview: { color: '#f2788a', lane: 'left' },             // スクロールバーの印（under: true で範囲の帯として下に敷く）
}]);
```

## ファイルの木

```js
import { FileExplorer } from './dist/code-reader.js';
const ex = new FileExplorer(element, {
  rootLabel: 'project',
  list: async (dir) => [{ name: 'src', path: 'src', dir: true }, { name: 'a.c', path: 'a.c', dir: false }], // '' が根
});
ex.setGroup('review', { title: '見る所', items: [{ path: 'src/a.c', line: 12, badges: [{ text: '低 2', className: 'low' }] }] });
ex.on('open', (ev) => reader.open(ev.path, { line: ev.line }));   // preventDefault() で選んだ印も付けない
reader.on('documentChange', (ev) => ex.reveal(ev.uri));           // 開いたファイルまで木を開いて強調
```

## すべてのファイルから探す

```js
import { SearchView } from './dist/code-reader.js';
const sv = new SearchView(element, {
  // 見つけたファイルから onFile で渡す。match.scope があると「ƒ 関数名」で区切る
  search: async ({ query, regex, caseSensitive, wholeWord, include, exclude, encoding, signal, onFile }) => {
    onFile({ path: 'src/a.c', matches: [{ line: 12, text: '  foo(x);', ranges: [{ start: 2, end: 5 }], scope: { name: 'bar', line: 9 } }] });
    return { capped: false };
  },
  marks: (file, match) => [{ text: '読', className: 'read', title: '読んだ範囲' }],      // 行の印
  toggles: [{ id: 'mine', label: '自分のだけ', test: (match, file) => file.path.startsWith('src/') }], // 絞り込みの切り替え
  dirs: async () => ['src', 'src/backend', ...],  // あれば「探す場所」を fzf のように選べる（search には paths で渡る）
});
sv.on('open', (ev) => reader.open(ev.path, { line: ev.line, ch: ev.ch, endCh: ev.endCh, select: true }));
```

「探す場所」の行と選ぶ画面だけを、ほかの一覧の上にも置ける（`SearchView` の中もこれを使っている）:

```js
import { FolderScope } from './dist/code-reader.js';
const scope = new FolderScope({ dirs: async () => ['src', 'src/backend'], messages: MESSAGES_JA, theme: 'dark' });
element.append(scope.root);
scope.on('change', ({ paths }) => runAgain(paths));   // 選んだフォルダ（空ならすべて）
```

## そのほか

- `reader.addZone({ afterLine, height, node })`: 行のあいだに要素を挟む（ピークもこれで作っている）
- `fontSize`（作るとき）/ `reader.setFontSize(px)`: コードの文字の大きさ。行の高さも合わせ、いちばん上の行は動かさない。0 で CSS の大きさに戻す
- `peekActions: [{ label, title, key, run(場所) }]`: ピークの上の帯に、組み込む側のボタンを足す（「開く」の前）。
  押すと（`key` を打っても）ピークを閉じ、選んでいる場所 `{ uri, line, ch, name, kind }` を `run` に渡す。
  例: 見ている定義を、別の欄や窓に固定して残す
- `reader.commands.register(id, 関数)` / `reader.runCommand(id, args)` / `reader.keymap.add('Mod+K Mod+X', id, { when, priority })`
  （`Mod` は Windows・Linux で Ctrl、macOS で Cmd。2 段の打鍵、`when(文脈)` の条件が書ける）
- `reader.use(プラグイン)`: `(reader, opts) => 片付けの関数` の形
- `reader.saveViewState()` / `restoreViewState()`、`fold(line)` / `unfoldAll()`、`reveal(line, { align })`、`setSelection()`、`getSelectedText()`、`showMessage()`
- 見た目は `.cr-root` の CSS 変数（`--cr-bg`、`--cr-tk-keyword` など）で変える。[src/styles.js](src/styles.js) に全部ある
- 言葉は `messages`（`MESSAGES_EN` / `MESSAGES_JA` か自分のもの）

## しないこと

- 編集（入力・取り消し・複数カーソル）
- 行の折り返し、ミニマップ
- 文字コードの判定（組み込む側が文字列にして渡す）

## 開発

```sh
node build.mjs        # dist/ を作る（依存なし。モジュールをつないで 1 つの関数に包む）
npm test              # node:test
node tools/check.mjs out   # 手元の Chrome / Edge で demo/ を開き、本物のマウスとキーで 70 項目ほど確かめる
```

`demo/index.html` は厳しい CSP のページで、メモリの中の小さな C の木と、組み込む側の書き方の例（プロバイダ・飾り・メニュー）を持つ。

## ライセンス

MIT
