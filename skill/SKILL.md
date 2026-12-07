---
name: agentfindings
description: コードを調べた結果を、人が見て判断できる 1 枚の画面にする。コードを読む CLI の --json の出力と、調査の記録（結論・主張・読んだ範囲・まだ分からないこと）をフォルダに置き、agentfindings で確かめて HTML にする。「図にして」「画面で見せて」「調査をまとめて」「根拠を見せて」と言われたとき、調査が数段の呼び出しにまたがるとき、前のセッションの調査を続けるとき（agentfindings.review.json に人の判断がある）に使う。
---

# agentfindings

調べた結果を、確かさ・打ち切り・未調査・索引の新しさを消さずに見せる。
AgentFindings のリポジトリの `bin/agentfindings.mjs` を Node で動かす（パッケージのインストールは要らない）。
以下の `agentfindings` は `node <AgentFindings の場所>/bin/agentfindings.mjs` のこと。

## 手順

1. 調査ごとにフォルダを作る: `work/<調査の名前>/`
2. 最初に索引の状態を保存する: `<cli> status --json > work/<名前>/status.json`
3. 調べるたびに、出力を `--json` でフォルダに保存する。ファイル名は問いが分かるように
   （`path-ExecInsert-heap_insert.json`、`callers-heap_insert.json`）。コマンドを残したいときは
   `{"agentfindings":"input/1","command":"...","result":<出力>}` と包む
4. 記録を作る: `agentfindings new work/<名前>/investigation.json --title "<問い>"`
5. 記録を書く（形は <AgentFindings の場所>/docs/investigation-format.md）
   - `conclusion` — 結論。`confidence` は使った経路の一番弱い段より強くしない
   - `claims` — 主張を 1 つずつ。`status` を正直に分ける
     - `verified`: 確かめた。`evidence`（ツールの出力に出た file:line）と `how`（何をして確かめたか）を必ず書く
     - `read`: 読んだだけ。読んだことは正しく読めた証明ではない
     - `hypothesis`: 仮説。`open`: 未解決。`refuted`: 違った
   - `reads` — 読んだ範囲（file・start・end・purpose）
   - `questions` — まだ分からないこと。`cuts` — 範囲外にしたこと（ツールの打ち切りとは別）。`next` — 次にやること
6. 確かめる: `agentfindings check work/<名前>`
   - 「確かめた」に根拠が無い、根拠の位置がツールの出力に無い、結論が経路より強い、と言われたら直す
   - 要注意（索引が古いなど）は、直せないなら結論の文にも書く
7. 説明が文字だけでは追いにくいとき（数段の呼び出し、関数ポインタ、データの流れ）は、図解を書く:
   `work/<名前>/explain.json`（形は <AgentFindings の場所>/docs/explain-format.md）。場面ごとに箱・矢印・吹き出し・コードを置く
   - 関数の箱は `ref` で図の関数に結ぶ。両端が結べた矢印だけが、ツールの出力の確かさで描かれる
   - 結べない線は「描いた線（✎）」として出る。呼び出しの証拠にはならないので、呼び出しを示したいなら
     その呼び出しが出る出力を入力に足す
   - 言い切る吹き出しは `claim` で主張に結ぶ。結ばない吹き出しは「確かめていない説明」と出る
   - コードは `file` と `lines` で今のファイルから出す。写した文だけで見せない
   - 行そのものを指して説明するなら、場面に `callouts`（`file`・`lines`・`text`・`quote`・`claim`・`step`）を書く。
     場面を出すとコードの欄のその行の下に吹き出しが出る。`quote` に写した行を書くと、今の行と違えば「行ずれ」になる
   - 配列の中身・構造体の並び・関数の表・head / tail は `array` で描く。1 つの箱は `id[添字]` で指せる
   - 1 つの場面で言うことは 1 つ。それを `point` に 1 行で書く（題の下に大きく出る）。順に見せたいものは `step` で分ける
   - 不具合の原因や処理の分かれ目のように、形が要る図（分岐・スレッドの時系列・期待と実際の比較・状態の
     移り変わり・レーンに分けた流れ）は draw.io で描く。`.drawio` を書き、関数の部品は `<object ref="関数">`、
     言い切る文の部品は `<object claim="c1">` で包む。`agentfindings drawio <図.drawio>` で `.drawio.svg` に書き出し、
     場面に `"drawio": "<図>.drawio.svg"` と書く。1 ファイル 1 ページ。結べない部品・線は描いたものとして出る
   - 動きで見せたい図（流れを再生する・乗せると光る・値が順に変わる）は HTML で描き、場面に `"html": "<図>.html"` と書く。
     関数を表す要素に `data-ref="関数"`、言い切る文の要素に `data-claim="c1"`、順に出す要素に `data-step="2"` を直接書く。
     HTML は外とつながらない枠で動く（通信・外の読み込みはできない）。確かさの印は HTML に描かない（画面が外から重ねる）。
     枠の大きさに合わせて描くが、箱は中身の幅で真ん中に寄せる（欄いっぱいに伸ばさない）。
     画面の明るさは `<html data-af-theme="dark" | "light">` で来るので、色を変数にして暗い画面の色も書く
   - 書いたら `agentfindings shot work/<名前> --root <コード> --step all` で撮る。`layout.json` の `problems`
     （重なり・線の横切り・文の重なり・はみ出し・小さすぎ）を、`move` や書いてある数のとおりに直して撮り直す。
     0 になったら写真を見て、言いたいことが図で伝わるかを確かめる。draw.io の図の場面は置き方を測らないので、
     写真で文字の重なり・線の横切りを見て、`.drawio` を直して書き出し直す。HTML の図の場面も置き方は測らないので、
     `problems`（エラー・はみ出し・結べない `data-ref`）を直し、写真で見せ方を確かめる
8. 見せる: `agentfindings build work/<名前> -o work/<名前>/view.html` で 1 枚の HTML を作り、場所を伝える。
   人が続けて見るなら `agentfindings serve work/<名前>` で、ファイルを足すたびに画面が読み直される。
   外に出せないコードなら、ブラウザではなく `agentfindings open work/<名前>` を勧める（専用の窓。ブラウザの
   拡張機能が中身を読めない）
9. PR やメモに貼るなら: `agentfindings summary work/<名前> -o work/<名前>/summary.md`

## 前の調査を続けるとき

- フォルダの `agentfindings.review.json` を読む。人が `doubt`（疑問）や `wrong`（違う）を付けた主張から見直す
- 同じファイルの `scenes`（キーは `解説のファイル#場面の id`）は、人が解説の場面に付けたこと。
  `verdict: "wrong"` と `comment` の場面は、comment に沿って描き直す。`title` は人が付け直した題なので、
  その言い方に合わせる。`hidden` の場面は、要らないか意図と違うと人が見たもの。消すか、直して見せ直す
  （直したら、その場面の判断は人が画面で外す。エージェントは agentfindings.review.json を書き換えない）
- `verdict` は、人が結論に付けた判断。`distrust`（信じない）や `caveats`（条件付き）の `comment` が、次に直すことの一番の手がかり
- `lines` は、人がコードの行に書いたメモ（`file`・`line`・`code`（書いたときの行の文）・`text`）。人がコードを読んで
  気づいたことなので、関係する主張を見直し、メモが指す行を自分で読む。行がずれていれば `code` の文で探す
- `checked` は、概要の「自分で確かめたほうがいい所」で人が見た項目（`text` がその文）。見ていない項目の根拠を
  先に固めると、人の確認が進む
- 記録の `next` と `questions` から始める
- 記録の `updated` と `log` を更新する

## 守ること

- 根拠の位置は、ツールの出力に出た file:line だけを書く。自分で数えた行を書かない
- 確かさの無い答え（callers など）を、確かなものとして書かない
- 「経路が無い」は「直接の呼び出しでは見えない」と書く
- 画面や記録から、打ち切り・未調査・古い索引の注意を消さない
- 図解の描いた線や吹き出しで、確かめていないことを確かめたように見せない
