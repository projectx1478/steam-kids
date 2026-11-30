// 盤面エディタ用の開発サーバー（開発者用・手元専用）。実行: npm run editor
// - 127.0.0.1 のみに bind（0.0.0.0 等は起動時に拒否）。既定 port 5173、環境変数 EDITOR_PORT で上書き（整数 1〜65535）
// - 配信は tools/editor/ 配下と js/ 配下の .js、ためしあそび用の子ども画面（許可リスト・読み取り専用）のみ。`..` を含むパスは 404
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { execFile } from 'node:child_process';
import { formatLesson } from '../gen-stages.mjs';
import { shortestSteps, shortestChips, boardSpec } from '../../js/engine-grid.js';
import { checkStageGen } from '../lib/validate/stagegen.mjs';
import { longIdsOf } from '../lib/validate/index-check.mjs';
import { createPublisher } from './publish.mjs';

export const EDITOR_HOST = '127.0.0.1';
export const DEFAULT_PORT = 5173;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EDITOR_DIR = path.join(ROOT, 'tools', 'editor');
const JS_DIR = path.join(ROOT, 'js');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

export function parsePort(value) {
  if (value === undefined || value === '') return DEFAULT_PORT;
  const s = String(value);
  if (!/^\d+$/.test(s)) throw new Error(`EDITOR_PORT は整数 1〜65535 で指定してください: ${s}`);
  const n = Number(s);
  if (n < 1 || n > 65535) throw new Error(`EDITOR_PORT は整数 1〜65535 で指定してください: ${s}`);
  return n;
}

// URL のパスを配信するファイルの絶対パスにする。配信対象外なら null（404）。
export function resolveRequest(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes('..') || p.includes('\\') || p.includes('\0')) return null;
  if (p === '/') p = '/index.html';
  // 盤面部品（renderGrid 等）が使うクラスの定義。ルートの style.css（生成物）だけを読み取り専用で返す
  if (p === '/style.css') return path.join(ROOT, 'style.css');
  // 「ためしあそび」（#403）用の子ども画面の読み取り専用配信。許可リスト方式（/js/ と /style.css は既存）。
  // 入口は /play.html（ルート index.html の内容）。/ と /index.html はエディタのまま。
  if (p === '/play.html') return path.join(ROOT, 'index.html');
  if (p === '/app.js') return path.join(ROOT, 'app.js');
  if (p === '/fonts/mplusrounded1c-800.woff2') return path.join(ROOT, 'fonts', 'mplusrounded1c-800.woff2');
  if (/^\/lessons\/[A-Za-z0-9_-]+\.json$/.test(p)) return path.join(ROOT, p.slice(1));
  if (p.startsWith('/js/')) {
    if (!p.endsWith('.js')) return null;
    const file = path.resolve(JS_DIR, p.slice('/js/'.length));
    return file.startsWith(JS_DIR + path.sep) ? file : null;
  }
  const file = path.resolve(EDITOR_DIR, '.' + p);
  return file.startsWith(EDITOR_DIR + path.sep) ? file : null;
}

export const ANALYZE_TIMEOUT_MS = 10_000; // 判定の打ち切り（仮置き。#389 子A の実測後に見直す）
const WORKER_FILE = path.join(EDITOR_DIR, 'validate-worker.mjs');
const BODY_MAX_BYTES = 1_000_000;
const ID_RE = /^[a-z0-9-]+$/;
const MAX_GRID = 20; // checkBoard の上限と同じ

const isPoint = (p) => !!p && Number.isInteger(p.x) && Number.isInteger(p.y);

// 判定 API の入力検査。問題があれば messages（空なら OK）。
export function checkAnalyzeInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return ['body は {spec, lessonId?, index?} の JSON オブジェクトにしてください'];
  const { spec, lessonId, index } = body;
  const out = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return ['spec（盤面 JSON）がありません'];
  const g = spec.grid;
  if (!g || typeof g !== 'object') out.push('spec.grid がありません');
  else if (!Number.isInteger(g.cols) || !Number.isInteger(g.rows) || g.cols < 1 || g.rows < 1 || g.cols > MAX_GRID || g.rows > MAX_GRID) {
    out.push(`spec.grid は 1〜${MAX_GRID} の整数の cols×rows にしてください`);
  }
  if (!isPoint(spec.start)) out.push('spec.start（{x,y}）がありません');
  if (!isPoint(spec.goal)) out.push('spec.goal（{x,y}）がありません');
  if (lessonId !== undefined && (typeof lessonId !== 'string' || !ID_RE.test(lessonId))) out.push('lessonId は ^[a-z0-9-]+$ にしてください');
  if (index !== undefined && !(Number.isInteger(index) && index >= 0)) out.push('index は 0 以上の整数にしてください');
  return out;
}

// spec を worker_threads で判定する。timeoutMs を超えたら打ち切り、status:'timeout'（他の値は null）。
// signal を abort すると worker を止めて status:'aborted'（#847。接続が切れた判定を走らせ続けない）。
export function runAnalyze(spec, { timeoutMs = ANALYZE_TIMEOUT_MS, workerFile = WORKER_FILE, signal } = {}) {
  return new Promise((resolve) => {
    const worker = new Worker(workerFile, { workerData: { spec } });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(value);
    };
    const timer = setTimeout(() => finish({ status: 'timeout', clearable: null, shortest: null, matters: null, turns: null, gradient: [], messages: [] }), timeoutMs);
    worker.once('message', (m) => {
      if (m && m.ok) finish({ status: 'ok', gradient: [], ...m.result });
      else finish({ status: 'ok', clearable: false, shortest: null, matters: null, turns: null, gradient: [], messages: [`判定中にエラー: ${m && m.error}`] });
    });
    worker.once('error', (e) => finish({ status: 'ok', clearable: false, shortest: null, matters: null, turns: null, gradient: [], messages: [`判定中にエラー: ${e.message}`] }));
    if (signal) {
      if (signal.aborted) finish({ status: 'aborted' });
      else signal.addEventListener('abort', () => finish({ status: 'aborted' }), { once: true });
    }
  });
}

// 考えどころ K1〜K3（#782）。/api/analyze とは別の worker・別の時間（既存の10秒判定を遅らせないため）。
export const KANGAE_TIMEOUT_MS = 16_000; // kangaedokoro 自身の打ち切り（15秒）より少し長く取る
const KANGAE_WORKER_FILE = path.join(EDITOR_DIR, 'kangae-worker.mjs');
const kangaeError = (msg) => ({ value: null, reason: `判定中にエラー: ${msg}` });

// spec を worker_threads で判定する。timeoutMs を超えたら打ち切り { status:'timeout' }、それ以外は { status:'ok', k1, k2, k3 }。
// signal を abort すると worker を止めて { status:'aborted' }（#847）。
export function runKangae(spec, { kangaeTimeoutMs = KANGAE_TIMEOUT_MS, kangaeWorkerFile = KANGAE_WORKER_FILE, signal } = {}) {
  return new Promise((resolve) => {
    const worker = new Worker(kangaeWorkerFile, { workerData: { spec } });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(value);
    };
    const failed = (msg) => finish({ status: 'ok', k1: kangaeError(msg), k2: kangaeError(msg), k3: kangaeError(msg) });
    const timer = setTimeout(() => finish({ status: 'timeout' }), kangaeTimeoutMs);
    worker.once('message', (m) => {
      if (m && m.ok) finish({ status: 'ok', ...m.result });
      else failed(m && m.error);
    });
    worker.once('error', (e) => failed(e.message));
    if (signal) {
      if (signal.aborted) finish({ status: 'aborted' });
      else signal.addEventListener('abort', () => finish({ status: 'aborted' }), { once: true });
    }
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_MAX_BYTES) { resolve(null); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

// 勾配（難易度の順序）。validate-lessons.mjs の「難易度の順序」検査と同じ規則・文言：最短手数が前の面より短ければ警告（同じ最短は許す）。
// 編集中の面（steps の index 番目を spec で置き換えたもの）を、前後の play と比べる。下書きは比べない。
// repeatBox の面は箱なしの最短のみ。groupRepeats の面と通常の面は混ぜない（種類が違う隣は比べない）。
// 戻り値 { gradient:[{lessonId,index,shortest,ok}], messages }。gradient は前・編集中・後の順で、ok は直前の面より短くないこと。
// 前後の面の最短手数の記憶（#847）。同じ面を編集のたびに計算し直さない（メインスレッドで同期計算するため）。キーは種類＋面の JSON。上限を超えたら古い順に消す。
const DIST_CACHE_MAX = 256;
const distCache = new Map();

export function computeGradient({ lessonId, index, steps, spec, shortest }) {
  const none = { gradient: [], messages: [] };
  if (!Array.isArray(steps) || !Number.isInteger(index) || index < 0 || index >= steps.length) return none;
  if (typeof shortest !== 'number' || shortest === Infinity) return none;
  const grouped = !!spec.groupRepeats;
  const distOf = (play) => {
    if (!play || typeof play !== 'object') return null;
    const key = `${grouped ? 'g' : 'p'}:${JSON.stringify(play)}`;
    if (distCache.has(key)) return distCache.get(key);
    const d = distOfUncached(play);
    distCache.set(key, d);
    if (distCache.size > DIST_CACHE_MAX) distCache.delete(distCache.keys().next().value);
    return d;
  };
  const distOfUncached = (play) => {
    if (!play || !play.start || !play.goal || !play.grid || !play.grid.cols || !play.grid.rows) return null;
    if (!!play.groupRepeats !== grouped) return null;
    const board = boardSpec({ ...play, allowedCommands: play.allowedCommands ?? ['up', 'down', 'left', 'right'] });
    const d = grouped ? shortestChips(board) : shortestSteps(board);
    return d === Infinity ? null : d;
  };
  const neighbor = (from, dir) => {
    for (let i = from + dir; i >= 0 && i < steps.length; i += dir) {
      if (steps[i] && steps[i].kind === 'play') return i;
    }
    return -1;
  };
  const labelOf = (i, step) => (step && step.stepId) || `index=${i}`;
  const entries = [];
  const prevI = neighbor(index, -1);
  const nextI = neighbor(index, 1);
  if (prevI >= 0) { const d = distOf(steps[prevI]); if (d !== null) entries.push({ i: prevI, shortest: d, label: labelOf(prevI, steps[prevI]) }); }
  entries.push({ i: index, shortest, label: (spec && spec.stepId) || labelOf(index, steps[index]) });
  if (nextI >= 0) { const d = distOf(steps[nextI]); if (d !== null) entries.push({ i: nextI, shortest: d, label: labelOf(nextI, steps[nextI]) }); }
  const messages = [];
  const gradient = entries.map((e, k) => {
    const prev = k > 0 ? entries[k - 1] : null;
    const ok = !prev || !(e.shortest < prev.shortest);
    if (!ok) {
      messages.push(`難易度の順序: stepId="${e.label}" の最短(${e.shortest})がstepId="${prev.label}"の最短(${prev.shortest})より短い（ステージが進むほど難易度は非減少である必要がある）`);
    }
    return { lessonId, index: e.i, shortest: e.shortest, ok };
  });
  return { gradient, messages };
}

// POST /api/analyze。400（壊れた入力・上限超過）／404（lessonId なし）／200。
async function handleAnalyze(req, res, opts) {
  const raw = await readBody(req);
  if (raw === null) return sendJson(res, 400, { messages: ['body が大きすぎます'] });
  let body;
  try { body = JSON.parse(raw); } catch { return sendJson(res, 400, { messages: ['JSON として読めません'] }); }
  const problems = checkAnalyzeInput(body);
  if (problems.length > 0) return sendJson(res, 400, { messages: problems });
  const { lessonId, index } = body;
  let steps = null;
  if (lessonId !== undefined) {
    try {
      const lessonsDir = process.env.LESSONS_DIR || path.join(ROOT, 'lessons');
      steps = JSON.parse((await readOverlay(lessonsDir, publishDirOf(opts), `${lessonId}.json`)).raw).steps;
    } catch { return sendJson(res, 404, { messages: [`lessonId=${lessonId} のレッスンがありません`] }); }
    if (index !== undefined && !(Array.isArray(steps) && index < steps.length)) return sendJson(res, 400, { messages: ['index が範囲外です'] });
  }
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  const result = await runAnalyze(body.spec, { ...opts, signal: ac.signal });
  if (result.status === 'aborted') return; // 接続はもう無い
  if (result.status === 'ok' && steps && index !== undefined) {
    const g = computeGradient({ lessonId, index, steps, spec: body.spec, shortest: result.shortest });
    result.gradient = g.gradient;
    result.messages = [...(result.messages || []), ...g.messages];
  }
  sendJson(res, 200, result);
}

// POST /api/kangae。入力検査は /api/analyze と同じ（lessonId・index は使わない）。400／200。
async function handleKangae(req, res, opts) {
  const raw = await readBody(req);
  if (raw === null) return sendJson(res, 400, { messages: ['body が大きすぎます'] });
  let body;
  try { body = JSON.parse(raw); } catch { return sendJson(res, 400, { messages: ['JSON として読めません'] }); }
  const problems = checkAnalyzeInput(body);
  if (problems.length > 0) return sendJson(res, 400, { messages: problems });
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  const result = await runKangae(body.spec, { ...opts, signal: ac.signal });
  if (result.status === 'aborted') return; // 接続はもう無い
  sendJson(res, 200, result);
}

// ---- たたき台の生成（#401 段1）。stageGen（docs/lesson-schema.md）から候補盤を出す ----
export const GENERATE_TIMEOUT_MS = 60_000; // 生成の安全弁。結果は探索量（GEN_ABORTED）で決め、時間では決めない
export const GENERATE_COUNT_DEFAULT = 4;
export const GENERATE_COUNT_MAX = 6;
const GENERATE_WORKER_FILE = path.join(EDITOR_DIR, 'generate-worker.mjs');
const GENERATE_BODY_KEYS = ['stageGen', 'count', 'seed'];
// エディタが受け取る stageGen のキー・ギミック（ver・stages・keepHandwritten・keyMode は受け取らない）
const GENERATE_SG_KEYS = ['grid', 'walls', 'gimmicks', 'teach', 'shortestPath', 'minTurns', 'allowedCommands', 'seedBase', 'base'];
const GENERATE_GIMMICKS = ['items', 'ice', 'keys', 'cushion', 'switches', 'warps', 'periodic', 'paint', 'water', 'rollBalls'];

// stageGen.base（土台の盤。/api/generate の要求専用でレッスン JSON には書かない）の入力検査。問題があれば messages（空なら OK）。
// 形：{grid:{cols,rows}（3〜20 の整数）, water?, bridge?, walls?（{x,y} の配列）}。stageGen は base 以外のキーとの併用検査用。
const BASE_KEYS = ['grid', 'water', 'bridge', 'walls', 'start'];
export function checkGenerateBase(base, stageGen = {}) {
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(base)) return ['stageGen.base はオブジェクトにしてください'];
  const out = [];
  for (const k of Object.keys(base)) if (!BASE_KEYS.includes(k)) out.push(`stageGen.base の ${k} は受け付けません`);
  const dim = (v) => Number.isInteger(v) && v >= 3 && v <= 20;
  if (!isObj(base.grid) || !dim(base.grid.cols) || !dim(base.grid.rows)
    || Object.keys(base.grid).some((k) => k !== 'cols' && k !== 'rows')) {
    out.push('stageGen.base.grid は {cols, rows}（どちらも 3〜20 の整数）にしてください');
    return out;
  }
  if ('grid' in stageGen) out.push('stageGen.base と stageGen.grid は同時に指定できません（盤の大きさは base.grid で決まります）');
  const gim = isObj(stageGen.gimmicks) ? stageGen.gimmicks : {};
  for (const k of ['water', 'paint']) if (k in gim) out.push(`stageGen.base と gimmicks.${k} は同時に指定できません`);
  const { cols, rows } = base.grid;
  const lists = {};
  const seen = new Map();
  let shapeOk = true;
  for (const k of ['water', 'bridge', 'walls']) {
    const v = base[k] ?? [];
    if (!Array.isArray(v)) { out.push(`stageGen.base.${k} は {x,y} の配列にしてください`); shapeOk = false; continue; }
    lists[k] = v;
    const own = new Set();
    for (const p of v) {
      if (!isObj(p) || !Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x < 0 || p.y < 0 || p.x >= cols || p.y >= rows) {
        out.push(`stageGen.base.${k} に盤の外か形の誤りの座標があります: ${JSON.stringify(p)}`);
        shapeOk = false;
        continue;
      }
      const key = `${p.x},${p.y}`;
      if (own.has(key)) out.push(`stageGen.base.${k} に重複の座標があります: ${key}`);
      else if (seen.has(key)) out.push(`stageGen.base の ${seen.get(key)} と ${k} が同じマスに重なっています: ${key}`);
      own.add(key);
      if (!seen.has(key)) seen.set(key, k);
    }
  }
  if ('start' in base) {
    const s = base.start;
    if (!isObj(s) || !Number.isInteger(s.x) || !Number.isInteger(s.y) || s.x < 0 || s.y < 0 || s.x >= cols || s.y >= rows
      || Object.keys(s).some((k) => k !== 'x' && k !== 'y')) {
      out.push(`stageGen.base.start は盤の中の {x, y}（整数）にしてください: ${JSON.stringify(s)}`);
      shapeOk = false;
    }
  }
  if (!shapeOk) return out;
  const water = new Set(lists.water.map((p) => `${p.x},${p.y}`));
  for (const p of lists.bridge) {
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => water.has(`${p.x + dx},${p.y + dy}`));
    if (!near) out.push(`stageGen.base.bridge の ${p.x},${p.y} の上下左右に水がありません`);
  }
  const blocked = new Set([...water, ...lists.walls.map((p) => `${p.x},${p.y}`)]);
  const land = [];
  for (let y = 0; y < rows; y += 1) for (let x = 0; x < cols; x += 1) if (!blocked.has(`${x},${y}`)) land.push(`${x},${y}`);
  if (land.length < 2) { out.push('土台の陸が少ない（陸は2マス以上必要です）'); return out; }
  // 孤立した陸があってもよい（生成は主の島＝陸のいちばん大きいつながりに置く。#649）。主の島が2マス未満のときだけ断る
  const landSet = new Set(land);
  const done = new Set();
  let biggest = 0;
  for (const first of land) {
    if (done.has(first)) continue;
    let size = 0;
    done.add(first);
    const stack = [first];
    while (stack.length > 0) {
      const [x, y] = stack.pop().split(',').map(Number);
      size += 1;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = `${x + dx},${y + dy}`;
        if (landSet.has(k) && !done.has(k)) { done.add(k); stack.push(k); }
      }
    }
    biggest = Math.max(biggest, size);
  }
  if (biggest < 2) out.push('土台の陸が少ない（つながった陸が2マス以上必要です）');
  return out;
}

// 生成 API の入力検査。範囲は tools/lib/validate/stagegen.mjs の checkStageGen をそのまま呼んで揃える
// （ver・stages は検査を通すための仮値を足す）。問題があれば messages（空なら OK）。
export function checkGenerateInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return ['body は {stageGen, count?, seed?} の JSON オブジェクトにしてください'];
  const out = [];
  for (const k of Object.keys(body)) if (!GENERATE_BODY_KEYS.includes(k)) out.push(`body の ${k} は受け付けません`);
  const { stageGen, count, seed } = body;
  if (!stageGen || typeof stageGen !== 'object' || Array.isArray(stageGen)) return [...out, 'stageGen（オブジェクト）がありません'];
  for (const k of Object.keys(stageGen)) {
    if (!GENERATE_SG_KEYS.includes(k)) out.push(`stageGen の ${k} は受け付けません`);
  }
  const gim = stageGen.gimmicks;
  if (gim && typeof gim === 'object' && !Array.isArray(gim)) {
    for (const k of Object.keys(gim)) {
      if (!GENERATE_GIMMICKS.includes(k)) out.push(`stageGen.gimmicks の ${k} は受け付けません（items・ice・keys・cushion・switches・warps・periodic・paint・water・rollBalls のみ）`);
    }
  }
  if (out.length === 0) {
    let checked = stageGen;
    if ('base' in stageGen) {
      // base は serve 側で検査し、checkStageGen には base を外して grid（min＝max）に変換した写しを渡す（validate 側は無変更）
      const { base, ...rest } = stageGen;
      const baseProblems = checkGenerateBase(base, stageGen);
      out.push(...baseProblems);
      const g = base && base.grid;
      checked = baseProblems.length === 0 ? { ...rest, grid: { cols: { min: g.cols, max: g.cols }, rows: { min: g.rows, max: g.rows } } } : null;
    }
    if (checked) checkStageGen({ stageGen: { ...checked, ver: 1, stages: 2 } }, [], (rule, detail) => out.push(`${rule}: ${detail}`));
  }
  if (count !== undefined && !(Number.isInteger(count) && count >= 1 && count <= GENERATE_COUNT_MAX)) out.push(`count は 1〜${GENERATE_COUNT_MAX} の整数にしてください`);
  if (seed !== undefined && !(Number.isInteger(seed) && seed >= 0)) out.push('seed は 0 以上の整数にしてください');
  return out;
}

// 候補を worker_threads で生成する。候補 i の seed は seed+i。status は 'ok'（1枚以上）／'empty'（0件）／'aborted'（探索量の上限
// またはタイムアウトで未完了）。maxWork は試験用（generateBoard の打切り上限を下げる）。
export function runGenerate(input, { timeoutMs = GENERATE_TIMEOUT_MS, workerFile = GENERATE_WORKER_FILE, maxWork, signal } = {}) {
  const count = input.count ?? GENERATE_COUNT_DEFAULT;
  const seed = input.seed ?? input.stageGen.seedBase ?? 1;
  return new Promise((resolve) => {
    const worker = new Worker(workerFile, { workerData: { stageGen: input.stageGen, count, seed, maxWork } });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(value);
    };
    const timer = setTimeout(() => finish({ status: 'aborted', candidates: [] }), timeoutMs);
    // 呼び出し側（クライアントの「やめる」で接続が切れた）が中断したら worker を止める
    if (signal) {
      if (signal.aborted) finish({ status: 'aborted', candidates: [] });
      else signal.addEventListener('abort', () => finish({ status: 'aborted', candidates: [] }), { once: true });
    }
    worker.once('message', (m) => {
      if (m && m.ok) finish(m.result);
      else finish({ status: 'aborted', candidates: [], messages: [`生成中にエラー: ${m && m.error}`] });
    });
    worker.once('error', (e) => finish({ status: 'aborted', candidates: [], messages: [`生成中にエラー: ${e.message}`] }));
  });
}

// POST /api/generate。400（壊れた入力・範囲外）／200。
async function handleGenerate(req, res, opts) {
  const raw = await readBody(req);
  if (raw === null) return sendJson(res, 400, { messages: ['body が大きすぎます'] });
  let body;
  try { body = JSON.parse(raw); } catch { return sendJson(res, 400, { messages: ['JSON として読めません'] }); }
  const problems = checkGenerateInput(body);
  if (problems.length > 0) return sendJson(res, 400, { messages: problems });
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  sendJson(res, 200, await runGenerate(body, { ...opts, signal: ac.signal }));
}

// ---- レッスンの読み書き（#402 段1）。書き込み先は lessons/<id>.json と退避置き場だけ。新規作成は不可。
// index.json は /api/lessons からは書けず、専用の /api/index（#618）だけが書く ----
export const SAVE_TIMEOUT_MS = 10_000; // 保存検査の打ち切り（ANALYZE_TIMEOUT_MS と同じ仮置き）
export const BACKUP_KEEP = 10; // レッスンごとの退避の保持数
const SAVE_WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  try {
    const { validateLesson, validateIndex } = await import(workerData.validateUrl);
    const { id, data, longTrialIds, indexData, lessons, fileIds } = workerData;
    const errors = data ? validateLesson(id + '.json', data, longTrialIds) : [];
    if (indexData) errors.push(...validateIndex(indexData, new Map(lessons), new Set(fileIds)));
    parentPort.postMessage({ ok: true, errors });
  } catch (e) {
    parentPort.postMessage({ ok: false, error: String(e && e.message ? e.message : e) });
  }
})();
`;
const VALIDATE_URL = pathToFileURL(path.join(ROOT, 'tools', 'validate-lessons.mjs')).href;

const lessonsDirOf = (opts) => opts.lessonsDir || process.env.LESSONS_DIR || path.join(ROOT, 'lessons');
const backupsDirOf = (opts) => opts.backupsDir || path.join(EDITOR_DIR, 'backups');

// :id の検査。問題があれば messages（空なら OK）。index は書き込み・読み出しの対象外。
export function checkLessonId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) return ['id は ^[a-z0-9-]+$ にしてください'];
  if (id === 'index') return ['index は対象外です（index.json には書き込めません）'];
  return [];
}

// dir 直下の <id>.json の絶対パス。dir の外に出るなら null。
function lessonFileOf(dir, id) {
  const base = path.resolve(dir);
  const file = path.resolve(base, `${id}.json`);
  return path.dirname(file) === base ? file : null;
}

const pad2 = (n) => String(n).padStart(2, '0');
export function backupStamp(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

// 書く前の退避。backups/<id>-<YYYYMMDD-HHmmss>.json にコピーし、レッスンごとに新しい方から BACKUP_KEEP 件だけ残す。
export async function backupLesson(id, raw, backupsDir, now = new Date()) {
  await fs.promises.mkdir(backupsDir, { recursive: true });
  const stamp = backupStamp(now);
  const re = new RegExp(`^${id}-(\\d{8}-\\d{6})(?:-(\\d+))?\\.json$`);
  // 古い順: 時刻部分（文字列＝時系列順）→ 同秒の連番（数値。素の名前は 1 扱い）
  const seqOf = (f) => Number(re.exec(f)[2] || 1);
  const stampOf = (f) => re.exec(f)[1];
  // 同秒の連番は、残っている最大の次から振る（古い名前が消えた後に空いた名前を再利用して順序が崩れるのを防ぐ）
  let n = Math.max(0, ...(await fs.promises.readdir(backupsDir)).filter((f) => re.test(f) && stampOf(f) === stamp).map(seqOf)) + 1;
  let name;
  for (;; n++) {
    name = n === 1 ? `${id}-${stamp}.json` : `${id}-${stamp}-${n}.json`;
    try { await fs.promises.writeFile(path.join(backupsDir, name), raw, { encoding: 'utf8', flag: 'wx' }); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  const mine = (await fs.promises.readdir(backupsDir)).filter((f) => re.test(f))
    .sort((a, b) => (stampOf(a) < stampOf(b) ? -1 : stampOf(a) > stampOf(b) ? 1 : seqOf(a) - seqOf(b)));
  for (const f of mine.slice(0, Math.max(0, mine.length - BACKUP_KEEP))) await fs.promises.unlink(path.join(backupsDir, f));
  return path.join(backupsDir, name);
}

// ---- 仮保存（#685）。配置の保存先は lessons/ ではなく tools/editor/drafts/publish/ 配下。読むときは「あれば drafts、無ければ lessons/」の重ね読み ----
const publishDirOf = (opts) => path.join(draftsDirOf(opts), 'publish');
const pubFileOf = (pubDir, name) => (name === 'index.json' ? path.join(pubDir, 'index.json') : path.join(pubDir, 'lessons', name));

// name（'index.json' か '<id>.json'）を重ね読みする。{ raw, file(読んだ元), fromDrafts }。どちらにも無ければ throw。
async function readOverlay(dir, pubDir, name) {
  const pub = pubFileOf(pubDir, name);
  try { return { raw: await fs.promises.readFile(pub, 'utf8'), file: pub, fromDrafts: true }; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const file = path.join(dir, name);
  return { raw: await fs.promises.readFile(file, 'utf8'), file, fromDrafts: false };
}

async function readAllLessons(dir, pubDir) {
  const names = new Set((await fs.promises.readdir(dir)).filter((f) => f.endsWith('.json') && f !== 'index.json'));
  try { for (const f of await fs.promises.readdir(path.join(pubDir, 'lessons'))) if (f.endsWith('.json')) names.add(f); } catch { /* 無ければ lessons/ のみ */ }
  const files = [...names];
  const lessons = new Map();
  for (const f of files) {
    try { lessons.set(f.slice(0, -5), JSON.parse((await readOverlay(dir, pubDir, f)).raw)); } catch { /* 読めないファイルは飛ばす */ }
  }
  return { files, lessons };
}

const execFileP = (cmd, args, cwd) => new Promise((resolve, reject) => {
  execFile(cmd, args, { cwd, windowsHide: true }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr })));
});

// 既定の base 取得：git fetch origin main → 作業ツリーの lessons/ が origin/main と同じか確認 → origin/main の sha。違えば Error。
export async function resolveBaseDefault() {
  try { await execFileP('git', ['fetch', 'origin', 'main'], ROOT); } catch (e) { throw new Error(`git fetch origin main に失敗しました（${String(e.stderr || e.message).trim().split('\n').pop()}）`); }
  try { await execFileP('git', ['diff', '--quiet', 'origin/main', '--', 'lessons'], ROOT); } catch (e) {
    if (e.code === 1) throw new Error('作業ツリーの lessons/ が origin/main と違います。git pull してから保存してください');
    throw new Error(`git diff に失敗しました（${String(e.stderr || e.message).trim()}）`);
  }
  return (await execFileP('git', ['rev-parse', 'origin/main'], ROOT)).stdout.trim();
}

// 最初の仮保存のとき drafts/publish/base.json を書く。既にあれば何もしない。問題があれば messages（空なら OK）。
// 実リポジトリの lessons/ 以外（試験用の lessonsDir・LESSONS_DIR）では、opts.resolveBase が無ければ base を記録しない。
export async function ensureBase(opts, pubDir) {
  const bf = path.join(pubDir, 'base.json');
  if (fs.existsSync(bf)) return [];
  const real = path.resolve(lessonsDirOf(opts)) === path.join(ROOT, 'lessons');
  const resolver = opts.resolveBase || (real ? resolveBaseDefault : null);
  if (!resolver) return [];
  let sha;
  try { sha = await resolver(); } catch (e) { return [e.message]; }
  await fs.promises.mkdir(pubDir, { recursive: true });
  await fs.promises.writeFile(bf, `${JSON.stringify({ base: sha, at: new Date().toISOString() })}\n`, 'utf8');
  return [];
}

// validateLesson・validateIndex をメモリ上で worker_threads から呼ぶ。timeoutMs で打ち切り（timeout:true）。
export function runSaveValidate(payload, timeoutMs = SAVE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const worker = new Worker(SAVE_WORKER_CODE, { eval: true, workerData: { ...payload, validateUrl: VALIDATE_URL } });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(value);
    };
    const timer = setTimeout(() => finish({ timeout: true, errors: [] }), timeoutMs);
    worker.once('message', (m) => finish(m && m.ok ? { timeout: false, errors: m.errors } : { timeout: false, errors: [`検査中にエラー: ${m && m.error}`] }));
    worker.once('error', (e) => finish({ timeout: false, errors: [`検査中にエラー: ${e.message}`] }));
  });
}

// ---- 配置の読み書き（#618）。lessons/index.json 専用。レッスン ID の足し引き・改名は不可。
// 単元間の移動のときだけ、移った lessons/<id>.json の unitId を書き換える（検査後・退避後のみ） ----
const idsOfUnit = (u) => ['lessonIds', 'practiceIds', 'devOnlyIds'].flatMap((k) => (Array.isArray(u[k]) ? u[k] : []));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 現行 index と新しい index の食い違い（作者向けの文言）。空なら OK。
export function checkIndexChange(current, next) {
  if (!isObj(next) || !Array.isArray(next.tracks)) return ['index.json の形が不正です（tracks が配列のオブジェクトにしてください）'];
  const problems = [];
  const cur = new Map();
  const nxt = new Map();
  for (const t of current.tracks || []) for (const u of t.units || []) for (const id of idsOfUnit(u)) cur.set(id, u.unitId);
  for (const t of next.tracks) {
    if (!isObj(t) || !Array.isArray(t.units)) return ['index.json の形が不正です（大項目に units がありません）'];
    for (const u of t.units) {
      if (!isObj(u)) return ['index.json の形が不正です（単元がオブジェクトではありません）'];
      for (const id of idsOfUnit(u)) {
        if (nxt.has(id)) problems.push(`レッスン ${id} が2回出てきます`);
        nxt.set(id, u.unitId);
      }
      if (!Array.isArray(u.lessonIds) || idsOfUnit(u).length === 0) problems.push(`単元 ${u.unitId} のレッスンが空になります。公開レッスンと開発中レッスンを合わせて1つ以上残してください`);
    }
  }
  for (const id of nxt.keys()) if (!cur.has(id)) problems.push(`レッスン ${id} は追加できません（配置の保存では足し引きできません）`);
  for (const id of cur.keys()) if (!nxt.has(id)) problems.push(`レッスン ${id} は削除できません（配置の保存では足し引きできません）`);
  const nextUnits = new Set(next.tracks.flatMap((t) => t.units.map((u) => u.unitId)));
  const nextTracks = new Set(next.tracks.map((t) => t.trackId));
  for (const t of current.tracks || []) {
    for (const u of t.units || []) if (!nextUnits.has(u.unitId) && idsOfUnit(u).length > 0) problems.push(`レッスンの入った単元 ${u.unitId} は削除できません`);
    if (!nextTracks.has(t.trackId) && (t.units || []).length > 0) problems.push(`単元の入った大項目 ${t.trackId} は削除できません`);
  }
  return problems;
}

async function handleIndex(req, res, opts, publisher) {
  const dir = lessonsDirOf(opts);
  const pubDir = publishDirOf(opts);
  const file = pubFileOf(pubDir, 'index.json');
  let raw;
  try { raw = (await readOverlay(dir, pubDir, 'index.json')).raw; } catch { return sendJson(res, 404, { messages: ['index.json がありません'] }); }
  let current;
  try { current = JSON.parse(raw); } catch { return sendJson(res, 400, { messages: ['index.json: JSONとして読めません'] }); }
  if (req.method === 'GET') return sendJson(res, 200, current);
  if (req.method !== 'PUT') return sendJson(res, 404, { messages: ['Not Found'] });
  if (publisher.isRunning()) return sendJson(res, 409, { messages: ['公開中は保存できません。公開が終わってから保存してください'] });

  const text = await readBody(req);
  if (text === null) return sendJson(res, 400, { messages: ['body が大きすぎます'] });
  let body;
  try { body = JSON.parse(text); } catch { return sendJson(res, 400, { messages: ['JSON として読めません'] }); }
  const problems = checkIndexChange(current, body);
  if (problems.length > 0) return sendJson(res, 400, { messages: problems });

  const { files, lessons } = await readAllLessons(dir, pubDir);
  // 単元間の移動：レッスン本体の unitId を移動先の単元に合わせる（メモリ上）
  const moved = new Map();
  for (const t of body.tracks) for (const u of t.units) for (const id of idsOfUnit(u)) {
    const l = lessons.get(id);
    if (l && l.unitId !== u.unitId) { moved.set(id, { ...l, unitId: u.unitId }); lessons.set(id, moved.get(id)); }
  }
  const longTrialIds = longIdsOf(body);
  const result = await runSaveValidate({ id: 'index', data: null, longTrialIds, indexData: body, lessons: [...lessons], fileIds: files.map((f) => f.slice(0, -5)) }, opts.saveTimeoutMs);
  if (result.timeout) return sendJson(res, 400, { messages: ['検査が時間内に終わらなかったため保存しません（時間切れ）'] });
  if (result.errors.length > 0) return sendJson(res, 400, { messages: result.errors });

  const backups = backupsDirOf(opts);
  const crlf = (rawText, out) => (rawText.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out);
  const lessonWrites = [];
  for (const [id, data] of moved) {
    const lf = lessonFileOf(path.join(pubDir, 'lessons'), id);
    const lraw = (await readOverlay(dir, pubDir, `${id}.json`)).raw;
    lessonWrites.push({ id, lf, lraw, out: crlf(lraw, `${formatLesson(data)}\n`) });
  }
  const baseNg = await ensureBase(opts, pubDir);
  if (baseNg.length > 0) return sendJson(res, 400, { messages: baseNg });
  await backupLesson('index', raw, backups);
  for (const w of lessonWrites) await backupLesson(w.id, w.lraw, backups);
  await fs.promises.mkdir(path.join(pubDir, 'lessons'), { recursive: true });
  for (const w of lessonWrites) await fs.promises.writeFile(w.lf, w.out, 'utf8');
  await fs.promises.writeFile(file, crlf(raw, `${formatLesson(body)}\n`), 'utf8');
  sendJson(res, 200, { ok: true, moved: [...moved.keys()] });
}

async function handleLessons(req, res, pathname, opts, publisher) {
  const dir = lessonsDirOf(opts);
  const pubDir = publishDirOf(opts);
  if (pathname === '/api/lessons') {
    if (req.method !== 'GET') return sendJson(res, 404, { messages: ['Not Found'] });
    const { lessons } = await readAllLessons(dir, pubDir);
    return sendJson(res, 200, [...lessons].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, d]) => ({ lessonId: id, title: d.title, unitId: d.unitId, stepCount: Array.isArray(d.steps) ? d.steps.length : 0 })));
  }
  let id;
  try { id = decodeURIComponent(pathname.slice('/api/lessons/'.length)); } catch { return sendJson(res, 400, { messages: ['id が不正です'] }); }
  const idProblems = checkLessonId(id);
  if (idProblems.length > 0) return sendJson(res, 400, { messages: idProblems });
  const file = lessonFileOf(path.join(pubDir, 'lessons'), id);
  if (!file) return sendJson(res, 400, { messages: ['パスが不正です'] });
  let raw;
  try { raw = (await readOverlay(dir, pubDir, `${id}.json`)).raw; } catch { return sendJson(res, 404, { messages: [`${id} のレッスンがありません`] }); }
  let current;
  try { current = JSON.parse(raw); } catch { return sendJson(res, 400, { messages: [`${id}.json: JSONとして読めません`] }); }
  if (req.method === 'GET') return sendJson(res, 200, { ok: true, lessonId: id, steps: current.steps, keepHandwritten: current.stageGen && typeof current.stageGen === 'object' ? (current.stageGen.keepHandwritten ?? []) : null });
  if (req.method !== 'PUT') return sendJson(res, 404, { messages: ['Not Found'] });
  if (publisher.isRunning()) return sendJson(res, 409, { messages: ['公開中は保存できません。公開が終わってから保存してください'] });

  const text = await readBody(req);
  if (text === null) return sendJson(res, 400, { messages: ['body が大きすぎます'] });
  let body;
  try { body = JSON.parse(text); } catch { return sendJson(res, 400, { messages: ['JSON として読めません'] }); }
  // body は steps 全体（配列）。stageGen のあるレッスンは { steps, keepHandwritten } でも受け、stageGen.keepHandwritten を差し替える。
  const withKeep = body !== null && typeof body === 'object' && !Array.isArray(body);
  const steps = withKeep ? body.steps : body;
  if (!Array.isArray(steps) || steps.length === 0 || (withKeep && !Array.isArray(body.keepHandwritten))) {
    return sendJson(res, 400, { messages: ['body は steps 全体（空でない配列）、または { steps, keepHandwritten }（keepHandwritten は配列）の JSON にしてください'] });
  }
  if (withKeep && !(current.stageGen && typeof current.stageGen === 'object')) return sendJson(res, 400, { messages: ['stageGen の無いレッスンには keepHandwritten を保存できません'] });

  const next = { ...current, steps };
  if (withKeep) next.stageGen = { ...current.stageGen, keepHandwritten: body.keepHandwritten };
  const { files, lessons } = await readAllLessons(dir, pubDir);
  lessons.set(id, next);
  let indexData = null;
  try { indexData = JSON.parse((await readOverlay(dir, pubDir, 'index.json')).raw); } catch { return sendJson(res, 400, { messages: ['index.json: 読めません（検査できないため保存しません）'] }); }
  const longTrialIds = longIdsOf(indexData);
  const fileIds = new Set([...files.map((f) => f.slice(0, -5)), id]);
  const result = await runSaveValidate({ id, data: next, longTrialIds, indexData, lessons: [...lessons], fileIds: [...fileIds] }, opts.saveTimeoutMs);
  if (result.timeout) return sendJson(res, 400, { messages: ['検査が時間内に終わらなかったため保存しません（時間切れ）'] });
  if (result.errors.length > 0) return sendJson(res, 400, { messages: result.errors });

  const baseNg = await ensureBase(opts, pubDir);
  if (baseNg.length > 0) return sendJson(res, 400, { messages: baseNg });
  await backupLesson(id, raw, backupsDirOf(opts));
  const out = `${formatLesson(next)}\n`;
  await fs.promises.mkdir(path.join(pubDir, 'lessons'), { recursive: true });
  await fs.promises.writeFile(file, raw.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out, 'utf8');
  sendJson(res, 200, { ok: true });
}

// ---- 下書き（#402 段3）。tools/editor/drafts/<name>.json。数の上限なし・保存時は検査しない（形だけ：JSON のオブジェクト）。
// 実レッスンの面として置くとき（置き換え・追加→ PUT /api/lessons/:id）に validate が走る。----
const draftsDirOf = (opts) => opts.draftsDir || path.join(EDITOR_DIR, 'drafts');

// :name の検査。問題があれば messages（空なら OK）。
export function checkDraftName(name) {
  if (typeof name !== 'string' || !ID_RE.test(name)) return ['name は ^[a-z0-9-]+$ にしてください'];
  return [];
}

// 下書きを読む。無ければ null。
export async function readDraft(name, dir) {
  const file = lessonFileOf(dir, name);
  if (!file) return null;
  try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { return null; }
}

// 下書きを書く（同名は上書き）。spec は JSON のオブジェクトであること（形だけ）。戻り値 messages（空なら書いた）。
export async function writeDraft(name, spec, dir) {
  const problems = checkDraftName(name);
  if (problems.length > 0) return problems;
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return ['body は盤面 JSON（オブジェクト）にしてください'];
  const file = lessonFileOf(dir, name);
  if (!file) return ['パスが不正です'];
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(file, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
  return [];
}

async function handleDrafts(req, res, pathname, opts) {
  const dir = draftsDirOf(opts);
  if (pathname === '/api/drafts') {
    if (req.method !== 'GET') return sendJson(res, 404, { messages: ['Not Found'] });
    let names = [];
    try { names = (await fs.promises.readdir(dir)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((n) => ID_RE.test(n)).sort(); } catch { /* 無ければ空 */ }
    return sendJson(res, 200, names);
  }
  let name;
  try { name = decodeURIComponent(pathname.slice('/api/drafts/'.length)); } catch { return sendJson(res, 400, { messages: ['name が不正です'] }); }
  const problems = checkDraftName(name);
  if (problems.length > 0) return sendJson(res, 400, { messages: problems });
  if (req.method === 'GET') {
    const spec = await readDraft(name, dir);
    return spec === null ? sendJson(res, 404, { messages: [`下書き ${name} がありません`] }) : sendJson(res, 200, { ok: true, name, spec });
  }
  if (req.method !== 'PUT') return sendJson(res, 404, { messages: ['Not Found'] });
  const text = await readBody(req);
  if (text === null) return sendJson(res, 400, { messages: ['body が大きすぎます'] });
  let body;
  try { body = JSON.parse(text); } catch { return sendJson(res, 400, { messages: ['JSON として読めません'] }); }
  const ng = await writeDraft(name, body, dir);
  if (ng.length > 0) return sendJson(res, 400, { messages: ng });
  sendJson(res, 200, { ok: true });
}

// 公開（#685 段2）：GET /api/publish/preview（書かない）・POST /api/publish（開始。実行中は 409）・GET /api/publish/status（進捗）・POST /api/publish/discard（衝突した仮保存を捨てる。#848）
async function handlePublish(req, res, pathname, publisher) {
  if (req.method === 'GET' && pathname === '/api/publish/preview') return sendJson(res, 200, await publisher.preview());
  if (req.method === 'GET' && pathname === '/api/publish/status') return sendJson(res, 200, publisher.status());
  if (req.method === 'POST' && pathname === '/api/publish') {
    if (!publisher.start()) return sendJson(res, 409, { messages: ['公開は実行中です'] });
    return sendJson(res, 202, { ok: true });
  }
  if (req.method === 'POST' && pathname === '/api/publish/discard') {
    const text = await readBody(req);
    let body = null;
    try { body = text === null ? null : JSON.parse(text); } catch { body = null; }
    const r = await publisher.discard(body);
    return sendJson(res, r.status, r.body);
  }
  return sendJson(res, 404, { messages: ['Not Found'] });
}

// Host・Origin の検査（#846）。DNS rebinding と別サイトからの書き込み・計算の起動を防ぐ。問題の文言か null。
// Host は 127.0.0.1:<port>／localhost:<port> のみ。GET・HEAD 以外は、Origin があれば自分のオリジンのみ（無ければ通す＝curl・試験用）。
export function checkRequestOrigin({ method, host, origin }, port) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (typeof host !== 'string' || !hosts.includes(host.toLowerCase())) return 'Host が不正です';
  if (method !== 'GET' && method !== 'HEAD' && origin !== undefined && !hosts.some((h) => origin.toLowerCase() === `http://${h}`)) return 'Origin が不正です';
  return null;
}

export function createEditorServer(opts = {}) {
  const publisher = createPublisher({ pubDir: publishDirOf(opts), root: opts.publishRoot || ROOT, run: opts.publishRun, backup: (id, raw) => backupLesson(id, raw, backupsDirOf(opts)) });
  return http.createServer((req, res) => {
    const notFound = () => { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); };
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const ng = checkRequestOrigin({ method: req.method, host: req.headers.host, origin: req.headers.origin }, req.socket.localPort);
    if (ng) {
      if (pathname.startsWith('/api/')) return sendJson(res, 403, { messages: [ng] });
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden');
    }
    if (pathname === '/api/publish' || pathname.startsWith('/api/publish/')) {
      handlePublish(req, res, pathname, publisher).catch(() => sendJson(res, 500, { messages: ['内部エラー'] }));
      return;
    }
    if (pathname === '/api/lessons' || pathname.startsWith('/api/lessons/')) {
      handleLessons(req, res, pathname, opts, publisher).catch(() => sendJson(res, 500, { messages: ['内部エラー'] }));
      return;
    }
    if (pathname === '/api/index') {
      handleIndex(req, res, opts, publisher).catch(() => sendJson(res, 500, { messages: ['内部エラー'] }));
      return;
    }
    if (pathname === '/api/drafts' || pathname.startsWith('/api/drafts/')) {
      handleDrafts(req, res, pathname, opts).catch(() => sendJson(res, 500, { messages: ['内部エラー'] }));
      return;
    }
    if (req.method === 'POST' && pathname === '/api/analyze') {
      handleAnalyze(req, res, opts).catch(() => sendJson(res, 500, { messages: ['内部エラー'] }));
      return;
    }
    if (req.method === 'POST' && pathname === '/api/kangae') {
      handleKangae(req, res, opts).catch(() => sendJson(res, 500, { messages: ['内部エラー'] }));
      return;
    }
    if (req.method === 'POST' && pathname === '/api/generate') {
      handleGenerate(req, res, opts).catch(() => sendJson(res, 500, { messages: ['内部エラー'] }));
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound();
    let file = resolveRequest(new URL(req.url, 'http://localhost').pathname);
    if (!file) return notFound();
    // 重ね読み（#685）：/lessons/<name>.json は仮保存（drafts/publish/）があればそちらを返す
    const lm = /^\/lessons\/([A-Za-z0-9_-]+\.json)$/.exec(pathname);
    if (lm) {
      const pub = pubFileOf(publishDirOf(opts), lm[1]);
      if (fs.existsSync(pub)) file = pub;
    }
    fs.readFile(file, (err, data) => {
      if (err) return notFound();
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  });
}

// host が 127.0.0.1 以外なら拒否する。port 0 は試験用（空きポート）。
export function startEditorServer({ host = EDITOR_HOST, port = DEFAULT_PORT, ...opts } = {}) {
  if (host !== EDITOR_HOST) throw new Error(`エディタは ${EDITOR_HOST} のみに bind できます（指定: ${host}）`);
  const server = createEditorServer(opts);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, EDITOR_HOST, () => resolve(server));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const port = parsePort(process.env.EDITOR_PORT);
    const server = await startEditorServer({ port });
    console.log(`盤面エディタ（開発者用）: http://${EDITOR_HOST}:${server.address().port}/`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
