# 入力の形

AgentFindings は、ファイルの中身の欄の組み合わせで種類を見分ける。ファイル名は見ない。
フォルダを渡すと、その中の `.json`・`.mmd`・`.mermaid` を読む（下のフォルダには降りない。
`*.model.json` と `package.json` は読まない）。

## コードを読む CLI の出力

| 種類 | 見分け方 | 図にするもの |
|---|---|---|
| callers | `word` と `callers` | 呼ぶ側 → 呼ばれる側。`depth` の上限で止まった所は「未調査」 |
| callees | `caller` と `callees` | 呼ぶ側 → 呼ばれる側。`confidence`・`why`・関数ポインタ（`indirect`・`via`・`param`） |
| path | `from`・`to`・`path` | 経路の各段と確かさ。`weakest`・`truncated`・`via_pointers`・見つからないときの `boundaries` |
| path --all | `from`・`to`・`paths` | 経路を複数 |
| context | `func`・`def`・`body` | 本文（飛ばした行も）、呼び出し先、関数ポインタの行き先、1 段上の呼び出し元、`sections` |
| impact | `word`・`levels` | 名前で辿って届きうる関数。表への登録は「未調査」 |
| impact --diff | `seeds`・`funcs` | 変更した名前から届きうる関数 |
| refs | `word`・`refs` | 使っている関数 → 名前 |
| targets | `member`・`targets` / `untyped` | メンバー → 入れている関数。入れている所（`at`・`by_position` の場所）を根拠にする。`untyped` は型を確かめていない候補 |
| logsite | `text`・`hits`・`pieces` | このログを出しうる所。同じ点数が複数なら注意 |
| structure | `built` と `edges` など | まとまりどうしの依存（「構造」のタブ） |
| status | `gtags` と `rg` | 索引の新しさ |

### 欄の扱い

- `confidence` — 入力にあるものだけを使う。無ければ未評価
- `why`・`not_visible`・`defs` — 矢印の理由に出す
- `cond`（`#if`）— `likely: off` や `built: no` は「#if 無効?」の印を付けて薄く描く
- `when` — 実行の条件として根拠に出す
- `truncated`・`fanout`・`macro_cut`・`sections[].state: partial` — 打ち切り
- `stop` — 理由の符号で分ける。`depth`・`registration`・`macro_written`・`no_definition` は未調査、
  `fanout`・`unreadable` は打ち切り、`no_callers` は「入口?」、`visited` は何もしない
- `reaches` — 同じ名前の定義のうち、この呼び出しが届くもの。末尾の `?` は近さで選んだだけ
- `warnings` — そのまま出す。索引が古いとあれば、その入力を古いとする
- `hint` — 案内として出す

知らない欄は無視する。知らない形の入力は図に入れず、「入力」のタブに中身を出し、
「チェック結果」で知らせる。

## Mermaid

`--format mermaid` の flowchart を読む。ノードのラベルの `<br/>` の後ろをファイルとみなす。
`-.->` は表・ポインタ、`%%` の行は注意として扱う。Mermaid には確かさの欄が無いので、
矢印はすべて未評価になる。確かさを見るには同じ問いの `--json` を入れる。

## 包み

コマンドや時刻も残したいときは、出力を包む。

```json
{
  "agentfindings": "input/1",
  "command": "<cli> path ExecInsert heap_insert --all --json",
  "at": "2026-11-30T02:00:00+09:00",
  "result": { "from": "ExecInsert", "to": "heap_insert", "paths": [ ... ] }
}
```

`result` には JSON の出力か、Mermaid の文字を入れる。

## 調査の記録と人の判断

[investigation-format.md](investigation-format.md)。
