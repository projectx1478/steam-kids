// 向きを絞った面（allowedCommands が上下左右の一部）の最短手数（#818）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shortestSteps, shortestOfStep, allowedDirections, boardSpec } from '../js/engine-grid.js';

const lesson = JSON.parse(readFileSync('lessons/cmd-01-susumu-long.json', 'utf-8'));
const p8 = lesson.steps.find((s) => s.stepId === 'p8');

test('allowedDirections: 向きだけを上下左右の順で返し、指定なし・向きなしは上下左右', () => {
  assert.deepEqual(allowedDirections({ allowedCommands: ['right', 'up', 'down'] }), ['up', 'down', 'right']);
  assert.deepEqual(allowedDirections({}), ['up', 'down', 'left', 'right']);
  assert.deepEqual(allowedDirections({ allowedCommands: [] }), ['up', 'down', 'left', 'right']);
});

test('shortestSteps: commands を省略すると上下左右（従来どおり）', () => {
  assert.equal(shortestSteps(boardSpec(p8)), 8);
});

test('shortestOfStep: 「ひだり」の無い面は、ひだりを使わない最短で判定する（10手で解いても「もっと みじかく」にならない）', () => {
  assert.deepEqual(p8.allowedCommands, ['up', 'right', 'down']);
  assert.equal(shortestOfStep(p8), 10);
  assert.equal(p8.solution.length, 10);
  assert.ok(!p8.solution.includes('left'));
});
