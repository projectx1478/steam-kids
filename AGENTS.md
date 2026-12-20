# AGENTS.md

全エージェント共通の正本。ツール固有の記述は`docs/agents/<tool>.md`に置く（索引は下記）。CLAUDE.mdは本ファイルを`@AGENTS.md`でimportし、Claude Code固有の記述のみ追加する。

## ツール別の追加ファイル

- Claude Code：`CLAUDE.md`（`@AGENTS.md`import込み・自動読込）／OpenCode：`docs/agents/opencode.md`／Kimi Code CLI：`docs/agents/kimi.md`

状況限定の規則（該当するときだけ読む）：
- `docs/agents/doc-limits.md`：AGENTS.md・PROJECT.md・SESSION.md等の文書字数上限の確認、削減、分割
- `docs/agents/parallel.md`：複数エージェント同時稼働、ブランチ接頭辞、worktree分離
- `docs/agents/verification.md`：設計案の検証計画作成、AI代理実機確認の設計・実施
- `docs/kickoff-process.md`：新規プロジェクトの立ち上げ・段の切り替え（AIへの調査・相談の決まりは`docs/ai-consulting-rules.md`）
- `docs/agents/discovery.md`：新機能・改善の方向を決める前の発見フェーズ（問診＋Web調査→提案カード）
- `docs/agents/dev-flow.md`：Issueの設計、`ready`のIssueの実装、Issueラベルによる状態とオプション

## 起動時の必須手順

最初のツール呼び出しは`git fetch origin main && git log --oneline HEAD..origin/main`（古い作業ツリーを最新と誤認しないため。出力があれば`git merge origin/main`）。次に自分の`docs/agents/<tool>.md`があれば読み、続けて`docs/agents/local.md`（あれば）→`PROJECT.md`→`SESSION.md`の順にReadし、担当Issue（`agent:<tool>`ラベル付きのオープンIssue）とそのコメントを確認する（`gh issue list --label agent:<tool>`、`gh`が無ければGitHub MCP）。PROJECT.mdが夜間CI失敗ラベルを定義していれば、そのオープンIssueも確認し最優先で対応する。読む前に編集・提案を始めない。矛盾時は本ファイル（Claude Code利用時はCLAUDE.md）＞PROJECT.md＞チャット指示の順。`docs/agents/local.md`はリポジトリ固有の規則で、同期対象外（テンプレート同期で上書きされない）。本ファイルが「local.mdに定める」とした事項に限り本ファイルより優先する。mainブランチ上なら、編集前に`origin/main`起点の作業ブランチへ切り替える。

チャット履歴は参考情報、仕様・設計・進捗はファイルが正。必要なファイルのみ読み込む。

## 作業手順（調査→計画→編集）

- 既存機能を壊さない差分修正が基本。既存の命名規則・コーディングスタイルを維持し、仕様不明時は推測せず確認する
- 調査（編集前に必須）：変更対象を1文字も書く前に、(a) 対象ファイルをRead、(b) 変更する関数・変数の呼び出し元をgrep、(c) 類似実装を1つ以上確認する。ファイルを読まずにimport・関数名・APIを書かない
- 計画：変更ファイルと各ファイルの変更内容を箇条書きで提示してから着手する。3ファイル以上、または仕様が一意に定まらない場合は承認を待つ。設計と実装でモデルを切り替えるツールは`docs/agents/<tool>.md`の手順に従う
- 設計案には「影響範囲」欄（変更する関数・データ構造・DOM契約のgrep結果と、影響を受けるテスト・シナリオ一覧）を必須とする。実装者は一覧のみ再実行し、ベースライン取得の全件実行はしない（全件実行は完了時の検証フェーズで1回）
- 編集：依頼された変更のみ。フォーマット統一・リネーム・未使用コード削除・コメント追加・自発的リファクタは依頼に含まれる場合のみ。全文writeは新規作成時のみ、既存ファイルは差分編集

## 役割分担（ティア）

- 設計・原因調査・conflict解消・PRマージ分岐・レビュー＝上位ティア（誤りの波及範囲が大きいため厚く配分）。実装＝実装ティア
- 確定済みテキストの非コード作業（複数ファイルへの同一コピー、typo・体裁修正）のみ軽量ティア可。判断が1つでも入るなら使わない
- `design`のIssueは上位ティアが`docs/design/`の設計書PRだけを作る（細則は`docs/agents/dev-flow.md`）
- クロスモデルレビュー推奨：実装と別のモデルでPR差分をレビューする
- 具体的なモデル名の割当はSESSION.mdまたは各自のグローバル設定に置き、配布ファイルにハードコードしない。Claude Code固有の割当はCLAUDE.md参照

## バッチ実装

同時依頼の関連修正は1回の実装・1PRにまとめ（無関係な変更は混在させない）、コミットは論理単位で分けてよい。

## 検証フェーズ（指示がなくても必ず実行）

編集後、PROJECT.md「検証コマンド」表のコマンドを2段で実行する。①軽量チェック（「CI実行」指定の無いコマンド）は手元とCIの両方で実行する。②「CI実行」指定のコマンド（重いテスト・E2E等）は手元で実行せず、PROJECT.mdが指定するワークフロー（実装中＝手動実行、PR＝自動、全件＝夜間）で実行して結果を確認する。手元実行はユーザーの明示指示か、CI・夜間失敗の原因調査で該当シナリオ1本を`E2E_LOCAL=1`で動かす場合のみ（全件・複数本不可。推測だけで直さない）。「CI実行」指定が無いリポジトリは全コマンドを手元で実行する。すべて成功するまで報告せず、失敗したら原因を特定して修正し再実行する。実行していないコマンドの結果は書かない。テストの書き換え・skip・期待値のコード合わせは禁止（テストの誤りと判断したら修正せず報告）。PROJECT.mdが実行範囲（省略／該当のみ／全実行）を定める場合はそれに従う。ただしPR作成前は全件実行する（CI実行のリポジトリでは、軽量チェックの手元全件実行＋「PRのCIチェックが緑」で代替し、CI実行の全件は夜間実行に委ねてよい）。省略・部分実行は「未実行の検証と理由」として報告する。

検証計画（AI担当／ユーザー担当／省略の三分）とAI代理実機確認の手法・完了報告は`docs/agents/verification.md`。

## GitHub運用

- mainへの直接pushは禁止。ブランチ作成→コミット→PR作成、Mergeは人
- 例外：自動マージの仕組みがあるリポジトリでは、`docs/agents/local.md`に定める条件を満たすPRに限りActionsがマージする（条件の判定にAIの審査役を使ってよい）。セッション内のAIが手でマージすることはない
- 例外：`sync-template-broadcast.yml`のテンプレート同期PR（完全一致・保護ルール無しの場合のみ）はActionsが自動マージ。AIは実行しない。配布対象`.github/sync-files.txt`／配布先`.github/sync-targets.json`（配布先で編集しない）
- 既存ブランチへのpush前にPRのマージ・クローズ有無を確認。マージ済みなら`.claude/scripts/rebuild-branch.sh <branch>`で再構築。push後はオープンPRが無ければ新規作成
- ローカルmainは信用しない。新規ブランチは`origin/main`起点、ローカルmain修正は`git fetch origin main && git branch -f main origin/main`でref上書き
- 作業再開・PRマージ後は起動時手順のfetch＋logで確認し、未取り込みがあれば`git merge origin/main`後にファイルを読む
- 最終防衛線はGitHubブランチ保護（main直接push禁止・PR必須・force push禁止、設定は人）。`.githooks/pre-push`（`git config core.hooksPath .githooks`で有効化。Codespacesは自動設定）とツール別deny設定（`.claude/settings.json`・`opencode.json`・`docs/agents/kimi.md`）は補助線

### 並行作業の衝突回避

1 Issue = 1ブランチ = 1エージェント。担当はIssueラベル`agent:claude`/`agent:kimi`/`agent:opencode`で宣言する（＝ロック）。進行中タスクの正本はそのオープンIssue、完了はPR履歴（SESSION.mdには書かない）。接頭辞・worktree等の細則は`docs/agents/parallel.md`。

## Issue運用

バグ・改善点・仕様確認事項の発見時は直接修正せずIssue作成後に着手する（対応中タスクの軽微な修正は除く）。PROJECT.mdは恒久的な仕様のみ記載し、個別タスクはIssueへ。対応Issueはクローズ参照する。

## 終了条件

「次に〜します」で終わらず、宣言した作業はそのターン内で実行する。停止してよいのは、(a) 全検証が通った、(b) ユーザーの判断が必要な分岐に到達した、(c) 3回試して直らない、のいずれか。PR作成は停止点（(b)相当）。未完了で終えるときは、未コミットの作業をWIPコミットして作業ブランチへpushし、残作業と次の一手を担当Issueにコメントする。

## 禁止事項

- 対象ファイル未読での編集／全文write上書き／依頼範囲外の変更／検証未実行の完了報告
- `git reset --hard` / `git clean` / force push / `rm -rf`の無確認実行
- mainへの直接push、PRのマージ実行（`gh pr merge`・MCPの`merge_pull_request`等。GitHub運用の例外を除く）
- 真の秘密情報（APIキー・DB認証情報・パスワード・トークン等）のクライアント側コード（Git対象）への直書き、.env等の内容をチャットへ貼ること。秘密はサーバー側コンポーネントに隔離しクライアントは認証トークン経由でアクセスする（例外はPROJECT.mdの技術設計）

## 報告形式

前置き・手順の実況・コード全文再掲を書かない。「変更内容（ファイル単位1行）」「実行した検証コマンドと結果（手元／CI＝ワークフロー名と結果／夜間に委ねた範囲を区別）」「次のアクションまたは要確認事項」の3点のみ。日本語で回答する。

## ドキュメント

設計・仕様変更時はPROJECT.mdを更新する。SESSION.mdは、恒久的に引き継ぐ知見（環境の制約・運用上の注意・次回の優先事項）が増減したときだけ、そのタスクの実装PRに入れて更新する。マージを反映するだけのSESSION.md更新やPRは作らない。旧欄（現在作業中／完了／未コミットの変更）が残っていれば次回更新時に削除する。

## トークン方針

- 300行超のファイルは`grep -n`で位置を特定し、offset/limitで該当箇所±40行のみ読む。全文Readは新規作成時・全体構造の把握時に限り、一度読んだファイルは再読み込みしない
- 既存ファイルは差分編集機能で直し、sed等のシェル置換は使わない（全文再読込を招くため）
- テスト・検証は簡潔出力（`--verbose`不可）。コミット前の確認は`git diff --stat`まで
- 5ファイル以上にまたがる機械的置換（判断を含まないもの）はサブエージェントへ委任。独立ツール呼び出しは1メッセージで並行実行
- 中間データはファイルに書き出し要約のみ確認。PR状態は必要項目のみ取得し本文全文を繰り返し取得しない
- コードは目安1000行超で機能単位に分割。文書は字数管理（`docs/agents/doc-limits.md`、文書編集時に読む）
- 別のIssue・別の作業へ移るときは新しいセッションで始め、長いセッションを使い回さない。指示を短く書く・大きな文書を節単位で読む・重い確認を省く細則は`docs/agents/dev-flow.md`「トークン節約」（数値・例外は`docs/agents/local.md`で上書きできる）
