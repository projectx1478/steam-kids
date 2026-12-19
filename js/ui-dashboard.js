// ダッシュボード（/dashboard.html）の描画。summarize()の結果を描画するだけで、集計はしない。
import {
  loadEvents,
  loadProfile,
  saveProfile,
  loadSyncState,
  loadSlots,
  readSlotSummary,
  getActiveSlot,
  SLOT_COUNT,
} from './storage.js';
import { applySlot, ensureActiveSlot } from './state.js';
import { normalizeName, displayName } from './slot-utils.js';
import { summarize } from './analytics.js';
import { loadLesson } from './lesson-loader.js';
import { renderSyncSection } from './ui-sync.js';
import { push, pull } from './sync.js';
import { registerServiceWorker } from './register-sw.js';
import { APP_VERSION } from './config.js';
import { initGate } from './ui-gate.js';
import { READING_LEVELS } from './kanji-grades.js';
import { initSoundToggle } from './sfx.js';

const STATUS_LABELS = { not_started: '未着手', in_progress: '途中', cleared: 'クリア' };
const ALERT_LABELS = {
  retry: 'やり直しが3回以上',
  dwell: '滞在時間が中央値の2倍以上',
  predict: '予想を2回連続で外している',
};

function formatMs(ms) {
  return ms === null ? '記録なし' : `${(ms / 1000).toFixed(1)}秒`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderWorkerVersionBanner(root, mismatch) {
  root.innerHTML = '';
  if (!mismatch) return;
  const banner = el(
    'p',
    'worker-version-warning text-sm font-bold text-amber-800 bg-amber-100 border border-amber-300 rounded-lg px-3 py-2',
    '同期サーバーが更新待ちです。しばらくしてからページを再読み込みしてください'
  );
  banner.id = 'worker-version-warning';
  root.appendChild(banner);
}

function newProfile() {
  return { learnerId: crypto.randomUUID(), label: null, readingLevel: 0, createdAt: Date.now() };
}

// スロットのタブ。切替は端末のアクティブスロット（次に遊ぶ人）を変えず、表示だけ切り替える（Issue #218）。
function renderSlotTabs(root) {
  root.innerHTML = '';
  const { occupied } = loadSlots();
  const active = getActiveSlot();
  for (let i = 0; i < SLOT_COUNT; i++) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.dataset.slotTab = String(i);
    tab.setAttribute('aria-pressed', String(i === active));
    tab.disabled = !occupied[i];
    tab.className = `min-h-[48px] flex-1 px-3 rounded-lg text-sm border ${
      i === active ? 'bg-sky-700 text-white border-sky-700' : 'bg-white text-slate-700 border-slate-300'
    } ${occupied[i] ? '' : 'opacity-50'}`;
    tab.textContent = occupied[i] ? displayName(readSlotSummary(i).profile?.label, i) : 'あき';
    tab.addEventListener('click', () => {
      applySlot(i, { persist: false });
      renderDashboard();
    });
    root.appendChild(tab);
  }
}

function renderProfileSection(root) {
  root.innerHTML = '';
  root.appendChild(el('h2', 'text-lg font-bold text-slate-800 mb-2', '呼び名'));

  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'label-input';
  input.placeholder = '呼び名を入力';
  input.maxLength = 10;
  input.value = loadProfile()?.label ?? '';
  input.className = 'min-h-[48px] w-full px-3 rounded-lg border border-slate-300 text-base';
  input.addEventListener('change', () => {
    const profile = loadProfile() ?? newProfile();
    profile.label = normalizeName(input.value);
    saveProfile(profile);
    renderSlotTabs(document.getElementById('slot-tabs'));
  });
  root.appendChild(input);

  // よみレベル（端末内のみ・同期しない）。子どもが誤って変えないよう保護者ゲート内に置く（Issue #59）。
  root.appendChild(el('h2', 'text-lg font-bold text-slate-800 mt-4 mb-2', 'よみレベル'));
  const select = document.createElement('select');
  select.id = 'reading-level-select';
  select.className = 'min-h-[48px] w-full px-3 rounded-lg border border-slate-300 text-base';
  const currentLevel = loadProfile()?.readingLevel ?? 0;
  for (const { value, label } of READING_LEVELS) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = label;
    option.selected = value === currentLevel;
    select.appendChild(option);
  }
  select.addEventListener('change', () => {
    const profile = loadProfile() ?? newProfile();
    profile.readingLevel = Number(select.value);
    saveProfile(profile);
  });
  root.appendChild(select);

  // ふりがな・おと（問題画面からここへ移動。Issue #93）。ふりがなは端末内(profile)のみで
  // 保持し同期しない（Issue #59と同じ扱い）。おとは既存のsteamkids.soundをsfx.js経由で読み書きする。
  root.appendChild(el('h2', 'text-lg font-bold text-slate-800 mt-4 mb-2', 'ひょうじ・おと'));
  const toggleRow = el('div', 'flex gap-2');

  const furiganaBtn = document.createElement('button');
  furiganaBtn.type = 'button';
  furiganaBtn.id = 'furigana-toggle';
  const currentFurigana = loadProfile()?.furigana ?? true;
  furiganaBtn.setAttribute('aria-pressed', String(currentFurigana));
  furiganaBtn.textContent = 'ふりがな';
  furiganaBtn.className = 'min-h-[48px] px-3 rounded-lg bg-white border border-slate-300 text-sm flex-1';
  furiganaBtn.addEventListener('click', () => {
    const profile = loadProfile() ?? newProfile();
    profile.furigana = !(profile.furigana ?? true);
    saveProfile(profile);
    furiganaBtn.setAttribute('aria-pressed', String(profile.furigana));
  });
  toggleRow.appendChild(furiganaBtn);

  const soundBtn = document.createElement('button');
  soundBtn.type = 'button';
  soundBtn.id = 'sound-toggle';
  soundBtn.textContent = 'おと';
  soundBtn.className = 'min-h-[48px] px-3 rounded-lg bg-white border border-slate-300 text-sm flex-1';
  toggleRow.appendChild(soundBtn);
  initSoundToggle(soundBtn);

  root.appendChild(toggleRow);

  // もじを おおきく・うごきを へらす（Issue #379）。学習者ごと（profile・端末内のみ・同期しない）。
  // 子ども画面では <html> の data 属性で効く（js/display-prefs.js）。この保護者画面自体は変えない。
  const displayRow = el('div', 'flex gap-2 mt-2');
  for (const [id, key, label] of [
    ['large-text-toggle', 'largeText', 'もじを おおきく'],
    ['reduce-motion-toggle', 'reduceMotion', 'うごきを へらす'],
  ]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id;
    btn.setAttribute('aria-pressed', String(loadProfile()?.[key] === true));
    btn.textContent = label;
    btn.className = 'min-h-[48px] px-3 rounded-lg bg-white border border-slate-300 text-sm flex-1';
    btn.addEventListener('click', () => {
      const profile = loadProfile() ?? newProfile();
      profile[key] = profile[key] !== true;
      saveProfile(profile);
      btn.setAttribute('aria-pressed', String(profile[key]));
    });
    displayRow.appendChild(btn);
  }
  root.appendChild(displayRow);
}

function renderRecentSection(root, recentDays) {
  root.innerHTML = '';
  root.appendChild(el('h2', 'text-lg font-bold text-slate-800 mb-2', '直近7日の取り組み'));

  const row = el('div', 'recent-days flex gap-2 overflow-x-auto');
  recentDays.forEach((d) => {
    const cell = el('div', 'recent-day flex flex-col items-center min-w-[48px] px-2 py-1 rounded-lg bg-sky-50');
    cell.dataset.date = d.date;
    cell.dataset.count = String(d.count);
    cell.appendChild(el('span', 'text-[10px] text-slate-500', d.date.slice(5)));
    cell.appendChild(el('span', 'text-base font-bold text-sky-700', String(d.count)));
    row.appendChild(cell);
  });
  root.appendChild(row);
}

// 保護者に見せるステップ名（内部ID p1・s1 などは出さない。Issue #775）。
// stepId の kind と、play の通し番号から導く。教材が読めない・stepId が無いときは「ステップ」。
const STEP_KIND_LABELS = { intro: 'はじめ', summary: 'まとめ', tutorial: 'れんしゅう', predict: 'よそう' };
function stepDisplayName(stepId, steps) {
  if (!Array.isArray(steps)) return 'ステップ';
  let playNo = 0;
  for (const step of steps) {
    if (step.kind === 'play') playNo += 1;
    if (step.stepId !== stepId) continue;
    if (step.kind === 'play') return `もんだい ${playNo}`;
    return STEP_KIND_LABELS[step.kind] ?? 'ステップ';
  }
  return 'ステップ';
}

function renderStepRow(stepId, metrics, steps, { showRuns = false } = {}) {
  const hasAlert = metrics.alerts.length > 0;
  const row = el(
    'div',
    `step-row flex flex-col gap-1 p-2 rounded-lg ${hasAlert ? 'bg-rose-50 border border-rose-400' : 'bg-slate-50'}`
  );
  row.dataset.stepId = stepId;
  row.dataset.alert = String(hasAlert);

  row.appendChild(el('p', 'text-sm font-bold text-slate-700', stepDisplayName(stepId, steps)));

  const predictText =
    metrics.predictTotal > 0 ? ` ・ 予想 ${metrics.predictCorrectCount}/${metrics.predictTotal}正解` : '';
  row.appendChild(
    el(
      'p',
      'text-xs text-slate-600',
      `やり直し ${metrics.retryCount}回 ・ 滞在時間 ${formatMs(metrics.latestDwellMs)}${predictText}`
    )
  );

  if (showRuns && typeof metrics.runsToClear === 'number') {
    const runs = el('p', 'runs-to-clear text-xs text-slate-600', `クリアまでの実行 ${metrics.runsToClear}回`);
    runs.dataset.runs = String(metrics.runsToClear);
    row.appendChild(runs);
  }

  if (hasAlert) {
    row.appendChild(
      el('p', 'alert-reasons text-xs font-bold text-rose-700', metrics.alerts.map((a) => ALERT_LABELS[a]).join(' ・ '))
    );
  }

  return row;
}

async function renderLessonCard(lessonId, lesson, { practiceIds = [] } = {}) {
  const card = el('article', 'lesson-card bg-white rounded-2xl shadow p-4 flex flex-col gap-2');
  card.dataset.lessonId = lessonId;
  card.dataset.status = lesson.status;

  let title = lessonId;
  let lessonSteps = null;
  try {
    const loaded = await loadLesson(lessonId);
    title = loaded.title;
    lessonSteps = loaded.steps;
  } catch {
    // レッスンJSONが見つからない場合はlessonIdをそのまま表示する
  }

  const header = el('div', 'flex items-center justify-between gap-2');
  header.appendChild(el('h2', 'text-lg font-bold text-slate-800', title));
  header.appendChild(
    el('span', 'status-badge text-sm px-2 py-1 rounded-full bg-slate-200 text-slate-700', STATUS_LABELS[lesson.status])
  );
  card.appendChild(header);

  if (lesson.abandonedStepId) {
    card.appendChild(el('p', 'abandoned-at text-sm text-amber-700', `とまった場所: ${stepDisplayName(lesson.abandonedStepId, lessonSteps)}`));
  }

  const stepsWrap = el('div', 'flex flex-col gap-2');
  Object.entries(lesson.steps).forEach(([stepId, metrics]) => stepsWrap.appendChild(renderStepRow(stepId, metrics, lessonSteps, { showRuns: !practiceIds.includes(lessonId) })));
  card.appendChild(stepsWrap);

  return card;
}

// DOMの外（fragment）で組み、最後に一度で入れ替える。isStale()が真なら（後から始まった描画がある）捨てる（Issue #859）。
async function renderLessonsSection(root, lessons, { practiceIds = [], isStale = () => false } = {}) {
  const frag = document.createDocumentFragment();
  const entries = Object.entries(lessons);
  if (entries.length === 0) {
    frag.appendChild(el('p', 'text-slate-500 text-center py-8', 'まだ記録がありません'));
  }
  for (const [lessonId, lesson] of entries) {
    frag.appendChild(await renderLessonCard(lessonId, lesson, { practiceIds }));
  }
  if (isStale()) return;
  root.replaceChildren(frag);
}

// lessons/index.json の longTrialIds（長尺試作）と practiceIds（れんしゅう）。読めなければ両方空（従来どおりの表示）。
async function loadIndexIds() {
  const empty = { longTrialIds: [], practiceIds: [] };
  try {
    const res = await fetch('./lessons/index.json');
    if (!res.ok) return empty;
    const index = await res.json();
    const practiceIds = (Array.isArray(index.tracks) ? index.tracks : [])
      .flatMap((t) => (Array.isArray(t.units) ? t.units : []))
      .flatMap((u) => (Array.isArray(u.practiceIds) ? u.practiceIds : []));
    return { longTrialIds: Array.isArray(index.longTrialIds) ? index.longTrialIds : [], practiceIds };
  } catch {
    return empty;
  }
}

// 描画の世代番号。await のあいだにタブ切替などで次の描画が始まったら、古い描画は結果を捨てる（Issue #859）。
let renderGeneration = 0;

async function renderDashboard() {
  const generation = ++renderGeneration;
  const isStale = () => generation !== renderGeneration;
  // 同期は始めた時点のスロットへ保存する。途中でタブを切り替えても別スロットのキーは変わらない。
  const slot = getActiveSlot();
  if (loadSyncState(slot).enabled) {
    await push(slot);
    await pull(slot);
  }
  if (isStale()) return;

  const events = loadEvents();
  const { longTrialIds, practiceIds } = await loadIndexIds();
  if (isStale()) return;
  const result = summarize(events, Date.now(), { longTrialIds });

  renderWorkerVersionBanner(document.getElementById('worker-version-banner'), loadSyncState().workerVersionMismatch);
  renderSlotTabs(document.getElementById('slot-tabs'));
  renderProfileSection(document.getElementById('profile-section'));
  renderSyncSection(document.getElementById('sync-section'), { onChange: renderDashboard });
  renderRecentSection(document.getElementById('recent-section'), result.recentDays);
  await renderLessonsSection(document.getElementById('lessons-section'), result.lessons, { practiceIds, isStale });
  document.getElementById('version-footer').textContent = APP_VERSION;
}

ensureActiveSlot();
initGate({ onUnlock: renderDashboard });
registerServiceWorker();
