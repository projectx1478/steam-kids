// Issue #860: changePasscode は同期オンならサーバー更新を先に行い、changed:true のときだけ端末側を変える。
// localStorageとfetchを疑似実装に差し替えて js/guardian.js を直接呼ぶ。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => void storage.set(k, String(v)),
  removeItem: (k) => void storage.delete(k),
};

let fetchImpl = async () => new Response('{}', { status: 200 });
let fetchCalls = [];
globalThis.fetch = async (url, init = {}) => {
  fetchCalls.push({ url: String(url), init });
  return fetchImpl(url, init);
};

const { changePasscode, setPasscode, verifyPasscode } = await import('../js/guardian.js');

const setSync = (s) => localStorage.setItem('steamkids.sync', JSON.stringify(s));
const syncOn = { enabled: true, syncSecret: 's'.repeat(32) };
const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function reset(sync) {
  fetchCalls = [];
  storage.clear();
  if (sync) setSync(sync);
  await setPasscode('oldpass');
}

test('changePasscode: 同期オンでchanged:trueなら端末側も新しい合言葉になる', async () => {
  await reset(syncOn);
  fetchImpl = async () => jsonRes({ changed: true });
  assert.equal(await changePasscode('oldpass', 'newpass'), null);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url.endsWith('/guardian/change'), true);
  assert.equal(await verifyPasscode('newpass'), true);
  assert.equal(await verifyPasscode('oldpass'), false);
});

for (const [label, impl] of [
  ['401', async () => jsonRes({ error: 'unauthorized' }, 401)],
  ['429', async () => jsonRes({ error: 'too_many_requests' }, 429)],
  ['changed無し', async () => jsonRes({})],
  ['通信失敗', async () => { throw new TypeError('network'); }],
]) {
  test(`changePasscode: 同期オンでサーバー失敗(${label})ならserver_failedで端末側を変えない`, async () => {
    await reset(syncOn);
    fetchImpl = impl;
    assert.equal(await changePasscode('oldpass', 'newpass'), 'server_failed');
    assert.equal(await verifyPasscode('oldpass'), true, '端末側は元の合言葉のまま');
    assert.equal(await verifyPasscode('newpass'), false);
  });
}

test('changePasscode: 同期オフはfetchせず端末側だけ変える(従来どおり)', async () => {
  await reset({ enabled: false });
  assert.equal(await changePasscode('oldpass', 'newpass'), null);
  assert.equal(fetchCalls.length, 0);
  assert.equal(await verifyPasscode('newpass'), true);
});

test('changePasscode: 現在の合言葉違い・短すぎはサーバーへ送らない', async () => {
  await reset(syncOn);
  assert.equal(await changePasscode('wrong', 'newpass'), 'wrong_current');
  assert.equal(await changePasscode('oldpass', 'abc'), 'too_short');
  assert.equal(fetchCalls.length, 0);
});
