# 調査の記録と人の判断

## 調査の記録（`"agentfindings": "investigation/1"`）

エージェントが書き、人が画面で読む。次のセッションのエージェントも読む。
`agentfindings new <file>` でひな形ができる（`--example` なら、主張・根拠・読んだ範囲などの書き方の例を 1 件ずつ入れる。
例は「（例）」で始まり、残っていると `check` が知らせる）。JSON Schema は
[schemas/investigation.schema.json](../schemas/investigation.schema.json)。

```json
{
  "agentfindings": "investigation/1",
  "title": "ExecInsert から heap_insert にどう届くか",
  "question": "INSERT の実行から heap_insert まで、どの関数を通るか",
  "root": "/work/postgres",
  "updated": "2026-11-30T02:40:00+09:00",
  "status": "open",
  "conclusion": {
    "text": "…",
    "status": "likely",
    "confidence": "low",
    "claims": ["c1", "c2"]
  },
  "inputs": [{ "file": "path.json", "command": "<cli> path ExecInsert heap_insert --all --json" }],
  "claims": [
    {
      "id": "c1",
      "text": "ExecInsert は table_tuple_insert を 1264 行で呼ぶ",
      "status": "verified",
      "evidence": ["src/backend/executor/nodeModifyTable.c:1264"],
      "how": "callees の high の行と path の 1 段目が同じ行を指す"
    }
  ],
  "reads": [{ "file": "src/include/access/tableam.h", "start": 1385, "end": 1415, "purpose": "…" }],
  "questions": [{ "id": "q1", "text": "…", "status": "open" }],
  "cuts": [{ "text": "toast からの道は追っていない", "why": "問いの外" }],
  "next": ["targets で関数ポインタの行き先を型で確かめる"],
  "notes": [{ "target": { "func": "table_tuple_insert" }, "text": "…" }],
  "log": [{ "at": "…", "text": "…" }]
}
```

### 欄

| 欄 | 意味 |
|---|---|
| `title` / `question` | 何を調べたか |
| `root` | 調べたコードのフォルダ。絶対の場所か、この記録のフォルダから見た場所（例: `"tree"`）。`serve`・`open` は、この PC にあればこのフォルダを読み（無ければ `--root`）、「エディタで開く」にも使う |
| `conclusion.status` | `verified`（確かめた）・`likely`（たぶん）・`hypothesis`（仮説）・`open`（まだ） |
| `conclusion.confidence` | `high`・`medium`・`low`。使った経路の一番弱い段より強くしない |
| `conclusion.claims` | 結論を支える主張の id |
| `inputs` | 使ったツールの出力。記録のフォルダから見た位置。`build` は書いてあるファイルも読む |
| `claims[].status` | `verified`・`read`（読んだだけ）・`hypothesis`・`refuted`（違った）・`open` |
| `claims[].evidence` | 根拠の位置。`"file:line"`、`"file:line-end"`、`{ "file", "line", "func" }`、関数名だけも可 |
| `claims[].how` | 何をして確かめたか。`verified` には要る |
| `claims[].against` | 主張に反する所 |
| `reads` | 読んだ範囲。正しく読めた証明ではない |
| `questions` | まだ分からないこと。`status: answered` と `answer` で答えたことも残せる |
| `cuts` | 範囲外にしたこと（エージェントの判断。ツールの打ち切りとは別） |
| `next` | 次にやること |
| `notes` | 関数へのメモ。図のノードに出る |
| `log` | 経緯 |

### 確かめること（`agentfindings check`）

| 符号 | 意味 |
|---|---|
| `verified-without-evidence` | 「確かめた」なのに根拠の位置か `how` が無い。画面は「根拠不足」と出す |
| `evidence-not-in-output` | 根拠の位置が、入れたツールの出力のどこにも出ていない |
| `conclusion-stronger-than-claims` | 結論は「確かめた」だが、支える主張が確かめられていない |
| `conclusion-stronger-than-route` | 結論の確かさが、経路の一番弱い段より強い |
| `stale-index` | 索引が古い（要注意） |
| `no-status` | 索引の新しさが分からない |
| `ambiguous-node` | 同じ名前の定義が複数あり、どれのことか決まらない |
| `input-missing` | 記録が挙げている入力が読み込まれていない |
| `unknown-input` | 形を知らない入力 |
| `example-left` | ひな形の書き方の例（「（例）」で始まる文）が残っている |

要注意（error）があれば `check` は終了コード 1 を返す。`--strict` なら注意（warn）でも 1。

## 人の判断（`"agentfindings": "review/1"`）

画面で付けた判断。`serve` のときはフォルダの `agentfindings.review.json` に保存される。
そうでなければ「書き出し → 人の判断」でファイルにする。次の `build` の入力に入れると読める。

```json
{
  "agentfindings": "review/1",
  "title": "ExecInsert から heap_insert にどう届くか",
  "general": "全体へのメモ",
  "claims": {
    "c4": { "verdict": "doubt", "comment": "GetTableAmRoutine を読んでから", "at": "…" }
  },
  "questions": {
    "q2": { "answer": "外部テーブルは FDW の中で書くので heap_insert は通らない", "at": "…" }
  },
  "nodes": {
    "heap_insert@src/backend/access/heap/heapam.c": { "comment": "…", "at": "…" }
  },
  "scenes": {
    "explain.json#branch": { "verdict": "wrong", "comment": "分岐より先に表の中身を見せたい", "title": "表で呼ぶ先が決まる", "hidden": false, "at": "…" }
  },
  "verdict": { "value": "caveats", "comment": "USE_FAST を定義しないビルドに限る", "at": "…" },
  "lines": {
    "src/main.c:5:mxdj8556": { "file": "src/main.c", "line": 5, "code": "return fast_path(argc);", "text": "USE_FAST のときだけ通る", "at": "…" }
  },
  "checked": {
    "a1x9k2m": { "text": "経路 ExecInsert → heap_insert の 2 段目（…）は low: …", "at": "…" }
  },
  "updated": "…"
}
```

`verdict` は `agree`（同意）・`doubt`（疑問）・`wrong`（違う）。`claims` の `text` は判断を付けたときの主張の文で、
記録の主張の文があとで変わると、画面とまとめは「判断のあとで書き換わった。見直す」と出す。`questions` は、記録の
「まだ分からないこと」への人の答え（鍵は質問の id）。`nodes` の鍵は `名前@ファイル`。
`scenes` は解説の場面に付けたこと（鍵は `解説のファイル#場面の id`）: `hidden`（隠した）・`title`（人が付けた題）・
`verdict: "wrong"` と `comment`（意図と違う、と、どう直してほしいか）。
`verdict` は、人が結論に付けた判断: `trust`（信じる）・`caveats`（条件付きで信じる。`comment` に条件）・`distrust`（信じない。`comment` に理由）。
`lines` は、人がコードの行に書いたメモ（コードの欄の右クリック・Ctrl+K Ctrl+N・Vim のキーなら Space m）。`code` は書いたときの
その行の文で、ファイルが書き換わって行がずれたら、画面は近くの同じ文の行にメモを出す（見つからなければ「ずれ?」と出す）。
`checked` は、概要の「自分で確かめたほうがいい所」で人が「見た」と付けた項目（鍵は項目の文から作ったもの、`text` はその文）。
文が変わると鍵も変わるので、見たあとで理由や数が変わった項目は、見ていないことになる。Markdown のまとめでは `[x]` で出る。
