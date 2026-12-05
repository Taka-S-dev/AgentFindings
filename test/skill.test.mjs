import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installSkill, skillText } from '../src/skill.mjs';

test('skill: 手順の場所をこのリポジトリに書き換えて入れ、同じなら書かず、変われば更新する', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentfindings-skill-'));
  try {
    const to = join(dir, 'agentfindings');
    const r1 = installSkill(to, 'C:/work/af');
    assert.equal(r1.state, 'new');
    const text = readFileSync(r1.to, 'utf8');
    assert.match(text, /^---\nname: agentfindings/m);
    assert.ok(!text.includes('<AgentFindings の場所>'), '場所の印は残らない');
    assert.match(text, /node C:\/work\/af\/bin\/agentfindings\.mjs/);
    assert.match(text, /C:\/work\/af\/docs\/investigation-format\.md/);
    assert.equal(installSkill(to, 'C:/work/af').state, 'same', '同じなら書かない');
    assert.equal(installSkill(to, 'D:/other').state, 'updated', '場所が変われば更新');
    assert.ok(skillText().includes('/bin/agentfindings.mjs'));
    assert.throws(() => installSkill(''), /入れ先/, '入れ先は必ず渡す');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
