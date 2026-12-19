// 出典: projectx1478/kids-player の service-worker.js（コミット 74adf54）。
// ネットワーク優先方式・GET以外の素通し・クロスオリジンGETの素通し・オフライン未ヒット時の
// フォールバック（Issue #70・#110 の修正を含む設計）をそのまま移植（Issue #28）。
//
// steam-kids固有の追加: GitHub Pages配信（Cache-Control: max-age=600）のため、
// アプリシェル取得に cache: "no-cache" を指定しHTTPキャッシュを迂回する（kids-playerはVercel
// 配信のためこの指定が無い）。CACHE_NAMEはjs/config.jsのAPP_VERSIONと同値にする（docs/caching.md）。
// 値はリポジトリ上では固定で、デプロイ時に自動付与される（PRで変えない。docs/caching.md）。
const CACHE_NAME = "steam-kids-cache-dev";
// 音源専用。版を付けず、activateで消さない（版が変わっても保存済みBGMを残す）。
const AUDIO_CACHE_NAME = "steam-kids-audio";
const APP_SHELL = [
  "./",
  "./index.html",
  "./dashboard.html",
  "./style.css",
  "./fonts/mplusrounded1c-800.woff2",
  "./app.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon-180.png",
  "./js/analytics.js",
  "./js/bgm.js",
  "./js/config.js",
  "./js/index-units.js",
  "./js/gimmick-unlock.js",
  "./js/engine-grid.js",
  "./js/engine-generate.js",
  "./js/engine-buoyancy.js",
  "./js/engine-sortorder.js",
  "./js/sortorder-dishes.js",
  "./js/sortorder-scene.js",
  "./js/engine-unfold.js",
  "./js/engine-egg.js",
  "./js/engine-seesaw.js",
  "./js/engine-seesaw-gen.js",
  "./js/events.js",
  "./js/gimmicks/cushion.js",
  "./js/gimmicks/ice.js",
  "./js/gimmicks/index.js",
  "./js/gimmicks/items.js",
  "./js/gimmicks/keys.js",
  "./js/gimmicks/paint.js",
  "./js/gimmicks/periodic.js",
  "./js/gimmicks/switches.js",
  "./js/gimmicks/water.js",
  "./js/gimmicks/warps.js",
  "./js/gimmicks/rollballs.js",
  "./js/gate-date.js",
  "./js/guardian.js",
  "./js/kanji-grades.js",
  "./js/lesson-loader.js",
  "./js/nav-history.js",
  "./js/merge.js",
  "./js/register-sw.js",
  "./js/seed-code.js",
  "./js/sfx.js",
  "./js/slot-utils.js",
  "./js/state.js",
  "./js/display-prefs.js",
  "./js/storage.js",
  "./js/sync.js",
  "./js/text-render.js",
  "./js/ui-commands.js",
  "./js/ui-cond-chip.js",
  "./js/ui-dashboard.js",
  "./js/ui-demo.js",
  "./js/ui-demo-seesaw.js",
  "./js/ui-gate.js",
  "./js/ui-keys.js",
  "./js/ui-menu.js",
  "./js/ui-dialog.js",
  "./js/ui-zoom.js",
  "./js/ui-grid.js",
  "./js/ui-board.js",
  "./js/ui-guide.js",
  "./js/ui-hand.js",
  "./js/ui-parental-gate.js",
  "./js/ui-picker.js",
  "./js/ui-tracks.js",
  "./js/ui-track-intro.js",
  "./js/unlock.js",
  "./js/dev-mode.js",
  "./js/ui-play.js",
  "./js/ui-play-tray.js",
  "./js/ui-play-queue.js",
  "./js/ui-play-fail.js",
  "./js/ui-play-segment.js",
  "./js/ui-predict.js",
  "./js/ui-reaction.js",
  "./js/trial-lesson.js",
  "./js/ui-clear.js",
  "./js/ui-retry.js",
  "./js/ui-screen.js",
  "./js/ui-bird.js",
  "./js/ui-lock-hint.js",
  "./js/bird-phrases.js",
  "./js/ui-seedpick.js",
  "./js/ui-seesaw.js",
  "./js/ui-seesaw-draw.js",
  "./js/ui-seesaw-find.js",
  "./js/ui-sortorder.js",
  "./js/ui-unfold.js",
  "./js/ui-egg.js",
  "./js/ui-read.js",
  "./js/ui-buoyancy.js",
  "./js/ui-step.js",
  "./js/ui-summary.js",
  "./js/ui-slots.js",
  "./js/ui-story.js",
  "./js/ui-sync.js",
  "./js/ui-title.js",
  "./js/ui-toast.js",
  "./js/ui-tutorial.js",
  "./js/undo-clear.js",
  "./js/vendor/confetti.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL).then(() => precacheLessons(cache)))
  );
  self.skipWaiting();
});

// 公開レッスン（各単元の lessonIds・practiceIds）の id。devOnlyIds は読まない（Issue #738）。
// 単元の取り出しは js/index-units.js の unitsOf と同じ規則（tracks 優先、無ければ units）。SW は module でないため複製する。
function publicLessonIds(index) {
  const units = Array.isArray(index?.tracks)
    ? index.tracks.flatMap((t) => (Array.isArray(t?.units) ? t.units : []))
    : Array.isArray(index?.units) ? index.units : [];
  const ids = units.flatMap((u) => [...(u?.lessonIds ?? []), ...(u?.practiceIds ?? [])]);
  return [...new Set(ids)];
}

// index.json と公開レッスンを保存する。どれかが失敗しても install は成功させる（未訪問のレッスンがオフラインで開けないだけ）。
async function precacheLessons(cache) {
  try {
    const res = await fetch("./lessons/index.json", { cache: "no-cache" });
    if (!res.ok) return;
    const index = await res.clone().json();
    await cache.put("./lessons/index.json", res);
    await Promise.all(
      publicLessonIds(index).map((id) => {
        const url = `./lessons/${id}.json`;
        return fetch(url, { cache: "no-cache" })
          .then((r) => (r.ok ? cache.put(url, r) : undefined))
          .catch(() => {});
      })
    );
  } catch {
    // 先読みの失敗は握りつぶす
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME && k !== AUDIO_CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

// Range ヘッダ（"bytes=a-b"・"bytes=a-"・"bytes=-n"）を全体サイズ size に対して解釈する。
// 戻り値：{ start, end }（end は含む）／null＝範囲外（416）／undefined＝解釈できない・複数範囲（Range を無視して200で全体）。
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return undefined;
  let start;
  let end;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0) return null;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return null;
  return { start, end };
}

// 全体の応答（200）から Range 要求への応答を組み立てる（206／範囲外は416／解釈不能は200で全体）。
async function respondRange(full, rangeHeader) {
  const body = await full.arrayBuffer();
  const size = body.byteLength;
  const type = full.headers.get("content-type") || "application/octet-stream";
  const range = parseRange(rangeHeader, size);
  if (range === undefined) {
    return new Response(body, { status: 200, headers: { "Content-Type": type, "Content-Length": String(size), "Accept-Ranges": "bytes" } });
  }
  if (range === null) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" } });
  }
  const part = body.slice(range.start, range.end + 1);
  return new Response(part, {
    status: 206,
    headers: {
      "Content-Type": type,
      "Content-Length": String(part.byteLength),
      "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
      "Accept-Ranges": "bytes",
    },
  });
}

// 音源の全体（Range なし）を取って保存する。同じ URL の取得中は同じ Promise を共有し、重複取得を避ける。
// 返す Response は共有なので、使う側は clone する。200 のときだけ保存する（404・206 は保存しない）。
const audioInflight = new Map();
function fetchAudioOnce(url) {
  let p = audioInflight.get(url);
  if (p) return p;
  p = fetch(url)
    .then(async (res) => {
      if (res.status === 200) {
        try {
          const cache = await caches.open(AUDIO_CACHE_NAME);
          await cache.put(new Request(url), res.clone());
        } catch {
          // 保存の失敗は再生を止めない
        }
      }
      return res;
    })
    .finally(() => audioInflight.delete(url));
  audioInflight.set(url, p);
  return p;
}

self.addEventListener("fetch", (event) => {
  // Cache APIはGET以外を受け付けないため素通しする(同期APIへのPOST等)
  if (event.request.method !== "GET") return;

  const url = event.request.url;

  // 同期API(Cloudflare Worker)等のクロスオリジンリソースはキャッシュ対象外(network-only)。
  // キャッシュするとオフライン時に古い同期結果を誤って返してしまうため素通しする。
  if (!url.startsWith(self.location.origin)) {
    return;
  }

  // レッスンJSONは常に最新を取りに行く(オフライン時のみキャッシュにフォールバック)
  if (url.includes("/lessons/")) {
    event.respondWith(
      fetch(event.request, { cache: "no-cache" })
        .then((response) => {
          // エラー応答（404・5xx・opaque）で正しい保存済みの版を上書きしない（Issue #861）
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone).catch(() => {}));
          }
          return response;
        })
        .catch(() => caches.match(event.request).then((cached) => cached || Response.error()))
    );
    return;
  }

  // BGM音源（audio/）はAPP_SHELLに入れず、初回再生時に遅延保存（docs/caching.md。Issue #378 段2）。
  // 容量を抑え・installを壊さないため。キャッシュ優先（配布物の音源は同名更新のため再検証しない）。
  // メディア要素は Range 付きで取りに行き 206 が返るが、Cache API は 206 を保存できない。
  // そのため保存用には Range なしで全体（200）を取り、Range 付き要求には保存した全体から 206 を組み立てる（Issue #862）。
  if (url.includes("/audio/")) {
    const rangeHeader = event.request.headers.get("range");
    event.respondWith(
      caches
        .match(url)
        .then((cached) => cached || fetchAudioOnce(url).then((res) => res.clone()))
        .then((res) => (rangeHeader && res.status === 200 ? respondRange(res, rangeHeader) : res))
    );
    return;
  }

  // 同一オリジンのアプリシェルもネットワーク優先。cache:"no-cache"でHTTPキャッシュを迂回し
  // GitHub Pagesのmax-age=600に関わらず常にETag再検証させる(オンラインなら常に最新版を取得)。
  event.respondWith(
    fetch(event.request, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone).catch(() => {}));
        }
        return response;
      })
      .catch(() =>
        caches
          .match(event.request, event.request.mode === "navigate" ? { ignoreSearch: true } : undefined)
          .then((cached) => cached || Response.error())
      )
  );
});
