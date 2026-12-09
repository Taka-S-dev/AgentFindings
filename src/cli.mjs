// agentfindings のコマンド。

import { writeFileSync, existsSync, mkdirSync, statSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { collectInputs, modelFromInputs, renderHTML, packageVersion } from './build.mjs';
import { startServer, startServerOnPorts } from './serve.mjs';
import { findWindowExe, openWindow } from './window.mjs';
import { shootExplain, parseList } from './shot.mjs';
import { exportDrawio } from './drawio.mjs';
import { modelToMarkdown, freshnessLine, trustLine } from '../core/markdown.js';
import { investigationSkeleton } from '../core/investigation.js';
import { installSkill, skillText } from './skill.mjs';
import { cleanSession, SESSION_EXT } from '../core/session.js';

const HELP = `agentfindings ${packageVersion()} — コードを調べた結果を、人が見て判断できる 1 枚の画面にする（短く afind でも動く）

使い方:
  agentfindings build <入力...> [-o out.html] [--title T] [--root DIR] [--editor TPL]
      入力（ファイルかフォルダ）を読んで、外へ通信しない 1 枚の HTML を書く。
      入力を省くと、ファイルを落として読む空の画面を書く。
  agentfindings check <入力...> [--json] [--strict]
      入力と調査の記録を確かめる。要注意があれば終了コード 1（--strict なら注意でも 1）。
  agentfindings summary <入力...> [-o out.md]
      まとめを Markdown で書く（確かさ・打ち切り・索引の新しさを含む）。
  agentfindings serve <フォルダ> [--port N] [--title T] [--root DIR]
      フォルダを見張り、変わったら画面を読み直す。127.0.0.1 でだけ待ち受ける。
      画面で付けた人の判断は <フォルダ>/agentfindings.review.json に保存する。
      フォルダの 1 段下に入力の入ったフォルダがあれば、それぞれを 1 つの調査として画面上のタブに出す
      （フォルダを足すとタブが増える。Alt+1〜9 か Ctrl+PageUp / PageDown で切り替え）。
  agentfindings open <page.html | フォルダ | 保存したセッション.afsession.json> [--title T] [--check 出力フォルダ]
      ブラウザではなく専用の窓（WebView2）で開く。拡張機能は入らず、外へ通信しない。
      フォルダなら serve と同じく見張って読み直し、窓を閉じるとサーバーも止まる。
      serve と open（フォルダ）は --root にコードのフォルダを渡すと、図の下のコードの欄で本文を読み、
      関数名から定義へ移れる（定義はそのフォルダの tags か GTAGS から引く）。
      --check は各タブの写真とエラー・止めた通信を書いて閉じる（何かあれば終了コード 1）。
  agentfindings shot <フォルダ> [-o 出力フォルダ] [--root DIR] [--inv ID] [--explain N] [--scene 1,3] [--step all|N]
                 [--size 1400x900] [--theme dark|light] [--strict]
      解説（図解）を場面ごとに写真（PNG）にし、置き方の数字を layout.json に書く。
      置いた物の位置と大きさ、重なり・線の横切り・文の重なり・はみ出し・全体を出したときの倍率を、
      at・size と同じ単位で返す。座標を直して撮り直す、を繰り返すためのもの。
      手元の Chrome か Edge を画面を出さずに使う（拡張機能なし・使い捨てのプロファイル・自分のサーバー以外へ通信しない）。
      --step は既定で各場面の最後の手順だけ。--strict なら注意が 1 つでもあれば終了コード 1。
  agentfindings drawio <図.drawio...> [-o 出力.drawio.svg]
      draw.io の図を、解説の場面に置ける SVG（図を含めた .drawio.svg）に書き出す。手元の draw.io を使う。
      部品に付けた ref（関数）と claim（主張）を画面が読み、図の関数・主張に結ぶ。
      書き出した .drawio.svg は draw.io で開いて直せる。
  agentfindings new <記録.json> [--title T] [--question Q] [--example]
      調査の記録のひな形を書く（既にあれば書かない）。--example なら、主張・根拠・読んだ範囲などの
      書き方の例を 1 件ずつ入れる（「（例）」で始まる。残っていると check が知らせる）。
  agentfindings skill install <フォルダ>
      エージェント向けの手順（調査の記録の書き方・確かめ方）を、使うエージェントが skill を読むフォルダに入れる
      （<フォルダ>/SKILL.md）。手順の中のコマンドと文書の場所は、このリポジトリの場所に書き換える。
      リポジトリを更新したら、もう一度実行すると手順も新しくなる。
  agentfindings skill show
      入れる手順を表示する（入れずに中身だけ見る）。

入力にできるもの:
  コードを読む CLI の --json の出力（callers / callees / path / path --all / context /
  impact / impact --diff / refs / logsite / structure / status）、--format mermaid の出力、
  調査の記録（"agentfindings": "investigation/1"）、人の判断（"agentfindings": "review/1"）。
  { "agentfindings": "input/1", "command": "...", "result": {...} } と包むと、コマンドも残る。

--editor の例: "vscode://file/{path}:{line}"（既定）。{path} はルートから組み立てた絶対パス。
`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o' || a === '--out') args.out = argv[++i];
    else if (a === '--title') args.title = argv[++i];
    else if (a === '--root') args.root = argv[++i];
    else if (a === '--editor') args.editor = argv[++i];
    else if (a === '--port') args.port = Number(argv[++i]);
    else if (a === '--question') args.question = argv[++i];
    else if (a === '--check') args.check = argv[++i];
    else if (a === '--inv') args.inv = argv[++i];
    else if (a === '--explain') args.explain = argv[++i];
    else if (a === '--scene') args.scene = argv[++i];
    else if (a === '--step') args.step = argv[++i];
    else if (a === '--size') args.size = argv[++i];
    else if (a === '--theme') args.theme = argv[++i];
    else if (a === '--devtools') args.devtools = true;
    else if (a === '--json') args.json = true;
    else if (a === '--strict') args.strict = true;
    else if (a === '--force') args.force = true;
    else if (a === '--example') args.example = true;
    else if (a === '-h' || a === '--help') args.help = true;
    else if (a === '-v' || a === '--version') args.version = true;
    else if (a.startsWith('-') && a !== '-') throw new Error(`知らない引数: ${a}`);
    else args._.push(a);
  }
  return args;
}

function ensureDir(file) {
  const d = dirname(resolve(file));
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
}

function printSummary(model, out) {
  out(`${model.title}`);
  out(`  ${freshnessLine(model)}`);
  out(`  ${trustLine(model)}`);
  const errs = model.lint.filter((l) => l.level === 'error');
  const warns = model.lint.filter((l) => l.level === 'warn');
  for (const l of errs) out(`  要注意: ${l.text}`);
  for (const l of warns) out(`  注意: ${l.text}`);
}

export async function main(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(s + '\n'));
  const err = io.err || ((s) => process.stderr.write(s + '\n'));
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(e.message);
    return 2;
  }
  const cmd = args._.shift();
  if (args.version) {
    out(packageVersion());
    return 0;
  }
  if (!cmd || args.help || cmd === 'help') {
    out(HELP);
    return cmd || args.help ? 0 : 2;
  }
  try {
    switch (cmd) {
      case 'build': {
        const file = args.out || 'agentfindings.html';
        const inputs = args._.length ? collectInputs(args._) : [];
        const model = inputs.length ? modelFromInputs(inputs, { title: args.title, root: args.root }) : null;
        const html = renderHTML(model, { editor: args.editor || '' });
        ensureDir(file);
        writeFileSync(file, html, 'utf8');
        if (model) printSummary(model, err);
        err(`書いた: ${resolve(file)}（${(html.length / 1024).toFixed(0)} KB、入力 ${inputs.length} 個）`);
        return 0;
      }
      case 'check': {
        if (!args._.length) throw new Error('入力を 1 つ以上渡す');
        const inputs = collectInputs(args._);
        const model = modelFromInputs(inputs, { title: args.title, root: args.root });
        if (args.json) out(JSON.stringify({ title: model.title, freshness: model.freshness.state, trust: model.trust, lint: model.lint, docs: model.docs.map((d) => ({ name: d.name, kind: d.kind })) }, null, 2));
        else {
          printSummary(model, out);
          for (const l of model.lint.filter((x) => x.level === 'info')) out(`  案内: ${l.text}`);
          for (const d of model.docs) out(`  入力: ${d.name}（${d.kind}）${d.title ? ' ' + d.title : ''}`);
        }
        const bad = model.lint.some((l) => l.level === 'error') || (args.strict && model.lint.some((l) => l.level === 'warn'));
        return bad ? 1 : 0;
      }
      case 'summary': {
        if (!args._.length) throw new Error('入力を 1 つ以上渡す');
        const model = modelFromInputs(collectInputs(args._), { title: args.title, root: args.root });
        const md = modelToMarkdown(model);
        if (args.out) {
          ensureDir(args.out);
          writeFileSync(args.out, md, 'utf8');
          err(`書いた: ${resolve(args.out)}`);
        } else out(md);
        return 0;
      }
      case 'serve': {
        const dir = args._[0] || '.';
        const s = await startServer(dir, { port: args.port ?? 4319, title: args.title, root: args.root, editor: args.editor, log: err });
        err(`見張っている: ${resolve(dir)}`);
        err(`開く: ${s.url}  （止めるには Ctrl+C）`);
        await new Promise(() => {});
        return 0;
      }
      case 'open': {
        const target = args._[0];
        if (!target) throw new Error('開く HTML かフォルダを渡す');
        if (!existsSync(target)) throw new Error(`無い: ${target}`);
        findWindowExe();
        const wopts = { title: args.title, check: args.check, devtools: args.devtools };
        // 保存したセッション（*.afsession.json）: その中のフォルダとコードのフォルダで開き、見ていた状態から続ける
        let folder = target;
        let session = null;
        if (!statSync(target).isDirectory() && target.toLowerCase().endsWith(SESSION_EXT)) {
          try {
            session = cleanSession(JSON.parse(readFileSync(target, 'utf8').replace(/^\uFEFF/, '')));
          } catch {
            session = null;
          }
          if (!session) throw new Error(`セッションのファイルとして読めない: ${target}`);
          if (!session.folder || !existsSync(session.folder) || !statSync(session.folder).isDirectory()) throw new Error(`セッションのフォルダが無い: ${session.folder || '（書かれていないか、この PC の中の場所でない。ネットワークの場所は開かない）'}`);
          folder = session.folder;
        } else if (!statSync(target).isDirectory()) return await openWindow(resolve(target), wopts);
        // ポートは決まった順に試す（開くたびに変わると、画面の設定を覚えられない）。--port を渡せばそれだけ
        const root = args.root || (session && session.root && existsSync(session.root) ? session.root : undefined);
        const sopts = { title: args.title, root, editor: args.editor, session, log: err };
        const s = args.port != null ? await startServer(folder, { ...sopts, port: args.port }) : await startServerOnPorts(folder, sopts);
        err(`見張っている: ${resolve(folder)}（窓を閉じると止まる）${session ? `。${session.saved ? new Date(session.saved).toLocaleString('ja-JP') : ''} に保存したセッションから続ける` : ''}`);
        try {
          return await openWindow(s.url, wopts);
        } finally {
          s.close();
        }
      }
      case 'shot': {
        const dir = args._[0];
        if (!dir) throw new Error('解説の入ったフォルダを渡す');
        if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`フォルダでない: ${dir}`);
        let width;
        let height;
        if (args.size) {
          const m = /^(\d+)x(\d+)$/.exec(args.size);
          if (!m) throw new Error('--size は 1400x900 のように書く');
          [width, height] = [Number(m[1]), Number(m[2])];
        }
        if (args.theme && !['dark', 'light'].includes(args.theme)) throw new Error('--theme は dark か light');
        const steps = !args.step || args.step === 'last' ? 'last' : args.step === 'all' ? 'all' : parseList(args.step);
        const r = await shootExplain(dir, { inv: args.inv, explain: args.explain, scenes: parseList(args.scene), steps, out: args.out, width, height, theme: args.theme, root: args.root, title: args.title, log: out });
        out(`書いた: ${r.layoutFile}（写真 ${r.shots.length} 枚、注意 ${r.problems}）`);
        for (const e of r.errors) err(`画面のエラー: ${e}`);
        for (const u of r.blockedRequests) err(`止めた通信: ${u}`);
        return r.errors.length || r.blockedRequests.length || (args.strict && r.problems) ? 1 : 0;
      }
      case 'drawio': {
        if (!args._.length) throw new Error('書き出す .drawio を渡す');
        if (args._.length > 1 && args.out) throw new Error('-o はファイルが 1 つのときだけ使える');
        for (const r of exportDrawio(args._, { out: args.out })) {
          out(`書いた: ${r.to}`);
          if (r.pages > 1) err(`注意: ${r.from} はページが ${r.pages} 枚ある。解説に出るのは 1 枚目だけ`);
        }
        return 0;
      }
      case 'new': {
        const file = args._[0];
        if (!file) throw new Error('書くファイルの名前を渡す');
        if (existsSync(file) && !args.force) throw new Error(`${file} は既にある（上書きするなら --force）`);
        ensureDir(file);
        writeFileSync(file, JSON.stringify(investigationSkeleton(args.title, args.question, { example: !!args.example }), null, 2) + '\n', 'utf8');
        err(`書いた: ${resolve(file)}`);
        return 0;
      }
      case 'skill': {
        const sub = args._[0] || 'show';
        if (sub === 'show') {
          out(skillText());
          return 0;
        }
        if (sub !== 'install') throw new Error('skill install <フォルダ> か skill show');
        if (!args._[1]) throw new Error('入れ先のフォルダを渡す（使うエージェントが skill を読むフォルダ）');
        const r = installSkill(resolve(args._[1]));
        err(r.state === 'same' ? `変わっていない: ${r.to}` : `${r.state === 'new' ? '入れた' : '更新した'}: ${r.to}`);
        return 0;
      }
      default:
        err(`知らないコマンド: ${cmd}\n`);
        out(HELP);
        return 2;
    }
  } catch (e) {
    err(`agentfindings: ${e && e.message ? e.message : e}`);
    return 1;
  }
}
