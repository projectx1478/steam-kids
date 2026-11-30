// lessons/index.json の検証（validateIndex）と漢字学年の情報表示。tools/lib/validate/ からの分割（Issue #448）。
import { unitsOf } from '../../../js/index-units.js';
import { textKanjiMaxGrade } from '../../../js/text-render.js';
import { UNIT_GIMMICKS } from './common.mjs';
import { checkDemo } from './demo-solution.mjs';

// 単元の icon・color の許可値（Issue #644）。js/ui-picker.js の UNIT_STYLE・COLOR_BG のキーと揃える。
const UNIT_ICONS = ['commands', 'donguri', 'ice', 'keys', 'switches', 'teko', 'none'];
const UNIT_COLORS = ['emerald', 'amber', 'sky', 'purple', 'rose', 'teal'];

// 大項目の紹介 tracks[].intro＝{ demo, text? }（Issue #644）。demo は lessons の intro.demo と同形
// （検査は checkDemo をそのまま使う。本番 play との比較は無いので playSteps は空）、text は短い文字列（空は可）。
const INTRO_TEXT_MAX = 30;
function checkTrackIntro(intro, i, add) {
  const label = `tracks[${i}].intro`;
  const bad = (detail) => add('tracksのintro', `${label} ${detail}`);
  if (intro === null || typeof intro !== 'object' || Array.isArray(intro)) {
    bad('がオブジェクトでない');
    return;
  }
  if ('text' in intro) {
    if (typeof intro.text !== 'string') bad(`の text が文字列でない ${JSON.stringify(intro.text)}`);
    else if (intro.text.length > INTRO_TEXT_MAX) bad(`の text が${INTRO_TEXT_MAX}字を超える`);
  }
  if (intro.demo === null || typeof intro.demo !== 'object' || Array.isArray(intro.demo)) {
    bad('の demo がオブジェクトでない、または無い');
    return;
  }
  checkDemo({ stepId: label, demo: intro.demo }, [], (rule, detail) => bad(`の demo が不正（${rule}）: ${detail}`));
}

// 面数・所要の上限を緩めるID（長尺試作 longTrialIds と長尺の本番 longLessonIds の和。Issue #832）。
// 文字列だけ拾う（形の不正は validateIndex が不合格にする）。保護者画面の注意を空にするのは longTrialIds だけ。
export function longIdsOf(index) {
  const pick = (k) => (Array.isArray(index?.[k]) ? index[k].filter((id) => typeof id === 'string') : []);
  return [...new Set([...pick('longTrialIds'), ...pick('longLessonIds')])];
}

// index.jsonはレッスン選択画面（単元マップ）用の一覧ファイル。参照するlessonIdが実在し、
// unitIdがレッスン本体のunitIdと一致していることを確認する（Issue #58）。
export function validateIndex(data,lessonById, fileIds = new Set()) {
  const errors = [];
  const add = (rule, detail) => errors.push(`index.json: ${rule}: ${detail}`);

  // 形の検査（Issue #374）。1件でも不合格なら平坦化以降の検査はせずに返す。
  if (!('tracks' in data) && !('units' in data)) {
    add('必須キー', 'tracks も units も無い');
    return errors;
  }
  if ('tracks' in data && 'units' in data) {
    add('tracksとunitsの併用', 'tracks と units（直下）を両方持っている');
    return errors;
  }
  if ('tracks' in data) {
    if (!Array.isArray(data.tracks) || data.tracks.length === 0) {
      add('tracksの型', 'tracks が配列でない、または空配列');
      return errors;
    }
    const seenTrackIds = new Set();
    for (const [i, track] of data.tracks.entries()) {
      if (track === null || typeof track !== 'object' || Array.isArray(track)) {
        add('tracksの型', `tracks[${i}] がオブジェクトでない`);
        continue;
      }
      for (const key of ['trackId', 'title', 'units']) {
        if (!(key in track)) add('必須キー', `tracks[${i}] に ${key} がない`);
      }
      for (const key of ['trackId', 'title']) {
        if (key in track && (typeof track[key] !== 'string' || track[key] === '')) {
          add('tracksの型', `tracks[${i}].${key} が空文字か文字列でない`);
        }
      }
      if (typeof track.trackId === 'string' && track.trackId !== '') {
        if (seenTrackIds.has(track.trackId)) add('trackIdの重複', `trackId="${track.trackId}" が重複している`);
        seenTrackIds.add(track.trackId);
      }
      if ('intro' in track) checkTrackIntro(track.intro, i, add);
      if ('units' in track) {
        if (!Array.isArray(track.units)) add('tracksの型', `tracks[${i}].units が配列でない`);
        else if (track.units.length === 0) add('unitsが空', `trackId="${track.trackId}" の units が空配列`);
      }
    }
    if (errors.length > 0) return errors;
  } else if (!Array.isArray(data.units)) {
    add('必須キー', 'units が配列でない');
    return errors;
  }

  const seenLessonIds = new Set();
  for (const unit of unitsOf(data)) {
    for (const key of ['unitId', 'title', 'lessonIds']) {
      if (!(key in unit)) add('必須キー', `unitId="${unit.unitId}" に ${key} がない`);
    }
    // gimmicks＝その単元をクリアすると解放されるギミックの種類（Issue #266）。省略時は空。
    if ('gimmicks' in unit) {
      if (!Array.isArray(unit.gimmicks)) {
        add('gimmicks', `unitId="${unit.unitId}" の gimmicks が配列でない`);
      } else {
        for (const g of unit.gimmicks) {
          if (!UNIT_GIMMICKS.includes(g)) {
            add('gimmicks', `unitId="${unit.unitId}" の gimmicks に未知の値 ${JSON.stringify(g)}（許可: ${UNIT_GIMMICKS.join('・')}）`);
          }
        }
      }
    }
    // icon・color＝単元ボタンの見た目（Issue #644）。省略可。js/ui-picker.js の名前表と同じ一覧。
    for (const [key, allowed] of [['icon', UNIT_ICONS], ['color', UNIT_COLORS]]) {
      if (key in unit && !allowed.includes(unit[key])) {
        add(`unitの${key}`, `unitId="${unit.unitId}" の ${key} が不正 ${JSON.stringify(unit[key])}（許可: ${allowed.join('・')}）`);
      }
    }
    if (!Array.isArray(unit.lessonIds)) continue;

    // practiceIds＝れんしゅう（スタンプ・旗の対象外。Issue #69）。実在とunitIdの一致だけ確認する。
    // devOnlyIds＝開発者画面だけに出す教材（Issue #216）。同じく実在とunitIdの一致を確認する。
    for (const lessonId of [...unit.lessonIds, ...(unit.practiceIds ?? []), ...(unit.devOnlyIds ?? [])]) {
      if (seenLessonIds.has(lessonId)) {
        add('重複', `lessonId="${lessonId}" が複数のunitから参照されている`);
      }
      seenLessonIds.add(lessonId);

      const lesson = lessonById.get(lessonId);
      if (!lesson) {
        add('参照先の不在', `unitId="${unit.unitId}" が参照する lessonId="${lessonId}" のレッスンJSONが無い`);
      } else if (lesson.unitId !== unit.unitId) {
        add(
          'unitIdの不一致',
          `lessonId="${lessonId}" のunitId="${lesson.unitId}" がindex.json側のunitId="${unit.unitId}"と不一致`
        );
      }
    }
  }

  // longTrialIds＝長尺試作の一覧（Issue #319）。文字列配列・重複なし・lessons/<id>.json が実在すること。
  // 省略時は空。seedPickとの併用はvalidateLessonで見る。
  // longLessonIds＝長尺の本番の一覧（Issue #832）。形の規則は longTrialIds と同じ。同じIDを両方に置けない。
  for (const key of ['longTrialIds', 'longLessonIds']) {
    if (!(key in data)) continue;
    const ids = data[key];
    if (!Array.isArray(ids)) {
      add(key, `${key} が配列でない`);
      continue;
    }
    const seen = new Set();
    for (const id of ids) {
      if (typeof id !== 'string') {
        add(key, `要素 ${JSON.stringify(id)} が文字列でない`);
        continue;
      }
      if (seen.has(id)) add(key, `"${id}" が重複している`);
      seen.add(id);
      if (!fileIds.has(id)) add(key, `"${id}" の lessons/${id}.json が無い`);
    }
  }
  if (Array.isArray(data.longTrialIds) && Array.isArray(data.longLessonIds)) {
    for (const id of data.longLessonIds) {
      if (data.longTrialIds.includes(id)) add('longLessonIds', `"${id}" が longTrialIds にもある（どちらか一方に置く）`);
    }
  }

  // どの一覧にも載らないレッスンは開発者画面からも辿れないため、掲載漏れをエラーにする（Issue #216）。
  for (const lessonId of lessonById.keys()) {
    if (!seenLessonIds.has(lessonId)) {
      add('掲載漏れ', `lessonId="${lessonId}" がlessonIds・practiceIds・devOnlyIdsのどれにも載っていない`);
    }
  }

  return errors;
}

// レッスン中で使われている漢字の最大配当学年（無ければnull）。失敗にはしない情報表示用（Issue #59）。
function lessonKanjiMaxGrade(data) {
  const steps = Array.isArray(data.steps) ? data.steps : [];
  let max = null;
  for (const step of steps) {
    if (typeof step.text !== 'string') continue;
    const g = textKanjiMaxGrade(step.text);
    if (g !== null) max = max === null ? g : Math.max(max, g);
  }
  return max;
}

export { lessonKanjiMaxGrade };
