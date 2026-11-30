// #400 段1: 判定 API（POST /api/analyze）・検査の抽出・世代番号・打ち切り。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { startEditorServer, runAnalyze, checkAnalyzeInput } from '../tools/editor/serve.mjs';
import { analyzeSpec, switchesMustMatter } from '../tools/editor/validate-worker.mjs';
import { periodicMustMatter, paintMustMatter, itemsMustMatter, iceMustMatter, waterMustMatter, cushionMustMatter } from '../tools/lib/must-matter.mjs';
import { itemsMustMatter as itemsFromStageGen } from '../tools/gen/stage-gen.mjs';
import { createState, nextGeneration, shouldApplyResult } from '../tools/editor/editor-state.js';
import { formatMetrics, ANALYZE_DEBOUNCE_MS } from '../tools/editor/editor-view.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HANG_WORKER = path.join(ROOT, 'test', 'fixtures', 'hang-worker.mjs');

const LINE = { grid: { cols: 3, rows: 1 }, start: { x: 0, y: 0 }, goal: { x: 2, y: 0 } };
const playOf = (lessonFile) => JSON.parse(fs.readFileSync(path.join(ROOT, 'lessons', lessonFile), 'utf8')).steps.find((s) => s.kind === 'play');

function post(port, body, raw = false) {
  return new Promise((resolve, reject) => {
    const data = raw ? body : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path: '/api/analyze', method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
      let s = '';
      res.on('data', (c) => { s += c; });
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(s) }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

test('must-matter: stage-gen の再 export は同じ関数', () => {
  assert.equal(itemsFromStageGen, itemsMustMatter);
});

test('must-matter: 周期ドア・paint は対象外なら matters:true / dist:null', () => {
  assert.deepEqual(periodicMustMatter({ ...LINE, maxCommands: 2 }, 2), { matters: true, dist: null });
  assert.deepEqual(periodicMustMatter({ ...LINE, periodic: [{ x: 1, y: 0, period: 2 }] }, null), { matters: true, dist: null });
  assert.deepEqual(paintMustMatter({ ...LINE }, 2), { matters: true, dist: null });
  assert.deepEqual(iceMustMatter({ ...LINE }), { matters: true, dist: null });
});

test('analyzeSpec: 実レッスンの盤（こおり・かぎ・paint）で必須を判定する', () => {
  const ice = analyzeSpec(playOf('ice-01-suberu.json'));
  assert.equal(ice.clearable, true);
  assert.equal(typeof ice.matters.ice, 'boolean');
  const paint = analyzeSpec(playOf('paint-01-nuru.json'));
  assert.equal(typeof paint.matters.paint, 'boolean');
  const key = analyzeSpec(playOf('key-01-kagi.json'));
  assert.equal(typeof key.matters.keys, 'boolean');
  for (const r of [ice, paint, key]) {
    assert.equal(typeof r.shortest, 'number');
    assert.equal(typeof r.turns, 'number');
  }
});

test('analyzeSpec: 実レッスンの合格盤は messages 無し（validate と同じ向き）', () => {
  for (const f of ['ice-01-suberu.json', 'paint-01-nuru.json', 'key-01-kagi.json', 'switch-01-suicchi.json']) {
    const r = analyzeSpec(playOf(f));
    assert.deepEqual(r.messages, [], f);
  }
});

test('analyzeSpec: スイッチ盤は switches の必須を判定する／無い盤は null', () => {
  const sw = analyzeSpec(playOf('switch-01-suicchi.json'));
  assert.equal(typeof sw.matters.switches, 'boolean');
  assert.equal(analyzeSpec(LINE).matters.switches, null);
  assert.deepEqual(switchesMustMatter({ ...LINE }, 2), { matters: null, messages: [] });
});

// #601: ワープ・水・クッションの必須。必須の盤は review/design/601-602/boards/ の3枚と同じ（help.html §5 の例）。
const OPEN5 = { grid: { cols: 5, rows: 5 }, start: { x: 0, y: 0 }, goal: { x: 2, y: 0 }, walls: [] };
const P = (x, y) => ({ x, y });
const CMDS = ['up', 'down', 'left', 'right'];

test('analyzeSpec: ワープの必須（壁で分けた盤は必須、使わなくても着く盤は飾りで NG）', () => {
  const must = analyzeSpec({ grid: { cols: 5, rows: 5 }, start: P(0, 0), goal: P(4, 4), walls: [0, 1, 2, 3, 4].map((x) => P(x, 2)),
    warps: [{ x: 1, y: 0, pair: 1 }, { x: 3, y: 4, pair: 1 }], allowedCommands: CMDS, maxCommands: 2 });
  assert.equal(must.shortest, 2);
  assert.equal(must.matters.warps, true);
  assert.deepEqual(must.messages, []);
  const deco = analyzeSpec({ ...OPEN5, warps: [{ x: 4, y: 3, pair: 1 }, { x: 4, y: 4, pair: 1 }] });
  assert.equal(deco.matters.warps, false);
  assert.ok(deco.messages.some((m) => m.startsWith('ワープの必須性')));
});

test('analyzeSpec: 水の必須（外すと最短が4手に縮む盤は必須、道に関係ない水は飾りで NG）', () => {
  const board = { grid: { cols: 5, rows: 5 }, start: P(0, 0), goal: P(0, 4), walls: [], water: [0, 1, 2, 3].map((x) => P(x, 2)), bridge: [P(4, 2)], allowedCommands: CMDS, maxCommands: 12 };
  const must = analyzeSpec(board);
  assert.equal(must.shortest, 12);
  assert.equal(must.matters.water, true);
  assert.deepEqual(must.messages, []);
  assert.equal(waterMustMatter({ ...board }, 12).dist, 4);
  const deco = analyzeSpec({ ...OPEN5, water: [P(4, 4)] });
  assert.equal(deco.matters.water, false);
  assert.ok(deco.messages.some((m) => m.startsWith('水の必須性')));
});

test('analyzeSpec: クッションの必須（外すと最短が変わる盤は必須、無関係な隅は飾りで NG）', () => {
  const board = { grid: { cols: 5, rows: 5 }, start: P(0, 0), goal: P(3, 2), walls: [], ice: [1, 2, 3].map((x) => P(x, 0)), cushion: [P(4, 0)], allowedCommands: CMDS, maxCommands: 3 };
  const must = analyzeSpec(board);
  assert.equal(must.shortest, 3);
  assert.equal(must.matters.cushion, true);
  assert.deepEqual(must.messages, []);
  assert.equal(cushionMustMatter(board, 3).dist, 4);
  const deco = analyzeSpec({ ...OPEN5, cushion: [P(4, 4)] });
  assert.equal(deco.matters.cushion, false);
  assert.ok(deco.messages.some((m) => m.startsWith('クッションの必須性')));
});

test('analyzeSpec: maxCommands が無ければ最短手数を使う。曲がる回数は一例', () => {
  const r = analyzeSpec({ grid: { cols: 3, rows: 2 }, start: { x: 0, y: 0 }, goal: { x: 2, y: 1 } });
  assert.equal(r.clearable, true);
  assert.equal(r.shortest, 3);
  assert.equal(typeof r.turns, 'number');
});

test('analyzeSpec: 成り立たない盤は clearable:false + messages', () => {
  const r = analyzeSpec({ ...LINE, walls: [{ x: 1, y: 0 }] });
  assert.equal(r.clearable, false);
  assert.equal(r.shortest, null);
  assert.ok(r.messages.length > 0);
  const tight = analyzeSpec({ ...LINE, maxCommands: 1 });
  assert.equal(tight.clearable, false);
  assert.equal(tight.shortest, 2);
});

test('checkAnalyzeInput: 必須キー・範囲・id・index の検査', () => {
  assert.deepEqual(checkAnalyzeInput({ spec: LINE }), []);
  assert.ok(checkAnalyzeInput(null).length > 0);
  assert.ok(checkAnalyzeInput({}).length > 0);
  assert.ok(checkAnalyzeInput({ spec: { grid: LINE.grid, start: LINE.start } }).length > 0);
  assert.ok(checkAnalyzeInput({ spec: { ...LINE, grid: { cols: 21, rows: 1 } } }).length > 0);
  assert.deepEqual(checkAnalyzeInput({ spec: { ...LINE, grid: { cols: 20, rows: 20 } } }), []);
  assert.ok(checkAnalyzeInput({ spec: LINE, lessonId: '../x' }).length > 0);
  for (const index of [-1, 1.5, '1']) assert.ok(checkAnalyzeInput({ spec: LINE, index }).length > 0, String(index));
});

test('POST /api/analyze: 200 / 400 / 404、実レッスンは読むだけ', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-analyze-'));
  const prev = process.env.LESSONS_DIR;
  process.env.LESSONS_DIR = dir;
  fs.writeFileSync(path.join(dir, 'demo-01.json'), JSON.stringify({ steps: [{ kind: 'play' }, { kind: 'play' }] }));
  const server = await startEditorServer({ port: 0 });
  const { port } = server.address();
  try {
    const ok = await post(port, { spec: LINE });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.status, 'ok');
    assert.equal(ok.json.clearable, true);
    assert.equal(ok.json.shortest, 2);
    assert.deepEqual(ok.json.gradient, []);
    assert.equal((await post(port, { spec: LINE, lessonId: 'demo-01', index: 1 })).status, 200);
    const unsolvable = await post(port, { spec: { ...LINE, walls: [{ x: 1, y: 0 }] } });
    assert.equal(unsolvable.status, 200);
    assert.equal(unsolvable.json.clearable, false);
    assert.equal((await post(port, '{oops', true)).status, 400);
    assert.equal((await post(port, '', true)).status, 400);
    assert.equal((await post(port, { spec: { ...LINE, grid: { cols: 21, rows: 1 } } })).status, 400);
    assert.equal((await post(port, { spec: { grid: LINE.grid } })).status, 400);
    assert.equal((await post(port, { spec: LINE, lessonId: 'nothing-here' })).status, 404);
    assert.equal((await post(port, { spec: LINE, lessonId: '../x' })).status, 400);
    assert.equal((await post(port, { spec: LINE, lessonId: 'demo-01', index: 2 })).status, 400);
    assert.equal((await post(port, { spec: LINE, lessonId: 'demo-01', index: -1 })).status, 400);
  } finally {
    await new Promise((r) => server.close(r));
    if (prev === undefined) delete process.env.LESSONS_DIR; else process.env.LESSONS_DIR = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runAnalyze: 打ち切りは status:timeout で他の値は null', async () => {
  const r = await runAnalyze(LINE, { timeoutMs: 200, workerFile: HANG_WORKER });
  assert.equal(r.status, 'timeout');
  assert.equal(r.clearable, null);
  assert.equal(r.shortest, null);
  assert.equal(r.matters, null);
  assert.equal(r.turns, null);
});

test('POST /api/analyze: 打ち切りは 200 + status:timeout', async () => {
  const server = await startEditorServer({ port: 0, timeoutMs: 200, workerFile: HANG_WORKER });
  try {
    const r = await post(server.address().port, { spec: LINE });
    assert.equal(r.status, 200);
    assert.equal(r.json.status, 'timeout');
    assert.equal(r.json.shortest, null);
  } finally {
    await new Promise((res) => server.close(res));
  }
});

test('世代番号: 後から送った判定があれば古い結果は捨てる', () => {
  const state = createState(LINE);
  const g1 = nextGeneration(state);
  const g2 = nextGeneration(state);
  assert.ok(g2 > g1);
  assert.equal(shouldApplyResult(state, g1), false);
  assert.equal(shouldApplyResult(state, g2), true);
});

test('formatMetrics: 打ち切りは「未判定」でOKに見せない。曲がる回数に「一例」', () => {
  assert.deepEqual(formatMetrics({ status: 'timeout', clearable: null }), ['未判定（時間切れ）']);
  assert.deepEqual(formatMetrics(null), ['判定中…']);
  const lines = formatMetrics({ status: 'ok', clearable: true, shortest: 5, matters: { ice: true, keys: null, paint: false }, turns: 2, messages: ['x'] });
  assert.ok(lines.includes('クリア: できる'));
  assert.ok(lines.includes('最短手数: 5'));
  assert.ok(lines.includes('こおりの必須: 必須'));
  assert.ok(lines.includes('ぬりの必須: 飾り（NG）'));
  assert.ok(!lines.some((l) => l.startsWith('かぎ')));
  assert.ok(lines.includes('曲がる回数（一例）: 2'));
  assert.ok(lines.includes('! x'));
});

test('デバウンスは約300ms／エディタは localStorage を使わない', () => {
  assert.equal(ANALYZE_DEBOUNCE_MS, 300);
  for (const f of ['editor.js', 'editor-view.js', 'editor-state.js', 'serve.mjs', 'validate-worker.mjs']) {
    assert.equal(/localStorage/.test(fs.readFileSync(path.join(ROOT, 'tools', 'editor', f), 'utf8')), false, f);
  }
});

// #287 段3：転がす球（インライン盤。review/design/287/boards の盤③④と同じ中身）
const W = (...xs) => xs.map(([x, y]) => ({ x, y }));
const ROLL3 = {
  grid: { cols: 6, rows: 5 }, start: { x: 0, y: 1 }, goal: { x: 4, y: 4 },
  walls: W([1, 0], [2, 0], [1, 2], [2, 2], [3, 2], [5, 2], [0, 3], [1, 3], [2, 3], [3, 3], [5, 3]),
  rollBalls: W([1, 1], [4, 2]), pits: W([2, 1], [4, 3]), maxCommands: 9,
};
const ROLL4 = {
  grid: { cols: 5, rows: 4 }, start: { x: 0, y: 0 }, goal: { x: 2, y: 3 },
  walls: W([0, 2], [1, 2], [3, 2], [4, 2]), rollBalls: W([2, 1]), pits: W([2, 2]), maxCommands: 7,
};

test('analyzeSpec: 転がす球の盤③はクリアできる・最短7・たまの必須: 必須', () => {
  const r = analyzeSpec(ROLL3);
  assert.equal(r.clearable, true);
  assert.equal(r.shortest, 7);
  assert.equal(r.matters.rollBalls, true);
  assert.deepEqual(r.messages, []);
  assert.deepEqual(formatMetrics(r).slice(0, 3), ['クリア: できる', '最短手数: 7', 'たまの必須: 必須']);
});

test('analyzeSpec: 転がす球の盤④は「詰みの検査」NG', () => {
  const r = analyzeSpec(ROLL4);
  assert.ok(r.messages.some((m) => m.startsWith('詰みの検査')), r.messages.join('|'));
});

test('runAnalyze: signal を abort すると安全弁を待たず status:aborted で返る（事前 abort でも即返る。#847）', async () => {
  const ac = new AbortController();
  const t0 = Date.now();
  const p = runAnalyze(LINE, { timeoutMs: 60000, workerFile: HANG_WORKER, signal: ac.signal });
  setTimeout(() => ac.abort(), 100);
  assert.deepEqual(await p, { status: 'aborted' });
  assert.ok(Date.now() - t0 < 5000, 'タイムアウト(60秒)を待たずに返る');
  const pre = new AbortController();
  pre.abort();
  assert.deepEqual(await runAnalyze(LINE, { timeoutMs: 60000, workerFile: HANG_WORKER, signal: pre.signal }), { status: 'aborted' });
});
