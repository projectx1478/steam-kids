// Issue #863-1：直近7日の日付キーは端末のローカル日付（localDateKey）。UTCだと日本時間0〜9時が前日に数えられる。
// 端末のタイムゾーンを日本時間に固定して調べる（このファイルだけ別プロセスで動くため他のテストに影響しない）。
process.env.TZ = 'Asia/Tokyo';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../js/analytics.js';

const ev = (eventId, ts) => ({ eventId, learnerId: 'l', lessonId: 'cmd-01', stepId: 's1', type: 'run', ts, payload: {} });

test('recentDays: 日本時間07:30の記録がその日の欄に数えられる', () => {
  const now = new Date(2026, 11, 18, 8, 0).getTime(); // 2026-12-18 08:00 JST（UTCでは12-17 23:00）
  const ts = new Date(2026, 11, 18, 7, 30).getTime();
  const { recentDays } = summarize([ev('e1', ts)], now);
  assert.equal(recentDays.length, 7);
  assert.equal(recentDays[6].date, '2026-12-18', '最終日は端末のローカル日付');
  assert.equal(recentDays[6].count, 1, '07:30の記録が今日の欄に入る');
  assert.equal(recentDays[5].count, 0, '前日の欄には入らない');
});

test('recentDays: 日付は連続した7日で、0時台の記録もその日に入る', () => {
  const now = new Date(2026, 11, 18, 0, 30).getTime();
  const ts = new Date(2026, 11, 18, 0, 10).getTime();
  const { recentDays } = summarize([ev('e1', ts)], now);
  assert.deepEqual(
    recentDays.map((d) => d.date),
    ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']
  );
  assert.equal(recentDays[6].count, 1);
});
