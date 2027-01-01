# local.md（このリポジトリ固有の規則）

テンプレート同期の対象外。AGENTS.mdが「local.mdに定める」とした事項に限りAGENTS.mdより優先する。

## 自動実装・自動設計

- `design`のIssueは自動実行（Opus）で docs/design/ の設計書PRになる
- `ready`のIssueは自動実行（Sonnet）で実装する。`ready`は悠さんが付ける（AGENTS.md・dev-flow.mdのとおり）
- 仕組みは`.github/workflows/claude-implement.yml`：`design`を先に、その中と残りは番号の若い順に1件。`agent:claude`のIssueがある間は次へ進まない（確認待ちPRのIssueは数えない）。`needs-decision`・`保留`・他の`agent:*`・依存が未完のIssueは飛ばす。手動実行は Actions の claude-implement
- 失敗・時間切れ・取り消しのあとは`claude-implement.yml`の`settle`ジョブが後始末して次へ進む（判定は`auto-flow.cjs`の`settleAction`）：利用枠・認証・混雑などは数えずに止まる／オープンPRがあれば`human-merge`を付けて次へ（人の取り消しは起動しない）／PRなしの時間切れ・回数の上限は`needs-decision`（分けてから`ready`に戻す）／人の取り消しは`auto:later`を付けて止まる／ほかの失敗は1・2回目が`auto:later`、3回目が`needs-decision`。`auto:later`の Issue はほかの候補の後ろ
- PRがマージされると次の1件へ進む。`claude-watchdog.yml`（毎時）は、実行もPRも無いまま`agent:claude`が60分残った`ready`・`design`のIssueから印を外して起動し直す
- 必要なもの：Secrets の`CLAUDE_CODE_OAUTH_TOKEN`と、Claude GitHub App

## 自動マージ

次の条件をすべて満たすPRに限り、Actionsがマージしてよい（セッション内のAIが手でマージするのは、AGENTS.md「GitHub運用」の悠さん本人の依頼による代理マージのときだけ）。条件の判定にAIの審査役を使ってよい。

- CIのチェックがすべて緑
- 担当Issueの範囲内の変更
- 設計に無い判断は、学習内容を変えない小さな細部の補いに限り、PR本文に一覧で書く

次は自動マージせず、人（悠さん）に回す。

- `.github/`・`AGENTS.md`・`docs/agents/local.md` など設定ファイルに触れるPR
- 内容・安全・個人情報に関わる判断が要るPR
- 学習内容の変更、Workerの変更を伴う仕様変更の判断
- `design`のPRで、差分が`docs/design/`の設計書1本だけでないか、「判断が必要な点」が「なし」でないもの

マージするのは`.github/workflows/auto-merge.yml`（`auto-merge`ラベルのPR）。自動実装のPRは、`claude-implement.yml`が次を確かめてからラベルを付け、欠ければ`human-merge`を付けて人に回す：Issueに`human-merge`・`needs-decision`が無い／`workers/`や auth・login・roster・guardian・sync・名簿を含むファイル（`docs/`を除く）を変えていない／別の文脈の審査役（Sonnet、読み取りのみ）が`MERGE`／CI（`checks`・`e2e`）が最大30分以内に緑。

マージ後の実機確認（Worker反映後の同期確認、オフライン動作など）は人が行う。
