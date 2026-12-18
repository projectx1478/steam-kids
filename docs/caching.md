# 配信キャッシュ・Service Worker

Issue #28着手時に読む。Service Workerの方式・分岐規則・版数の上げ方・落とし穴。

## 経緯

本リポジトリには当初Service Workerが無く、`index.html`はバージョン無しの固定パスで
`app.js`/`style.css`を参照していた。GitHub Pagesの`Cache-Control: max-age=600`と相まって、
マージしても実機が新版へ変わらない事故が発生した（Issue #28）。同時にPROJECT.md「オフラインで
学習継続可能」の要件も未達だった。Service Workerの導入で両方を閉じる。

kids-player（出典コミット`74adf54`）の`service-worker.js`から移植した。

## 方式

**ネットワーク優先**。cache-firstは採らない（不良版が子どものタブレットに残留すると、
ネットがあっても復旧できなくなるため）。オンラインなら常に最新を取りに行き、失敗時のみ
キャッシュへフォールバックする。

## fetchハンドラの分岐規則

| 条件 | 挙動 |
| --- | --- |
| GET以外(POST等) | 即return（`respondWith`を呼ばない）。Cache APIはGET以外のRequestを受け付けず`TypeError`になるため |
| クロスオリジン(同期API) | 即return（`respondWith`を呼ばない）。SWから再発行せずブラウザに任せる。古い同期結果を誤って返さないため |
| `lessons/*.json` | ネットワーク優先（`cache: "no-cache"`でHTTPキャッシュ迂回）、失敗時のみキャッシュへフォールバック |
| 同一オリジンのアプリシェル | ネットワーク優先。`fetch(request, { cache: "no-cache" })` |
| lessons・アプリシェルの保存 | `response.ok`のときだけ`cache.put`（404・5xxで保存済みの版を上書きしない。Issue #861） |
| ページ遷移（request.mode が navigate）のオフライン時 | caches.match を ignoreSearch: true で引く（?view=map・?lesson= を index.html で返す。Issue #738） |
| オフライン・未キャッシュ | `caches.match()`の結果を`cached \|\| Response.error()`で返す（`undefined`を`respondWith`に渡さない） |

`cache: "no-cache"`はGitHub Pages固有の対策。SW内の`fetch`は既定でHTTPキャッシュを経由するため、
指定しないとGitHub Pagesの`max-age=600`がSWを介しても残る。`no-cache`はETagによる再検証を強制し、
変更が無ければ304で帯域も無駄にしない（kids-playerはVercel配信のためこの指定が無い）。

## BGM音源（audio/）の例外（Issue #378）

BGM音源（`audio/*.ogg`、MusMus）は**`APP_SHELL`に入れない**。`cache.addAll`は1件の
404で`install`全体が失敗し、音源を持たない環境（Pagesデプロイ前の検証・取得失敗時）で
アプリ自体が更新できなくなるため。取得はPagesデプロイ時に非公開リポジトリから行い、
配信物には含まれない環境もある。

代わりに**初回再生時の遅延保存**を使う（`service-worker.js`のfetchハンドラ。Issue #378 段2で実装）。
アプリシェルとは違い音源は**キャッシュ優先**（`caches.match`→未ヒット時のみfetchして保存。
同名更新の再検証はしない）。オフラインではキャッシュ済みの音源のみ再生する。
`install`の挙動は変えない。
音源は版の付かない別キャッシュ（steam-kids-audio）に保存し、版が変わってもactivateで消さない。
メディア要素は`Range`付きで取りに行き206が返るが、Cache APIは206を保存できない。そのため保存用には**Rangeなしの`fetch(url)`で全体（200）**を取って保存し（同一URLの取得中は1回にまとめる）、Range付き要求には保存した全体から206（`Content-Range`・`Content-Length`付き）、Rangeなしには200を返す（Issue #862）。

## 版数管理

`service-worker.js`の`CACHE_NAME`と`js/config.js`の`APP_VERSION`は、リポジトリ上では常に`steam-kids-cache-dev`にする。PRで上げない（`checks.yml`が値の変更を失敗にする）。`pages.yml`が、デプロイ時に`_site/`内の2ファイルだけ`steam-kids-cache-<コミットの短いハッシュ>`へ置換し、置換後の一致を確かめる。リポジトリ本体は書き換えない。
一致の機械チェック：`npm run check:static`（`tools/check-static.mjs`。`APP_SHELL`との整合も見る）と`.claude/verify/scenarios/app-version.mjs`。
`APP_VERSION`はダッシュボードのフッタに表示される。実機ではコミットの短いハッシュ付きの値が出るので、どのコミットが動いているか判別できる。
mainへのマージごとに版付きキャッシュ（アプリシェル・lessons）は入れ替わる。BGM音源は版の付かない別キャッシュ`steam-kids-audio`に入れ、activateで消さないので残る。

`APP_SHELL`に含まれるファイルの追加・削除、`manifest.webmanifest`・`icons/*.png`の差し替えでは`APP_SHELL`だけを更新する（版数は触らない）。

`tools/editor/`は`service-worker.js`の`APP_SHELL`に載せず、公開サイトの配信物から除外する（PagesはActions配信。設定変更は人が行う）。

## フォントサブセットの作り方（Issue #110）

`fonts/mplusrounded1c-800.woff2`はM PLUS Rounded 1c ExtraBold（OFL）を教育漢字1026字＋かな・
記号のみに絞った自前ホストのサブセット。`npx fonttools subset`（Pythonの`fonttools`パッケージ）で
`@fontsource/m-plus-rounded-1c`パッケージ内のjapanese-800.woff2から生成した。文字を追加する場合は
`js/kanji-grades.js`の配当漢字＋使用するかな・記号を`--text-file`/`--unicodes`に渡して再生成し、
`fonts/OFL.txt`（ライセンス文）はパッケージのLICENSEをそのままコピーする。

## 公開レッスンの先読み（Issue #738）

install で、アプリシェルの保存の後に `lessons/index.json` と公開レッスン（各単元の `lessonIds`・`practiceIds`）の JSON を保存する。`devOnlyIds` は先読みしない。先読みは失敗しても install を失敗させない（`APP_SHELL` に入れない理由は BGM 音源と同じ）。版が変わるたびに install が走るので、デプロイごとに最新が入る。

## 更新の反映

`install`で`skipWaiting()`、`activate`で旧キャッシュ削除＋`clients.claim()`。クライアント側
（`js/register-sw.js`、`app.js`と`js/ui-dashboard.js`の両エントリから呼ぶ）は`controllerchange`
イベントで`location.reload()`する（再入防止フラグ付き）。

**この仕組み自体は既存端末には即座には効かない。** 古い`index.html`がブラウザのHTTPキャッシュで
期限切れ（最大10分）になるか、手動でハードリロードされるまでSWは載らない。効くのは次の更新から。

## 検証時の注意

- **SWを実登録して検証しない。** SW内の`fetch`はPlaywrightの`page.route()`を貫通して実ネットワーク
  へ出てしまい、検証環境では到達不可のため誤ってFAILする。`service-worker.js`のソースを取得し、
  `new Function('self', 'fetch', 'caches', code)`で疑似環境に読み込んでfetchハンドラを直接叩き、
  ルーティング判定のみを検証する（`test/service-worker.test.mjs`）
- `.claude/verify/run.mjs`は`browser.newContext({ serviceWorkers: 'block' })`でSW登録自体を
  ブロックしている。`controllerchange`による自動`location.reload()`が、他シナリオの`page.reload()`
  と競合してframeをdetachさせるため（Issue #28で`p2-dashboard.mjs`が実際に失敗した）
