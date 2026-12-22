import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { pickCandidate, noJudgementPoints, humanReason, checksState } =
  createRequire(import.meta.url)('../.github/scripts/auto-flow.cjs');

const issue = (number, labels, body = '') => ({ number, title: `t${number}`, labels, body });
const file = (filename) => ({ filename });
const doc = (s) => `## 概要\nx\n\n## 判断が必要な点\n<!-- 説明 -->\n${s}\n\n## 区分\nS\n`;

test('design を先に、その中と残りは番号の若い順に選ぶ', () => {
  const issues = [issue(1, ['ready']), issue(5, ['design']), issue(3, ['design'])];
  assert.deepEqual(pickCandidate({ issues }), { number: 3, title: 't3', kind: 'design' });
  assert.equal(pickCandidate({ issues: [issue(9, ['ready']), issue(2, ['ready'])] }).number, 2);
});

test('着手中・判断待ち・依存・別の担当があるものは選ばない', () => {
  assert.equal(pickCandidate({ issues: [issue(1, ['ready']), issue(2, ['agent:claude'])] }), null);
  const issues = [issue(1, ['ready', 'needs-decision']), issue(2, ['ready'], '依存: #1'), issue(3, ['ready', 'agent:kimi'])];
  assert.equal(pickCandidate({ issues }), null);
});

test('確認待ちの PR を待つ間も、重ならない Issue へ進む', () => {
  const issues = [issue(1, ['ready', 'agent:claude']), issue(2, ['ready'], 'js/a.js'), issue(3, ['ready'], 'js/b.js')];
  const openPrs = [{ body: 'Closes #1', labels: [{ name: 'human-merge' }] }];
  assert.equal(pickCandidate({ issues, openPrs, waitFiles: ['js/a.js'] }).number, 3);
});

test('「判断が必要な点」が「なし」だけのときに true', () => {
  assert.equal(noJudgementPoints(doc('なし')), true);
  assert.equal(noJudgementPoints(doc('なし（条件は Issue のとおり）')), true);
  assert.equal(noJudgementPoints(doc('- A か B か。推奨は A')), false);
  assert.equal(noJudgementPoints(doc('なし\n- ただし色は要確認')), false);
  assert.equal(noJudgementPoints('## 概要\nなし'), false);
});

test('設計書PRは docs/design/ 以外の変更か判断点があれば人に回す', () => {
  const base = { issueLabels: ['design'], prBody: 'Closes #7', issue: 7, files: [file('docs/design/7-a.md')], doc: doc('なし') };
  assert.equal(humanReason(base), '');
  assert.match(humanReason({ ...base, files: [...base.files, file('js/a.js')] }), /docs\/design/);
  assert.match(humanReason({ ...base, doc: doc('- A か B') }), /判断が必要な点/);
});

test('ルール・個人情報・同期サーバーの変更は人に回す', () => {
  const base = { issueLabels: ['ready'], prBody: 'Closes #7', issue: 7 };
  for (const f of ['.github/workflows/x.yml', 'docs/agents/local.md', 'workers/steam-kids-sync/a.js', 'js/guardian-gate.js']) {
    assert.notEqual(humanReason({ ...base, files: [file(f)] }), '', f);
  }
  assert.equal(humanReason({ ...base, files: [file('js/a.js')] }), '');
});

test('CI は必須チェックが揃って緑のときだけ green', () => {
  const run = (name, id, conclusion) => ({ name, id, status: conclusion ? 'completed' : 'in_progress', conclusion });
  assert.equal(checksState([], []), 'pending');
  assert.equal(checksState([run('checks', 1, 'success')], []), 'pending');
  assert.equal(checksState([run('checks', 1, 'skipped'), run('e2e', 2, 'cancelled'), run('e2e', 3, 'success')], []), 'green');
  assert.equal(checksState([run('checks', 1, 'failure'), run('e2e', 2)], []), 'red');
});

test('実装は Sonnet、設計は Opus で動かす', () => {
  const yml = readFileSync(new URL('../.github/workflows/claude-implement.yml', import.meta.url), 'utf8');
  assert.match(yml, /--model \$\{\{ needs\.pick\.outputs\.kind == 'design' && 'claude-opus-5-5' \|\| 'claude-sonnet-5-5' \}\}/);
});
