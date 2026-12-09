// 画面を、ブラウザではなく専用の窓（desktop/ の WebView2 のアプリ）で開く。
// ブラウザの拡張機能は画面の中身を読めるので、外に出せないコードを見るときはこちらを使う。

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WINDOW_EXE = join(ROOT, 'desktop', 'bin', 'Release', 'net10.0-windows', 'AgentFindingsWindow.exe');

export function findWindowExe(env = process.env) {
  const p = env.AGENTFINDINGS_WINDOW || WINDOW_EXE;
  if (process.platform !== 'win32') throw new Error('専用の窓は Windows だけ（WebView2 を使う）');
  if (!existsSync(p)) throw new Error(`専用の窓がまだ無い: ${p}\n  作るには: dotnet build -c Release desktop（.NET 10 の SDK が要る。dotnet --list-sdks で確かめる。止まるときは README の「専用の窓」）`);
  return p;
}

// 窓を開いて、閉じるまで待つ。終了コードを返す
export function openWindow(target, opts = {}) {
  const exe = findWindowExe();
  const args = [target];
  if (opts.title) args.push('--title', opts.title);
  if (opts.check) args.push('--check', resolve(opts.check));
  if (opts.devtools) args.push('--devtools');
  return new Promise((res, rej) => {
    const child = spawn(exe, args, { stdio: 'ignore', windowsHide: false });
    child.on('error', rej);
    child.on('exit', (code) => res(code ?? 1));
  });
}
