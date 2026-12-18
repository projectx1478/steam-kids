// Issue #858: GET /sync の keyset ページ送り（since + afterId、hasMore）を疑似D1で検証する。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../workers/steam-kids-sync/src/index.js';

const ORIGIN = 'https://projectx1478.github.io';
const ENDPOINT = 'https://steam-kids-sync.projectx1478.workers.dev';
const LEARNER = 'aaaaaaaa-1111-1111-1111-111111111111';
const SECRET = 'd'.repeat(32);

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// index.js の events SELECT を模す。afterId有り(SQLに 'ts = ?')はkeyset、無しは ts >= ?。
function createFakeDB(events, devices) {
  const cmp = (a, b) => (a.ts - b.ts) || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0);
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('SELECT learnerId FROM devices WHERE secretHash')) {
                const d = devices.find((x) => x.secretHash === args[0]);
                return d ? { learnerId: d.learnerId } : null;
              }
              throw new Error(`unhandled first: ${sql}`);
            },
            async all() {
              if (!sql.includes('FROM events')) throw new Error(`unhandled all: ${sql}`);
              const norm = sql.replace(/\s+/g, ' ');
              assert.match(norm, /ORDER BY ts ASC, eventId ASC/);
              const keyset = norm.includes('ts = ?');
              const [lid] = args;
              const limit = args[args.length - 1];
              let rows = events.filter((e) => e.learnerId === lid);
              if (keyset) {
                const [, since, , afterId] = args;
                rows = rows.filter((e) => e.ts > since || (e.ts === since && e.eventId > afterId));
              } else {
                rows = rows.filter((e) => e.ts >= args[1]);
              }
              return { results: rows.sort(cmp).slice(0, limit).map((e) => ({ ...e, payload: '{}' })) };
            },
          };
        },
      };
    },
  };
}

async function setup(events) {
  const env = { DB: createFakeDB(events, [{ secretHash: await sha256Hex(SECRET), learnerId: LEARNER }]) };
  return async (query) => {
    const res = await worker.fetch(
      new Request(`${ENDPOINT}/sync?${query}`, { headers: { Origin: ORIGIN, Authorization: `Bearer ${LEARNER}.${SECRET}` } }),
      env
    );
    return { status: res.status, body: await res.json() };
  };
}

const mk = (n, tsOf) =>
  Array.from({ length: n }, (_, i) => ({
    eventId: `e${String(i).padStart(5, '0')}`, learnerId: LEARNER, lessonId: 'l', stepId: 's', type: 'clear', ts: tsOf(i),
  }));

test('GET /sync: 1200件を keyset で2ページに分けて全件取れる（同一tsが境界をまたいでも欠けない）', async () => {
  // 999〜1001件目が同じtsになるよう、tsを粗くする
  const get = await setup(mk(1200, (i) => Math.floor(i / 3) * 10));
  const seen = [];
  let query = 'since=0';
  let pages = 0;
  for (;;) {
    const { status, body } = await get(query);
    assert.equal(status, 200);
    pages++;
    seen.push(...body.events);
    if (!body.hasMore) break;
    const last = body.events[body.events.length - 1];
    query = `since=${last.ts}&afterId=${last.eventId}`;
  }
  assert.equal(pages, 2);
  assert.equal(seen.length, 1200);
  assert.equal(new Set(seen.map((e) => e.eventId)).size, 1200, '重複なし');
});

test('GET /sync: 上限ちょうど・未満は hasMore:false で止まる', async () => {
  for (const n of [1000, 999, 0]) {
    const get = await setup(mk(n, (i) => i));
    const { body } = await get('since=0');
    assert.equal(body.events.length, n);
    assert.equal(body.hasMore, false);
  }
});

test('GET /sync: afterId無しの従来呼び出しは ts >= since で互換', async () => {
  const get = await setup(mk(5, (i) => i * 10));
  const { body } = await get('since=20');
  assert.deepEqual(body.events.map((e) => e.ts), [20, 30, 40]);
  assert.equal(body.hasMore, false);
});
