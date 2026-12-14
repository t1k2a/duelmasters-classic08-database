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
    caches: { keys: async () => ['dmc08-v1', 'dmc08-v2', 'dmc08-v3', 'dmc08-v4', 'dmc08-v4-deck-progress', 'dmc08-v5-recipe-focus', 'dmc08-v6-shared-shop-links', 'dmc08-v7-deck-onboarding', 'dmc08-v7-panel-views', 'dmc08-v8-deck-onboarding-panel-views', 'dmc08-v9-analytics-storage-guard', 'dmc08-v10-lazy-recipes', 'dmc08-v11-recipe-detail', 'dmc08-v12-static-tailwind', 'dmc08-v13-cards-2009', 'dmc08-v14-announcements', 'dmc08-v15-card-co-adoption', 'dmc08-v16-card-thumbnails', 'other-app-v3', 'dmc080-v1'], delete: async key => deleted.push(key) } });
  vm.runInContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  let done;
  listeners.activate({ waitUntil: promise => { done = promise; } });
  await done;
  assert.deepEqual(deleted, ['dmc08-v1', 'dmc08-v2', 'dmc08-v3', 'dmc08-v4', 'dmc08-v4-deck-progress', 'dmc08-v5-recipe-focus', 'dmc08-v6-shared-shop-links', 'dmc08-v7-deck-onboarding', 'dmc08-v7-panel-views', 'dmc08-v8-deck-onboarding-panel-views', 'dmc08-v9-analytics-storage-guard', 'dmc08-v10-lazy-recipes', 'dmc08-v11-recipe-detail', 'dmc08-v12-static-tailwind', 'dmc08-v13-cards-2009', 'dmc08-v14-announcements', 'dmc08-v15-card-co-adoption', 'dmc08-v16-card-thumbnails']);
  assert.equal(claimed, true);
});

test('shop runtime bypasses stale SW caches and revalidates HTTP cache', async () => {
  const listeners = {}, calls = [];
  const context = vm.createContext({ URL, self: { registration: { scope: 'https://example.test/app/' }, addEventListener: (name, fn) => { listeners[name] = fn; } }, fetch: async (...args) => { calls.push(args); return 'fresh'; } });
  vm.runInContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  const request = { method: 'GET', url: 'https://example.test/app/js/shop-links.js' };
  let response;
  listeners.fetch({ request, respondWith: p => { response = p; } });
  assert.equal(await response, 'fresh');
  assert.equal(calls[0][0], request);
  assert.equal(calls[0][1].cache, 'no-cache');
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
  assert.deepEqual(writes, [['dmc08-v17-analytics-consent', request, { redirected: false }]]);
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
