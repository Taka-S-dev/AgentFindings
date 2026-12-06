// エージェント向けの手順（skill/SKILL.md）を、エージェントが読む skill のフォルダに入れる。
// 入れるときに「<AgentFindings の場所>」をこのリポジトリの場所に書き換えるので、エージェントはそのままコマンドを打てる。
// 入れ先は、使うエージェントが SKILL.md の形の skill を読むフォルダ（エージェントごとに違うので、必ず渡す）。

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SKILL_SRC = join(ROOT, 'skill', 'SKILL.md');
const PLACE = '<AgentFindings の場所>';

// 入れる中身: 場所を書き換えた SKILL.md。改行は LF にそろえる（Windows の Git が取り出すと CRLF になり、
// 先頭の --- の行を読めないエージェントがある。取り出し方で入れる中身が変わらないように）
export function skillText(root = ROOT) {
  return readFileSync(SKILL_SRC, 'utf8').replace(/\r\n/g, '\n').split(PLACE).join(root.replace(/\\/g, '/'));
}

// 入れる（同じなら書かない）。{ to, state: 'new' | 'updated' | 'same' }
export function installSkill(dir, root = ROOT) {
  if (!dir) throw new Error('入れ先のフォルダを渡す');
  const to = join(dir, 'SKILL.md');
  const text = skillText(root);
  const before = existsSync(to) ? readFileSync(to, 'utf8') : null;
  if (before === text) return { to, state: 'same' };
  mkdirSync(dir, { recursive: true });
  writeFileSync(to, text, 'utf8');
  return { to, state: before === null ? 'new' : 'updated' };
}
