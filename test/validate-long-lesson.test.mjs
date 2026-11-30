// validate-lessons: 長尺の本番（lessons/index.json の longLessonIds。Issue #832）。
// longTrialIds と同じく面数・所要の上限を緩める。保護者画面の注意を空にするのは longTrialIds だけ。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { longIdsOf } from '../tools/lib/validate/index-check.mjs';

const cmd = JSON.parse(readFileSync('lessons/cmd-01-susumu.json', 'utf-8'));
const find = (l, id) => l.steps.find((s) => s.stepId === id);

// 空の8x8盤で最短 dist 手の play を8つ並べた長尺レッスン（steps 11・所要8）。
function longLesson(id) {
  const l = JSON.parse(JSON.stringify(cmd));
  l.lessonId = id;
  l.estimatedMinutes = 8;
  const plays = [4, 4, 5, 5, 6, 6, 7, 7].map((dist, i) => ({
    stepId: `p${i + 1}`,
    kind: 'play',
    grid: { cols: 8, rows: 8 },
    start: { x: 0, y: 7 },
    goal: { x: Math.min(dist, 7), y: 7 - (dist - Math.min(dist, 7)) },
    walls: [],
    allowedCommands: ['up', 'down', 'left', 'right'],
    solution: Array(dist).fill('right'),
    maxCommands: dist + 2,
  }));
  l.steps = [find(l, 's1'), find(l, 't1'), ...plays, find(l, 's2')];
  return l;
}

function run(lists) {
  const dir = mkdtempSync(path.join(tmpdir(), 'vll-'));
  writeFileSync(path.join(dir, 'proto.json'), JSON.stringify(longLesson('proto')));
  writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ units: [{ unitId: 'commands', title: 'めいれい', lessonIds: ['proto'] }], ...lists }));
  const r = spawnSync('node', ['tools/validate-lessons.mjs'], { env: { ...process.env, LESSONS_DIR: dir }, encoding: 'utf-8' });
  return { code: r.status, out: r.stdout };
}

test('longLessonIds に載せた8面のレッスンは合格（longTrialIds と同じ緩和）', () => {
  const r = run({ longLessonIds: ['proto'] });
  assert.equal(r.code, 0, r.out);
});

test('どちらの一覧にも無い8面のレッスンは不合格（従来どおり）', () => {
  const r = run({});
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('盤面の必須'), r.out);
});

test('同じIDを longTrialIds と longLessonIds の両方に置くと不合格', () => {
  const r = run({ longTrialIds: ['proto'], longLessonIds: ['proto'] });
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('longTrialIds にもある'), r.out);
});

test('longLessonIds の形の不正（配列でない・JSONが無い）は不合格', () => {
  assert.ok(run({ longLessonIds: 'proto' }).out.includes('longLessonIds が配列でない'));
  assert.ok(run({ longLessonIds: ['proto', 'ghost'] }).out.includes('"ghost" の lessons/ghost.json が無い'));
});

test('longIdsOf: 2つの一覧の和（文字列だけ・重複なし）', () => {
  assert.deepEqual(longIdsOf({ longTrialIds: ['a', 1], longLessonIds: ['b', 'a'] }), ['a', 'b']);
  assert.deepEqual(longIdsOf({}), []);
});

test('lessons/index.json：#815〜#818 の4本は longLessonIds にあり、longTrialIds に無い（保護者画面の注意を出す）', () => {
  const index = JSON.parse(readFileSync('lessons/index.json', 'utf-8'));
  for (const id of ['switch-07-shuuki-door', 'switch-08-toggle', 'paint-01-nuru', 'cmd-01-susumu-long']) {
    assert.ok(index.longLessonIds.includes(id), `${id} が longLessonIds に無い`);
    assert.ok(!index.longTrialIds.includes(id), `${id} が longTrialIds にある`);
  }
});
