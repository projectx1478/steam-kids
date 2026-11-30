// 盤面エディタ（開発者用）の画面。盤面は js/ui-board.js の drawBoard 経由で描く。
import { drawBoard } from '/js/ui-board.js';
import { EMPTY_SPEC, CELL_PX_DEFAULT, EDITOR_MAX_SIZE, ANALYZE_DEBOUNCE_MS, clampCellPx, wheelCellPx, zoomPercent, formatMetrics, formatKangae, pendingSwitches, pendingGroupSwitches, pendingKeys, pendingBridges, pendingPaint, markTrail, selectionHint, switchModeOptions, switchGroupOptions, GEN_COUNT, GEN_GIMMICKS, GEN_BASE_FIXED_GIMMICKS, baseFromSpec, checkGenerateForm, buildGenerateBody, generateStatusText, unusedLandNote } from './editor-view.js';

import { GIMMICKS } from '/js/gimmicks/index.js';
import { markGatePassedToday } from '/js/gate-date.js';
import { openLayoutPanel, layoutHasUnsaved } from './layout-panel.js';
import './publish-panel.js';
import { buildPalette, iconSpec } from './palette.js';
import { isDragKey, lineCells, dragBegin, dragStep, dragEnd, dragCancel, createState, setCellPx as setStateCellPx, setGrid, shrinkLoss, place, erase, move, toggleTarget, togglePaint, setSwitchColor, setSwitchMode, setSwitchGroup, setTargetInitial, setMaxPauses, setKeyColor, setDoorColor, setKeyMode, setWaterMode, setPeriodicPeriod, PERIODIC_PERIODS, WATER_MODES, SWITCH_COLORS, KEY_COLORS, KEY_MODES, undo, redo, canUndo, canRedo, nextGeneration, shouldApplyResult, createLessonState, selectStep, loadSpec, moveStep, replaceStep, removeStep, duplicateStep, pinStep, duplicateBoards, hasBoard, addDraftStep, explainSaveNg, addTutorialStep, setStepText, setTutorialScript, tutorialReach } from './editor-state.js';

const state = createState(EMPTY_SPEC, CELL_PX_DEFAULT);
state.selected = 'wall';
let notice = ''; // 直前の操作の結果（拒否の理由など）
let moveFrom = null; // 「Shift+クリックで選んだ動かす元のマス」
let selSwitch = null; // 「選択中のスイッチ」の座標 { x, y }（パレットが switches のとき）。番号でなく座標で持つ（元に戻すでずれない）
let selKey = null; // 「選択中のかぎ／ドア」{ kind: 'keys' | 'doors' | 'periodic', x, y }（パレットが keys／doors／periodic のとき。座標で持つ）

const ICON_CELL_PX = 32;
// 消しゴムは盤面部品に無いので専用の SVG（見本のとおり）
const ERASER_SVG = '<svg viewBox="0 0 64 64" aria-hidden="true"><g transform="rotate(-30 32 32)"><rect x="10" y="22" width="44" height="22" rx="5" fill="#f9a8d4" stroke="#be185d" stroke-width="2.5" /><rect x="10" y="22" width="16" height="22" rx="5" fill="#e2e8f0" stroke="#64748b" stroke-width="2.5" /></g></svg>';

function sepEl(text) {
  const d = document.createElement('div');
  d.className = 'sep';
  d.textContent = text;
  return d;
}

function paletteRow(item) {
  const row = document.createElement('div');
  row.className = 'pi';
  row.dataset.key = item.key;
  const ic = document.createElement('span');
  ic.className = 'ic';
  const spec = iconSpec(item.key);
  if (spec) {
    const holder = document.createElement('span');
    drawBoard({ boardWrap: holder, spec, cellSize: ICON_CELL_PX, playerPos: item.key === 'start' ? spec.start : { x: -1, y: -1 } });
    ic.appendChild(holder.firstChild);
  } else {
    ic.innerHTML = ERASER_SVG;
  }
  const lb = document.createElement('span');
  lb.className = 'lb';
  lb.textContent = item.label;
  const ky = document.createElement('span');
  ky.className = 'ky';
  ky.textContent = item.key;
  row.append(ic, lb, ky);
  row.addEventListener('click', () => selectPalette(item.key));
  return row;
}

function selectPalette(key) {
  state.selected = key;
  if (key !== 'switches') selSwitch = null;
  if (!selKey || selKey.kind !== key) selKey = null;
  moveFrom = null;
  notice = '';
  for (const row of document.querySelectorAll('#plist .pi')) row.classList.toggle('sel', row.dataset.key === key);
  render();
}

function renderPalette() {
  const items = buildPalette(GIMMICKS);
  const plist = document.getElementById('plist');
  plist.append(sepEl('固定'), ...items.filter((p) => p.kind === 'fixed').map(paletteRow));
  plist.append(sepEl('ギミック（GIMMICKS 登録順）'), ...items.filter((p) => p.kind === 'gimmick').map(paletteRow));
  selectPalette(state.selected);
}

const boardWrap = document.getElementById('board');
const boardArea = document.getElementById('boardArea');
const zoomEl = document.getElementById('zoom');
const statusEl = document.getElementById('status');
const undoEl = document.getElementById('undo');
const redoEl = document.getElementById('redo');
const maxPausesEl = document.getElementById('max-pauses');
const maxPausesOf = (spec) => (Number.isInteger(spec.maxPauses) ? spec.maxPauses : 0);
const gridWEl = document.getElementById('grid-w');
const gridHEl = document.getElementById('grid-h');

// 大きさ入力を現在の spec.grid へ合わせる（render のたび。元に戻す・読込にも追従）
function syncGridInputs() {
  gridWEl.value = String(state.spec.grid.cols);
  gridHEl.value = String(state.spec.grid.rows);
}

function render() {
  drawBoard({ boardWrap, spec: state.spec, cellSize: state.cellPx, playerPos: state.spec.start });
  zoomEl.textContent = `${zoomPercent(state.cellPx)}%`;
  const { cols, rows } = state.spec.grid;
  const sel = buildPalette(GIMMICKS).find((p) => p.key === state.selected);
  const moving = moveFrom ? `　動かす元: (${moveFrom.x},${moveFrom.y}) → 行き先をクリック` : (selectionHint(state.spec, state.selected, selSwitch, selKey) ? `　${selectionHint(state.spec, state.selected, selSwitch, selKey)}` : '');
  statusEl.textContent = `${cols}×${rows}（上限 ${EDITOR_MAX_SIZE}×${EDITOR_MAX_SIZE}）　マス ${state.cellPx}px　選択中: ${sel ? sel.label : '—'}${moving}${notice ? `　${notice}` : ''}`;
  if (moveFrom) {
    const cell = boardWrap.querySelector(`.grid-cell[data-x="${moveFrom.x}"][data-y="${moveFrom.y}"]`);
    if (cell) cell.style.outline = '3px solid #7c3aed';
  }
  markSwitches();
  renderSettings();
  maxPausesEl.value = String(maxPausesOf(state.spec));
  syncGridInputs();
  renderKeyMode();
  renderWaterMode();
  undoEl.disabled = !canUndo(state);
  redoEl.disabled = !canRedo(state);
}

// ---- スイッチ（#404 段A）。選択中のスイッチ・その対象の壁・接続待ち（警告印）を盤上に印づける。----
const swIndex = () => (selSwitch ? (state.spec.switches || []).findIndex((c) => c.x === selSwitch.x && c.y === selSwitch.y) : -1);
const cellEl = (x, y) => boardWrap.querySelector(`.grid-cell[data-x="${x}"][data-y="${y}"]`);

// 選択中のかぎ／ドアの番号（無ければ -1）
const keyIndex = () => (selKey ? (state.spec[selKey.kind] || []).findIndex((c) => c.x === selKey.x && c.y === selKey.y) : -1);

function markSwitches() {
  for (const p of [...pendingSwitches(state.spec), ...pendingGroupSwitches(state.spec), ...pendingKeys(state.spec), ...pendingBridges(state.spec), ...pendingPaint(state.spec)]) { const c = cellEl(p.x, p.y); if (c) c.classList.add('ed-sw-pending'); }
  for (const p of state.spec.paint || []) { const pc = cellEl(p.x, p.y); if (pc) { pc.classList.add('ed-paint'); pc.title = 'ぬりマスの目標'; } }
  if (keyIndex() >= 0) { const kc = cellEl(selKey.x, selKey.y); if (kc) kc.classList.add('ed-sw-sel'); }
  for (const w of state.spec.groupWalls || []) { const gc = cellEl(w.x, w.y); if (gc) { gc.classList.add('ed-gw'); gc.title = `group「${w.group}」の壁`; } }
  const i = swIndex();
  if (i < 0) return;
  const sw = state.spec.switches[i];
  const c = cellEl(sw.x, sw.y);
  if (c) c.classList.add('ed-sw-sel');
  for (const t of sw.targets || []) { const tc = cellEl(t.x, t.y); if (tc) tc.classList.add('ed-sw-target'); }
  if (typeof sw.group === 'string') for (const w of state.spec.groupWalls || []) if (w.group === sw.group) { const tc = cellEl(w.x, w.y); if (tc) tc.classList.add('ed-sw-target'); }
}

const settingsBody = document.getElementById('settings-body');

function radioGroup(name, options, current, onPick) {
  const wrap = document.createElement('div');
  wrap.className = 'rg';
  for (const o of options) {
    const label = document.createElement('label');
    label.className = `rg-item${o.disabled ? ' off' : ''}`;
    if (o.reason) label.title = o.reason;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.value = o.value;
    input.checked = o.value === current;
    input.disabled = !!o.disabled;
    input.addEventListener('change', () => onPick(o.value));
    label.append(input, ` ${o.label}`);
    if (o.disabled && o.reason) { const r = document.createElement('span'); r.className = 'why'; r.textContent = `（${o.reason}）`; label.append(r); }
    wrap.append(label);
  }
  return wrap;
}

// toggle のスイッチだけ、つないだ壁ごとの初期状態（closed＝壁が立つ／open＝床）。
function initialRows(sw) {
  if (sw.mode !== 'toggle' || !(sw.targets || []).length) return [];
  const hd = document.createElement('div');
  hd.className = 'sw-hd';
  hd.textContent = '壁の初期状態（踏むたびに入れ替わる）';
  const opts = [{ value: 'closed', label: 'closed（壁）', disabled: false, reason: '' }, { value: 'open', label: 'open（床）', disabled: false, reason: '' }];
  return [hd, ...sw.targets.map((t) => {
    const row = document.createElement('div');
    row.append(`(${t.x},${t.y}) `, radioGroup(`sw-init-${t.x}-${t.y}`, opts, t.initial === 'open' ? 'open' : 'closed', (v) => apply(setTargetInitial(state, sw.x, sw.y, t.x, t.y, v))));
    return row;
  })];
}

// 盤の横の「選択中の要素」パネル。スイッチ選択中だけ設定が出る（色・mode はラジオ）。
function renderSettings() {
  const i = swIndex();
  const ki = keyIndex();
  if (i < 0 && ki >= 0) { renderKeySettings(); return; }
  settingsBody.className = i < 0 ? 'empty' : 'sw-panel';
  if (i < 0) {
    settingsBody.textContent = 'スイッチ・かぎ・ドア・周期ドアを選ぶと設定が出ます（パレットで選び、盤上のその物をクリック）';
    return;
  }
  const sw = state.spec.switches[i];
  const title = document.createElement('div');
  title.className = 'sw-title';
  title.textContent = `スイッチ (${sw.x},${sw.y})`;
  const colorHd = document.createElement('div');
  colorHd.className = 'sw-hd';
  colorHd.textContent = '色';
  const modeHd = document.createElement('div');
  modeHd.className = 'sw-hd';
  modeHd.textContent = 'mode';
  const colors = SWITCH_COLORS.map((c) => ({ value: c, label: c === 'red' ? 'あか' : 'あお', disabled: false, reason: '' }));
  const targets = sw.targets || [];
  const conn = document.createElement('div');
  const grouped = typeof sw.group === 'string';
  const gwCount = grouped ? (state.spec.groupWalls || []).filter((w) => w.group === sw.group).length : 0;
  const waiting = grouped ? gwCount === 0 : targets.length === 0;
  conn.className = waiting ? 'sw-wait' : 'sw-conn';
  if (grouped) conn.textContent = gwCount === 0 ? `接続待ち：group「${sw.group}」の壁にしたいマスをクリック` : `group「${sw.group}」の壁: ${gwCount}（もう一度クリックで外す）`;
  else conn.textContent = targets.length === 0 ? '接続待ち：壁にしたいマスをクリック' : `つないだ壁: ${targets.length}（もう一度クリックで外す）`;
  const groupHd = document.createElement('div');
  groupHd.className = 'sw-hd';
  groupHd.textContent = 'group（同じ名前のスイッチと壁が対応する）';
  settingsBody.replaceChildren(title, colorHd, radioGroup('sw-color', colors, sw.color ?? 'blue', (v) => apply(setSwitchColor(state, sw.x, sw.y, v))), modeHd, radioGroup('sw-mode', switchModeOptions(state.spec, i), sw.mode ?? 'open', (v) => apply(setSwitchMode(state, sw.x, sw.y, v))), groupHd, radioGroup('sw-group', switchGroupOptions(state.spec, i), grouped ? sw.group : '', (v) => apply(setSwitchGroup(state, sw.x, sw.y, v))), ...initialRows(sw), conn);
}

// かぎ／ドアの設定欄（色のラジオ）。色を変えると、対応するかぎ・ドアの有無で接続待ちの印が変わる。
function renderKeySettings() {
  if (selKey.kind === 'periodic') { renderPeriodicSettings(); return; }
  const isKey = selKey.kind === 'keys';
  const item = state.spec[selKey.kind][keyIndex()];
  settingsBody.className = 'sw-panel';
  const title = document.createElement('div');
  title.className = 'sw-title';
  title.textContent = `${isKey ? 'かぎ' : 'ドア'} (${item.x},${item.y})`;
  const colorHd = document.createElement('div');
  colorHd.className = 'sw-hd';
  colorHd.textContent = '色';
  const colors = KEY_COLORS.map((c) => ({ value: c, label: c === 'red' ? 'あか（まる）' : 'あお（さんかく）', disabled: false, reason: '' }));
  const setter = isKey ? setKeyColor : setDoorColor;
  const wait = pendingKeys(state.spec).some((p) => p.kind === selKey.kind && p.x === item.x && p.y === item.y);
  const conn = document.createElement('div');
  conn.className = wait ? 'sw-wait' : 'sw-conn';
  conn.textContent = wait ? `接続待ち：同じ色の${isKey ? 'ドア' : 'かぎ'}がありません` : `同じ色の${isKey ? 'ドア' : 'かぎ'}があります`;
  settingsBody.replaceChildren(title, colorHd, radioGroup('key-color', colors, item.color, (v) => apply(setter(state, item.x, item.y, v))), conn);
}

// 周期ドアの設定欄（period のラジオ 2／3／4。初期位相は無い）
function renderPeriodicSettings() {
  const item = state.spec.periodic[keyIndex()];
  settingsBody.className = 'sw-panel';
  const title = document.createElement('div');
  title.className = 'sw-title';
  title.textContent = `周期ドア (${item.x},${item.y})`;
  const hd = document.createElement('div');
  hd.className = 'sw-hd';
  hd.textContent = 'period（何手ごとに開閉するか）';
  const opts = PERIODIC_PERIODS.map((n) => ({ value: String(n), label: `${n}手`, disabled: false, reason: '' }));
  settingsBody.replaceChildren(title, hd, radioGroup('periodic-period', opts, String(item.period), (v) => apply(setPeriodicPeriod(state, item.x, item.y, Number(v)))));
}

// 盤全体の keyMode（remote／carry。既定 carry）。maxPauses 欄の下に出す。かぎ・ドアが無い盤では選べない。
const keyModeEl = document.createElement('div');
keyModeEl.id = 'key-mode';
document.getElementById('stage-settings').append(keyModeEl);

function renderKeyMode() {
  const has = (state.spec.keys || []).length > 0 || (state.spec.doors || []).length > 0;
  if (!has) { keyModeEl.replaceChildren(); return; }
  const hd = document.createElement('div');
  hd.className = 'sw-hd';
  hd.textContent = 'keyMode（かぎの動き）';
  const labels = { carry: 'carry（かぎを持ってドアへ行くと開く）', remote: 'remote（かぎを取ると同じ色のドアが開く）' };
  const opts = KEY_MODES.map((m) => ({ value: m, label: labels[m], disabled: !has, reason: has ? '' : 'かぎ・ドアを置くと選べる' }));
  keyModeEl.replaceChildren(hd, radioGroup('key-mode', opts, state.spec.keyMode ?? 'carry', (v) => apply(setKeyMode(state, v))));
}

// 盤全体の waterMode（cushion／bump。既定 cushion）。keyMode の下に出す。水が無い盤では選べない。
const waterModeEl = document.createElement('div');
waterModeEl.id = 'water-mode';
document.getElementById('stage-settings').append(waterModeEl);

function renderWaterMode() {
  const has = (state.spec.water || []).length > 0;
  if (!has) { waterModeEl.replaceChildren(); return; }
  const hd = document.createElement('div');
  hd.className = 'sw-hd';
  hd.textContent = 'waterMode（水にぶつかったときの動き）';
  const labels = { cushion: 'cushion（手前で止まる）', bump: 'bump（壁と同じで失敗）' };
  const opts = WATER_MODES.map((m) => ({ value: m, label: labels[m], disabled: !has, reason: has ? '' : '水を置くと選べる' }));
  waterModeEl.replaceChildren(hd, radioGroup('water-mode', opts, state.spec.waterMode ?? 'cushion', (v) => apply(setWaterMode(state, v))));
}

// パレットが keys／doors のときのクリック。同じ種類の物をクリック＝選ぶ／もう一度で外す。空きマスなら置いて選ぶ。
function keyClick(kind, x, y) {
  if ((state.spec[kind] || []).some((c) => c.x === x && c.y === y)) {
    selKey = selKey && selKey.kind === kind && selKey.x === x && selKey.y === y ? null : { kind, x, y };
    return { ok: true };
  }
  const r = place(state, kind, x, y);
  if (r.ok) selKey = { kind, x, y };
  return r;
}

// パレットが switches のときのクリック。スイッチをクリック＝選ぶ／もう一度で外す。選択中なら空きマスは対象のトグル。選んでいなければスイッチを置く。
function switchClick(x, y) {
  const at = (state.spec.switches || []).find((c) => c.x === x && c.y === y);
  if (at) {
    selSwitch = selSwitch && selSwitch.x === x && selSwitch.y === y ? null : { x, y };
    return { ok: true };
  }
  if (swIndex() >= 0) return toggleTarget(state, selSwitch.x, selSwitch.y, x, y);
  const r = place(state, 'switches', x, y);
  if (r.ok) selSwitch = { x, y };
  return r;
}

function setCellPx(value) {
  const next = clampCellPx(value);
  if (next === state.cellPx) return;
  setStateCellPx(state, next);
  render();
}

// 判定（POST /api/analyze）。編集が止まってから約300ms後に送り、世代番号で古い結果を捨てる。ブラウザ保存は使わない。
const metricsEl = document.createElement('div');
metricsEl.id = 'metrics';
statusEl.after(metricsEl);
let analyzeTimer = null;
let analyzeCtl = null; // 前の判定の AbortController。新しい判定を送るとき中断する（#847）

function showMetrics(lines) {
  metricsEl.replaceChildren(...lines.map((t) => {
    const d = document.createElement('div');
    d.textContent = t;
    return d;
  }));
}

async function analyzeNow() {
  const gen = nextGeneration(state);
  if (analyzeCtl) analyzeCtl.abort();
  const ctl = new AbortController();
  analyzeCtl = ctl;
  const post = (url, payload) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctl.signal });
  const aborted = (e) => e && e.name === 'AbortError';
  const wait = () => [
    ...[...pendingSwitches(state.spec), ...pendingGroupSwitches(state.spec)].map((p) => `接続待ち: スイッチ (${p.x},${p.y}) に壁がつながっていない`),
    ...pendingKeys(state.spec).map((p) => `接続待ち: ${p.kind === 'keys' ? 'かぎ' : 'ドア'} (${p.x},${p.y}) に同じ色の${p.kind === 'keys' ? 'ドア' : 'かぎ'}が無い`),
    ...pendingBridges(state.spec).map((p) => `接続待ち: 橋 (${p.x},${p.y}) の上下左右に水が無い`),
    ...pendingPaint(state.spec).map((p) => `接続待ち: ぬりマスの目標に${p.kind === 'start' ? 'スタート' : 'ゴール'} (${p.x},${p.y}) が含まれていない`),
  ];
  // 判定欄は [...接続待ち, ...analyzeの行, ...考えどころの行]。片方が先に返ったら、もう片方は「判定中…」にする。
  let analyzeLines = formatMetrics(null);
  let kangaeLines = formatKangae(null);
  const show = () => { if (shouldApplyResult(state, gen)) showMetrics([...wait(), ...analyzeLines, ...kangaeLines]); };
  show();
  const analyzePayload = lesson && lesson.selected !== null ? { spec: state.spec, lessonId: lesson.lessonId, index: lesson.selected } : { spec: state.spec };
  const analyze = post('/api/analyze', analyzePayload)
    .then(async (res) => {
      const body = await res.json();
      analyzeLines = res.ok ? formatMetrics(body) : ['未判定', ...(body.messages || []).map((m) => `! ${m}`)];
    })
    .catch((e) => { if (!aborted(e)) analyzeLines = ['未判定（判定サーバーに接続できません）']; })
    .then(show);
  const kangae = post('/api/kangae', { spec: state.spec })
    .then(async (res) => {
      const body = await res.json();
      kangaeLines = res.ok ? formatKangae(body) : ['考えどころ: 未判定', ...(body.messages || []).map((m) => `! ${m}`)];
    })
    .catch((e) => { if (!aborted(e)) kangaeLines = ['考えどころ: 未判定（判定サーバーに接続できません）']; })
    .then(show);
  await Promise.all([analyze, kangae]);
}

function scheduleAnalyze() {
  clearTimeout(analyzeTimer);
  analyzeTimer = setTimeout(analyzeNow, ANALYZE_DEBOUNCE_MS);
}

// 操作の結果を状態行へ出して描き直す
function apply(result) {
  notice = result.ok ? '' : `できません: ${result.reason}`;
  render();
  if (result.ok) scheduleAnalyze();
  refreshGenerateIfOpen(); // たたき台パネルが開いていれば、土台の判定を盤の変化に合わせる（#631）
}

// ステージ設定：とめる回数。空欄は0。不正値（負数・小数）は拒否して表示を元に戻す。
maxPausesEl.addEventListener('change', () => {
  const raw = maxPausesEl.value.trim();
  apply(setMaxPauses(state, raw === '' ? 0 : Number(raw)));
});

// 盤の大きさ：空欄・小数・範囲外・はみ出す縮小は setGrid が ng を返す。拒否時は render が入力を現在値へ戻す。
function applyGrid() {
  const num = (el) => (el.value.trim() === '' ? NaN : Number(el.value));
  const cols = num(gridWEl);
  const rows = num(gridHEl);
  const loss = shrinkLoss(state, cols, rows);
  if (loss.ok && loss.count > 0 && !confirm(`盤外の${loss.count}個の要素を消して縮小します`)) { render(); return; } // キャンセルは何もしない（入力欄は現在値へ戻す）
  apply(setGrid(state, cols, rows));
}
document.getElementById('grid-apply').addEventListener('click', applyGrid);

function doUndo() { const r = undo(state); apply(r); if (r.ok) syncTutFromSpec(); }
function doRedo() { const r = redo(state); apply(r); if (r.ok) syncTutFromSpec(); }

// undo／redo で戻った spec の text／script を、選択中の tutorial 面へ写す（#628）。play 面・未選択は何もしない。
function syncTutFromSpec() {
  if (!lesson || lesson.selected === null) return;
  const step = lesson.steps[lesson.selected];
  if (step.kind !== 'tutorial') return;
  for (const key of ['text', 'script']) {
    if (state.spec[key] === undefined) delete step[key]; else step[key] = state.spec[key];
  }
  lessonDirty = true;
  renderSteps();
  render();
}

// ---- ドラッグ連続配置（#647 段4）。単純タイル（isDragKey）と消しゴムだけ。2マス以上動いたときだけ pointer が担い、
// 単発（動かさない押して放す）は下の click に任せる。ドラッグ直後に出る click は無視する。----
let dragPending = null; // 押下中（まだ別のマスへ動いていない）{ start, last, trail }
let dragging = null; // ドラッグ中 { drag, last, trail, label }
let suppressClick = false;

const cellAtPoint = (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const cell = el && el.closest ? el.closest('.grid-cell') : null;
  return cell && boardWrap.contains(cell) ? { x: Number(cell.dataset.x), y: Number(cell.dataset.y) } : null;
};

function dragListen(on) {
  const f = on ? 'addEventListener' : 'removeEventListener';
  document[f]('pointermove', onDragMove);
  document[f]('pointerup', onDragUp);
  document[f]('pointercancel', onDragCancel);
}

function dragEndCleanup() {
  dragListen(false);
  dragPending = null;
  dragging = null;
  boardWrap.classList.remove('ed-dragging');
}

boardWrap.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
  if (e.shiftKey || moveFrom || !isDragKey(state.selected)) return;
  const c = cellAtPoint(e);
  if (!c) return;
  dragEndCleanup();
  dragPending = { start: c, last: c, trail: [c] };
  dragListen(true);
});

function onDragMove(e) {
  if (!dragPending && !dragging) return;
  const c = cellAtPoint(e);
  const cur = dragging || dragPending;
  if (!c) { cur.last = null; return; } // 盤外では置かず、盤内へ戻ったマスから再開
  if (cur.last && cur.last.x === c.x && cur.last.y === c.y) return;
  if (!dragging) {
    dragging = { drag: dragBegin(state, state.selected), last: dragPending.last, trail: [dragPending.start], label: state.selected === 'eraser' ? '消した' : '置いた' };
    dragPending = null;
    boardWrap.classList.add('ed-dragging');
    dragStep(state, dragging.drag, dragging.trail[0].x, dragging.trail[0].y);
  }
  const from = dragging.last;
  const cells = from ? lineCells(from.x, from.y, c.x, c.y).slice(1) : [c];
  for (const p of cells) { dragStep(state, dragging.drag, p.x, p.y); dragging.trail.push(p); }
  dragging.last = c;
  apply({ ok: true });
  markTrail(boardWrap, dragging.trail);
}

function onDragUp() {
  const d = dragging;
  dragEndCleanup();
  if (!d) return; // 動かさなかった＝従来の click に任せる
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  const n = dragEnd(state, d.drag);
  apply({ ok: true });
  notice = n > 0 ? `${n}マス${d.label}` : '';
  render();
}

function onDragCancel() {
  const d = dragging;
  dragEndCleanup();
  if (!d) return;
  dragCancel(state, d.drag);
  apply({ ok: true });
  notice = 'ドラッグを取り消した';
  render();
}

// マスのクリック。Shift+クリック＝動かす元を選ぶ → 次のクリックが行き先。それ以外はパレットの選択どおり置く／消す。
boardWrap.addEventListener('click', (e) => {
  if (suppressClick) { suppressClick = false; return; } // ドラッグ直後の click
  const cell = e.target.closest('.grid-cell');
  if (!cell) return;
  const x = Number(cell.dataset.x);
  const y = Number(cell.dataset.y);
  if (moveFrom) {
    const from = moveFrom;
    moveFrom = null;
    const r = move(state, from.x, from.y, x, y);
    if (r.ok && selSwitch && selSwitch.x === from.x && selSwitch.y === from.y) selSwitch = { x, y };
    if (r.ok && selKey && selKey.x === from.x && selKey.y === from.y) selKey = { kind: selKey.kind, x, y };
    apply(r);
    return;
  }
  if (e.shiftKey) {
    moveFrom = { x, y };
    notice = '';
    render();
    return;
  }
  if (state.selected === 'switches') { apply(switchClick(x, y)); return; }
  if (state.selected === 'keys' || state.selected === 'doors' || state.selected === 'periodic') { apply(keyClick(state.selected, x, y)); return; }
  if (state.selected === 'paint') { apply(togglePaint(state, x, y)); return; }
  apply(state.selected === 'eraser' ? erase(state, x, y) : place(state, state.selected, x, y));
});

undoEl.addEventListener('click', doUndo);
redoEl.addEventListener('click', doRedo);
document.addEventListener('keydown', (e) => {
  // 入力欄（種類不問）・選択欄・編集可能な要素での Ctrl+Z/Y は盤面に効かせない（#512）。
  const t = e.target;
  if (t && t.closest && t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  if (!(e.ctrlKey || e.metaKey)) return;
  if (dragging) return; // ドラッグ中の Ctrl+Z／Y は無視（履歴の畳みを壊さない）
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); }
  else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); doRedo(); }
});

boardArea.addEventListener('wheel', (e) => {
  e.preventDefault();
  setCellPx(wheelCellPx(state.cellPx, e.deltaY));
}, { passive: false });

document.getElementById('zoom-reset').addEventListener('click', () => setCellPx(CELL_PX_DEFAULT));

// ---- レッスンの面（読み込み・選択・複製・置き換え・削除・上下・固定・保存）。ブラウザ保存は使わない。----
let lesson = null; // createLessonState の値
let lessonDirty = false;
let placedIds = new Set(); // 下書きの配置・置き換えで触れた面の stepId（保存 NG の「自分の面が原因か」の判定用）
const lessonSelectEl = document.getElementById('lesson-select');
const stepListEl = document.getElementById('step-list');
const stepWarnEl = document.getElementById('step-warn');
const saveNgEl = document.getElementById('save-ng');
const stepBtn = (id) => document.getElementById(id);

function renderSteps() {
  const dups = lesson ? duplicateBoards(lesson.steps) : [];
  const dupIdx = new Set(dups.flat());
  stepListEl.replaceChildren(...(lesson ? lesson.steps : []).map((s, i) => {
    const d = document.createElement('div');
    d.className = `st${lesson.selected === i ? ' sel' : ''}${hasBoard(s) ? '' : ' nob'}`;
    d.dataset.index = String(i);
    const label = document.createElement('span');
    label.textContent = `${i + 1}. ${s.stepId} (${s.kind})`;
    d.append(label);
    const tags = [('gen' in s) ? 'gen' : '', dupIdx.has(i) ? '重複' : ''].filter(Boolean).join(' ');
    if (tags) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = tags; d.append(t); }
    d.addEventListener('click', () => chooseStep(i));
    return d;
  }));
  stepWarnEl.textContent = dups.map((g) => `同じ盤面: ${g.map((i) => lesson.steps[i].stepId).join('・')}（保存は止めない）`).join(' / ');
  const sel = lesson ? lesson.selected : null;
  const has = sel !== null;
  for (const id of ['step-up', 'step-down', 'step-dup', 'step-replace', 'step-pin', 'step-del']) stepBtn(id).disabled = !has;
  stepBtn('step-up').disabled = !has || sel === 0;
  stepBtn('step-down').disabled = !has || sel === lesson.steps.length - 1;
  stepBtn('step-pin').disabled = !has || !('gen' in lesson.steps[sel]);
  stepBtn('lesson-save').disabled = !lesson || !lessonDirty;
  stepBtn('step-add').disabled = !lesson;
  // チュートリアル：足せるのは「面を選んでいて、足せる並び」のときだけ。欄は tutorial の面を選んでいるときに出す。
  const tut = has && lesson.steps[sel].kind === 'tutorial';
  stepBtn('tut-add').disabled = !has || !addTutorialStep({ steps: lesson.steps.map((x) => x), selected: null }, state.spec).ok;
  stepBtn('tut-ctl').hidden = !tut;
  if (tut && stepBtn('tut-text').value !== (lesson.steps[sel].text || '')) stepBtn('tut-text').value = lesson.steps[sel].text || '';
  if (tut) renderTutScript(lesson.steps[sel]);
}

// おてほん手順欄：チップ（各 ×）＋末尾に「▶じっこう」固定。命令ボタンは allowedCommands の範囲だけ。ためし結果は表示のみ（保存の可否にはしない）。
const TUT_ARROW = { up: '↑', down: '↓', left: '←', right: '→' };
function tutTaps(step) {
  return (Array.isArray(step.script) ? step.script : []).filter((e) => e && e.tap !== 'run').map((e) => e.tap);
}
function renderTutScript(step) {
  const taps = tutTaps(step);
  const box = stepBtn('tut-chips');
  box.replaceChildren();
  taps.forEach((tap, i) => {
    const c = document.createElement('span');
    c.className = 'tut-chip';
    c.dataset.index = String(i);
    c.append(TUT_ARROW[tap] || tap);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'tut-chip-x';
    x.textContent = '×';
    x.setAttribute('aria-label', 'けす');
    x.addEventListener('click', () => changeTutScript(taps.filter((_, k) => k !== i)));
    c.append(x);
    box.append(c);
  });
  const run = document.createElement('span');
  run.className = 'tut-chip run';
  run.id = 'tut-run';
  run.textContent = '▶じっこう';
  box.append(run);
  const allowed = Array.isArray(step.allowedCommands) ? step.allowedCommands : [];
  for (const dir of Object.keys(TUT_ARROW)) stepBtn(`tut-cmd-${dir}`).hidden = !allowed.includes(dir);
  stepBtn('tut-back').disabled = taps.length === 0;
  const reach = tutorialReach(step);
  stepBtn('tut-reach').textContent = reach === null ? '' : reach ? 'ためし：ゴールに つく' : 'ためし：ゴールに つかない';
}
function changeTutScript(taps) {
  const r = setTutorialScript(state, taps.map((tap) => ({ tap })));
  if (r.ok) lesson.steps[lesson.selected].script = state.spec.script; // 面にもすぐ書く（text と同じ）
  lessonResult(r);
}

function lessonResult(result) {
  if (!result.ok) { notice = `できません: ${result.reason}`; } else { notice = ''; lessonDirty = true; }
  renderSteps();
  render();
}

function boardDirty() {
  return lesson && lesson.selected !== null && JSON.stringify(state.spec) !== JSON.stringify(lesson.steps[lesson.selected]);
}

// 保存していない変更（レッスン・置き換えていない盤・配置パネル）があるまま閉じる・再読み込みするとき、ブラウザの確認を出す（#849）
window.addEventListener('beforeunload', (e) => {
  if (lessonDirty || boardDirty() || layoutHasUnsaved()) { e.preventDefault(); e.returnValue = ''; }
});

function chooseStep(i) {
  if (boardDirty() && !window.confirm('盤面の編集が置き換えられていません。捨てて別の面を開きますか？')) return;
  const r = selectStep(lesson, i);
  if (r.ok) { loadSpec(state, r.value); moveFrom = null; notice = ''; scheduleAnalyze(); }
  else notice = `できません: ${r.reason}`;
  renderSteps();
  render();
}

async function loadLesson(id) {
  lesson = null;
  lessonDirty = false;
  placedIds = new Set();
  saveNgEl.replaceChildren();
  if (!id) { renderSteps(); return; }
  try {
    const res = await fetch(`/api/lessons/${encodeURIComponent(id)}`);
    const body = await res.json();
    if (!res.ok) { notice = `読めません: ${(body.messages || []).join(' / ')}`; }
    else { lesson = createLessonState(id, body.steps, body.keepHandwritten); notice = ''; }
  } catch { notice = '読めません（サーバーに接続できません）'; }
  renderSteps();
  render();
}

async function loadLessonList() {
  try {
    const res = await fetch('/api/lessons');
    const list = await res.json();
    for (const l of list) {
      const o = document.createElement('option');
      o.value = l.lessonId;
      o.textContent = `${l.lessonId}（${l.stepCount}面）`;
      lessonSelectEl.append(o);
    }
  } catch { notice = 'レッスン一覧を読めません'; render(); }
}

function showSaveNg(items) {
  saveNgEl.replaceChildren(...items.map((it) => {
    const d = document.createElement('div');
    if (it.own) d.className = 'own';
    d.textContent = `[${it.label}] ${it.message}`;
    return d;
  }));
}

async function saveLesson() {
  try {
    const res = await fetch(`/api/lessons/${encodeURIComponent(lesson.lessonId)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lesson.keepHandwritten ? { steps: lesson.steps, keepHandwritten: lesson.keepHandwritten } : lesson.steps) });
    const body = await res.json();
    if (res.ok) { lessonDirty = false; placedIds = new Set(); notice = '保存しました'; saveNgEl.replaceChildren(); }
    else {
      notice = '保存しません（下の検査結果を見てください）';
      showSaveNg(explainSaveNg(body.messages || [], [...placedIds]));
    }
  } catch { notice = '保存できません（サーバーに接続できません）'; }
  renderSteps();
  render();
}

lessonSelectEl.addEventListener('change', () => {
  if (lessonDirty && !window.confirm('保存していない変更があります。捨てて別のレッスンを開きますか？')) { lessonSelectEl.value = lesson ? lesson.lessonId : ''; return; }
  loadLesson(lessonSelectEl.value);
});
stepBtn('step-up').addEventListener('click', () => lessonResult(moveStep(lesson, lesson.selected, -1)));
stepBtn('step-down').addEventListener('click', () => lessonResult(moveStep(lesson, lesson.selected, 1)));
stepBtn('step-dup').addEventListener('click', () => {
  const r = duplicateStep(lesson, lesson.selected);
  if (r.ok) { loadSpec(state, lesson.steps[lesson.selected]); scheduleAnalyze(); }
  lessonResult(r);
});
stepBtn('step-replace').addEventListener('click', () => {
  const r = replaceStep(lesson, lesson.selected, state.spec);
  if (r.ok) { loadSpec(state, lesson.steps[lesson.selected]); placedIds.add(lesson.steps[lesson.selected].stepId); }
  lessonResult(r);
});
stepBtn('step-pin').addEventListener('click', () => {
  const r = pinStep(lesson, lesson.selected);
  if (r.ok) loadSpec(state, lesson.steps[lesson.selected]);
  lessonResult(r);
});
stepBtn('step-del').addEventListener('click', () => {
  if (!window.confirm('この面を削除しますか？（保存するまでファイルは変わりません）')) return;
  lessonResult(removeStep(lesson, lesson.selected));
});
stepBtn('lesson-save').addEventListener('click', saveLesson);
stepBtn('tut-add').addEventListener('click', () => {
  const r = addTutorialStep(lesson, state.spec);
  if (r.ok) { placedIds.add(lesson.steps[lesson.selected].stepId); loadSpec(state, lesson.steps[lesson.selected]); scheduleAnalyze(); }
  lessonResult(r);
});
stepBtn('tut-del').addEventListener('click', () => {
  if (!window.confirm('このチュートリアルの面を消しますか？（保存するまでファイルは変わりません）')) return;
  lessonResult(removeStep(lesson, lesson.selected));
});
for (const dir of Object.keys(TUT_ARROW)) {
  stepBtn(`tut-cmd-${dir}`).addEventListener('click', () => changeTutScript([...tutTaps(lesson.steps[lesson.selected]), dir]));
}
stepBtn('tut-back').addEventListener('click', () => changeTutScript(tutTaps(lesson.steps[lesson.selected]).slice(0, -1)));
stepBtn('tut-text').addEventListener('input', () => {
  const r = setStepText(state, stepBtn('tut-text').value);
  if (r.ok) { // 面にもすぐ書く（盤面の「置き換え」を待たない。boardDirty も揺らさない）
    const step = lesson.steps[lesson.selected];
    if (state.spec.text === undefined) delete step.text; else step.text = state.spec.text;
  }
  lessonResult(r);
});

loadLessonList();
renderPalette();
scheduleAnalyze();

// ---- 下書き（tools/editor/drafts/ へ保存。GET/PUT /api/drafts）。保存時は検査せず、面として置く（置き換え・追加）→ 保存のときに検査される。----
const draftNameEl = document.getElementById('draft-name');
const draftSelectEl = document.getElementById('draft-select');
const draftLoadEl = document.getElementById('draft-load');

async function loadDraftList() {
  try {
    const names = await (await fetch('/api/drafts')).json();
    draftSelectEl.replaceChildren(new Option('下書きを選ぶ', ''), ...names.map((n) => new Option(n, n)));
  } catch { notice = '下書き一覧を読めません'; render(); }
}

async function saveDraft() {
  const name = draftNameEl.value.trim();
  try {
    const res = await fetch(`/api/drafts/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state.spec) });
    const body = await res.json();
    notice = res.ok ? `下書き ${name} を保存しました` : `下書きを保存できません: ${(body.messages || []).join(' / ')}`;
    if (res.ok) await loadDraftList();
  } catch { notice = '下書きを保存できません（サーバーに接続できません）'; }
  render();
}

async function loadDraft() {
  const name = draftSelectEl.value;
  if (!name) return;
  if (boardDirty() && !window.confirm('盤面の編集が置き換えられていません。捨てて下書きを読み込みますか？')) return;
  try {
    const res = await fetch(`/api/drafts/${encodeURIComponent(name)}`);
    const body = await res.json();
    if (res.ok) { loadSpec(state, body.spec); draftNameEl.value = name; moveFrom = null; notice = `下書き ${name} を読み込みました`; scheduleAnalyze(); }
    else notice = `読めません: ${(body.messages || []).join(' / ')}`;
  } catch { notice = '下書きを読めません（サーバーに接続できません）'; }
  render();
}

draftSelectEl.addEventListener('change', () => { draftLoadEl.disabled = !draftSelectEl.value; });
document.getElementById('draft-save').addEventListener('click', saveDraft);
draftLoadEl.addEventListener('click', loadDraft);
stepBtn('step-add').addEventListener('click', () => {
  const r = addDraftStep(lesson, state.spec, draftNameEl.value.trim() || 'draft', lesson.selected);
  if (r.ok) { placedIds.add(lesson.steps[lesson.selected].stepId); loadSpec(state, lesson.steps[lesson.selected]); scheduleAnalyze(); }
  lessonResult(r);
});
loadDraftList();

// ---- たたき台（POST /api/generate）。設定 → 候補 GEN_COUNT 枚（drawBoard で縮小描画）→ 「これで編集」で盤に読み込む。----
const genPanelEl = document.getElementById('gen-panel');
const genRunEl = document.getElementById('gen-run');
const genMoreEl = document.getElementById('gen-more');
const genCancelEl = document.getElementById('gen-cancel');
const genStatusEl = document.getElementById('gen-status');
const genProblemsEl = document.getElementById('gen-problems');
const genCandsEl = document.getElementById('gen-cands');
const genNum = (id) => { const v = document.getElementById(id).value; return v === '' ? NaN : Number(v); };
const GEN_CAND_AREA_PX = 200; // 候補1枚の盤面の最大の辺
const GEN_BASE_AREA_PX = 120; // 土台の縮小図の最大の辺
const layoutOpenEl = document.getElementById('layout-open');
let genAbort = null; // 生成中の AbortController
let genNextSeed = null; // 「もう4枚」で使う次の seed

function readGenerateForm() {
  const baseOn = document.getElementById('gen-base-on').checked;
  return {
    base: baseOn ? baseFromSpec(state.spec) : null,
    baseDirty: baseOn && !!boardDirty(),
    cols: { min: genNum('gen-cols-min'), max: genNum('gen-cols-max') },
    rows: { min: genNum('gen-rows-min'), max: genNum('gen-rows-max') },
    walls: { min: genNum('gen-walls-min'), max: genNum('gen-walls-max') },
    shortestPath: { min: genNum('gen-sp-min'), max: genNum('gen-sp-max') },
    minTurns: genNum('gen-turns'),
    seed: genNum('gen-seed'),
    teach: document.getElementById('gen-teach').value,
    gimmicks: Object.fromEntries(GEN_GIMMICKS.map(([k]) => [k, { on: document.getElementById(`gen-${k}-on`).checked, min: genNum(`gen-${k}-min`), max: genNum(`gen-${k}-max`) }])),
  };
}

// 入力が変わるたびに検査し、問題があれば「つくる」「もう4枚」を押せなくする
function refreshGenerateForm() {
  const baseEl = document.getElementById('gen-base-on');
  const dirty = !!boardDirty();
  baseEl.disabled = dirty && !baseEl.checked; // 置き換え前の盤は土台にできない（ONにしたあとで盤を変えたときは、外せるように残す）
  const fixed = baseEl.checked;
  const baseIds = ['gen-cols-min', 'gen-cols-max', 'gen-rows-min', 'gen-rows-max', ...GEN_BASE_FIXED_GIMMICKS.flatMap((k) => [`gen-${k}-on`, `gen-${k}-min`, `gen-${k}-max`])];
  for (const id of baseIds) document.getElementById(id).disabled = fixed;
  const viewEl = document.getElementById('gen-base-view');
  const noteEl = document.getElementById('gen-base-note');
  viewEl.hidden = !fixed;
  if (fixed) {
    const spec = state.spec;
    noteEl.textContent = `土台：${spec.grid.cols}×${spec.grid.rows}・水${(spec.water || []).length}`;
    drawBoard({ boardWrap: viewEl, spec, cellSize: Math.max(6, Math.floor(GEN_BASE_AREA_PX / Math.max(spec.grid.cols, spec.grid.rows))), playerPos: spec.start || { x: -1, y: -1 } });
  } else {
    viewEl.replaceChildren();
    noteEl.textContent = dirty ? '（盤を置き換えてから）' : '';
  }
  const problems = checkGenerateForm(readGenerateForm());
  genProblemsEl.replaceChildren(...problems.map((t) => { const d = document.createElement('div'); d.textContent = t; return d; }));
  genRunEl.disabled = problems.length > 0 || genAbort !== null;
  genMoreEl.disabled = problems.length > 0 || genAbort !== null || genNextSeed === null;
  layoutOpenEl.disabled = genAbort !== null; // 生成中は「配置」を開かない（#618）
}

function refreshGenerateIfOpen() { if (!genPanelEl.hidden) refreshGenerateForm(); }

function openGeneratePanel() {
  genPanelEl.hidden = false;
  document.getElementById('gen-base-on').checked = false; // 開くたびに土台は OFF
  refreshGenerateForm();
}

function renderCandidates(list) {
  genCandsEl.replaceChildren(...list.map((c) => {
    const card = document.createElement('div');
    card.className = 'gen-cand';
    card.dataset.seed = String(c.seed);
    const holder = document.createElement('div');
    holder.className = 'gen-board';
    const size = Math.max(6, Math.floor(GEN_CAND_AREA_PX / Math.max(c.board.grid.cols, c.board.grid.rows)));
    drawBoard({ boardWrap: holder, spec: c.board, cellSize: size, playerPos: c.board.start });
    const cap = document.createElement('div');
    cap.className = 'cap';
    cap.textContent = `seed ${c.seed}・最短 ${c.shortestPath} 手`;
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'btn sm gen-pick';
    pick.textContent = 'これで編集';
    pick.addEventListener('click', () => pickCandidate(c));
    card.append(holder, cap, pick);
    return card;
  }));
}

// 候補を盤に読み込む。盤に置き換えていない編集があるときだけ確認する（chooseStep と同じ流儀）。
function pickCandidate(c) {
  if (boardDirty() && !window.confirm('盤面の編集が置き換えられていません。捨てて、たたき台を読み込みますか？')) return;
  loadSpec(state, c.board);
  moveFrom = null;
  notice = `たたき台（seed ${c.seed}）を読み込みました`;
  genPanelEl.hidden = true;
  scheduleAnalyze();
  render();
}

// seed から GEN_COUNT 枚つくる。やめる＝fetch を中断（サーバー側の worker も止まる）。
async function generateNow(seed) {
  const form = readGenerateForm();
  if (genAbort || checkGenerateForm(form).length > 0) return;
  const ctl = new AbortController();
  genAbort = ctl;
  genCancelEl.hidden = false;
  genStatusEl.textContent = generateStatusText('running');
  genCandsEl.replaceChildren();
  refreshGenerateForm();
  let text = '';
  try {
    const res = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildGenerateBody(form, seed)), signal: ctl.signal });
    const body = await res.json();
    if (!res.ok) text = `つくれません: ${(body.messages || []).join(' / ')}`;
    else {
      renderCandidates(body.candidates || []);
      text = generateStatusText(body.status);
      const note = unusedLandNote(form.base);
      if (note && (body.candidates || []).length > 0) text = text ? `${text}（${note}）` : note;
      genNextSeed = seed + GEN_COUNT;
    }
  } catch (e) {
    text = e && e.name === 'AbortError' ? 'やめました' : 'つくれません（サーバーに接続できません）';
  }
  genAbort = null;
  genCancelEl.hidden = true;
  genStatusEl.textContent = text;
  refreshGenerateForm();
}

// ---- ためしあそび（#403）。いまの盤面を play の面にして sessionStorage に渡し、子ども画面（/play.html）を別タブで開く。記録は残らない。----
document.getElementById('trial-open').addEventListener('click', () => {
  const tmp = { steps: [] };
  const r = addDraftStep(tmp, state.spec, 'trial');
  if (!r.ok) { lessonResult(r); return; }
  sessionStorage.setItem('editor-trial', JSON.stringify({ stage: tmp.steps[0], ts: Date.now() }));
  markGatePassedToday(); // エディタのオリジン（127.0.0.1）だけの印。開発者が自分で開くので、日次の保護者ゲートは出さない
  window.open('/play.html?dev=1&trial=1');
});

document.getElementById('gen-open').addEventListener('click', openGeneratePanel);
layoutOpenEl.addEventListener('click', openLayoutPanel);
document.getElementById('gen-close').addEventListener('click', () => { if (genAbort) genAbort.abort(); genPanelEl.hidden = true; });
genRunEl.addEventListener('click', () => { genNextSeed = null; generateNow(genNum('gen-seed')); });
genMoreEl.addEventListener('click', () => generateNow(genNextSeed));
genCancelEl.addEventListener('click', () => { if (genAbort) genAbort.abort(); });
genPanelEl.addEventListener('input', () => { genNextSeed = null; refreshGenerateForm(); });
