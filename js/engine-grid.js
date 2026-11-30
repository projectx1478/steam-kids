// grid-runtimeの純粋関数。DOMに触れない。命令列と盤面仕様から経路と到達判定を返す。
import { GIMMICKS } from './gimmicks/index.js';
import { expandGroupSwitches } from './gimmicks/switches.js';

const MOVES = {
  up: (p) => ({ x: p.x, y: p.y - 1 }),
  down: (p) => ({ x: p.x, y: p.y + 1 }),
  left: (p) => ({ x: p.x - 1, y: p.y }),
  right: (p) => ({ x: p.x + 1, y: p.y }),
};
const COMMANDS = Object.keys(MOVES);

// step（play/tutorial/intro.demo相当のオブジェクト）から盤面specを組み立てる。grid/walls/items/ice
// を既定値で補う。未知のフィールド（将来のギミック用データ）もそのまま通す（Issue #123）。
export function boardSpec(rawStep) {
  const step = expandGroupSwitches(rawStep); // 色連動スイッチの group を targets に展開（Issue #392。冪等）
  return {
    ...step,
    grid: step.grid || {},
    walls: Array.isArray(step.walls) ? step.walls : [],
    items: Array.isArray(step.items) ? step.items : [],
    ice: Array.isArray(step.ice) ? step.ice : [],
  };
}

// 各ギミックの初期状態をspecから組み立てる（GIMMICKS.keyごとに1つ）。
export function initGimmickStates(spec) {
  const states = {};
  for (const g of GIMMICKS) states[g.key] = g.initState(spec);
  return states;
}

// posへ進んだ直後の全ギミック状態を返す（不変更新。既存statesは書き換えない）。
export function enterAll(states, spec, pos) {
  const next = {};
  for (const g of GIMMICKS) next[g.key] = g.enter(states[g.key], pos, spec);
  return next;
}

// 任意フックdead?(state)：真ならその状態から二度とクリアできない（BFSはその遷移を捨てる。枝刈りのみで最短手数は変わらない）。
export function isDead(states) {
  return GIMMICKS.some((g) => g.dead?.(states[g.key]));
}

export function allCleared(states) {
  return GIMMICKS.every((g) => g.isCleared(states[g.key]));
}

// 全ギミックのstateKeyを連結する。BFS（shortestSteps/shortestChips）の重複排除キーに使う
// （Issue #60のitemMaskAtを一般化。Issue #123）。
export function gimmicksKey(states) {
  // 空文字のキー（周期ドアの無い盤のperiodic）は連結から省く（配列を作らず文字列を直接組む）。
  let out = '';
  for (const g of GIMMICKS) {
    const k = g.stateKey(states[g.key]);
    if (k === '') continue;
    out = out === '' ? k : `${out}|${k}`;
  }
  return out;
}

// 移動1手（方向1つ）を解決するmoverをspecから作る。返り値の関数 move(pos, dir, states) は
// {steps, bumped, cushioned}を返す。stepsは通過した各マスの[{pos, states}]（空配列＝最初の1マスが
// 壁・盤外・blocksで動けない）。壁・盤外・soft以外のblocksで止まったらbumped（失敗）、
// softなギミック（クッション）で止まったらcushioned（失敗ではない）。
// 最初の1マスへ入った後、ギミックのredirect（こおりの滑り・ワープ）が返す先が空いていれば
// 続けて1マスずつ進める（同一の1手として扱う。2マス目以降のstepはslid: true）。redirectの連鎖は
// cols*rows回で打ち切る（Issue #61。フックIFはdocs/gimmicks.md）。redirectが end:true を返したら
// 返す先へ入って連鎖を止める（そのstepはwarped: true。他のstepはfalse。Issue #64）。
export function makeMover(spec) {
  const { grid, walls } = spec;
  const wallSet = new Set(walls.map((w) => `${w.x},${w.y}`));
  const limit = grid.cols * grid.rows;
  const inBoard = (p) => p.x >= 0 && p.x < grid.cols && p.y >= 0 && p.y < grid.rows;
  // tickを持つギミックがこの盤で必要か（盤ごとに1回だけ判定。不要なら手ごとのafter作成を省く）。
  const tickers = GIMMICKS.filter((g) => g.tick && (g.needsTick ? g.needsTick(spec) : true));
  const hasPeriodic = tickers.some((g) => g.key === 'periodic');
  // roll?を持つギミック（転がす球。Issue #287）。
  const rollers = GIMMICKS.filter((g) => g.roll);
  const blockers = (p, states) => GIMMICKS.filter((g) => g.blocks?.(states[g.key], p, spec));
  const isOpen = (p, states) => inBoard(p) && !wallSet.has(`${p.x},${p.y}`) && blockers(p, states).length === 0;
  const isSoft = (p, states) => {
    if (!inBoard(p) || wallSet.has(`${p.x},${p.y}`)) return false;
    const list = blockers(p, states);
    return list.length > 0 && list.every((g) => (typeof g.soft === 'function' ? g.soft(spec) : g.soft));
  };

  return (pos, dir, states) => {
    const steps = [];
    let next = MOVES[dir](pos);
    let curDir = dir;
    let cur = states;
    let bumped = false;
    let cushioned = false;
    let byPeriodic = false;
    let ended = false; // 直前のredirectがend:true（ワープ）なら、次に入るマスで連鎖を止める
    let warpedNext = false;
    let stuck = false;
    let stuckAt = null;
    for (let n = 0; n <= limit; n += 1) {
      // 任意フックroll?：入る先に動かせるものがあれば先に動かす（動かせなければ壁と同じ失敗）。
      let rolled = null;
      for (const g of rollers) {
        const r = g.roll(cur[g.key], next, curDir, spec, (p) => isOpen(p, cur));
        if (!r) continue;
        if (r.ok) {
          cur = { ...cur, [g.key]: r.state };
          rolled = r.move;
        } else {
          stuck = true;
          stuckAt = { ...next };
        }
        break;
      }
      if (stuck) {
        bumped = true;
        break;
      }
      if (!isOpen(next, cur)) {
        cushioned = isSoft(next, cur);
        bumped = !cushioned;
        byPeriodic = bumped && hasPeriodic && blockers(next, cur).some((g) => g.key === 'periodic');
        break;
      }
      cur = enterAll(cur, spec, next);
      steps.push({ pos: next, states: cur, slid: steps.length > 0, warped: warpedNext, roll: rolled });
      if (ended) break; // ワープの出口：ここで止まる（出口の穴でredirectを呼ばない＝再ワープしない）
      let redirect = null;
      for (const g of GIMMICKS) {
        redirect = g.redirect?.(cur[g.key], next, curDir, spec) ?? null;
        if (redirect) break;
      }
      if (!redirect) break;
      next = redirect.pos;
      curDir = redirect.dir;
      if (redirect.end) {
        ended = true;
        warpedNext = true;
      }
    }
    // 手の終わりに1度だけ、tickを持つギミック（周期ドア）の状態を進める（氷の各マスでは進めない。壁衝突・クッションで止まる手も1手）。
    let after = cur;
    if (tickers.length > 0) {
      after = { ...cur };
      for (const g of tickers) after[g.key] = g.tick(cur[g.key]);
    }
    return { steps, bumped, cushioned, after, byPeriodic, stuck, stuckAt };
  };
}

// 壁センサー（条件分岐。Issue #291）。sensor(pos, dir, states) は dir の隣が
// 壁・盤外・soft 以外のブロックなら true（isOpen でも soft でもない）。
export function makeSensor(spec) {
  const { grid, walls } = spec;
  const wallSet = new Set(walls.map((w) => `${w.x},${w.y}`));
  const inBoard = (p) => p.x >= 0 && p.x < grid.cols && p.y >= 0 && p.y < grid.rows;
  const blockers = (p, states) => GIMMICKS.filter((g) => g.blocks?.(states[g.key], p, spec));
  return (pos, dir, states) => {
    const p = MOVES[dir](pos);
    if (!inBoard(p) || wallSet.has(`${p.x},${p.y}`)) return true;
    const list = blockers(p, states);
    if (list.length === 0) return false;
    return !list.every((g) => (typeof g.soft === 'function' ? g.soft(spec) : g.soft));
  };
}

// simulate(commands, spec) -> { path, blockedAt, reachedGoal, stepOwner, innerOwner, roundOwner, pickups,
// slid, bumped, remainingItems }
// spec: { grid: {cols, rows}, start: {x,y}, goal: {x,y}, walls: [{x,y}], items?: [{x,y}], … }
// commandsの各要素は方向文字列、{dir, times}（同方向をまとめた命令）、または{box:[dir…], times}
// （くりかえしの箱。boxをtimes回繰り返す。Issue #66）。
// 壁・盤外に進もうとした手（滑走の途中で当たった場合も）は、そこで止まり、blockedAtにその命令の元
// インデックスを記録する（失敗）。クッションに当たった手はblockedAtに入れず止まるだけ（失敗ではない）。
// どちらも衝突したstepはpathへ現在位置を重複で1つ積む。bumped[i]はpath[i+1]が失敗の衝突ならtrue。
// stepOwnerはpath[i+1]がcommandsの何番目の要素に属するかを表す（まとめ命令の実行ハイライト用）。
// innerOwner[i]はpath[i+1]が箱の中の何番目の方向か（箱の外なら-1。箱内ハイライト用）。
// pickups[i]はpath[i+1]で新たに回収したitemsのインデックス配列（Issue #60。js/gimmicks/items.js）。
// turnAt[k]は展開後のk番目の手（move1回）の開始時の手番（周期ドア。Issue #310）。
// moveOf[i]はpath[i+1]が属する手（turnAtの添字）。periodicBump[i]はpath[i+1]が閉じた周期ドアへの衝突ならtrue。
// rolls[i]はpath[i+1]での球の動き（転がす球。Issue #287）。null／{from,to,fill}（転がした。fillは埋めたおとし穴の添字かnull）／{from,stuck:true}（動かせなかった衝突行）。
// slid[i]はpath[i+1]が滑走（redirect）で進んだマスならtrue（効果音の切替用）。
// warped[i]はpath[i+1]がワープの出口へ移ったマスならtrue（その手でワープした印。Issue #64）。
// remainingItemsは最終位置までに回収されなかったitem座標（reachedGoalとの併用でクリア判定に使う）。
// unmetはitems以外でクリア条件を満たしていないギミックのkey配列（paint＝塗りが目標と不一致）。
// paintOverは目標外を塗ったマス（{x,y}の配列。paint無しは[]）。クリア判定はisRunCleared。
// roundOwner[i]はpath[i+1]が箱のくりかえしの何周目か（0始まり。箱の外は-1。周回の点表示用。Issue #167。
// innerOwnerからの逆算は不可：氷の滑走・クッションで1命令が複数tick（または0+重複1tick）に展開され、
// 同じ箱内indexが連続するため）。
// entryを[方向, 箱内index, 周回]の列へ展開する（箱の外は箱内index=-1・周回=-1）。
function expandEntry(entry) {
  if (typeof entry === 'string') return [[entry, -1, -1]];
  if (entry.box) {
    const seq = [];
    for (let n = 0; n < entry.times; n += 1) entry.box.forEach((dir, j) => seq.push([dir, j, n]));
    return seq;
  }
  return Array.from({ length: entry.times }, () => [entry.dir, -1, -1]);
}

// 命令列のチップ数。箱は「箱1＋中の命令数」、それ以外は1要素=1チップ（Issue #66）。
export function chipCount(commands) {
  return commands.reduce((sum, e) => sum + (typeof e !== 'string' && e.box ? 1 + e.box.length : 1), 0); // 条件カード {if,then} は中身込みで1チップ（Issue #291）
}

// opts.forceCond: true／false なら条件カードの真偽を固定（検査用）。省略時は壁センサーで評価。
// 条件カード {if, then} はそのチップに着いた位置で1回だけ評価し、真なら then を続けて実行、偽なら
// condSkipped に {chip, at} を積む（commands に条件がある時だけ戻り値へ condSkipped を付ける）。
export function simulate(commands, rawSpec, opts = {}) {
  const spec = boardSpec(rawSpec);
  const { start, goal } = spec;
  const move = makeMover(spec);
  const sensor = makeSensor(spec);
  const condSkipped = [];
  const hasCond = commands.some((e) => typeof e !== 'string' && e.if !== undefined);

  const path = [{ ...start }];
  const blockedAt = [];
  const stepOwner = [];
  const innerOwner = [];
  const roundOwner = [];
  const pickups = [];
  const slid = [];
  const bumpedList = [];
  const turnAt = [];
  const moveOf = [];
  const periodicBump = [];
  const warped = [];
  const rolls = [];
  let pos = { ...start };
  let states = enterAll(initGimmickStates(spec), spec, pos);

  commands.forEach((entry, i) => {
    let seq;
    if (typeof entry !== 'string' && entry.if !== undefined) {
      const truth = opts.forceCond === true || opts.forceCond === false ? opts.forceCond : sensor(pos, entry.if, states);
      if (truth) seq = entry.then.map((d, j) => [d, j, -1]);
      else {
        condSkipped.push({ chip: i, at: path.length - 1 });
        seq = [];
      }
    } else seq = expandEntry(entry);
    for (const [dir, inner, round] of seq) {
      turnAt.push(states.periodic?.turn ?? 0);
      const { steps, bumped, cushioned, after, byPeriodic, stuck, stuckAt } = move(pos, dir, states);
      // 滑走などで複数マス進んだ手は1マスずつpathへ展開する（同一stepOwner）。
      for (const step of steps) {
        pos = step.pos;
        states = step.states;
        path.push({ ...pos });
        stepOwner.push(i);
        innerOwner.push(inner);
        roundOwner.push(round);
        pickups.push(states.items?.collected ?? []);
        slid.push(step.slid);
        warped.push(step.warped);
        rolls.push(step.roll ?? null);
        bumpedList.push(false);
        moveOf.push(turnAt.length - 1);
        periodicBump.push(false);
      }
      states = after;
      if (bumped || cushioned) {
        if (bumped) blockedAt.push(i);
        path.push({ ...pos });
        stepOwner.push(i);
        innerOwner.push(inner);
        roundOwner.push(round);
        states = enterAll(states, spec, pos);
        pickups.push(states.items?.collected ?? []);
        slid.push(false);
        warped.push(false);
        rolls.push(stuck ? { from: stuckAt, stuck: true } : null);
        bumpedList.push(bumped);
        moveOf.push(turnAt.length - 1);
        periodicBump.push(byPeriodic);
      }
    }
  });

  const reachedGoal = pos.x === goal.x && pos.y === goal.y;
  const remainingItems = [...(states.items?.remaining ?? [])].map((idx) => spec.items[idx]);
  // items以外でクリア条件を満たしていないギミックのkey（items以外は現状paintのみ。remainingItemsは別途返す）。
  const unmet = GIMMICKS.filter((g) => g.key !== 'items' && !g.isCleared(states[g.key])).map((g) => g.key);
  const paintOver = GIMMICKS.find((g) => g.key === 'paint')?.overCells(states.paint) ?? [];
  const result = { path, blockedAt, reachedGoal, stepOwner, innerOwner, roundOwner, pickups, slid, bumped: bumpedList, remainingItems, unmet, paintOver, turnAt, moveOf, periodicBump, warped, rolls };
  if (hasCond) result.condSkipped = condSkipped;
  return result;
}

// simulate()の結果がクリアか（ゴール到達・item全回収・壁衝突なし・他ギミックの条件達成）。
// ui-play・ui-tutorial・tools/validate-lessons.mjsが共通で使う。
export function isRunCleared(result) {
  return result.reachedGoal && result.remainingItems.length === 0 && result.blockedAt.length === 0 && result.unmet.length === 0;
}

// BFSでstart→goal（かつ全ギミックisCleared）の最短手数を求める（到達不能ならInfinity）。
// ギミックが無ければ従来通りの挙動になる。tools/validate-lessons.mjs（ゴール到達可能性の検証）
// とjs/ui-summary.js（できたことの「いちばん みじかい めいれい」判定）の双方が使う
// （Issue #91でvalidate-lessons.mjsから移設。Issue #123でitemMaskAt直書きを一般化）。
// statsを渡すと、返す時点の訪問済み状態数をstats.visitedに入れる（tools/analyze-board.mjs用。結果は不変）。
// commandsは探索に使う向き（省略時は上下左右）。向きを絞った面は allowedDirections(step) を渡す（#818）。
export function shortestSteps(rawSpec, stats, commands = COMMANDS) {
  const spec = boardSpec(rawSpec);
  const key = (p, states) => `${p.x},${p.y}|${gimmicksKey(states)}`;
  const move = makeMover(spec);
  const startStates = enterAll(initGimmickStates(spec), spec, spec.start);
  const queue = [{ pos: spec.start, states: startStates, dist: 0 }];
  const seen = new Set([key(spec.start, startStates)]);
  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur.pos.x === spec.goal.x && cur.pos.y === spec.goal.y && allCleared(cur.states)) {
      if (stats) stats.visited = seen.size;
      return cur.dist;
    }
    for (const cmd of commands) {
      const { steps, bumped, after } = move(cur.pos, cmd, cur.states);
      if (bumped || steps.length === 0) continue;
      const { pos: next } = steps[steps.length - 1];
      const nextStates = after;
      if (isDead(nextStates)) continue;
      const k = key(next, nextStates);
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push({ pos: next, states: nextStates, dist: cur.dist + 1 });
    }
  }
  if (stats) stats.visited = seen.size;
  return Infinity;
}

// groupRepeats:true向け。同方向を連続させれば1チップにまとめられる前提で、
// start→goal（かつ全ギミックisCleared）に必要な最小チップ数を0-1 BFSで求める（到達不能なら
// Infinity）。同方向への移動はコスト0（直前と同じチップに乗る）、方向転換はコスト1（新しいチップ）。
export function shortestChips(rawSpec) {
  const spec = boardSpec(rawSpec);
  const key = (p, dir, states) => `${p.x},${p.y}|${dir ?? '-'}|${gimmicksKey(states)}`;
  const move = makeMover(spec);
  const startStates = enterAll(initGimmickStates(spec), spec, spec.start);
  // dist: key -> { d: チップ数, states }。最終スキャンでのクリア判定にstatesを使う（Issue #123）。
  const dist = new Map([[key(spec.start, null, startStates), { d: 0, states: startStates }]]);
  const deque = [{ pos: spec.start, dir: null, states: startStates }];
  while (deque.length > 0) {
    const cur = deque.shift();
    const curDist = dist.get(key(cur.pos, cur.dir, cur.states)).d;
    for (const cmd of COMMANDS) {
      const { steps, bumped, after } = move(cur.pos, cmd, cur.states);
      if (bumped || steps.length === 0) continue;
      const { pos: next } = steps[steps.length - 1];
      const nextStates = after;
      if (isDead(nextStates)) continue;
      const cost = cmd === cur.dir ? 0 : 1;
      const nextDist = curDist + cost;
      const nk = key(next, cmd, nextStates);
      if (dist.has(nk) && dist.get(nk).d <= nextDist) continue;
      dist.set(nk, { d: nextDist, states: nextStates });
      if (cost === 0) deque.unshift({ pos: next, dir: cmd, states: nextStates });
      else deque.push({ pos: next, dir: cmd, states: nextStates });
    }
  }
  let best = Infinity;
  for (const [k, entry] of dist) {
    const [xy] = k.split('|');
    const [x, y] = xy.split(',').map(Number);
    if (x === spec.goal.x && y === spec.goal.y && allCleared(entry.states)) best = Math.min(best, entry.d);
  }
  return best;
}

// stepのallowedCommandsのうち向き（上下左右）だけを返す。指定なし・向きが1つも無いときは上下左右（#818）。
export function allowedDirections(step) {
  const list = Array.isArray(step?.allowedCommands) ? COMMANDS.filter((c) => step.allowedCommands.includes(c)) : COMMANDS;
  return list.length > 0 ? list : COMMANDS;
}

// ステージ(step)の最短手数。groupRepeatsはチップ数、それ以外は手数。repeatBox・到達不能など算出できなければundefined（Issue #491）。
export function shortestOfStep(step) {
  if (!step || step.repeatBox || step.condBlock) return undefined;
  const spec = boardSpec(step);
  const n = step.groupRepeats ? shortestChips(spec) : shortestSteps(spec, undefined, allowedDirections(step));
  return Number.isFinite(n) ? n : undefined;
}

// 最短判定（Issue #491）。手数 ≦ 最短ならtrue、超過ならfalse、最短が算出不能（数値でない）ならundefined。
export function judgeOptimal(count, shortest) {
  if (typeof shortest !== 'number' || !Number.isFinite(shortest)) return undefined;
  return count <= shortest;
}

// start→goal（かつ全ギミックisCleared）の最短経路を命令（方向文字列）の配列で返す。到達不能ならnull。
// 手数はshortestStepsと一致する。最短手数の経路のうち曲がり角（方向転換）が最少のものを返す（Issue #142）。
// 状態は「位置＋ギミック状態＋直前の向き」で、手数の層ごとに曲がり角数の少ない到達を残す。
// 生成（Issue #68）で曲がり角数・solutionの算出に使う。
// maxDepth指定時は、その手数までに届かなければ打ち切ってnullを返す（探索量を抑える。Issue #456）。
export function shortestPath(rawSpec, { maxDepth = Infinity } = {}) {
  const spec = boardSpec(rawSpec);
  const key = (p, dir, states) => `${p.x},${p.y}|${dir ?? '-'}|${gimmicksKey(states)}`;
  const move = makeMover(spec);
  const startStates = enterAll(initGimmickStates(spec), spec, spec.start);
  const seen = new Set([key(spec.start, null, startStates)]);
  let level = [{ pos: spec.start, dir: null, states: startStates, turns: 0, cmds: [] }];
  while (level.length > 0) {
    let best = null;
    for (const cur of level) {
      if (cur.pos.x === spec.goal.x && cur.pos.y === spec.goal.y && allCleared(cur.states) && (!best || cur.turns < best.turns)) best = cur;
    }
    if (best) return best.cmds;
    if (level[0].cmds.length >= maxDepth) return null;
    const next = new Map();
    for (const cur of level) {
      for (const cmd of COMMANDS) {
        const { steps, bumped, after } = move(cur.pos, cmd, cur.states);
        if (bumped || steps.length === 0) continue;
        const { pos } = steps[steps.length - 1];
        const states = after;
        if (isDead(states)) continue;
        const k = key(pos, cmd, states);
        if (seen.has(k)) continue;
        const turns = cur.turns + (cur.dir !== null && cmd !== cur.dir ? 1 : 0);
        const prev = next.get(k);
        if (!prev || turns < prev.turns) next.set(k, { pos, dir: cmd, states, turns, cmds: [...cur.cmds, cmd] });
      }
    }
    for (const k of next.keys()) seen.add(k);
    level = [...next.values()];
  }
  return null;
}

// 詰みの検査（転がす球。Issue #287）：startから届く全状態（位置＋全ギミック状態）を列挙し、
// ゴール到達（allCleared込み）状態へ着けない状態の数を返す。ゴールを通り過ぎた先も列挙する。
// bumpedの手は遷移に入れない。maxNodesを超えたらtruncated:true。
// 戻り値 { dead, sample, visited, truncated }（sampleは詰み状態の先頭数件 "x,y|状態キー"）。
export function findDeadStates(rawSpec, { maxNodes = 50000 } = {}) {
  const spec = boardSpec(rawSpec);
  const key = (p, states) => `${p.x},${p.y}|${gimmicksKey(states)}`;
  const move = makeMover(spec);
  const startStates = enterAll(initGimmickStates(spec), spec, spec.start);
  const ids = new Map([[key(spec.start, startStates), 0]]);
  const keys = [key(spec.start, startStates)];
  const preds = [[]];
  const goalIds = [];
  const queue = [{ pos: spec.start, states: startStates, id: 0 }];
  let truncated = false;
  for (let head = 0; head < queue.length && !truncated; head += 1) {
    const cur = queue[head];
    if (cur.pos.x === spec.goal.x && cur.pos.y === spec.goal.y && allCleared(cur.states)) goalIds.push(cur.id);
    for (const cmd of COMMANDS) {
      const { steps, bumped, after } = move(cur.pos, cmd, cur.states);
      if (bumped || steps.length === 0) continue;
      const { pos: next } = steps[steps.length - 1];
      if (isDead(after)) continue;
      const k = key(next, after);
      let id = ids.get(k);
      if (id === undefined) {
        if (ids.size >= maxNodes) {
          truncated = true;
          break;
        }
        id = ids.size;
        ids.set(k, id);
        keys.push(k);
        preds.push([]);
        queue.push({ pos: next, states: after, id });
      }
      preds[id].push(cur.id);
    }
  }
  const reach = new Uint8Array(keys.length);
  const stack = [...goalIds];
  for (const g of goalIds) reach[g] = 1;
  while (stack.length > 0) {
    for (const p of preds[stack.pop()]) {
      if (!reach[p]) {
        reach[p] = 1;
        stack.push(p);
      }
    }
  }
  const sample = [];
  let dead = 0;
  for (let i = 0; i < keys.length; i += 1) {
    if (reach[i]) continue;
    dead += 1;
    if (sample.length < 5) sample.push(keys[i]);
  }
  return { dead, sample, visited: keys.length, truncated };
}
