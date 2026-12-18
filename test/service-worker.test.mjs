// 移行元: .claude/verify/scenarios/sw-routing.mjs（ブラウザ不要）。実行: npm run test:unit
// Issue #28: service-worker.jsのfetchハンドラがメソッド・オリジンで正しく分岐することの確認。
// service-worker.jsのソースを疑似self/疑似caches/疑似fetchで読み込み、fetchイベントハンドラを直接呼んで
// ネットワークに依存せずルーティング判定のみを検証する（docs/caching.md参照）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unitsOf } from '../js/index-units.js';
import { silentWavBase64 } from './bgm-dummy-audio.mjs';

const code = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
const origin = 'http://localhost';

const fakeSelf = {
  addEventListener: () => {},
  location: new URL(`${origin}/service-worker.js`),
  skipWaiting: () => {},
  clients: { claim: () => {} },
};

const fetchCalls = [];
const stubFetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  fetchCalls.push({ url, cache: init?.cache });
  return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
};

// 実際のCache APIと同じくGET以外のRequestではputがrejectする疑似実装
const cachePutCalls = [];
const fakeCache = {
  put: async (req) => {
    if (req.method !== 'GET') {
      throw new TypeError(`Failed to execute 'put' on 'Cache': Request method '${req.method}' is unsupported`);
    }
    cachePutCalls.push({ url: req.url, method: req.method });
  },
};
const fakeCaches = { open: async () => fakeCache, match: async () => undefined };

// ネットワーク失敗かつキャッシュ未ヒットを再現するための、常に失敗するfetch
const failingFetch = async () => {
  throw new TypeError('network error');
};

function makeFetchHandler(fetchImpl, cachesImpl) {
  const localListeners = {};
  const localSelf = { ...fakeSelf, addEventListener: (type, fn) => { localListeners[type] = fn; } };
  new Function('self', 'fetch', 'caches', code)(localSelf, fetchImpl, cachesImpl);
  return localListeners.fetch;
}

async function fireWith(fetchHandler, url, method) {
  let respondWithPromise = null;
  let respondWithCalled = false;
  const event = {
    request: new Request(url, { method }),
    respondWith(p) {
      respondWithCalled = true;
      respondWithPromise = p;
    },
  };
  fetchHandler(event);
  let respondWithValue;
  let respondWithRejected = false;
  if (respondWithPromise) {
    try {
      respondWithValue = await respondWithPromise;
    } catch {
      respondWithRejected = true;
    }
  }
  return { respondWithCalled, respondWithValue, respondWithRejected };
}

const fetchHandler = makeFetchHandler(stubFetch, fakeCaches);
async function fire(url, method) {
  fetchCalls.length = 0;
  cachePutCalls.length = 0;
  const r = await fireWith(fetchHandler, url, method);
  return { respondWithCalled: r.respondWithCalled, fetched: fetchCalls.length > 0, cachePut: cachePutCalls.length > 0 };
}

test('service-worker: POSTは即座に素通しされfetchもcache.putも発生しない', async () => {
  const r = await fire(`${origin}/sync`, 'POST');
  assert.equal(r.respondWithCalled, false, 'POSTはrespondWithすら呼ばれず即座に素通しされる');
  assert.equal(r.fetched === false && r.cachePut === false, true, 'POSTではfetchもcache.putも発生しない');
});

test('service-worker: クロスオリジンGETは素通しされる', async () => {
  const r = await fire('https://steam-kids-sync.projectx1478.workers.dev/sync', 'GET');
  assert.equal(r.respondWithCalled, false, 'クロスオリジンGETはrespondWithが呼ばれず素通しされる(ブラウザに任せる)');
  assert.equal(r.fetched === false && r.cachePut === false, true, 'クロスオリジンGETはSWからfetchもcache.putも発生しない');
});

test('service-worker: 同一オリジンGET(アプリシェル)はfetch・キャッシュ書き込み・no-cache指定', async () => {
  const r = await fire(`${origin}/app.js`, 'GET');
  assert.equal(r.respondWithCalled === true && r.fetched === true, true, '同一オリジンGET(アプリシェル)はfetchされる');
  assert.equal(r.cachePut, true, '同一オリジンGETはキャッシュに書き込まれる(オフライン対応)');
  assert.equal(fetchCalls.some((c) => c.cache === 'no-cache'), true, 'アプリシェル取得はcache:"no-cache"を指定する(GitHub Pagesのmax-age=600を迂回)');
});

test('service-worker: レッスンJSONはfetchされキャッシュにも書き込まれる', async () => {
  const r = await fire(`${origin}/lessons/cmd-01-susumu.json`, 'GET');
  assert.equal(r.respondWithCalled === true && r.fetched === true && r.cachePut === true, true, 'レッスンJSONはfetchされキャッシュにも書き込まれる');
});

test('service-worker: 音源(audio/)はキャッシュ未ヒット時のみfetchして保存する（遅延保存）', async () => {
  const r = await fire(`${origin}/audio/title.ogg`, 'GET');
  assert.equal(r.respondWithCalled === true && r.fetched === true, true, 'audioはキャッシュ未ヒット時はfetchされる');
  assert.equal(r.cachePut, true, 'audioは取得後にキャッシュへ保存される');
  assert.equal(fetchCalls.some((c) => c.cache === 'no-cache'), false, 'audioは同名更新のためno-cache再検証を挟まない（キャッシュ優先）');
});

test('service-worker: 音源(audio/)はキャッシュヒット時はfetchしない', async () => {
  fetchCalls.length = 0;
  cachePutCalls.length = 0;
  const hitCaches = { open: async () => fakeCache, match: async () => new Response('ogg') };
  const hitHandler = makeFetchHandler(stubFetch, hitCaches);
  const r = await fireWith(hitHandler, `${origin}/audio/title.ogg`, 'GET');
  assert.equal(r.respondWithCalled, true, 'audioキャッシュヒットでもrespondWithで応答する');
  assert.equal(r.respondWithValue instanceof Response, true, 'audioキャッシュヒット時はキャッシュのResponseが返る');
  assert.equal(fetchCalls.length, 0, 'audioキャッシュヒット時はfetchしない');
  assert.equal(cachePutCalls.length, 0, 'audioキャッシュヒット時は再保存しない');
});

test('service-worker: 音源(audio/)の取得が404でもrejectしない（曲なし環境）', async () => {
  fetchCalls.length = 0;
  cachePutCalls.length = 0;
  const notFoundFetch = async () => new Response('nf', { status: 404 });
  const nfHandler = makeFetchHandler(notFoundFetch, fakeCaches);
  const r = await fireWith(nfHandler, `${origin}/audio/title.ogg`, 'GET');
  assert.equal(r.respondWithRejected, false, 'audioの404でもrespondWithはrejectしない');
  assert.equal(r.respondWithValue.status, 404, 'audioの404はそのまま返す');
  assert.equal(cachePutCalls.length, 0, 'audioの404はキャッシュへ保存しない');
});

test('service-worker: 音源(audio/)は版の付かない音源用キャッシュへ保存し、他はアプリ用キャッシュへ保存する', async () => {
  const opened = [];
  const namedCaches = { open: async (name) => { opened.push(name); return fakeCache; }, match: async () => undefined };
  const h = makeFetchHandler(stubFetch, namedCaches);
  await fireWith(h, `${origin}/audio/title.ogg`, 'GET');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(opened, ['steam-kids-audio'], 'audioはsteam-kids-audioへ保存される');
  opened.length = 0;
  await fireWith(h, `${origin}/app.js`, 'GET');
  await new Promise((r) => setImmediate(r));
  assert.equal(opened.length, 1, 'アプリシェルは1回だけ保存先を開く');
  assert.notEqual(opened[0], 'steam-kids-audio', 'アプリシェルは音源用キャッシュへ入れない');
});

test('service-worker: activateは音源用キャッシュを消さず、現行以外の旧キャッシュだけ消す', async () => {
  const listeners = {};
  const localSelf = { ...fakeSelf, addEventListener: (type, fn) => { listeners[type] = fn; } };
  const deleted = [];
  const activateCaches = {
    open: async () => fakeCache,
    keys: async () => ['steam-kids-audio', 'steam-kids-cache-dev', 'steam-kids-cache-old1', 'other'],
    delete: async (k) => { deleted.push(k); return true; },
  };
  new Function('self', 'fetch', 'caches', code)(localSelf, stubFetch, activateCaches);
  let waited = null;
  listeners.activate({ waitUntil: (p) => { waited = p; } });
  await waited;
  assert.deepEqual(deleted.sort(), ['other', 'steam-kids-cache-old1'], '音源用と現行のキャッシュは消えない');
});

test('service-worker: オフライン・未キャッシュでもResponseを返しrejectしない', async () => {
  const offlineHandler = makeFetchHandler(failingFetch, fakeCaches);
  const r = await fireWith(offlineHandler, `${origin}/app.js`, 'GET');
  assert.equal(r.respondWithRejected, false, 'オフライン・未キャッシュの同一オリジンGETでもrespondWithはrejectしない');
  assert.equal(r.respondWithValue instanceof Response, true, 'オフライン・未キャッシュ時はrespondWithにResponseインスタンスが渡る(undefinedにならない)');
});

// ---- Issue #738: navigateのignoreSearch照合・install時の公開レッスン先読み ----

async function offlineMatchArgs(request) {
  const calls = [];
  const matchCaches = {
    open: async () => fakeCache,
    match: async (...args) => { calls.push(args); return new Response('index'); },
  };
  const h = makeFetchHandler(failingFetch, matchCaches);
  let p = null;
  h({ request, respondWith: (x) => { p = x; } });
  const value = await p;
  return { calls, value };
}

test('service-worker: navigateのオフライン照合はignoreSearch:true付きで引く', async () => {
  const { calls, value } = await offlineMatchArgs({ url: `${origin}/index.html?view=map`, method: 'GET', mode: 'navigate' });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1], { ignoreSearch: true });
  assert.equal(await value.text(), 'index', 'キャッシュの応答が返る');
});

test('service-worker: navigateでないGETのオフライン照合は従来どおり（第2引数undefined）', async () => {
  const { calls } = await offlineMatchArgs({ url: `${origin}/style.css`, method: 'GET', mode: 'no-cors' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], undefined);
});

const indexText = readFileSync(new URL('../lessons/index.json', import.meta.url), 'utf8');
const indexJson = JSON.parse(indexText);

function runInstall(fetchImpl) {
  const puts = [];
  const cache = {
    addAll: async () => {},
    put: async (req) => { puts.push(typeof req === 'string' ? req : req.url); },
  };
  const listeners = {};
  const localSelf = { ...fakeSelf, addEventListener: (type, fn) => { listeners[type] = fn; } };
  new Function('self', 'fetch', 'caches', code)(localSelf, fetchImpl, { open: async () => cache });
  let waited = null;
  listeners.install({ waitUntil: (p) => { waited = p; } });
  return { puts, waited };
}

test('service-worker: installは index.json と公開レッスン全件を保存し、devOnlyは保存しない', async () => {
  const f = async (input) => {
    const u = typeof input === 'string' ? input : input.url;
    return new Response(u.endsWith('lessons/index.json') ? indexText : '{}', { status: 200 });
  };
  const { puts, waited } = runInstall(f);
  await waited;
  const units = unitsOf(indexJson);
  const expected = new Set(['./lessons/index.json']);
  for (const u of units) for (const id of [...(u.lessonIds ?? []), ...(u.practiceIds ?? [])]) expected.add(`./lessons/${id}.json`);
  assert.deepEqual(new Set(puts), expected);
  const devOnly = units.flatMap((u) => u.devOnlyIds ?? []).filter((id) => !expected.has(`./lessons/${id}.json`));
  for (const id of devOnly) assert.equal(puts.includes(`./lessons/${id}.json`), false, `devOnly ${id} は先読みしない`);
});

test('service-worker: installは index.json のfetchがrejectしてもresolveする', async () => {
  const { waited } = runInstall(failingFetch);
  await assert.doesNotReject(waited);
});

test('service-worker: installはレッスン1件が404でも他を保存してresolveする', async () => {
  const first = unitsOf(indexJson).flatMap((u) => u.lessonIds ?? [])[0];
  const f = async (input) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u.endsWith(`lessons/${first}.json`)) return new Response('nf', { status: 404 });
    return new Response(u.endsWith('lessons/index.json') ? indexText : '{}', { status: 200 });
  };
  const { puts, waited } = runInstall(f);
  await assert.doesNotReject(waited);
  assert.equal(puts.includes(`./lessons/${first}.json`), false);
  assert.equal(puts.length > 2, true, '他の公開レッスンは保存される');
});

// ---- Issue #861: エラー応答（ok でない）は保存しない ----

for (const [label, path] of [['レッスンJSON', '/lessons/cmd-01-susumu.json'], ['アプリシェル', '/app.js']]) {
  for (const status of [404, 503]) {
    test(`service-worker: ${label}が${status}ならcache.putせず、応答はそのまま返す`, async () => {
      cachePutCalls.length = 0;
      const h = makeFetchHandler(async () => new Response('err', { status }), fakeCaches);
      const r = await fireWith(h, `${origin}${path}`, 'GET');
      await new Promise((res) => setImmediate(res));
      assert.equal(r.respondWithValue.status, status, '応答は今までどおり返す');
      assert.equal(cachePutCalls.length, 0, 'エラー応答は保存しない');
    });
  }
}

// ---- Issue #862: 音源の Range 対応・全体保存（ダミー音源のみ。実音源には触れない） ----

function loadPure() {
  const f = new Function('self', 'fetch', 'caches', `${code}\nreturn { parseRange, respondRange };`);
  return f(fakeSelf, stubFetch, fakeCaches);
}
const { parseRange, respondRange } = loadPure();

test('parseRange: 通常・開始のみ・末尾n・範囲外・解釈不能', () => {
  assert.deepEqual(parseRange('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(parseRange('bytes=90-500', 100), { start: 90, end: 99 }, 'endは全体サイズに切り詰める');
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=-500', 100), { start: 0, end: 99 });
  assert.equal(parseRange('bytes=100-', 100), null, '開始が末尾以降は範囲外');
  assert.equal(parseRange('bytes=20-10', 100), null);
  assert.equal(parseRange('bytes=0-0,5-9', 100), undefined, '複数範囲はRangeを無視');
  assert.equal(parseRange('items=0-1', 100), undefined);
  assert.equal(parseRange('bytes=-', 100), undefined);
  assert.equal(parseRange(null, 100), undefined);
});

test('respondRange: 206にContent-Range・Content-Lengthが付き、中身は該当バイト', async () => {
  const full = new Response(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), { status: 200, headers: { 'Content-Type': 'audio/ogg' } });
  const r = await respondRange(full, 'bytes=2-5');
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(r.headers.get('content-length'), '4');
  assert.equal(r.headers.get('content-type'), 'audio/ogg');
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [2, 3, 4, 5]);
});

test('respondRange: 範囲外は416、解釈不能は200で全体', async () => {
  const mk = () => new Response(new Uint8Array(10), { status: 200 });
  const r416 = await respondRange(mk(), 'bytes=50-');
  assert.equal(r416.status, 416);
  assert.equal(r416.headers.get('content-range'), 'bytes */10');
  const r200 = await respondRange(mk(), 'bytes=0-1,3-4');
  assert.equal(r200.status, 200);
  assert.equal((await r200.arrayBuffer()).byteLength, 10);
});

// 保存されたものを実際に返す疑似 caches（Range 付き要求の挙動を通しで確認する）
function makeStoreCaches() {
  const store = new Map();
  const cache = {
    put: async (req, res) => {
      if (res.status === 206) throw new TypeError('Partial response (status code 206) is unsupported');
      store.set(typeof req === 'string' ? req : req.url, await res.arrayBuffer());
    },
  };
  return {
    store,
    open: async () => cache,
    match: async (req) => {
      const k = typeof req === 'string' ? req : req.url;
      return store.has(k) ? new Response(store.get(k).slice(0), { status: 200, headers: { 'Content-Type': 'audio/wav' } }) : undefined;
    },
  };
}

async function fireAudio(handler, url, range) {
  let p = null;
  const headers = range ? { Range: range } : {};
  handler({ request: new Request(url, { headers }), respondWith: (x) => { p = x; } });
  return p;
}

const dummyBytes = Buffer.from(silentWavBase64(0.1), 'base64');

test('service-worker: audioのRange付き要求でも、Rangeなしの全体をfetchして200で保存し、応答は206', async () => {
  const urls = [];
  const sc = makeStoreCaches();
  const h = makeFetchHandler(async (input) => {
    const req = typeof input === 'string' ? new Request(input) : input;
    urls.push({ url: req.url, range: req.headers.get('range') });
    return new Response(dummyBytes, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
  }, sc);
  const u = `${origin}/audio/title.ogg`;
  const r = await fireAudio(h, u, 'bytes=0-');
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), `bytes 0-${dummyBytes.length - 1}/${dummyBytes.length}`);
  assert.equal(r.headers.get('content-length'), String(dummyBytes.length));
  assert.deepEqual(urls, [{ url: u, range: null }], '取得はRangeなしの1回だけ');
  assert.equal(sc.store.has(u), true, '全体がキャッシュに保存される');
  assert.equal(sc.store.get(u).byteLength, dummyBytes.length);
  // 保存後：Rangeなしは200、Range付きは206。どちらもfetchしない
  const r2 = await fireAudio(h, u);
  assert.equal(r2.status, 200);
  assert.equal((await r2.arrayBuffer()).byteLength, dummyBytes.length);
  const r3 = await fireAudio(h, u, 'bytes=4-11');
  assert.equal(r3.status, 206);
  assert.equal(r3.headers.get('content-range'), `bytes 4-11/${dummyBytes.length}`);
  assert.equal((await r3.arrayBuffer()).byteLength, 8);
  assert.equal(urls.length, 1, '保存後は再取得しない');
});

test('service-worker: audioの同時要求は取得を1回にまとめる', async () => {
  let count = 0;
  const sc = makeStoreCaches();
  const h = makeFetchHandler(async () => {
    count++;
    await new Promise((res) => setImmediate(res));
    return new Response(dummyBytes, { status: 200 });
  }, { ...sc, match: async () => undefined });
  const u = `${origin}/audio/play_logic.ogg`;
  const [a, b] = await Promise.all([fireAudio(h, u, 'bytes=0-'), fireAudio(h, u)]);
  assert.equal(count, 1, '重複して取得しない');
  assert.equal(a.status, 206);
  assert.equal(b.status, 200);
  assert.equal((await b.arrayBuffer()).byteLength, dummyBytes.length);
});

test('service-worker: audioが404のRange付き要求はそのまま404で、保存しない', async () => {
  const sc = makeStoreCaches();
  const h = makeFetchHandler(async () => new Response('nf', { status: 404 }), sc);
  const r = await fireAudio(h, `${origin}/audio/x.ogg`, 'bytes=0-');
  assert.equal(r.status, 404);
  assert.equal(sc.store.size, 0);
});
