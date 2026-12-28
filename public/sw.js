const CACHE_VERSION = 'v19-detail-sheet-swipe';
const CACHE_PREFIX = 'dmc08-';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;

// SW のスコープ（GitHub Pages サブパス /duelmasters-classic08-database/）を基準に解決する
const SCOPE = new URL(self.registration.scope);
const CARD_CATALOG_URL = new URL('./cards.json', SCOPE).toString();
const APP_SHELL_URL = new URL('./index.html', SCOPE);
const APP_SHELL_TIMEOUT_MS = 3000;
const REVALIDATE_PATHS = [
  './js/shop-links.js',
  './js/analytics.js',
  './js/analytics-config.js',
].map((p) => new URL(p, SCOPE).pathname);
const VERSIONED_FALLBACK_PATHS = [
  './css/catalog.css',
  './js/detail-sheet-swipe.js',
].map((p) => new URL(p, SCOPE).pathname);

// 必須 app shell（1件でも失敗したら install を中断する）
const PRECACHE_REQUIRED = [
  './index.html',
  './css/tailwind.css',
  './css/catalog.css?v=19',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
].map((p) => new URL(p, SCOPE).toString());

// 任意（失敗してもキャッシュをベストエフォートで埋める）
const PRECACHE_OPTIONAL = [
  './js/detail-sheet-swipe.js?v=19',
  './meta.html',
  './ogp.png',
  './icons/icon-180.png',
  './icons/icon-512-maskable.png',
].map((p) => new URL(p, SCOPE).toString());

const PRECACHE_URLS = [...PRECACHE_REQUIRED, ...PRECACHE_OPTIONAL];

const RECIPE_URLS = [
  './data/recipes.json',
  './data/meta-decks.json',
].map((p) => new URL(p, SCOPE).toString());

// stale-while-revalidate 対象（スコープ基準の絶対 URL）
const SWR_URLS = [
  './data/cards-2009.json',
  './data/hall-of-fame.json',
].map((p) => new URL(p, SCOPE).toString()).concat(CARD_CATALOG_URL, RECIPE_URLS);

// redirected なレスポンスはナビゲーション（redirect mode != "follow"）に返せないため、
// キャッシュへ書く前にフラグを落とした素の Response に作り替える
function stripRedirect(response) {
  if (!response.redirected) return Promise.resolve(response);
  return response.blob().then((body) =>
    new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  );
}

function fetchForCache(url) {
  // 新しいSWのキャッシュに古いHTTPキャッシュのシェルを取り込まない。
  return fetch(url, { cache: 'reload' }).then((response) => {
    if (!response || !response.ok) throw new Error(`precache failed: ${url}`);
    return stripRedirect(response);
  });
}

function cachePut(cache, url) {
  return fetchForCache(url).then((clean) => cache.put(url, clean));
}

async function carryOverCardCatalog(cache) {
  if (await cache.match(CARD_CATALOG_URL)) return;

  // 旧キャッシュを削除する activate より先に、保存済みの一覧を引き継ぐ。
  const previousCaches = (await caches.keys())
    .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
    .reverse();
  for (const cacheName of previousCaches) {
    const cached = await caches.match(CARD_CATALOG_URL, { cacheName });
    if (cached?.ok) {
      await cache.put(CARD_CATALOG_URL, cached);
      return;
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // cache.addAll と同じアトミック性を保つため、全件取得に成功してから put する
      Promise.all(PRECACHE_REQUIRED.map((url) => fetchForCache(url)))
        .then((responses) =>
          Promise.all(responses.map((res, i) => cache.put(PRECACHE_REQUIRED[i], res)))
        )
        .then(() =>
          Promise.allSettled(PRECACHE_OPTIONAL.map((url) => cachePut(cache, url)))
        )
        .then(() => carryOverCardCatalog(cache))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function staleWhileRevalidate(request) {
  return caches.open(CACHE_NAME).then((cache) =>
    cache.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            stripRedirect(response.clone())
              .then((clean) => cache.put(request, clean))
              .catch(() => {});
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
}

function cacheFirst(request) {
  return caches.match(request).then((cached) => cached || fetch(request));
}

async function fetchAppShell(request) {
  const cache = await caches.open(CACHE_NAME).catch(() => null);
  const cached = await cache?.match(APP_SHELL_URL.href).catch(() => undefined);
  const controller = cached ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), APP_SHELL_TIMEOUT_MS) : null;

  let response;
  let canSave;
  try {
    response = await fetch(request, { cache: 'no-cache', signal: controller?.signal });
    canSave = cache && response.status === 200 && !response.redirected &&
      /^text\/html(?:[;\s]|$)/i.test(response.headers.get('Content-Type') ?? '');
    // 保存済みHTMLがあるときは、レスポンス本文の停滞もタイムアウトの対象にする。
    if (cached && canSave) await response.clone().arrayBuffer();
  } catch (error) {
    if (cached) return { response: cached };
    throw error;
  } finally {
    if (timeout !== null) clearTimeout(timeout);
  }

  if (response.status >= 500 && cached) return { response: cached };

  // クエリ付きのナビゲーションも、静的なトップHTMLは共通のURLで保存する。
  const saved = canSave ? cache.put(APP_SHELL_URL.href, response.clone()).catch(() => {}) : undefined;
  return { response: await stripRedirect(response), saved };
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 同一オリジン外（外部CDN・画像ホスト等）はパススルー
  if (url.origin !== SCOPE.origin) return;

  // スコープ外（別アプリ等）はパススルー
  if (!url.pathname.startsWith(SCOPE.pathname)) return;

  const href = url.toString();

  // 固定URLのスクリプトはHTTPキャッシュを再検証する。
  if (REVALIDATE_PATHS.includes(url.pathname)) {
    event.respondWith(fetch(request, { cache: 'no-cache' }));
    return;
  }

  if (request.mode === 'navigate' && (url.pathname === SCOPE.pathname || url.pathname === APP_SHELL_URL.pathname)) {
    const result = fetchAppShell(request);
    event.respondWith(result.then(({ response }) => response));
    event.waitUntil(result.then(({ saved }) => saved).catch(() => {}));
    return;
  }

  // SWR 対象データ
  if (SWR_URLS.includes(href)) {
    if (RECIPE_URLS.includes(href) && request.cache === 'reload') {
      // 明示的な再試行では Cache Storage を参照せず、HTTP キャッシュも再取得する。
      const response = fetch(request);
      event.waitUntil(response.then(async (fresh) => {
        if (!fresh.ok) return;
        const clean = await stripRedirect(fresh.clone());
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, clean);
      }).catch(() => {}));
      event.respondWith(response);
      return;
    }
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  // プリキャッシュ対象（app shell）
  if (PRECACHE_URLS.includes(href)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // 個別レシピページ（./recipe/）は事前キャッシュしないパススルー。
  // ただしオフライン時のナビゲーションは SPA シェルにフォールバックさせる。
  if (request.mode === 'navigate') {
    event.respondWith(
      // ナビゲーションの redirect mode は "manual" のため、辿った結果をそのまま返すと
      // ネットワークエラーになる。フラグを落としてから返す。
      fetch(request)
        .then(stripRedirect)
        .catch(() => caches.match(APP_SHELL_URL.href))
    );
    return;
  }

  // それ以外はネットワーク優先、失敗時のみキャッシュを試みる。
  // バージョン付きクエリで事前キャッシュした資産は、切り戻しや更新直後のオフラインでも
  // クエリ違いの保存済みキャッシュへフォールバックする。
  event.respondWith(
    fetch(request).catch(() =>
      caches.match(request).then((cached) =>
        cached || (VERSIONED_FALLBACK_PATHS.includes(url.pathname)
          ? caches.match(request, { ignoreSearch: true })
          : undefined)
      )
    )
  );
});
