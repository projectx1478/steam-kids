// シーソー(teko-01-tsuriai)のクリア直後：操作行が空き枠（…）のまま盤面が縮まず、間のあとに結果ダイアログが
// 操作画面(data-sk-screen=frame)全体に被さること。見出しは途中ステージのみ、つぎへが上・ためしなおすが下(Issue #342)。

export const name = 'C10 シーソーのクリア演出: 間→ダイアログ(data-sk-screen=frame 全体)・盤面の高さ不変・背面inert(Issue #342)';
import { enterPlay } from '../helpers.mjs';

const inside = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.width <= b.x + b.width + 0.5 && a.y + a.height <= b.y + b.height + 0.5;

export default async function run({ page, check }) {
  await page.setViewportSize({ width: 360, height: 640 });
  const boardBox = async () => await (await page.$('[data-sk-screen="board"]')).boundingBox();
  const playBox = async () => await (await page.$('[data-sk-screen="frame"]')).boundingBox();

  await enterPlay(page, 'teko-01-tsuriai');
  const boardBefore = await boardBox();

  // p1（途中ステージ）：解は2
  await page.click('[data-action="pos-right"]');
  await page.click('[data-action="run"]');
  await page.waitForSelector('[data-result-gap]', { timeout: 10000 });
  await check('クリア直後: 操作行が空き枠（…）になる', async () => (await page.$$('[data-result-gap]')).length, 1);
  await check('クリア直後: 結果ボタンはまだ出ない', async () => (await page.$$('[data-action="next-stage"], [data-action="replay"]')).length, 0);
  await check('間の最中: 盤面(data-sk-screen=board)の境界ボックスが変わらない', async () => await boardBox(), boardBefore);
  await check('間の最中: ダイアログは無い', async () => (await page.$$('[data-result-dialog]')).length, 0);

  await page.waitForSelector('[data-result-dialog]', { timeout: 4000 });
  await check('間のあと: 「…」は消える', async () => (await page.$$('[data-result-gap]')).length, 0);
  await check('間のあと: 結果ボタンは操作行(data-sk-screen=actions)に出ない', async () => (await page.$$('[data-sk-screen="actions"] [data-action="next-stage"], [data-sk-screen="actions"] [data-action="replay"]')).length, 0);
  await check('ダイアログは操作画面(data-sk-screen=frame)の外(#stage の子)にあり、その境界内に収まる(Issue #347)', async () => {
    const inPlay = await page.evaluate(() => {
      const row = document.querySelector('[data-result-dialog]').closest('[data-result-row]');
      return row.parentElement.id === 'stage' && row.closest('[data-sk-screen="frame"]') === null;
    });
    return inPlay && inside(await (await page.$('[data-result-dialog]')).boundingBox(), await playBox());
  }, true);
  await check('途中ステージ: 見出し「つぎへ すすもう」が出る', async () =>
    page.evaluate(() => document.querySelector('[data-result-dialog]').textContent.includes('つぎへ すすもう')), true);
  const nextBox = await (await page.$('[data-action="next-stage"]')).boundingBox();
  const replayBox = await (await page.$('[data-action="replay"]')).boundingBox();
  await check('つぎの ステージが上・ためしなおすが下', async () => nextBox.y < replayBox.y, true);
  await check('クリア前後で盤面(data-sk-screen=board)の境界ボックスが変わらない', async () => await boardBox(), boardBefore);
  await page.waitForTimeout(3600); // 「やったね！」トーストが消えて問い文へ戻った後も
  await check('トースト消去後も盤面の境界ボックスが変わらない', async () => await boardBox(), boardBefore);
  await check('ダイアログ表示中: 背面の盤面・操作行が inert', async () =>
    page.evaluate(() => ['[data-sk-screen="board"]', '[data-sk-screen="actions"]'].every((s) => document.querySelector(s).closest('[inert]') !== null)), true);
  await check('ダイアログ表示中: 「← もどる」(#back-btn)は inert でない', async () =>
    page.evaluate(() => document.querySelector('#back-btn').closest('[inert]') === null), true);

  // ためしなおす：ダイアログと inert が片付き、操作行が戻る
  await page.click('[data-action="replay"]');
  await page.waitForSelector('[data-action="run"]');
  await check('ためしなおす: ダイアログが消える', async () => (await page.$$('[data-result-dialog]')).length, 0);
  await check('ためしなおす: inert が外れる', async () =>
    page.evaluate(() => document.querySelector('[data-action="run"]').closest('[inert]') === null), true);

  // 最終ステージ（p8）：見出しなし・ボタンは next。p1を解き直し、p2〜p7（解は4・6・6・3・4・6、開始は1。#852）を順に通す
  await page.click('[data-action="pos-right"]');
  await page.click('[data-action="run"]');
  await page.waitForSelector('[data-action="next-stage"]', { timeout: 10000 });
  for (const sol of [4, 6, 6, 3, 4, 6]) {
    await page.click('[data-action="next-stage"]');
    await page.waitForSelector('[data-action="pos-right"]');
    for (let i = 1; i < sol; i += 1) await page.click('[data-action="pos-right"]');
    await page.click('[data-action="run"]');
    await page.waitForSelector('[data-action="next-stage"]', { timeout: 10000 });
  }
  await page.click('[data-action="next-stage"]');
  await page.waitForSelector('[data-action="pos-right"]');
  for (let i = 0; i < 4; i += 1) await page.click('[data-action="pos-right"]'); // p8：解5（開始1、▶4回。#852）
  await page.click('[data-action="run"]');
  await page.waitForSelector('[data-action="next"]', { timeout: 10000 });
  await check('最終ステージ: 見出しは出ない', async () =>
    page.evaluate(() => document.querySelector('[data-result-dialog]').querySelectorAll('p').length), 0);
  await check('最終ステージ: つぎへが上・ためしなおすが下', async () => {
    const n = await (await page.$('[data-action="next"]')).boundingBox();
    const r = await (await page.$('[data-action="replay"]')).boundingBox();
    return n.y < r.y;
  }, true);
}
