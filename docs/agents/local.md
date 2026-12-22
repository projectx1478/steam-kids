# リポジトリ固有の規則（local.md）

AGENTS.mdが「`docs/agents/local.md`に定める」とした事項を、このリポジトリについて定める。本ファイルはテンプレート同期の対象外。

## 自動実装・自動設計

- `design`のIssueは自動実行（Opus）で docs/design/ の設計書PRになる
- `ready`のIssueは自動実行（Sonnet）で実装する。`ready`は悠さんが付ける（AGENTS.md・dev-flow.mdのとおり）
- 仕組みは`.github/workflows/claude-implement.yml`：`design`を先に、その中と残りは番号の若い順に1件。`agent:claude`のIssueがある間は次へ進まない（確認待ちPRのIssueは数えない）。`needs-decision`・`保留`・他の`agent:*`・依存が未完のIssueは飛ばす。手動実行は Actions の claude-implement
- PRがマージされると次の1件へ進む。`claude-watchdog.yml`（毎時）は、実行もPRも無いまま`agent:claude`が60分残った`ready`・`design`のIssueから印を外して起動し直す
- 必要なもの：Secrets の`CLAUDE_CODE_OAUTH_TOKEN`と、Claude GitHub App

## 自動マージ

`claude-implement.yml`が下書きPRのあとに判定する。すべて満たせばsquashでマージしてPagesを配信し、1つでも欠ければ`human-merge`を付けて人に回す（判定は`.github/scripts/auto-flow.cjs`）。

- claude[bot]作で、そのIssueを閉じる（`Closes #N`）か参照する（`Refs #N`）オープンPRが1件だけ
- Issueに`human-merge`・`needs-decision`が無い
- `.github/`・`.claude/`・`.githooks/`・`docs/agents/`・AGENTS.md・CLAUDE.mdを変えていない
- `workers/`と、ファイル名に auth・login・roster・guardian・sync・名簿 を含むもの（`docs/`を除く）を変えていない
- 別の文脈の審査役（Sonnet、読み取りのみ）が`MERGE`
- headのチェックがすべて緑（`checks`・`e2e`を含む。最大30分待つ）。審査のあとに新しいコミットが無い
- `design`のPRは、差分が`docs/design/`の設計書1本だけで、「判断が必要な点」が「なし」のときに限る
