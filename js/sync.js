// 同期APIのクライアント層。仕様は docs/design-sync.md、Issue #21・#22。
// 同期はオプトイン。loadSyncState().enabled が false の端末は一切fetchしない。
import { SYNC_ENDPOINT } from './config.js';
import { S } from './state.js';
import { loadSyncState, saveSyncState, loadProfile, saveProfile, loadEvents, mergeAndSaveEvents, getActiveSlot } from './storage.js';
import { ensureGuardianToken } from './guardian.js';

const PUSH_BATCH_SIZE = 500;
// pullのページ送りの上限（暴走防止。1ページ最大1000件なので5万件まで）。
const MAX_PULL_PAGES = 50;
// Workerの WORKER_VERSION（workers/steam-kids-sync/src/index.js）と同じ値にする。
// API仕様を変えるPRでは両方を必ず同時に更新する（Issue #29。運用ルールは docs/design-sync.md 参照）。
export const EXPECTED_WORKER_VERSION = 'steam-kids-sync-v2';

// ヘッダ無し（デプロイ前の旧Worker）も不一致として扱う。クライアント配信(GitHub Pages・自動)と
// Workerデプロイ(手動wrangler deploy)の非対称により「クライアントだけ新しい」状態を検知する。
function readWorkerVersionMismatch(res) {
  return res.headers.get('X-Worker-Version') !== EXPECTED_WORKER_VERSION;
}

function pageQuery(last) {
  return `since=${last.ts}&afterId=${encodeURIComponent(last.eventId)}`;
}

function generateSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function authHeader(state, learnerId = S.learnerId) {
  return `Bearer ${learnerId}.${state.syncSecret}`;
}

// サーバーのエラー応答（{ error: 'code_expired' }等）をUI表示用のコードとして取り出す。
// パース不能な場合はHTTPステータスへフォールバックする。
async function errorTag(res) {
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string') return data.error;
  } catch {
    // ボディがJSONでない場合はステータスのみ使う
  }
  return `http_${res.status}`;
}

export function disable() {
  const state = loadSyncState();
  saveSyncState({ ...state, enabled: false });
}

export async function register() {
  const state = loadSyncState();
  const syncSecret = state.syncSecret || generateSecret();
  try {
    const res = await fetch(`${SYNC_ENDPOINT}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ learnerId: S.learnerId, syncSecret }),
    });
    if (!res.ok) {
      saveSyncState({ ...state, syncSecret, lastError: await errorTag(res) });
      return false;
    }
    saveSyncState({ ...state, syncSecret, enabled: true, lastError: null, lastSyncedAt: Date.now() });
    return true;
  } catch {
    saveSyncState({ ...state, syncSecret, lastError: 'network_error' });
    return false;
  }
}

// push・pullは始めた時点のスロットと学習者IDを持ち回り、通信の途中でタブが替わっても
// 保存先を変えない（Issue #859）。
export async function push(slot = getActiveSlot()) {
  const state = loadSyncState(slot);
  if (!state.enabled || !state.syncSecret) return;
  const learnerId = loadProfile(slot)?.learnerId ?? S.learnerId;

  const events = loadEvents(slot).filter((e) => e.ts >= state.lastPushedTs);
  if (events.length === 0) return;

  let lastPushedTs = state.lastPushedTs;
  let workerVersionMismatch = state.workerVersionMismatch;
  for (let i = 0; i < events.length; i += PUSH_BATCH_SIZE) {
    const batch = events.slice(i, i + PUSH_BATCH_SIZE);
    try {
      const res = await fetch(`${SYNC_ENDPOINT}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader(state, learnerId) },
        body: JSON.stringify({ events: batch }),
      });
      workerVersionMismatch = readWorkerVersionMismatch(res);
      if (!res.ok) {
        saveSyncState({ ...state, lastPushedTs, workerVersionMismatch, lastError: await errorTag(res) }, slot);
        return;
      }
      lastPushedTs = Math.max(lastPushedTs, ...batch.map((e) => e.ts));
    } catch {
      saveSyncState({ ...state, lastPushedTs, workerVersionMismatch, lastError: 'network_error' }, slot);
      return;
    }
  }
  saveSyncState({ ...state, lastPushedTs, workerVersionMismatch, lastError: null, lastSyncedAt: Date.now() }, slot);
}

export async function pull(slot = getActiveSlot()) {
  const state = loadSyncState(slot);
  if (!state.enabled || !state.syncSecret) return;
  const learnerId = loadProfile(slot)?.learnerId ?? S.learnerId;

  // 常に全件取得する（差分取得はしない）。他端末からのリンクコード乗り換えでこの学習者IDへ
  // 事後的に付け替わったイベントはtsが過去のままのため、tsベースの差分取得では以後
  // 二度と取得できなくなる(Issue #35)。1ページ上限（Worker側1000件）を超える分は、
  // (ts, eventId) のキーでページ送りして取り切る(Issue #858)。
  try {
    let query = 'since=0';
    for (let page = 0; page < MAX_PULL_PAGES; page++) {
      const res = await fetch(`${SYNC_ENDPOINT}/sync?${query}`, {
        headers: { Authorization: authHeader(state, learnerId) },
      });
      const workerVersionMismatch = readWorkerVersionMismatch(res);
      if (!res.ok) {
        saveSyncState({ ...state, workerVersionMismatch, lastError: await errorTag(res) }, slot);
        return;
      }
      const data = await res.json();
      const events = Array.isArray(data.events) ? data.events : [];
      if (events.length > 0) mergeAndSaveEvents(events, undefined, slot);
      const last = events[events.length - 1];
      // 続きが無い（短いページ）・進捗が無い（旧Workerが同じページを返す）なら止める
      if (data.hasMore !== true || !last || query === pageQuery(last)) {
        saveSyncState({ ...state, workerVersionMismatch, lastError: null, lastSyncedAt: Date.now() }, slot);
        return;
      }
      query = pageQuery(last);
    }
    saveSyncState({ ...state, lastError: null, lastSyncedAt: Date.now() }, slot);
  } catch {
    saveSyncState({ ...state, lastError: 'network_error' }, slot);
  }
}

export async function issueLinkCode() {
  const state = loadSyncState();
  if (!state.enabled || !state.syncSecret) return null;

  const guardianToken = await ensureGuardianToken();
  try {
    const res = await fetch(`${SYNC_ENDPOINT}/link/issue`, {
      method: 'POST',
      headers: {
        Authorization: authHeader(state),
        ...(guardianToken ? { 'X-Guardian-Token': guardianToken } : {}),
      },
    });
    if (!res.ok) {
      saveSyncState({ ...state, lastError: await errorTag(res) });
      return null;
    }
    const data = await res.json();
    saveSyncState({ ...state, lastError: null, lastSyncedAt: Date.now() });
    return data;
  } catch {
    saveSyncState({ ...state, lastError: 'network_error' });
    return null;
  }
}

export async function redeemLinkCode(code) {
  const state = loadSyncState();
  const syncSecret = state.syncSecret || generateSecret();

  try {
    const res = await fetch(`${SYNC_ENDPOINT}/link/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, syncSecret }),
    });
    if (!res.ok) {
      saveSyncState({ ...state, syncSecret, lastError: await errorTag(res) });
      return false;
    }
    const data = await res.json();
    saveProfile({ ...loadProfile(), learnerId: data.learnerId });
    S.learnerId = data.learnerId;
    // 乗り換え前のlastPushedTsを引き継ぐと、旧learnerIdの間に既に送信済みだったイベントのts境界が
    // そのまま残り、新learnerId側へ未送信のローカル履歴を送りそびれる可能性がある。0へリセットする。
    // pull()は常に全件取得のためlastPulledTsの概念はそもそも無い(Issue #35)。
    saveSyncState({
      ...state,
      syncSecret,
      enabled: true,
      lastPushedTs: 0,
      lastError: null,
      lastSyncedAt: Date.now(),
    });
    return true;
  } catch {
    saveSyncState({ ...state, syncSecret, lastError: 'network_error' });
    return false;
  }
}
