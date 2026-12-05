// draw.io の図（.drawio）を、解説の場面に置ける SVG（図を含めた .drawio.svg）に書き出す。
// 書き出しは手元の draw.io（デスクトップ版）に任せる。外へは通信しない。
// 書き出した .drawio.svg は draw.io でそのまま開いて直せる（保存すると画面が読み直す）。

import { existsSync, statSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, extname, basename, dirname } from 'node:path';

function storeApp() {
  // Microsoft Store から入れた draw.io は WindowsApps の下にある（一覧は読めないので場所を聞く）
  try {
    const p = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', '(Get-AppxPackage -Name draw.io.draw.ioDiagrams).InstallLocation'], { encoding: 'utf8', timeout: 15000, windowsHide: true }).trim();
    return p ? join(p, 'app', 'draw.io.exe') : '';
  } catch {
    return '';
  }
}

export function findDrawio() {
  const env = process.env.AGENTFINDINGS_DRAWIO;
  if (env) {
    if (existsSync(env)) return env;
    throw new Error(`AGENTFINDINGS_DRAWIO の場所に draw.io が無い: ${env}`);
  }
  const list = process.platform === 'win32'
    ? [join(process.env.ProgramFiles || 'C:\\Program Files', 'draw.io', 'draw.io.exe'), join(process.env.LOCALAPPDATA || '', 'Programs', 'draw.io', 'draw.io.exe')]
    : process.platform === 'darwin'
      ? ['/Applications/draw.io.app/Contents/MacOS/draw.io']
      : ['/usr/bin/drawio', '/opt/drawio/drawio', '/snap/bin/drawio'];
  const hit = list.find((p) => p && existsSync(p));
  if (hit) return hit;
  if (process.platform === 'win32') {
    const s = storeApp();
    if (s && existsSync(s)) return s;
  }
  throw new Error('draw.io（デスクトップ版）が見つからない（AGENTFINDINGS_DRAWIO で場所を渡せる）');
}

// a.drawio → a.drawio.svg（同じフォルダ）
export function svgName(file) {
  const ext = extname(file).toLowerCase();
  const stem = ext === '.drawio' || ext === '.xml' ? file.slice(0, -ext.length) : file;
  return `${stem}.drawio.svg`;
}

export function exportDrawio(files, opts = {}) {
  const bin = opts.bin || findDrawio();
  const done = [];
  for (const f of files) {
    const src = resolve(f);
    if (!existsSync(src) || !statSync(src).isFile()) throw new Error(`見つからない: ${f}`);
    const text = readFileSync(src, 'utf8');
    if (!/<mxfile\b|<mxGraphModel\b/.test(text)) throw new Error(`draw.io の図でない: ${f}`);
    const pages = (text.match(/<diagram\b/g) || []).length;
    const outFile = opts.out && files.length === 1 ? resolve(opts.out) : join(dirname(src), basename(svgName(src)));
    // -e: 図を SVG の中に入れる（draw.io で開き直せ、画面が部品の ref を読める）
    execFileSync(bin, ['-x', '-f', 'svg', '-e', '-b', String(opts.border ?? 10), '-o', outFile, src], { stdio: 'pipe', timeout: 120000, windowsHide: true });
    if (!existsSync(outFile) || !statSync(outFile).size) throw new Error(`書き出せなかった: ${f}`);
    done.push({ from: src, to: outFile, pages });
  }
  return done;
}
