// 自動実装・自動設計（claude-implement.yml）の判定。テストは test/auto-flow.test.mjs。
// 条件の正本は docs/agents/local.md。
'use strict';

const labelNames = (i) => (i.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
// コード（`…`・```…```）の中の「Closes #N」は GitHub も Issue を閉じないので数えない
const stripCode = (body) => (body || '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
const closesIssue = (body, n) => new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s+#${n}\\b`, 'i').test(stripCode(body));
const linksIssue = (body, n) => closesIssue(body, n) || new RegExp(`\\brefs?\\s+#${n}\\b`, 'i').test(stripCode(body));

// 次に着手する Issue。着手中があるか、対象が無ければ null。
// waitFiles は悠さんの確認待ち（human-merge）の PR が変えたファイル。
function pickCandidate({issues, openPrs = [], waitFiles = [], mergedBody = '', log = () => {}}) {
  const open = issues.filter((i) => !i.pull_request);
  const justClosed = (n) => closesIssue(mergedBody, n);
  const waitingFor = (n) => openPrs.some((p) => labelNames(p).includes('human-merge') && linksIssue(p.body, n));

  const active = open.filter((i) => labelNames(i).includes('agent:claude') && !justClosed(i.number) && !waitingFor(i.number));
  if (active.length) {
    log(`着手中の Issue がある（#${active.map((i) => i.number).join(', #')}）。何もしない`);
    return null;
  }

  const stillOpen = new Set(open.filter((i) => !justClosed(i.number)).map((i) => i.number));
  const depsOpen = (body) => {
    const m = (body || '').match(/依存[:：]\s*([^\n]*)/);
    return !!m && [...m[1].matchAll(/#(\d+)/g)].some((x) => stillOpen.has(Number(x[1])));
  };
  // 読むだけのことが多い共通の文書は、重なりの判定に入れない
  const common = new Set(['PROJECT.md', 'SESSION.md', 'AGENTS.md', 'CLAUDE.md']);
  const waiting = waitFiles.filter((f) => !common.has(f));
  const mentions = (body) => [...(body || '').matchAll(/[\w.\-/]+\.(?:html|js|cjs|mjs|json|css|ya?ml|ts|svg|sh)\b/g)]
    .map((m) => m[0].replace(/^\.?\//, ''));

  const cands = open.filter((i) => {
    const ns = labelNames(i);
    if (!ns.includes('ready') && !ns.includes('design')) return false;
    if (ns.some((l) => l === 'needs-decision' || l === '保留' || l.startsWith('agent:') && l !== 'agent:claude')) return false;
    if (justClosed(i.number) || openPrs.some((p) => linksIssue(p.body, i.number)) || depsOpen(i.body)) return false;
    // design は docs/design/ に新しいファイルを書くだけなので、重なりを見ない
    if (ns.includes('design')) return true;
    const overlap = mentions(i.body).filter((f) => waiting.some((w) => w === f || w.endsWith('/' + f)));
    if (overlap.length) log(`#${i.number} は確認待ちの PR と同じファイル（${overlap.join('、')}）を触るので後回し`);
    return !overlap.length;
  });
  // auto:later（一度つまずいた）は後ろ。その中は design（設計書）を先に、さらに番号の若い順
  const has = (i, l) => labelNames(i).includes(l);
  cands.sort((a, b) => (has(a, 'auto:later') - has(b, 'auto:later')) || (has(b, 'design') - has(a, 'design')) || a.number - b.number);
  const c = cands[0];
  return c ? {number: c.number, title: c.title, kind: labelNames(c).includes('design') ? 'design' : 'implement'} : null;
}

// 設計書の「判断が必要な点」の節が「なし」だけか（後ろの括弧書きは可）
function noJudgementPoints(doc) {
  const lines = (doc || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const heads = lines.flatMap((l, i) => (/^#{1,6}\s*判断が必要な点\s*$/.test(l) ? [i] : []));
  if (heads.length !== 1) return false;
  const rest = lines.slice(heads[0] + 1);
  const end = rest.findIndex((l) => /^#{1,6}\s/.test(l));
  const section = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
  return /^(?:[-*]\s*)?なし\s*(?:[（(][^\n]*[）)])?\s*。?$/.test(section);
}

// 設計書PRを自動マージしない理由。無ければ ''
function designReason({files, doc}) {
  const names = files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  const outside = names.filter((f) => !/^docs\/design\/[^/]+\.md$/.test(f));
  if (outside.length) return `design の PR が docs/design/ 以外を変えている（${outside.join('、')}）`;
  if (files.length !== 1) return '設計書が1本でない';
  if (!noJudgementPoints(doc)) return '設計書に「判断が必要な点」がある（または書かれていない）';
  return '';
}

// 審査役に進めず人に回す理由。無ければ ''。doc は設計書PRの設計書の本文。
function humanReason({issueLabels, files, prBody, issue, doc}) {
  const names = files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  const list = (fs) => fs.join('、');
  if (issueLabels.includes('design')) {
    const why = designReason({files, doc});
    if (why) return why;
    if (!closesIssue(prBody, issue)) return '設計書PRが Closes で Issue を閉じていない';
  }
  if (issueLabels.includes('human-merge')) return 'Issue に human-merge が付いている';
  if (issueLabels.includes('needs-decision')) return 'Issue が needs-decision（判断待ち）';
  const rule = names.filter((f) => /^(\.github\/|\.claude\/|\.githooks\/|docs\/agents\/|AGENTS\.md$|CLAUDE\.md$|opencode\.json$)/.test(f));
  if (rule.length) return `ルール・CI のファイルを変えている（${list(rule)}）`;
  const sensitive = names.filter((f) => !f.startsWith('docs/') && /^workers\/|auth|login|roster|guardian|sync|名簿/i.test(f));
  if (sensitive.length) return `ログイン・個人情報・同期サーバーに関わるファイルを変えている（${list(sensitive)}）`;
  return '';
}

// head のチェックの状態：'green'・'red'・'pending'。必須チェックがまだ現れていない間は pending
function checksState(runs, statuses, required = ['checks', 'e2e']) {
  // 同じ名前は最新だけを見る（PR 本文の編集で取り消された古い実行を数えない）
  const latest = new Map();
  for (const r of runs) if (!latest.has(r.name) || r.id > latest.get(r.name).id) latest.set(r.name, r);
  const all = [...latest.values()];
  const ok = ['success', 'neutral', 'skipped'];
  if (all.some((c) => c.status === 'completed' && !ok.includes(c.conclusion)) ||
      statuses.some((s) => ['failure', 'error'].includes(s.state))) return 'red';
  return required.every((n) => latest.has(n)) && all.every((c) => c.status === 'completed') &&
    statuses.every((s) => s.state === 'success') ? 'green' : 'pending';
}

// Claude の実行記録から、終わった原因を分ける：'max_turns'（大きすぎ）・'systemic'（環境側。数えない）・'other'
// outcome は Claude の段の結果、jobStatus はその時点のジョブの状態
function causeOf({messages, outcome, jobStatus}) {
  const r = (messages || []).filter((m) => m && m.type === 'result').pop();
  if (r && r.subtype === 'error_max_turns') return 'max_turns';
  // 取り消し・時間切れは記録が無くても環境側にしない（settleAction が時間で分ける）
  if (jobStatus === 'cancelled' || outcome === 'cancelled') return 'other';
  const failed = outcome !== 'success' || !!(r && (r.is_error || r.subtype !== 'success'));
  if (!failed) return 'other';
  if (!r || !(r.num_turns >= 5)) return 'systemic';
  const error = r.is_error ? [r.result, r.api_error_status, ...(r.errors || [])].join(' ') : '';
  return /usage limit|hit your (\w+ )?limit|rate.?limit|overloaded|authentication|oauth token|invalid api key|credit balance|API Error:\s*(401|403|429|529)|\b(429|529)\b/i.test(error)
    ? 'systemic' : 'other';
}

// 実装ジョブが終わったあとの後始末（上の行から順に当てはめる）。
// result は implement ジョブの結果、failCount はこれより前の失敗の回数。
// 返すのは {kind, removeAgent, addLabels, prHuman, dispatch}
function settleAction({result, minutes = 0, timeoutMinutes, cause, hasPr, closed, issueLabels, failCount = 0}) {
  const act = (kind, o = {}) => ({kind, removeAgent: false, addLabels: [], prHuman: false, dispatch: false, ...o});
  const cancelled = result === 'cancelled';
  const timedOut = cancelled && minutes >= timeoutMinutes - 1;
  const byHuman = cancelled && !timedOut;
  if (closed || (result === 'success' && hasPr)) return act('done');
  if (issueLabels.includes('needs-decision')) return act('decision', {removeAgent: true, dispatch: true});
  if (cause === 'systemic') return act('systemic', {removeAgent: true});
  if (hasPr) return act('pr', {prHuman: true, dispatch: !byHuman});
  if (timedOut || cause === 'max_turns') return act('too_big', {removeAgent: true, addLabels: ['needs-decision'], dispatch: true});
  if (byHuman) return act('cancelled', {removeAgent: true, addLabels: ['auto:later']});
  return act('failed', {removeAgent: true, addLabels: [failCount >= 2 ? 'needs-decision' : 'auto:later'], dispatch: true});
}

module.exports = {labelNames, closesIssue, linksIssue, stripCode, pickCandidate, noJudgementPoints, designReason, humanReason, checksState, causeOf, settleAction};
