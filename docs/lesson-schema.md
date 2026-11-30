# レッスンJSON・学習イベントのスキーマ

教材を追加・生成するとき、イベントを追加するときに読む。

## レッスンJSON

```json
{
  "lessonId": "cmd-01-susumu",
  "unitId": "commands",
  "title": "すすむ",
  "type": "grid-runtime",
  "estimatedMinutes": 5,
  "steps": [
    {
      "stepId": "s1",
      "kind": "intro",
      "text": "ゴールまで {進|すす}もう",
      "demo": {
        "grid": { "cols": 4, "rows": 4 },
        "start": { "x": 3, "y": 3 },
        "goal": { "x": 0, "y": 0 },
        "walls": [{ "x": 2, "y": 2 }],
        "commands": ["left", "left", "left", "up", "up", "up"]
      }
    },
    {
      "stepId": "s2",
      "kind": "predict",
      "text": "ロボットは どこで とまる？",
      "commands": ["up", "up", "right"],
      "optionCells": [
        { "id": "A", "x": 1, "y": 2 },
        { "id": "B", "x": 1, "y": 1 },
        { "id": "C", "x": 2, "y": 1 }
      ],
      "options": ["A", "B", "C"],
      "answer": "B"
    },
    {
      "stepId": "s3",
      "kind": "play",
      "text": "ロボットを ゴールへ うごかそう",
      "grid": { "cols": 4, "rows": 4 },
      "start": { "x": 0, "y": 3 },
      "goal": { "x": 3, "y": 0 },
      "walls": [{ "x": 2, "y": 2 }],
      "allowedCommands": ["up", "down", "left", "right"],
      "maxCommands": 8
    },
    { "stepId": "s4", "kind": "summary", "text": "めいれいの じゅんばんが だいじ" }
  ]
}
```

`kind` は `intro` / `predict` / `play` / `tutorial` / `summary`（れんしゅう専用に`seedPick`。後述の`generator`）。座標は y が下向きに増加する。
`grid-runtime`の`play`は2〜4個（`p1`, `p2`…と番号付きのstepIdにする）で構成し、だんだん
難易度を上げる（後のステージほど最短手数・`groupRepeats`時はチップ数が非減少であること。
`tools/validate-lessons.mjs`が機械チェック）。`predict`は将来の教材型向けに語彙のみ残し、
現行レッスンでは0個（Issue #104で全廃。0個でも検証NG にはしない）。

**長尺試作（例外）**：ステージ数を通常（play 2〜4）より増やすレッスン。ステージ数だけを変えた別IDの試作（例：cmd-01 を元にした cmd-01-susumu-long）のほか、teko 単元の教材（つりあいの teko-01〜06・teko-09、浮力の teko-07・teko-08）も載る（つりあいの teko-01〜05・teko-09 と浮力の teko-07・teko-08 は公開レッスンでもある。teko-06 は練習で、単元の practiceIds に置く。浮力は単元`ukabu`に置く）。
**てこ・浮力・新教材は8ステージ固定**：今後つくる teko 単元・浮力・新教材のレッスンは、1レッスン＝ play 8（steps は intro 1＋play 8＋summary 1＝10）、`estimatedMinutes` は 8、`longTrialIds` に載せる。既存のブロック〔`grid-runtime`〕レッスンは対象外（play 2〜4、所要5分のまま）。
下記の上限を緩められるのは、この一覧に載るIDか、下の stageGen の別枠だけである。
`stageGen` を持つレッスン（`seedPick` を持たないもの）も、一覧に載せずに緩められる（別枠）：play は `stageGen.stages` 個まで（最大8）、steps は12個まで、`estimatedMinutes` は8。
一覧の置き場は `lessons/index.json` の最上位 `longTrialIds`（文字列配列。省略時は空。
validate と集計側で同じ一覧を参照する）。一覧の照合はファイル名由来のIDで行う（`lessonId` では引かない）。
**長尺の本番（`longLessonIds`。Issue #832）**：6〜8面に作り直した本番のレッスン（`grid-runtime` の switch-07・switch-08・paint-01・cmd-01-susumu-long）は、最上位 `longLessonIds`（形の規則は `longTrialIds` と同じ）に載せる。validate の上限の緩め方は `longTrialIds` と同じだが、保護者画面の注意（alerts）は空にしない（空にするのは `longTrialIds` だけ）。同じIDを両方の一覧に置くと不合格。

`predict` ステップは自前の盤面を持たず、同じレッスン内の最初の `play` ステップ（`p1`）の
`grid` / `start` / `goal` / `walls` を参照する。`commands` はその盤面上で予想させる命令列、
`optionCells` は `options` の各選択肢が指すマス座標（`id` が `options` の値と対応）。

`play.groupRepeats`（任意・boolean・既定false）を`true`にすると、実行時に子どもが同じ方向を
続けてタップした際、新しいチップを追加せず直前のチップへ回数をまとめる（「した ×5」表示）。
`maxCommands`はまとめ後のチップ数で判定されるため、まとめないと手数制限に収まらないレッスンを
作れる（Issue #48）。レッスンJSON自体の`commands`/`allowedCommands`は従来通り単発方向の配列で
書く。まとめは実行時のみの挙動で、レッスンデータの書き方は変わらない。

`play.repeatBox`（任意・boolean・既定false）を`true`にすると、パレットに「はこ」（くりかえしの箱）が
出る。操作はタップのみ：はこ→（開いている間の方向タップは箱の中へ）→回数ボタン（2→3→4→2）→
とじる。命令列の要素は`{box: [dir…], times}`（boxをtimes回繰り返す。Issue #66）。箱の中は方向のみ
（入れ子なし）・空の箱不可・`times`は2〜4。`maxCommands`は**箱1＋中の命令数**のチップ数で判定する。
`groupRepeats`とは併存し（同一stepで同時指定は検証NG）、`{dir, times}`は箱の1命令版の別表現として
残す。`solution`は必須で、箱を`{box, times}`で書ける（`repeatBox`時のみ）。ループ込みの最短性は
BFSで求めない（`js/ui-summary.js`は「いちばん みじかい」を出さない）。
長い盤は箱（`groupRepeats`）を併用してよい。使うかは盤ごとに決める（Issue #393）。

`play.condBlock`（任意・boolean・既定false。Issue #291）を`true`にすると条件カード「もし〜なら」が使える。
`solution`の要素に`{ "if": "right", "then": ["up","right","right"] }`を書く。`if`は4方向の1つ、
`then`は1〜3個の方向（`allowedCommands`内・入れ子なし・else なし）。評価はそのチップに着いた時点の位置で
1回だけ：`if`の方向の隣が壁・盤外・soft以外のブロックなら真で`then`を続けて実行、偽なら何もせず次へ。
条件カードは中身込みで**1チップ**と数える（`maxCommands`・`chipCount`）。`solution`は必須（配列形のみ）。
`repeatBox`・`groupRepeats`・`maxPauses`(1以上)・walls以外のギミック・`initialCommands`とは併用不可。
`demo.commands`／`fixFrom`に条件は書けない。最短性はBFSで求めない（`shortestOfStep`は未定義、
`js/ui-summary.js`は「いちばん みじかい」を出さない）。検証：条件を外した素の最短が`maxCommands`を超えること
（`条件の必須性`）、全カードを常に偽／常に真に固定してもクリアしないこと（`条件が飾り`。真になるカードと
偽になるカードを両方置く）。
実行中は箱チップの「はこ ×N」ラベルの下に周回の点（`.box-rounds`・N個）が並び、済みの周と
実行中の周が塗りつぶされる（実行中の点だけ強調。実行外はすべて空で、点の数だけで回数が分かる）。
DOM判定用に箱チップへ`data-round`（0始まりの現在周。実行外は属性なし。Issue #167）。

`play.initialCommands`（任意・方向文字列の配列・既定なし＝空キュー）を指定すると、`play`
ステップ開始時に子どものキューへ最初からその命令列を積んでおく。「誤った命令列を提示し、
誤りを見つけて直させる」レッスン（例: なおす）で使う。個別削除（×）で不要な命令を消し、
必要なら追加してから実行する、という従来通りの操作で直せる（Issue #31）。
`initialCommands`はそのまま実行してもゴールに到達しない内容にする（直す必要が無いと検証NG）。

`play.maxPauses`（任意・0以上の整数・上限なし・既定0）は「とめる」ブロックの最大数。
負数・小数・文字列・nullは検証NG（Issue #395）。

`play.solution`（検証ハーネス用の正解手順。実行時は使わない）は、方向文字列の配列（`initialCommands`
の後ろへ積む命令）か`{ "removeIndex": N, "commands": [...] }`（`initialCommands`のN番目を消してから
`commands`を積む。なおす系）。`.claude/verify/helpers.mjs`の`clearLesson`が読む。盤面ギミックの
仕様は`docs/gimmicks.md`。

`play.items`（任意・マス座標`{x, y}`の配列・既定`[]`）を指定すると、盤面に回収対象（どんぐり）
を置く。クリア条件は「ゴール到達」から「ゴール到達 **かつ** 全item回収」に変わる（items未指定時
は従来通りゴール到達のみ）。item同士・item-壁の座標重複は不可（`validate-lessons.mjs`が検証）。`ice`（こおり）も座標範囲・壁/start/goal/items/ice同士の重複不可、`cushion`（クッション）も同様（仕様は`docs/gimmicks.md`）。`switches`（スイッチ。`[{x, y, targets: [{x, y, initial?}], mode?, color?}]`）の`mode`は`"open"`（省略時）｜`"close"`｜`"toggle"`で、`initial`（`"closed"`既定｜`"open"`）は`toggle`の`targets`だけに指定でき、`targets`の要素は`{x, y}`の上位互換（仕様と重ねられない組み合わせは`docs/gimmicks.md`の`## switches`）。`switches[].group`（任意・文字列）と盤面トップの`groupWalls`（任意・`{x, y, group}`の配列・省略時`[]`）の仕様は`docs/gimmicks.md`の`## switches`。`keyMode`（任意・`"remote"`｜`"carry"`、省略時`"carry"`）は`keys`・`doors`のある盤面（play・tutorial・intro.demo）だけに書け、無い盤面や2値以外はvalidateで落ちる（仕様は`docs/gimmicks.md`の`## keys`）。既存のレッスンは見た目を変えないよう`"keyMode": "remote"`を明示する。`water`・`bridge`（`{x, y}`の配列。水・橋。省略時`[]`）と`waterMode`（`"cushion"`既定／`"bump"`）も同様（`docs/gimmicks.md`の`## water`）。`play.paint`（任意・`{x, y}`の配列＝目標の模様。クリアは「ゴール到達かつ最後の塗り＝目標」。全回収との違いは`docs/gimmicks.md`の`## paint`）。
`maxCommands`はゴール到達と全item回収の両方を満たす最短経路の手数（`groupRepeats`時はチップ数）
で判定される（Issue #60）。`maxCommands`は想定の手数（盤の最短手数以上の整数）で、子どもの画面の上限ではない。
子どもの画面は手数を制限しない。ギミックを使わない遠回りの解は許す。ギミックは想定の最短（`maxCommands`）では必須（検査で確かめる）。命令の列が長くなっても、
実行中は今のチップが列の中に追従して見える（Issue #393）。`rollBalls`（たま）・`pits`（おとし穴）は`play`だけで使え、ice・warps・switches・groupWalls・periodic とは同じ盤に置けない（仕様は`docs/gimmicks.md`）。

`play.text`（任意・文字列。他stepの`text`と同じくルビ記法・20字制限の検証対象）を指定すると、
playステップの指示文になる。未指定時の既定文言は`items`の有無で決まる（`js/ui-step.js`）：
`items`が1つ以上あれば「どんぐりを ぜんぶ とって ゴール」、無ければ
「ロボットを ゴールへ うごかそう」（Issue #80）。

`intro.demo`（任意・`{ grid, start, goal, walls, items?, commands, showCommands?, fixFrom? }`。
`play`と同じ形状の自前の盤面）を指定すると、「はじめに」画面でロボットがその経路をたどって
ゴールへ到達する完成イメージをアニメーションで見せる（`js/ui-demo.js`の`renderGoalDemo`）。
自動再生は1回だけ（「おてほんを みる」で再生し直せる）。`start`/`goal`の組は**本番の`play`の
どのステージとも同一にしない**（答えのネタバレになるため。`validate-lessons.mjs`が機械チェックする）。
`commands`は壁にぶつからずゴール到達・全item回収する内容にする（同じくチェック対象）。
`commands`の各要素は方向文字列、`{dir, times}`（まとめ表示。`cmd-02-mijikaku`で使用）、または`{box, times}`（くりかえしの箱。`cmd-04-kurikaeshi`で使用）。
`showCommands`（任意・boolean）を`true`にすると、盤面の上に命令チップ列を表示し実行中のチップを
光らせる。`fixFrom`（任意・`commands`と同じ形状の配列）を指定すると、先にこの誤った命令列を
実行して失敗させ、一呼吸おいてから正しい`commands`へ差し替えて再実行する（「なおす」のデモ。
`fixFrom`はそのまま実行してもゴールに到達しない内容にする）。reduced-motion時も1手0.6秒（2回目以降の同じ手は0.3秒。#743）の
コマ送りで動かし、静止画にはしない。未指定の教材型は表示しない（Issue #97・#104）。

`type: "predict-slider"`のレッスンの intro は`demo`に`{ kind: "seesaw", seesaw, solution }`を持てる（`seesaw`・`solution`は play と同じ形。mover は単体で`robots`・`start`だけ、`right`は任意）。本番 play のどのステージとも同じ盤にしない。うかぶ面（buoyancy）と grid 教材には書けない。

### `predict-slider`の`play`（シーソー。Issue #150）

`type: "predict-slider"`のレッスンは`kind: "play"`に`seesaw`と`solution`を持つ。`solution`は、位置だけ動く面＝位置（整数）、重さだけ動く面＝重さ（整数）、両方動く面＝`[pos, robots]`。`left`・`right`の`pos`は支点からの刻み数（1〜`notches`）。`mover`の`start`は支点からの刻み数で、`side`が省略または`"right"`なら1〜`notches`、`"both"`なら−`notches`〜−1と1〜`notches`（負は支点の左。0は不可）。
```json
{ "stepId": "p1", "kind": "play", "text": "つりあう ところに おこう",
  "seesaw": { "notches": 4, "left": [{ "robots": 2, "pos": 2 }], "mover": { "robots": 1, "start": 1 } },
  "solution": 4 }
```
`mover.maxRobots`（2〜6。あれば重さを − ＋ で1〜maxRobotsに変える。省略＝重さ固定）、`mover.fixedPos`（あれば位置は固定で`start`と同じ値。`maxRobots`が要る）。`left[].robots`（固定ロボットの1つの山）は1〜6体。
`seesaw.right`（任意。`left`と同じ形。空配列は不可。同じ位置に2山は不可。`mover.start`・`solution`の位置は`right`の位置と別）。未知のキーは不可（`seesaw`は`notches`・`left`・`right`・`mover`、`mover`は`robots`・`start`・`maxRobots`・`fixedPos`・`side`だけ）。`mover`は単体、またはちょうど2要素の配列（動かすロボット2組。要素は`robots`・`start`・`side`だけで、`maxRobots`・`fixedPos`は書けない。体数は違い、`start`は別の位置）。配列のとき`solution`は`[1組目の位置, 2組目の位置]`で、解（`solutionSets`）は1〜3件、どちらか1組だけでもつりあう面は不可（`必須性`）。`mover.side`は`"right"`（省略時）または`"both"`。`"both"`の面は支点の左にも置け（負の位置。`solution`の位置も負になりうる）、`start`・`solution`の位置は固定ロボット（`right`は+pos、`left`は−pos）と別。

`seesaw.find`（省略時1。2〜3。Issue #722 の試作）：つりあう置き方（体数×目盛りの組）を`find`個みつけると通る面。体数も位置も動く1組の面（`mover`が単体で`maxRobots`あり・`fixedPos`なし）だけに書ける。`solutionPairs`の件数が`find`と一致し、`solution`は`[[pos, robots], …]`で全部の組を順不同に並べる（`find`の無い面の`[pos, robots]`とは別の形）。見つけた組は盤面の下に残り（`js/ui-seesaw-find.js`）、同じ置き方は数えず、`find`個そろうまでは盤が最初に戻る。intro の`demo.seesaw`には書けない。例は`lessons/teko-10-zenbu.json`（devOnly）。

### `predict-slider`の`play`（うかぶ面。Issue #288・#710）

`kind: "play"`に`seesaw`の代わりに`buoyancy`と`solution`を持つ（同じレッスンに`seesaw`と混在させない。未知のキーは不可）。
```json
{ "stepId": "p7", "kind": "play", "text": "おもりと ふうせんを くみあわせよう",
  "buoyancy": { "bodies": [{ "ring": 2, "box": { "v": 3 } }], "tools": ["w2", "w3", "b2", "b3"] },
  "solution": ["w2", "b3"] }
```
- `bodies`（必須）：長さ1または2の配列。各要素は`ring`（2|4|6。うきわ）と`box`（省略可。`{ v: 1〜6の整数, hidden?: true }`。`hidden`は「？のはこ」で、1体の面だけ）
- `tools`（必須）：`"w1"|"w2"|"w3"|"b1"|"b2"|"b3"`（w＝おもり、b＝ふうせん、数字＝値）の文字列の配列。長さ2〜4、重複なし
- `find`（省略時1）：つりあう組の数。2は1体の面だけ（別の組合せをもう1つ見つける）。`dots`（省略時 false）：true の面は道具・うきわ・にもつに点（●）の数を添える
- 式は `net = ring − box.v + Σ付けたふうせん − Σ付けたおもり`（体ごと）。何も付けない開始で全体が同時に0にならない。つりあう組の数 S が`find`と一致。水そうの表示は±6段まで（超える net は端で止める）。盤に数字は出さない
- `solution`（必須）：`find` 1 の1体は道具 id の配列、`find` 2 は道具 id の配列の配列、2体は`[{ "tool": "w2", "body": 0 }, …]`
- 旧キー（`base`・`mass`・`lift`・`weights`・`balloons`）は受け付けない

### `sort-order`の`play`（レシピの順番。Issue #292）

`type: "sort-order"`のレッスンは`kind: "play"`に`sortOrder`を持つ。`solution`・`start`・`goal`・`gen`は持たない（正解は`before`から導く）。
```json
{ "stepId": "p1", "kind": "play", "text": "たまごやきを つくろう",
  "sortOrder": { "dish": "tamagoyaki",
    "cards": [
      { "id": "sara", "icon": "🍽️", "text": "おさらに のせる", "act": "put" },
      { "id": "wa", "icon": "🥚", "text": "たまごを わる" },
      { "id": "yaku", "icon": "🍳", "text": "フライパンで やく" }
    ],
    "before": [{ "a": "wa", "b": "yaku", "fail": "raw", "why": "わった たまごが やけるよ" }, { "a": "yaku", "b": "sara", "fail": "empty" }]
  } }
```
- `cards`：3〜5枚。トレイの初期の並び＝配列順。`id`は英数字で重複不可、`icon`は絵文字1字（グラフィム1つ）、`text`は`step.text`と同じ検査（ルビ外の漢字・配当表・展開後20字以内・否定語）に加えて「ない」も不可。`act`（省略可）：`cut`・`mix`・`bake`・`put`。実行アニメの動き。省略時`put`
- `before`：1本以上。`a`が`b`より前（`a`・`b`は`cards`の`id`で別のカード）。並びが全`before`を満たせば正解。違反が複数なら`before`の配列順で最初の1つを返す。`fail`（省略可）は`burn`・`spill`・`raw`・`empty`（結果アニメの種類）。無ければ鍋が揺れるだけ。どちらも違反の2枚を点滅する。`why`（省略可）：違反したとき結果表示で出す1行。肯定の事実文・展開後14字以内・`cards`の`text`と同じ検査（「ない」不可）。「さき」「あと」で順序を言い切らない
- `sortOrder.dish`（省略可）：成功の料理の絵のキー（`js/sortorder-dishes.js`の`DISH_KEYS`）
- 面ごとの検査：`act`の値・`why`の形と14字・`why`の漢字／否定語・`dish`の値、正解が1通り以上（循環なし）、`cards`の配列順は不正解、各`before`は必須（外すと正解が増える）、制約（`before`）に出ないカードは1枚まで、同じ`cards`＋`before`の面の重複なし
- レッスン全体の検査（`tools/lib/validate/sortorder.mjs`）：`longTrialIds`に載せる、play は8面、枚数は非減少、正解が複数ある面（全順序でない面）が1つ以上、制約に出ないカードのある面は全面で1面まで。grid-runtime の最短手数規則（最短手数の非減少・maxCommands）は適用外

### `unfold-cube`の`play`（てんかいず・はこを つくろう。Issue #289）

`type: "unfold-cube"`のレッスンは`kind: "play"`に`unfold`を持つ。`solution`・`start`・`goal`・`gen`・色は持たない（正解は`preset`から導く）。
```json
{ "stepId": "p1", "kind": "play", "text": "1ます ぬって はこに しよう",
  "unfold": { "cols": 5, "rows": 3,
    "preset": [{ "x": 0, "y": 0 }, { "x": 1, "y": 0 }, { "x": 2, "y": 1 }, { "x": 3, "y": 1 }, { "x": 4, "y": 1 }] } }
```
- `cols`・`rows`：5×3固定。`preset`：1〜5枚の`{x,y}`（格子内・重複なし。子どもは消せない）。正解＝`preset`を含み、立方体の展開図（回転・反転・平行移動を同一視した11種）になる格子内の6マス集合
- `intro`の`demo`は`{ "kind": "unfold", "net": [{x,y}×6] }`（必須）。`net`は格子内・重複なしの展開図で、どの面の`preset`も含まない（本番と同じ盤を見せない）。`kind:"unfold"`は unfold-cube 以外では不合格
- 面ごとの検査（`tools/lib/validate/unfold.mjs`の`validateUnfoldFace`）：`preset`が1〜5枚（0枚と6枚は不合格）、連結可能、preset を含む正解が1通り以上、必須性（preset を全部外した正解数＞正解数）、盤が立方体の展開図か（折り検査）
- レッスン全体の検査（`validateUnfold`）：`longTrialIds`に載せる、play は8面、`preset`枚数は非増加（＝正解数は非減少）、同じ`preset`の面の重複なし。`intro.demo`は`checkUnfoldDemo`。grid-runtime の最短手数規則は適用外

### `unfold-cube`の`unfoldColor`（色ぬり。Issue #811・画面は #813）

1レッスンは`unfold`か`unfoldColor`のどちらか一方（混在は`unfoldとunfoldColorの混在`で不合格）。`type`は`unfold-cube`のまま。
```json
{ "stepId": "p1", "kind": "play", "text": "むかいあう かべを おなじ いろに",
  "unfoldColor": { "cols": 5, "rows": 3,
    "net": [{ "x": 2, "y": 0 }, { "x": 1, "y": 1 }, { "x": 2, "y": 1 }, { "x": 3, "y": 1 }, { "x": 2, "y": 2 }],
    "given": [{ "x": 2, "y": 0, "c": "a" }, { "x": 1, "y": 1, "c": "b" }] } }
```
- `net`：5マス（ふたのない箱）か6マス（立方体）の展開図。`given`：始めから色のついた面（`c`は`a`・`b`・`c`）。空き＝`net`から`given`と「そこ」を除いたマス（子どもが塗る）
- 5マスの面：`foldTree`の穴（ふた）の向かいの面＝「そこ」（`baseCell`）は組に入らず塗らない。残り4面＝かべの2組だけそろえる。向かい合う組＝折り上げの face {0,1}・{2,3}・{4,5}（`oppositePairs`）
- `intro`の`demo`は`{ "kind": "unfold", "net": [{x,y,c}×6] }`（各マスに色。向かい合う面が同色・3色全部使用・どの面の`net`とも別）
- 純関数（`js/engine-unfold.js`）：`isOpenBoxNet`・`baseCell`・`oppositePairs`・`firstColorMismatch`・`colorSolutionCount`・`netShapeKey`・`COLOR_IDS`
- 面ごとの検査（`validateUnfoldColorFace`）：`unfoldColorの形`・`格子の大きさ`（5×3）・`netが格子外`・`netの重複`・`netの枚数`（5か6）・`netが展開図でない`・`givenの形`（0個・色・重複・net外）・`givenがそこ`・`givenが向かい合う`・`givenの色の重複`・`空きの枚数`（2以上）・`ひと色で解ける`（1色で空きを全部塗ると解けたら不合格）。given は各組1つまで・色は全部別
- レッスン全体の検査（`validateUnfoldColor`）：`longTrialIds`に載せる、play は8面、`面の枚数の並び`（1・2面目は5マス、3〜8面目は6マス）、`難易度の順序`（空きは非減少）、`型の重複`（同じ`netShapeKey`は2面まで）、`面の重複`（`net`と`given`が同じ面なし）、`デモの形`・`デモが本番と同じ盤`（`checkUnfoldColorDemo`）

### `grid-runtime`の`play`の`read`（めいれいを よむ。Issue #723・#749）

- `read: { programs: [[命令…],[…],[…]] }`。命令列は見るだけで編集できない。子どもは盤面をタップして旗を置き、「じっこう」で確かめる。ロボットの止まったマス＝旗ならクリア。
- 旗の置き方は2つ：マスをタップ（止まるマスだけ）／ロボットから指でなぞる（通る道に輪が残り、最後のマスに旗）。命令のチップをタップすると「ここまで よんだ」の印が付く。「はた立て」を押すと旗と輪を戻す。
- 外すと、旗に「よそう」・止まったマスに「けっか」の印と足あとが残る。「ためしなおす」で命令列が次の1本へ替わる（3本を順に回す）。
- 道をなぞっていて外したときは、足あとと最初に分かれたマスと、その手を出した命令が光る。道も止まるマスも合えば「みちも ぴったり！」。
- 検査（`tools/lib/validate/read.mjs`）：命令列は3本・各3〜10手／どれも壁にぶつからない／止まるマスが互いに違い、スタートとも違う／1本目の止まるマス＝`goal`（`solution`も1本目と同じにする）／`initialCommands`・`groupRepeats`・`maxPauses`と併用しない。
- `goal`・`solution`・`maxCommands`は、既存の grid の検査を通すために1本目の値を書く（画面には出ない）。描画は`js/ui-read.js`。作り方の記録は`docs/build-notes-read.md`。

### `build-egg`の`play`（たまごの道。Issue #290）

`type: "build-egg"`のレッスンは`kind: "play"`に`egg`を持つ。`play`直下に`start`・`goal`・`grid`は置かない（全走査が盤として拾うため）。`kind: "intro"`は`demo`を持たない。検査は`tools/lib/validate/egg.mjs`（形・範囲＝`checkEggFace`、盤の性質＝`engine-egg.js`の`solve`、レッスン全体＝`validateEgg`）、再生は`js/engine-egg.js`の`simulate`。

| フィールド | 形・範囲 | 意味 | 検査名 |
| --- | --- | --- | --- |
| `egg` | object | 面の盤の本体 | `eggの形` |
| `egg.grid` | `{cols, rows}`＝5と5のみ | 格子。セル64px（高さ500px以下の横向きと高さ700px以下の縦向き〔360×640 など〕は48px。`docs/ui-rules.md`） | `gridの範囲` |
| `egg.col` | 整数＝0〜cols−1 | たまごの落下開始の列（row −1から1ステップで row 0 へ）。`row`は持たない | `eggの列` |
| `egg.nests` | `[{col,row,correct}]`＝2〜3個、`row = rows−1`、`correct:true`はちょうど1個 | 巣。`correct`の巣に入れば`nest`、他は`wrongNest` | `nestsの数`・`nestの位置`・`正解の巣` |
| `egg.obstacles` | `[{col,row}]`＝0〜6個、格子内。省略時`[]` | 石。当たると向きを反転。巣と重ならない | `obstaclesの範囲` |
| `egg.places` | `[{col,row}]`＝面1は4点、面2〜8は8〜12点 | 板を置ける点。障害物・巣と重ならない | `placesの数`・`placesが格子外`・`placesが障害物か巣と重なる` |
| `egg.limit` | 整数1〜3 | 板の上限（全探索の深さ） | `limit範囲` |
| `egg.tools.angles` | `["/","\\","-","\|"]`と完全一致 | 板の4向き。indexが`solution.angle` | `anglesの値` |
| `egg.solution` | `[{col,row,angle}]`＝長さ`minParts`、`angle`は0〜3 | 代表解（画面には出さない） | `solutionが再生で失敗`・`冗長な部品`・`solutionがminPartsと不一致`・`solutionがplacesに無い` |
| `egg.minParts` | 整数1〜limit | 最小の板の枚数。全探索の最小と一致、面の順に非減少 | `宣言minPartsと不一致`・`minPartsが前の面より減る` |
| `egg.maxSteps` | 600のみ（`MAX_STEPS`） | 再生の打ち切り。超えたら`timeout` | `maxStepsの値` |

- 結果は`nest`／`wrongNest`／`fall`（格子の外へ落ちる）／`timeout`（600ステップで止まらない）。整数のみ・乱数なしの決定論
- レッスン全体の検査（`validateEgg`）：play は8面ちょうど（`盤面の必須`）、`longTrialIds`に載せる（`長尺試作`）、何も置かず`nest`にならない（`何も置かなくて成功`）、解が1つ以上ある（`解なし`）、面の重複なし（`面の重複`）、最小サイズの解が複数ある面が1面以上（`別解の面`）、`EGG_TEXT`の文言検査（`文言`。20字・否定語・ルビ外の漢字なし）。grid-runtime の最短手数規則は適用外（`minParts`の全探索・非減少・必須性で守る）
- `seedPick`は持てない（`longTrialIds`と併用不可）

### `tutorial`（なぞり操作型チュートリアル）

各レッスンで新しい操作が初登場する時、`intro`直後かつ最初の`play`より前に0〜1個置く
（Issue #81・#98）。`grid`/`start`/`goal`/`walls`/`items`（任意）/`allowedCommands`は`play`と
同じ形状の自前の盤面を持つ。`maxCommands`は持たない（`script`の手数がそのまま操作対象になるため）。
`groupRepeats`（任意・boolean）・`initialCommands`（任意・方向文字列の配列）は`play`と同じ意味
（同方向連続タップを1チップへまとめる／誤った命令列を最初から積む）を持ち、指定した場合は
`script`の再生・積んだチップの表示にも反映される（Issue #98）。

```json
{
  "stepId": "t1",
  "kind": "tutorial",
  "grid": { "cols": 3, "rows": 3 },
  "start": { "x": 0, "y": 2 },
  "goal": { "x": 2, "y": 0 },
  "walls": [],
  "allowedCommands": ["up", "down", "left", "right"],
  "script": [{ "tap": "up" }, { "tap": "up" }, { "tap": "right" }, { "tap": "right" }, { "tap": "run" }]
}
```

`script`は`{ tap }`の配列。`tap`は`up`/`down`/`left`/`right`/`run`に加え、`remove`
（`{ "tap": "remove", "index": N }`。積んだ命令列のN番目のチップをタップして消す。`initialCommands`
付きの「なおす」れんしゅう用。Issue #98）を取り得る。`tutorial.repeatBox: true`の時は
箱の語彙`box`（はこを開く）・`times`（かいすう。1タップ＝1回、初期×2→3→4→2）・`close`（とじる）も使える
（箱を開いている間の方向は箱へ入る。Issue #139）。**`script[]`要素に`text`は持たない**
（文字を読ませない方針。Issue #81）。最後の要素は必ず`run`で、それより前は方向または`remove`。
盤面上部の「お手本列」（実物ボタンと同じ見た目のミニボタン列）とパレット・じっこうボタンが、
現在の`tap`対象だけ有効化・点灯し、他は無効化される。`tap`が`remove`の時はパレット・じっこうを
すべて無効化し、積んだ命令列の対象チップだけを光らせてタップを許可する。子どもは光っている箇所を
順にタップするだけで進む。`tutorial`自体の`text`（任意）は視覚だけでは伝えられないルールがある時
だけ書く（例: どんぐり単元1本目は「どんぐりを とって ゴール」。方向操作のみのcmd単元1本目は
`text`無し）。

チュートリアル中は`run`/`undo`/`retry`/`clear`の学習イベントを記録しない（`step_enter`/
`step_leave`は通常どおり記録する）。これらを記録すると、チュートリアル完走だけでレッスンが
`cleared`と判定され単元スタンプが誤って付与されるため（`js/analytics.js`のクリア判定は
`clear`イベントの有無で決まる）。

### ルビ記法（`text`内の漢字表記）

`text` 内で漢字を使う場合は `{漢字|よみ}` の形式で書く（例: `"{右|みぎ}へ すすもう"`）。
地の文に生の漢字を書かない。漢字は `js/kanji-grades.js`（文部科学省「学年別漢字配当表」）に
含まれるものに限る。1つの `{...}` に複数の漢字を含める場合、表示判定はその中の**最大配当学年**
で行う（部分的に漢字とひらがなを混在させない）。

表示は端末内の「よみレベル」（`ねんちょう`/`1ねん`〜`6ねん`、`dashboard.html`の保護者ゲート内で
設定・**同期しない**）で決まる。配当学年 ≦ よみレベルなら漢字（ふりがなトグルON時は`<ruby>`要素）、
それ以外はひらがな表示に自動で落ちる。解析・表示・検証は `js/text-render.js` の純粋関数
（`parseSegments` / `plainReading` / `rubyGrade` 等）に集約する（Issue #59）。

## `lessons/index.json`の解放と開発者画面（Issue #216）

単元マップは各単元の`lessonIds`の先頭が最初から開き、2本目以降は同じ単元の前のレッスンをクリアすると開く（Issue #812。`practiceIds`は同単元の`lessonIds`を全クリアで開く）。パルスと「つづきから」は全単元を通した順で次の1本を指す。
`devOnlyIds`に載せたレッスンは通常の単元マップに出さず、開発者画面（`index.html?view=map&dev=1`。保護者ゲート解錠後のダッシュボードにリンク）だけに出す。
開発者画面は全レッスンが開き、学習記録（events・tutorialDone・同期）を残さない。`lessons/*.json`は`lessonIds`・`practiceIds`・`devOnlyIds`のどれかに載せる（`validate-lessons`が検証）。
単元の`gimmicks`（省略可。`items`・`ice`・`keys`の配列）は、その単元のレッスンを1本でもクリアすると練習の`generator`の`gimmickMix`で混ぜてよくなるギミックの種類。`practiceIds`・`devOnlyIds`はクリア判定に数えない。

### 単元の`icon`・`color`（Issue #644。省略可）

単元マップの見た目を単元ごとに選ぶ。どちらも固定の名前で、未知の値・文字列でない値（`""`・`null`・`"bg-emerald-400"`・`"red"`・`"star"`）は`validate-lessons`が拒否する。

- `icon`：`commands`（旗）・`donguri`・`ice`・`keys`・`switches`・`teko`（シーソー）・`none`（アイコン無し）。
- `color`：`emerald`・`amber`・`sky`・`purple`・`rose`・`teal`（`bg-*-400`の`*`部分）。
- `icon`だけ指定すると色はその`icon`の既定色（commands＝emerald／donguri＝amber／ice＝sky／keys＝purple／switches＝rose／teko＝teal／none＝sky）。
- 両方省略すると従来どおり`unitId`の既存表（上の6単元）、無ければ水色・アイコン無し。`color`だけ指定すると、アイコンは`unitId`の既存表のまま色だけ替わる。
- 名前→クラス名の表は`js/ui-picker.js`の`COLOR_BG`（Tailwindスキャン用にリテラル）。許可値は`tools/lib/validate/index-check.mjs`の`UNIT_ICONS`・`UNIT_COLORS`と揃える。

### 大項目の`intro`（Issue #644。省略可）

`tracks[].intro`＝`{ "demo": <intro.demo と同形>, "text": "<短い文字列>" }`。あると、大項目選択でその大項目を選んだ直後・単元マップの前に紹介画面（`js/ui-track-intro.js`）を毎回出す。省略した大項目は今までどおり単元マップへ直行。

- `demo`（必須）：レッスンの`intro.demo`と同じ形（`grid`は`{cols, rows}`、`start`・`goal`・`walls`・`commands`ほか）。`commands`でゴール到達・全item回収になること。`validate-lessons`が`intro.demo`と同じ検査をする（本番`play`との同一性比較だけは無い）。`demo`は grid 形のみ（`kind`は書けない）。
- `text`（任意）：30字以内の文字列。空文字・省略なら文を出さない。数など文字列以外は拒否。
- 紹介の「もどる」は大項目選択へ、「はじめる」は単元マップへ。単元マップの「もどる」は大項目選択へ戻る（紹介へは戻らない）。

## `generator`（シード生成の制約。Issue #68）

`js/engine-generate.js`の`generateMap(generator, seed)`へ渡す制約。同じシードなら同じ盤面。れんしゅう（Issue #69）は`steps`が`seedPick`（`text`のみ）→`generator`付き`play`（盤面フィールドを持たない）→`summary`で、
`lessons/index.json`の単元`practiceIds`に載せる。たね入力で確定したコードから`play`の盤面をその都度生成して差し込む
（`js/seed-code.js`・`js/ui-seedpick.js`・`js/ui-step.js`）。入力は3桁の番号（`'000'`〜`'999'`、0埋め3桁の文字列。保存しない）。検証は`tools/validate-lessons.mjs`が`'000'`〜`'039'`の40個のたねで生成できることを確認する。

| フィールド | 意味 |
| --- | --- |
| `grid` | `{cols, rows}` |
| `walls` | `{min, max}` 壁の数 |
| `shortestPath` | `{min, max}` 最短手数の範囲 |
| `minTurns` | 最短解の曲がり角（方向転換）数の下限 |
| `wallsMustMatter` | true＝壁を全部外すと最短手数が短くなること（飾りの壁を防ぐ） |
| `maxCommandsSlack` | `maxCommands`＝最短手数＋この値 |
| `items` | `{min, max}` どんぐり（アイテム）の数（Issue #70） |
| `ice` | `{min, max}` こおりのマス数（Issue #70） |
| `keys` | `{min, max}` かぎとドアの組数。1組＝同色のかぎ1＋ドア1。盤の大きさの上限は盤面共通の20×20（Issue #70・#389） |
| `itemsMustMatter` | true＝itemsを外すと最短手数が短くなること（回収が遠回りを強いる） |
| `iceMustMatter` | true＝iceを外すと最短手数が変わること（短絡・障害のどちらでも関与とみなす） |
| `keysMustMatter` | true＝keys/doorsを外すと最短手数が短くなること（ドアが最短路を塞ぐ） |
| `shape` | `"round"`（5×5）／`"bumpy"`（5×4）／`"glasses"`（6×4）。形のプリセット（Issue #338）。省略時は水なし |

`shape`を指定すると、プリセットの水（`glasses`は橋も）が結果の`water`（・`bridge`）に出て、start・goal・items・walls・ice・keysは水を除いた陸から選ぶ（`waterMode`は常にcushion）。
`shape`があるとき`generator.grid`は必須でプリセットの大きさと一致させる（省略・不一致は検証NG）。同じ`play`の`water`・`bridge`・`waterMode`と同時に置けない（検証NG）。
`glasses`だけ、startとgoalを別の島（橋のマスを除いて分かれる左右の島）に置く（暗黙の規則。フィールドは増えない）。`shape`の水・橋の座標表は`js/engine-generate.js`の`SHAPE_PRESETS`。

返り値は`play`相当`{grid, start, goal, walls, items, allowedCommands, solution, maxCommands, fallback}`。
items/ice/keysを指定した場合は対応するフィールド（`items`/`ice`/`keys`/`doors`）も含む。各ギミックの
MustMatterは、ギミックモジュールの`strip(spec)`（ギミックを除いた盤面）との`shortestSteps`比較で判定する。
乱数を進めて400回再試行し、満たせなければ手作りの予備盤面（`fallback: true`。ギミックなし）を返す。
`gimmickMix`（省略可）は種類名（`items`・`ice`・`keys`）→追加の生成指定のオブジェクト。seedから1種類を引き、解放済みなら指定を足す（未解放なら壁のみ）。省略時は従来どおりで同じseedは同じ盤面。
`gimmickMix`付きのcmd-06練習は、iceを引くと稀（約0.2%）に予備盤面になる。回帰テストの固定シード0〜1023で既知は33・273（実測。承認時の「273・683」のうち683は、iceを2個まで許した旧設定での値で、現設定では予備盤面にならない）。
ギミックを1つも指定しない・`gimmickMix`未指定の`generator`では、同一シードの生成結果はR1（Issue #68）と一致する
（追加の乱数消費をしない）。予想ステップは自動生成しない（#104で全廃）。

## `stageGen`・`gen`（盤面の生成と固定。Issue #337）

手書きでない play ステップを、開発時に生成してレッスンへ書き込むための設定。実行時は読まない（遊ぶたびに生成しない）。
`node tools/gen-stages.mjs --lesson <id>` で候補を表示し、`--write` で play ステップを書き込む。
れんしゅう（`generator` 付き play）とは別のもので、併用はしない。

- `stageGen`（レッスンの最上位。任意）：`ver`（生成器の版。整数≥1）、`stages`（play の総数の上限。2〜8。4を超えてよい）、
  `keepHandwritten`（手書きで残す play の stepId。先頭から連続。省略時は空）、`grid.cols`・`grid.rows`（`{min,max}`。3〜20）、
  `walls`（`{min,max}`。0〜60。省略時0）、`gimmicks`（`items`・`ice`・`keys` のみ。`{min,max}`。加えて `rollBalls:{min,max}`＝球1〜2個（下の説明）、`warps:{min,max}`＝組数1〜2。ほかのギミック（`periodic`・`water`・`paint` を含む）・壁と併用できる（#649。1種制限は撤廃）。`groupRepeats` とは併用不可）、`periodic:{min,max}`＝ドア数1〜2（周期3・4のみ生成。ほかのギミック・壁と併用できる。`groupRepeats` とは併用不可）、`paint:{min,max}`＝目標マス数4〜8（整数。ほかのギミックと併用できる（#649。単独制限は撤廃）。water との併用では目標は水マスに置かず、橋の1マスを通る））、`water:{min,max}`＝水マス数2〜8（整数。ほかのギミック・壁と併用できる。groupRepeats とは併用不可。`waterMode`は入力にしない）、`teach`（必須性を判定するギミック）、
  `shortestPath`（`{min,max}`。2〜60）、`minTurns`（0〜8。省略時0）、`allowedCommands`（上下左右の部分集合。省略時4方向）、`seedBase`（省略時1）。
  表に無いキーは不合格。使わないマス（`shape`・`grid.holes`）は未対応（Issue #338）。
- `stageGen.base`（エディタの /api/generate 専用。レッスン JSON には書かない。書けば未知キーで不合格）：エディタで開いている盤を土台に渡す入力で、土台の水・橋・壁・盤の大きさを固定し、陸だけに start・goal・壁・ギミックを置く。陸が離れ離れでもよい：陸のいちばん大きいつながり（主の島）の中だけに置き、孤立した陸は残して何も置かない。主の島の選び方＝`base.start`（`{x,y}`。省略可）がある島（2マス以上）→最大→同数なら行優先で最初のマスの島（start が水・壁・2マス未満の島の上なら無視して最大の島）。主の島が2マス未満なら 400。水の上限 2〜8 は土台の水に掛けない。土台に水があっても `warps`・`periodic` は併用できる（#649。ワープの入口・出口と周期ドアは土台の橋の上に置かない）。土台は保存されない。
- `gen`（生成した play ステップの中）：`{ "seed": <整数≥0>, "ver": <stageGen.ver と同じ> }`。手書きで残す play には付けない。
- 生成の規則：`maxCommands` は最短手数ちょうど。最短手数は非減少で、真ん中あたりに「最短は前と同じで曲がり角が少ない」面を1つ置く。
  回転・鏡写しで同じになる盤は除く。同じレッスンの中で盤を急に2段以上大きくしない。
  打切り（Issue #394）：1盤の生成は探索量（`MAX_WORK`）で決定的に打ち切り、`GEN_ABORTED` を返す（予備盤なしの null と別）。`gen-stages` はこれと時間の安全弁（`TIME_LIMIT_MS`）の超過を「未完了」エラーにし、盤を採用・保存しない。
- 固定：同じ `seed`・`ver`・`stageGen` から再生成した盤が、書き込んだ盤と一致することをテストで確かめる。生成器を直して出力が変わるときは `ver` を上げて書き直す。
- `rollBalls:{min,max}`（球の数1〜2。#660）は stageGen で生成する。おとし穴は入力にせず球と同数。`gimmicks.pits` は未対応で不合格。`ice`・`warps`・`switches`・`periodic`・`cushion` と同時に指定すると不合格（混ぜられるのは items・keys・water・paint・壁）。

## `lessons/index.json`（単元マップ）

レッスン選択画面（単元マップ＝「しま」）の一覧ファイル。レッスン本体ではない（Issue #58）。

```json
{
  "units": [
    {
      "unitId": "commands",
      "title": "めいれいでうごかす",
      "lessonIds": ["cmd-01-susumu", "cmd-02-mijikaku", "cmd-03-naosu"]
    }
  ]
}
```

- `index.json` は `tracks`（大項目。`trackId`・`title`・`units`）の中に `units`（単元）を持つ2段。
  `units` 直下の古い形も読める（`tracks` との併用は不可）。`longTrialIds` は直下。
  大項目（`tracks[]`）に`icon`・`color`の項目は無い。見た目は単元の`icon`・`color`（下の節）で決める
- `unitId` は各レッスンJSONの `unitId` と一致させる
- `lessonIds` は同じ `unitId` を持つレッスンのファイル名（拡張子無し）の配列。1つの `lessonId` を
  複数の `unit` から参照しない
- 単元内の全レッスンで `clear` イベントが記録されると、単元マップにスタンプ・旗が表示される
  （端末内判定・同期しない。`js/ui-picker.js`）

## `play`の`role`と`note`（面の設計票。Issue #726）

`kind:"play"`のstepに任意で付ける、開発者向けの設計票。子どもの画面には出さない（jsは読まない。`note`はDOMに現れない）。

- `role`：`deau`｜`tsukau`｜`hineru`｜`mazeru`｜`hiraku`（であう→つかう→ひねる→まぜる→ひらく。この順位で並び、減らない。同じ役割の連続は可）
- `hiraku`（ひらく）の定義：答えが1つに決まらない面。`maxCommands`以内の別解が3本以上あり、どちらの道でもよい（#376）
- 8面のレッスンの役割の数：であう2・つかう2・ひねる2・まぜる1・ひらく1（Issue #718。8面でないレッスンは数を決めない）
- 「ひねる」「まぜる」の面の考えどころ：`grid-runtime`は K1〜K3 のどれか1つ以上が「はい」。非 grid は候補数20以上、かつ子どもが決める量が2つ以上（例：シーソーの重さと位置）。K1＝ギミックを無視した（壁だけの）盤の最短の命令列が、実際の盤ではどれもクリアにならない／K2＝どんぐり2個以上で、最短＋2手以内の回る順が全順序（n!）の半数以下／K3＝どの最短解も同じマスを2回以上通る（計算は`docs/tools.md`「analyze-board」）
- 上の2つは作る側の基準で、`validate:lessons`では検査しない（`node tools/analyze-board.mjs --all`で確かめる）。既存レッスンは対象外で、新規・作り直しの分から適用する
- `note`：全角60字以内の非空文字列。書式は「気づく：…／素直：…」の2文（検査は字数と空でないことのみ）。例：`気づく：氷の上は端まで進む／素直：数えた手数で止めると外れる`
- 揃い：いずれかのplayに`role`か`note`があれば、全playに両方を付ける
- 最短手数の非減少（`難易度の順序`）は、前後とも`role`が`deau`・`tsukau`のgrid-runtimeの面の組だけに適用する。どちらかが`hineru`・`mazeru`・`hiraku`なら比べない。`role`が無いレッスンは全組を比べる。他の型（sortorder・seesaw・egg）の非減少検査は変えない
- `stageGen`を持つレッスンには書かない（生成が上書きする）
- K1〜K3・候補数は保存しない（`analyze-board`が計算する）。`note`はひらがな・漢字・否定語の検査の対象外

体験票（#723）の面ごとの票との対応：

| 票の列 | JSONの欄 |
|---|---|
| 役割 | `role` |
| 気づくこと＋素直にやると何が起きるか | `note`（「気づく：…／素直：…」） |
| K1〜K3 または候補数 | 保存しない（検査が計算） |

## 検証ルール（生成後に自動チェック）

`npm run validate:lessons`（`tools/validate-lessons.mjs`）が `lessons/*.json` を全件チェックする。

- 必須キー（`lessonId` `unitId` `title` `type` `estimatedMinutes` `steps`）が揃っている
- `lessonId` がファイル名と一致する
- `text` は全てひらがなに展開した表示（よみレベル0相当）で20字以内
- `steps` は4〜7個（長尺試作と `stageGen` を持つレッスン（seedPick なし）は4〜12個）
- `grid-runtime` では `play` ステップが2〜4個であること（`predict`は0個でもよい。Issue #104）。
  長尺試作は2〜8個。`stageGen` を持つレッスン（seedPick なし）は2〜`stageGen.stages` 個（最大8）
- `estimatedMinutes` が5であること（長尺試作と `stageGen` を持つレッスン（seedPick なし）は8（仮。実測後に見直す）ちょうど。8でない場合は不合格）
- `lessons/index.json` の `longTrialIds`・`longLessonIds` はそれぞれ配列で、要素は文字列・重複なし、両方に同じIDが無く、各IDに対応する
  `lessons/<id>.json` があること（一覧に載るのにJSONが無い場合は不合格）
- `stageGen` を持つレッスンは `longTrialIds` に載せない（詰まりアラートを空にしないため）
- 長尺試作（一覧のID）は `seedPick`（れんしゅう）を持てない（併用は不合格）。ただし `type: "predict-slider"`（シーソーのれんしゅう。teko-06）は持てる
- `answer` が `options` に存在し、`optionCells` の `id` 集合が `options` と一致すること
- `predict.commands` を最初の `play`（`p1`）の盤面で実行した終点が `answer` の `optionCells` 座標と
  一致すること
- `commands` / `allowedCommands` が `up` `down` `left` `right` のみであること
- `groupRepeats` を持つ場合はboolean型であること
- `condBlock` を持つ場合はboolean型（`condBlockの型`）。`true`の場合は上の併用不可の項目を指定せず
  （`condBlockの併用`）、`solution`が必須（`solutionの必須`）で、条件カードのキーは`if`・`then`のみ（`条件カードのキー`）、
  `if`は4方向（`ifの方向`）、`then`は1〜3個（`thenの個数`）で`allowedCommands`内の方向のみ（`thenの方向`・`条件の入れ子`）、
  素の最短が`maxCommands`超（`条件の必須性`）、常に偽／常に真でクリアしない（`条件が飾り（常に偽でクリア）`／`（常に真でクリア）`）。
- `repeatBox` を持つ場合はboolean型で、`groupRepeats`と同時に`true`にしないこと。`true`の場合は
  `solution`が必須で、箱は空でなく中が方向のみ（入れ子なし）・`times`が2〜4の整数であること、
  `solution`のチップ数（箱1＋中の命令数）が想定の手数`maxCommands`の内であること、箱を使わない最短手数が
  `maxCommands`より多いこと（想定の手数の内では箱が必須）。ステージ難度の比較は`solution`のチップ数で行う
- `initialCommands` を持つ場合は語彙が正しく、長さが想定の手数 `maxCommands` の内であり、そのまま実行
  してもゴールに到達しないこと（`items` がある場合は全回収も満たしていないこと）
- `solution` を持つ場合は形式が正しく、実行するとクリアし（ゴール到達・全item回収・壁や盤外に
  当たらない）、手数（`groupRepeats`時はチップ数）が想定の手数 `maxCommands` の内であること
- `start` `goal` `walls` `optionCells` `items` の座標が盤内であること
- `start` と `goal` が重ならず、`walls` が `start` `goal` を含まないこと
- `items` が `walls` と重ならず、`items` 同士も座標重複しないこと
- ゴールが到達可能であること（`items` がある場合は全回収した上でのゴール到達）を想定の手数
  `maxCommands`の内の最短手数でBFS確認する（`groupRepeats: true` の場合は同方向連続を1チップにまとめた
  最小チップ数で判定する）
- 複数の`play`ステージがある場合、後のステージほど最短手数（`groupRepeats`時はチップ数）が
  非減少であること（Issue #104）
- `intro.demo`がある場合、`commands`（`fixFrom`があればそれも）の語彙が正しく、壁にぶつからず
  ゴール到達＋全item回収になること。`fixFrom`はそのまま実行してもゴールに到達しないこと。
  `start`/`goal`の組が本番`play`のいずれのステージとも一致しないこと（ネタバレ防止。Issue #104）
- seesaw 形の`intro.demo`は`balance`が真になる`solution`を持ち、本番 play と同一盤でないこと。
- `type: "build-egg"`は`play.egg`を持ち、`tools/lib/validate/egg.mjs`の検査（上の`build-egg`の節）に通ること。
- `text` に否定語（「ちがう」「まちがい」「ざんねん」）が含まれないこと（ひらがな展開後の
  文字列で判定。`docs/authoring-rules.md`）
- `text` のルビ記法 `{漢字|よみ}` 外に生の漢字が無いこと、ルビ内の漢字が
  `js/kanji-grades.js`（学年別漢字配当表）に含まれること、よみ側に漢字が混じっていないこと
  （`docs/authoring-rules.md`「使用できる文字」）
- 各レッスンで使われている漢字の最大配当学年（`kanjiMaxGrade`）を算出し、使用があれば
  `INFO`行で表示する（失敗にはしない情報表示）
- `tutorial`は0〜1個であること。ある場合は直前が`intro`かつ最初の`play`より前の位置にあること
- `tutorial.groupRepeats`はboolean、`tutorial.initialCommands`は方向文字列の配列であること。
  `initialCommands`はそのまま実行してもゴールに到達しないこと（なおす不要判定。Issue #98）
- `tutorial.script`が非空配列であること、各`tap`が`allowedCommands`∪`run`∪`remove`のいずれかで
  あること、`script`要素に`text`キーを持たないこと、`run`は最後の要素のみであること、
  `remove`の`index`が整数であること
- `tutorial.initialCommands`→`script`（`remove`は範囲外なら消し過ぎとしてNG、方向は
  `groupRepeats`を考慮してチップへ反映）の順に逐次再生し、最終的な命令列が壁にぶつからず
  ゴール到達＋全item回収になること（Issue #81・#98）
- `tutorial.repeatBox`はboolean（`groupRepeats`と同時`true`は不可）。`box`/`times`/`close`は`repeatBox`時のみ。
  `box`は開いている間に押せず、`times`/`close`は開いている間だけ、空の箱は`close`不可、
  箱を開いたままの`run`・`remove`は不可（Issue #139）
- `stageGen` がある場合、各フィールドが上の範囲内で、未知のキーが無いこと。`stages` が `keepHandwritten` の数＋1以上で、play の数が `stages` 以下であること
- `gen` は `stageGen` があるレッスンにだけ置け、`gen.ver` が `stageGen.ver` と一致し、`keepHandwritten` の play には無いこと
- `stageGen.teach` が `items` のとき、`gen` を持つ play は、どんぐりを除いた盤の最短がその盤の最短より短いこと（どんぐりの必須性）
- `rollBalls` を持つ play は、たまを外しおとし穴を壁にした盤の最短が `maxCommands` より多いこと（転がす球の必須性）
- `rollBalls` を持つ play は、start から届くどの状態からもゴールへ着けること（詰みの検査。5万状態で打ち切り、打ち切りは不合格）
- **検証NGの場合は再生成する。手で通さない**
- `role の揃い`：いずれかのplayに`role`か`note`があれば全playに両方が要る（#726）
- `role の値`：`role`は`deau`・`tsukau`・`hineru`・`mazeru`・`hiraku`のみ。`note の字数`：`note`は空でない60字以内（#726）
- `role の順序`：playの並びで`role`の順位が減らない（#726）
- `難易度の順序`：最短手数の非減少。`role`付きは前後とも`deau`・`tsukau`の組だけ比べる（#726）
- `lessons/index.json`: 参照する `lessonId` が実在すること、レッスン本体の `unitId` と一致すること、
  同一 `lessonId` を複数の `unit` から参照しないこと

## 学習イベント

**追記のみ。上書き・削除をしない。** 複数端末の同時進行でも衝突しない構造とする。
将来 `classId` を1フィールド追加するだけでクラス集計へ拡張できるよう、フラットな形を保つ。
（この「追記のみ」は同期時の衝突回避の原則。端末内ストレージは容量が有限なため、
上限到達時に古い順へ破棄する運用と両立させる。上限は `js/storage.js` で管理する。）

```json
{
  "eventId": "uuid-v4",
  "learnerId": "uuid-v4",
  "lessonId": "cmd-01-susumu",
  "stepId": "s3",
  "type": "retry",
  "ts": 1757913600000,
  "payload": { "commandCount": 7 }
}
```

| type | 意味 |
| --- | --- |
| `step_enter` / `step_leave` | 滞在時間の算出用 |
| `predict` | 予想の選択と正誤 |
| `run` | 実行 |
| `retry` | 失敗後の再実行 |
| `undo` | 命令の取り消し |
| `stage_clear` | 途中のplayステージのクリア（最終ステージ以外。Issue #104） |
| `clear` | レッスン達成（最終playステージのクリア） |
| `abandon` | 途中離脱 |
| `pause` | 「とめる」で止まった（`payload`: `count`＝置いた「とめる」の数、`index`＝止まった位置の命令index。Issue #395） |
| `pause_fix` | 失敗後に「とちゅうから」で直しに入った（`payload`: `pauseIndex`＝止まった位置、`commandCount`＝止まった地点より後ろの命令数） |

`logEvent(type, payload)` で `js/storage.js` 経由の localStorage（キー `steamkids.events`）へ
追記する。保存件数の上限は5000件で、超過時は古い順に破棄する（P2で実装）。

「さいしょから」は`retry`イベント（`payload`: `mode: "restart"`）で記録する。

`run`イベントの`payload`は`commandCount`に加え、「1コマ」ボタンで開始した場合のみ`mode: "step"`を
持つ（じっこうの一括実行では`mode`キー無し。Issue #111）。

## 学習者プロファイル

```json
{
  "learnerId": "uuid-v4",
  "label": "端末内のみ。同期しない",
  "readingLevel": 0,
  "createdAt": 1757913600000
}
```

- `learnerId` は端末で生成するランダムUUID
- `label`（呼び名）・`readingLevel`（よみレベル。0=ねんちょう〜6）は **localStorage のみ**。
  同期先へ送信しない
- **氏名・学年・学校名を扱うフィールドを作らない**

### セーブスロット（Issue #218）

1端末で最大3人が別々の進行を持つ。スロットごとに別プロファイル（別`learnerId`）・別イベント・別同期状態。

| キー | 単位 | 内容 |
| --- | --- | --- |
| `steamkids.slots` | 端末 | `{ active: 0〜2, occupied: [bool,bool,bool] }`。`active`は次回起動時に遊ぶスロット |
| `steamkids.{profile,events,sync}` / `steamkids.tutorialDone.<id>` | スロットA | 従来のキーをそのまま使う（移行コピー無し） |
| `steamkids.s2.*` / `steamkids.s3.*` | スロットB/C | Aと同じ構造 |
| `steamkids.guardian` / `gateDate` / `sound` | 端末 | スロットに依存しない |
| `steamkids.resume.<lessonId>`（B/Cは`s2.`/`s3.`接頭辞） | スロット | 途中再開の位置`{ stepId, ts }`のみ。途中ステージのclearで次のstepIdを書き、最終clearで消す。同期しない。`resetSlot`で消える |
| `steamkids.place.<lessonId>`（B/Cは`s2.`/`s3.`接頭辞） | スロット | grid以外5型の置き方`{ stepId, type, data, ts }`。2KB超は保存せず、`place.`合計100KB超は古い`ts`から消す。30日超・stepId/type不一致は読まない。「ぜんぶけす」・クリア・`resetSlot`で消える。同期しない・試しのレッスンでは読み書きしない（#745） |

- `steamkids.slots`が無い初回起動時、Aに旧profileがあり「events1件以上／`label`有り／`sync.enabled`」のどれかに当たれば`occupied[0]=true`。どれにも当たらない自動生成profileは空き扱いで、Aを作るとき既存`learnerId`を引き継ぐ
- 途中再開（introの「つづきから」）は先頭ステップが`intro`のレッスンだけが対象。先頭が`intro`でないレッスン（`cmd-06-practice`）は保存しない。保存した`stepId`がレッスンに無ければ破棄して通常の「はじめる」を出す
- `label`は最大10文字（コードポイント）・前後空白除去・空なら表示は「プレイヤーN」。表示は必ず`textContent`
- eventsを`learnerId`でのフィルタでなくスロット別キーに分ける理由：リンクコードの乗り換えで`learnerId`が変わっても旧イベントを見失わず、5000件上限を3人で共有しないため
