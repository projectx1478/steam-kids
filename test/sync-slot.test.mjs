// Issue #859：同期（push・pull）は始めた時点のスロットへ保存する。途中でアクティブスロットが替わっても、
// 別スロットのキー（events・sync）は変わらない。ブラウザ不要。
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const ENDPOINT = 'https://steam-kids-sync.projectx1478.workers.dev';

class StorageStub {
  getItem(k) {
    return Object.hasOwn(this, k) ? this[k] : null;
  }
  setItem(k, v) {
    this[k] = String(v);
  }
  removeItem(k) {
    delete this[k];
  }
}
const ls = new StorageStub();
globalThis.localStorage = ls;
const clear = () => Object.keys(ls).forEach((k) => delete ls[k]);

// fetchの応答の前に呼ばれるフック（通信の途中でタブを切り替える操作を再現する）。
let duringFetch = () => {};
let handler = () => ({});
globalThis.fetch = async (url, init = {}) => {
  duringFetch();
  const method = init.method || 'GET';
  if (!String(url).startsWith(`${ENDPOINT}/sync`)) throw new Error(`想定外のURL: ${url}`);
  const body = init.body ? JSON.parse(init.body) : null;
  return new Response(JSON.stringify(handler(method, String(url), body, init)), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

const storage = await import('../js/storage.js');
const { push, pull } = await import('../js/sync.js');
const { S } = await import('../js/state.js');

const SECRET_A = 'a'.repeat(32);
const evt = (eventId, ts) => ({ eventId, learnerId: 'LA', lessonId: 'cmd-01-susumu', stepId: 's1', type: 'run', ts, payload: {} });

beforeEach(() => {
  clear();
  handler = () => ({});
  duringFetch = () => {};
  // スロットA（0）は同期オン、B（1）は別の子の記録。
  ls.setItem('steamkids.profile', JSON.stringify({ learnerId: 'LA', label: null, createdAt: 1 }));
  ls.setItem('steamkids.sync', JSON.stringify({ enabled: true, syncSecret: SECRET_A, lastPushedTs: 0, lastError: null }));
  ls.setItem('steamkids.events', JSON.stringify([evt('a1', 100)]));
  ls.setItem('steamkids.s2.profile', JSON.stringify({ learnerId: 'LB', label: null, createdAt: 1 }));
  ls.setItem('steamkids.s2.events', JSON.stringify([{ ...evt('b1', 200), learnerId: 'LB' }]));
  storage.setActiveSlot(0);
  S.learnerId = 'LA';
});

test('storage: slot引数でそのスロットのキーだけを読み書きする', () => {
  storage.setActiveSlot(1);
  assert.equal(storage.loadSyncState(0).syncSecret, SECRET_A, '引数のスロットを読む');
  assert.equal(storage.loadSyncState().syncSecret, null, '省略時はアクティブスロット');
  storage.saveSyncState({ ...storage.loadSyncState(0), lastError: 'x' }, 0);
  assert.equal(JSON.parse(ls.getItem('steamkids.sync')).lastError, 'x');
  assert.equal(ls.getItem('steamkids.s2.sync'), null, 'Bのキーは作られない');
  storage.mergeAndSaveEvents([evt('a2', 300)], 5000, 0);
  assert.equal(JSON.parse(ls.getItem('steamkids.events')).length, 2);
  assert.equal(JSON.parse(ls.getItem('steamkids.s2.events')).length, 1);
});

test('pull: 通信の途中でBへ切り替えても、Aの記録と同期状態はAのキーに保存されBは変わらない', async () => {
  let authSeen = null;
  handler = (_m, _u, _b, init) => {
    authSeen = init.headers.Authorization;
    return { events: [evt('a2', 300)] };
  };
  duringFetch = () => {
    storage.setActiveSlot(1);
    S.learnerId = 'LB';
  };
  const bEventsBefore = ls.getItem('steamkids.s2.events');
  await pull();
  assert.equal(authSeen, `Bearer LA.${SECRET_A}`, 'learnerIdは始めた時点のもの');
  assert.equal(JSON.parse(ls.getItem('steamkids.events')).length, 2, 'Aの記録に取り込まれる');
  assert.equal(JSON.parse(ls.getItem('steamkids.sync')).lastSyncedAt > 0, true, 'Aの同期状態が更新される');
  assert.equal(ls.getItem('steamkids.s2.events'), bEventsBefore, 'Bの記録は変わらない');
  assert.equal(ls.getItem('steamkids.s2.sync'), null, 'Bに同期状態（syncSecret）が書かれない');
});

test('push: 通信の途中でBへ切り替えても、同期状態はAのキーに保存されBに書かれない', async () => {
  handler = () => ({ acceptedCount: 1 });
  duringFetch = () => {
    storage.setActiveSlot(1);
    S.learnerId = 'LB';
  };
  await push();
  assert.equal(JSON.parse(ls.getItem('steamkids.sync')).lastPushedTs, 100, 'Aのlastpushedが進む');
  assert.equal(ls.getItem('steamkids.s2.sync'), null, 'Bに同期状態が書かれない');
});
