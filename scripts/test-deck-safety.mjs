import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const section = (from, to) => html.slice(html.indexOf(from), html.indexOf(to));
const cards = Array.from({ length: 11 }, (_, i) => ({ id: `dm01-${String(i + 1).padStart(3, '0')}`, name: `Card ${i}` }));
const entry = { id: cards[0].id, count: 2 };
const previous = [{ ...entry, name: cards[0].name }];
const plain = value => JSON.parse(JSON.stringify(value));
function harness(raw = JSON.stringify(previous)) {
  const calls = [];
  let saved = raw;
  const context = vm.createContext({
    CARDS: cards, classicCards: cards, cardIds2009: new Set(), catalog2009Ready: true, savedDeckUnavailable: false, DECK_MAX: 40, CARD_MAX: 4, DECK_KEY: 'dm_deck', deck: structuredClone(previous),
    cardsReady: Promise.resolve(true),
    recipeLoader: { load: async () => [] }, metaDeckLoader: { load: async () => [] },
    restoredRecipeId: 'original', window: {},
    document: { getElementById: () => ({ focus() {} }) },
    setSharedRecipeNotice() {}, closeDetail() {},
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; calls.push('save'); } },
    confirm: () => { calls.push('confirm'); return false; },
    showToast: () => calls.push('toast'), renderDeckBadge: () => calls.push('badge'),
    updateDeckTitle: () => calls.push('title'), openDeckPanel: () => calls.push('panel'),
  });
  vm.runInContext(section('function loadDeck()', 'function deckTotalCount()') +
    section('function validateSharedDeck(', 'function buildDeckURL(') +
    section('let restoringSharedRecipe', '// レシピの共有URL'), context);
  return { context, calls, saved: () => saved };
}

test('stored decks: canonical names, duplicate merge, empty and exact limits remain compatible', () => {
  for (const input of [[], [{ ...entry, name: '<img onerror=bad>' }], [entry, entry], cards.slice(0, 10).map(c => ({ id: c.id, count: 4 }))]) {
    const h = harness(JSON.stringify(input));
    h.context.loadDeck();
    const expected = input.length ? plain(h.context.validateSharedDeck(input)) : [];
    assert.deepEqual(plain(h.context.deck), expected);
    assert.equal(h.saved(), JSON.stringify(input));
  }
});

test('invalid storage is rejected as a whole without changing current or saved deck', () => {
  const invalid = ['{', 'null', '{}', JSON.stringify([null]), JSON.stringify([entry, { id: 'unknown', count: 1 }]),
    ...[0, -1, 1.5, '2', 5, Number.MAX_SAFE_INTEGER + 1, null].map(count => JSON.stringify([{ ...entry, count }])),
    JSON.stringify([{ id: "x' onclick='bad", count: 1 }]), JSON.stringify([entry, { ...entry, count: 3 }]),
    JSON.stringify(cards.map(c => ({ id: c.id, count: 4 })))];
  for (const raw of invalid) {
    const h = harness(raw);
    h.context.loadDeck();
    assert.deepEqual(plain(h.context.deck), previous, raw);
    assert.equal(h.saved(), raw);
    assert.ok(!h.calls.includes('save'));
  }
});

test('recipe cancellation keeps state and prompts once, including delayed arrival', async () => {
  for (const delayed of [false, true]) {
    const h = harness();
    const recipes = [{ id: 'rcp-0001', cards: [entry] }];
    let release;
    h.context.recipeLoader.load = delayed
      ? () => new Promise(resolve => { release = () => resolve(recipes); })
      : async () => recipes;
    const restore = h.context.restoreRecipeFromURL('rcp-0001');
    if (delayed) {
      assert.deepEqual(h.calls, []);
      await h.context.restoreRecipeFromURL('rcp-0001');
      release();
    }
    await restore;
    assert.deepEqual(h.calls, ['confirm']);
    assert.deepEqual(plain(h.context.deck), previous);
    assert.equal(h.saved(), JSON.stringify(previous));
    assert.equal(h.context.restoredRecipeId, 'original');
  }
});

test('recipe rejects missing cards and invalid counts instead of dropping or clamping', async () => {
  for (const input of [[], [entry, { id: 'unknown', count: 1 }], [{ ...entry, count: 5 }], [null], [entry, { ...entry, count: 3 }]]) {
    const h = harness();
    h.context.recipeLoader.load = async () => [{ id: 'rcp-0001', cards: input }];
    await h.context.restoreRecipeFromURL('rcp-0001');
    assert.deepEqual(plain(h.context.deck), previous);
    assert.equal(h.saved(), JSON.stringify(previous));
    assert.ok(!h.calls.includes('confirm'));
  }
});

test('recipe approval, empty deck, meta ID/name, and name-only compatibility', async () => {
  for (const recipeId of ['rcp-0001', 'meta-1', 'Meta']) {
    for (const existing of [[], previous]) {
      const h = harness();
      h.context.deck = structuredClone(existing);
      h.context.confirm = () => { h.calls.push('confirm'); return true; };
      h.context.recipeLoader.load = async () => [{ id: 'rcp-0001', cards: [entry] }];
      h.context.metaDeckLoader.load = async () => [{ name: 'Meta', cards: [{ name: cards[0].name, count: 2 }] }];
      await h.context.restoreRecipeFromURL(recipeId);
      assert.deepEqual(plain(h.context.deck), previous);
      assert.deepEqual(h.calls, [...(existing.length ? ['confirm'] : []), 'save', 'badge', 'title', 'panel']);
      assert.equal(h.context.restoredRecipeId, recipeId);
    }
  }
});

test('recipe storage failure leaves current and saved state unchanged', async () => {
  const h = harness();
  h.context.recipeLoader.load = async () => [{ id: 'rcp-0001', cards: [{ ...entry, count: 4 }] }];
  h.context.confirm = () => true;
  h.context.localStorage.setItem = () => { throw new Error('quota'); };
  await h.context.restoreRecipeFromURL('rcp-0001');
  assert.deepEqual(plain(h.context.deck), previous);
  assert.equal(h.saved(), JSON.stringify(previous));
  assert.equal(h.context.restoredRecipeId, 'original');
});

test('activate removes only obsolete caches with this app prefix', async () => {
  const listeners = {};
  const deleted = [];
  let claimed = false;
  const context = vm.createContext({ URL, self: { registration: { scope: 'https://example.test/app/' },
    addEventListener: (name, fn) => { listeners[name] = fn; }, clients: { claim: () => { claimed = true; } } },
    caches: { keys: async () => ['dmc08-v1', 'dmc08-v2', 'dmc08-v3', 'dmc08-v4', 'dmc08-v4-deck-progress', 'dmc08-v5-recipe-focus', 'dmc08-v6-shared-shop-links', 'dmc08-v7-deck-onboarding', 'dmc08-v7-panel-views', 'dmc08-v8-deck-onboarding-panel-views', 'dmc08-v9-analytics-storage-guard', 'dmc08-v10-lazy-recipes', 'dmc08-v11-recipe-detail', 'dmc08-v12-static-tailwind', 'dmc08-v13-cards-2009', 'dmc08-v14-announcements', 'dmc08-v15-card-co-adoption', 'dmc08-v16-card-thumbnails', 'dmc08-v17-analytics-consent', 'dmc08-v18-network-first-shell', 'other-app-v3', 'dmc080-v1'], delete: async key => deleted.push(key) } });
  vm.runInContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  let done;
  listeners.activate({ waitUntil: promise => { done = promise; } });
  await done;
  assert.deepEqual(deleted, ['dmc08-v1', 'dmc08-v2', 'dmc08-v3', 'dmc08-v4', 'dmc08-v4-deck-progress', 'dmc08-v5-recipe-focus', 'dmc08-v6-shared-shop-links', 'dmc08-v7-deck-onboarding', 'dmc08-v7-panel-views', 'dmc08-v8-deck-onboarding-panel-views', 'dmc08-v9-analytics-storage-guard', 'dmc08-v10-lazy-recipes', 'dmc08-v11-recipe-detail', 'dmc08-v12-static-tailwind', 'dmc08-v13-cards-2009', 'dmc08-v14-announcements', 'dmc08-v15-card-co-adoption', 'dmc08-v16-card-thumbnails', 'dmc08-v17-analytics-consent', 'dmc08-v18-network-first-shell']);
  assert.equal(claimed, true);
});

test('fixed-path scripts bypass stale SW caches and revalidate HTTP cache', async () => {
  const listeners = {}, calls = [];
  const context = vm.createContext({ URL, self: { registration: { scope: 'https://example.test/app/' }, addEventListener: (name, fn) => { listeners[name] = fn; } }, fetch: async (...args) => { calls.push(args); return 'fresh'; } });
  vm.runInContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  for (const path of ['shop-links.js', 'analytics.js', 'analytics-config.js?v=1']) {
    const request = { method: 'GET', url: 'https://example.test/app/js/' + path };
    let response;
    listeners.fetch({ request, respondWith: p => { response = p; } });
    assert.equal(await response, 'fresh');
    assert.equal(calls.at(-1)[0], request);
    assert.equal(calls.at(-1)[1].cache, 'no-cache');
  }
});

function shellHarness(fetch, { cached = new Response('saved shell'), expire = false } = {}) {
  const listeners = {};
  const writes = [];
  const indexUrl = 'https://example.test/app/index.html';
  const context = vm.createContext({
    URL, Response, AbortController, fetch, clearTimeout,
    setTimeout: expire ? (callback, timeout) => {
      assert.equal(timeout, 3000);
      return setTimeout(callback, 0);
    } : setTimeout,
    self: { registration: { scope: 'https://example.test/app/' }, addEventListener: (name, fn) => { listeners[name] = fn; } },
    caches: { open: async () => ({
      match: async key => { assert.equal(key, indexUrl); return cached?.clone(); },
      put: async (key, value) => { writes.push([key, await value.text()]); },
    }) },
  });
  vm.runInContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  function navigate(path) {
    let response, completion;
    const request = { method: 'GET', mode: 'navigate', url: new URL(path, indexUrl).href };
    listeners.fetch({ request, respondWith: p => { response = p; }, waitUntil: p => { completion = p; } });
    return { response, completion };
  }
  return { navigate, writes, indexUrl };
}

test('shell revalidates the requested URL and saves HTML under one canonical key', async () => {
  const h = shellHarness(async (request, options) => {
    assert.equal(request.url, 'https://example.test/app/?id=dm06-s08');
    assert.equal(options.cache, 'no-cache');
    return new Response('fresh shell', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  });
  const { response, completion } = h.navigate('./?id=dm06-s08');
  assert.equal(await (await response).text(), 'fresh shell');
  await completion;
  assert.deepEqual(h.writes, [[h.indexUrl, 'fresh shell']]);
});

test('shell falls back on outages, passes through 404 and only caches HTML', async () => {
  for (const [fetchShell, text, status] of [
    [async () => { throw new Error('offline'); }, 'saved shell', 200],
    [async () => new Response('unavailable', { status: 503 }), 'saved shell', 200],
    [async () => new Response('not found', { status: 404 }), 'not found', 404],
    [async () => new Response('plain response'), 'plain response', 200],
  ]) {
    const h = shellHarness(fetchShell);
    const { response, completion } = h.navigate('./index.html?q=dragon');
    const result = await response;
    assert.equal(result.status, status);
    assert.equal(await result.text(), text);
    await completion;
    assert.deepEqual(h.writes, []);
  }
});

test('shell aborts a slow request only when a saved page is available', async () => {
  const warm = shellHarness((_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), { expire: true });
  const timed = warm.navigate('./');
  assert.equal(await (await timed.response).text(), 'saved shell');
  await timed.completion;
  assert.deepEqual(warm.writes, []);

  const cold = shellHarness(async (_, { signal }) => {
    assert.equal(signal, undefined);
    return new Response('unavailable', { status: 503 });
  }, { cached: null, expire: true });
  const uncached = cold.navigate('./');
  assert.equal((await uncached.response).status, 503);
  await uncached.completion;
});

test('recipe retry replaces Cache Storage using the refreshed response', async () => {
  const listeners = {};
  const fresh = { ok: true, clone: () => ({ redirected: false }) };
  const request = { method: 'GET', url: 'https://example.test/app/data/recipes.json', cache: 'reload' };
  const writes = [];
  const context = vm.createContext({
    URL, self: { registration: { scope: 'https://example.test/app/' }, addEventListener: (name, fn) => { listeners[name] = fn; } },
    fetch: async input => { assert.equal(input, request); return fresh; },
    caches: { open: async cache => ({ put: async (key, value) => writes.push([cache, key, value]) }) },
  });
  vm.runInContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  let response, cached;
  listeners.fetch({ request, respondWith: promise => { response = promise; }, waitUntil: promise => { cached = promise; } });
  assert.equal(await response, fresh);
  await cached;
  assert.deepEqual(writes, [['dmc08-v19-detail-sheet-swipe', request, { redirected: false }]]);
});

test('new service worker precache reloads the shell from the network', async () => {
  const calls = [];
  const fresh = { ok: true, redirected: false };
  const context = vm.createContext({
    URL, self: { registration: { scope: 'https://example.test/app/' }, addEventListener() {} },
    fetch: async (url, options) => { calls.push([url, options.cache]); return fresh; },
  });
  vm.runInContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  const index = 'https://example.test/app/index.html';
  assert.equal(await context.fetchForCache(index), fresh);
  assert.deepEqual(calls, [[index, 'reload']]);
});

test('versioned precached assets fall back across query mismatch when offline', async () => {
  const listeners = {};
  const cachedCss = new Response('cached-catalog-css');
  const matchCalls = [];
  const context = vm.createContext({
    URL,
    self: { registration: { scope: 'https://example.test/app/' }, addEventListener: (name, fn) => { listeners[name] = fn; } },
    fetch: async () => { throw new Error('offline'); },
    caches: {
      match: async (req, opts) => {
        matchCalls.push([req.url, Boolean(opts?.ignoreSearch)]);
        if (opts?.ignoreSearch && req.url.startsWith('https://example.test/app/css/catalog.css')) return cachedCss;
        return undefined;
      },
    },
  });
  vm.runInContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);

  // 切り戻し時のクエリなし catalog.css はオフライン時に ignoreSearch で v19 キャッシュへフォールバックする
  let rollbackResp;
  listeners.fetch({ request: { method: 'GET', url: 'https://example.test/app/css/catalog.css' }, respondWith: p => { rollbackResp = p; } });
  assert.equal(await rollbackResp, cachedCss);
  assert.deepEqual(matchCalls, [
    ['https://example.test/app/css/catalog.css', false],
    ['https://example.test/app/css/catalog.css', true],
  ]);

  // 対象外パスは ignoreSearch しない
  matchCalls.length = 0;
  let otherResp;
  listeners.fetch({ request: { method: 'GET', url: 'https://example.test/app/other.css' }, respondWith: p => { otherResp = p; } });
  assert.equal(await otherResp, undefined);
  assert.deepEqual(matchCalls, [['https://example.test/app/other.css', false]]);
});
