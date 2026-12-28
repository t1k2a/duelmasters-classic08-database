/** GitHub Pages と同じサブパスで、実HTTP応答とレシピ詳細・コピー導線を検証する。 */
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium, devices } from 'playwright';

const root = resolve(fileURLToPath(new URL('../public', import.meta.url)));
const prefix = '/duelmasters-classic08-database/';
const id = 'rcp-1756';
const source = JSON.parse(await readFile(resolve(root, 'data/recipes.json'), 'utf8'));
const recipe = source.find(row => row.id === id);
const entries = recipe.cards.map(({ id, count }) => ({ id, count }));
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const icon = await readFile(resolve(root, 'icons/icon-192.png'));
const worker = await readFile(resolve(root, 'sw.js'), 'utf8');
let useOldWorker = false;
let checkingWorker = false;
let shellRevision;
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (!url.pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
  const relative = url.pathname.slice(prefix.length);
  const file = resolve(root, relative);
  if (file !== root && !file.startsWith(root + sep)) { response.writeHead(404).end(); return; }
  try {
    if (relative === 'js/analytics-config.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript' }).end('window.__GA_ID__ = "";');
      return;
    }
    if (relative === 'sw.js') {
      const content = useOldWorker
        ? worker
            .replace('v19-detail-sheet-swipe', 'v18-network-first-shell')
            .replace('./css/catalog.css?v=19', './css/catalog.css')
            .replace("  './js/detail-sheet-swipe.js?v=19',\n", '')
        : worker;
      response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(content);
      return;
    }
    const isDirectory = (await stat(file)).isDirectory();
    if (isDirectory && !url.pathname.endsWith('/')) {
      response.writeHead(301, { Location: url.pathname + '/' + url.search }).end();
      return;
    }
    const filename = isDirectory ? resolve(file, 'index.html') : file;
    let content = await readFile(filename);
    const extension = extname(filename);
    if (shellRevision && (relative === '' || relative === 'index.html')) {
      const status = Number(url.searchParams.get('qa_status'));
      if ([404, 503].includes(status)) {
        response.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(String(status));
        return;
      }
      if (url.searchParams.has('qa_slow_body')) {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.write('<!DOCTYPE html><html>');
        const timer = setTimeout(() => response.end('<body>遅いHTML</body></html>'), 6000);
        response.once('close', () => clearTimeout(timer));
        return;
      }
      content = Buffer.from(content.toString().replace('</head>', `<meta name="qa-shell" content="${shellRevision}"></head>`));
    }
    const gzip = !checkingWorker && extension !== '.png' && request.headers['accept-encoding']?.includes('gzip');
    response.writeHead(200, {
      'Content-Type': mime[extension] || 'application/octet-stream',
      ...(checkingWorker ? {} : { 'Cache-Control': 'no-store' }),
      ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
    }).end(gzip ? gzipSync(content) : content);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const base = origin + prefix;
const common = `${base}recipe/?id=${id}`;
const legacy = `${base}recipe/${id}`;
const utm = 'utm_source=issue120&utm_medium=qa&utm_campaign=qa%20test';
const mobile = devices['iPhone 13'];
const copyLabel = 'このデッキをコピーして編集';
const saved = JSON.stringify([{ ...entries[0], count: entries[0].count === 1 ? 2 : 1 }]);
const storage = page => page.evaluate(() => localStorage.getItem('dm_deck'));
const copyEvents = page => page.evaluate(() => window.copyEvents);

async function createContext(options = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  context.setDefaultTimeout(15000);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    // 外部カード画像は同じ画像で置き換え、GAタグを含む他の外部通信はすべて遮断する。
    if (url.hostname === 'dm.takaratomy.co.jp' && url.pathname.startsWith('/wp-content/card/cardimage/')) {
      return route.fulfill({ body: icon, contentType: 'image/png' });
    }
    return route.abort();
  });
  await context.addInitScript(() => {
    window.copyEvents = [];
    Object.defineProperty(window, 'trackEvent', {
      get: () => (event, params) => { if (event === 'copy_deck') window.copyEvents.push(params); },
      set: () => {},
    });
  });
  return context;
}

async function verifyDetail(page, { checkImages = true } = {}) {
  await page.getByRole('heading', { name: recipe.name, exact: true }).waitFor();
  const rows = await page.locator('#cards li').evaluateAll(items =>
    items.map(row => ({ id: row.dataset.cardId, count: Number(row.dataset.count) })));
  assert.deepEqual(rows, entries);
  assert.equal(await page.locator('#total').textContent(), `${entries.reduce((sum, card) => sum + card.count, 0)}枚`);
  if (checkImages) await page.waitForFunction(() => document.querySelector('#cards img').naturalWidth > 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), true);
}

let browser;
try {
  browser = await chromium.launch({
    headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const retained = (await readdir(resolve(root, 'recipe'))).filter(name => /^rcp-\d+$/.test(name));
  const sitemap = await readFile(resolve(root, 'sitemap.xml'), 'utf8');
  const indexed = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url).pathname));
  assert.equal(retained.filter(name => Number(name.slice(4)) <= 16813).length, 16813);
  for (const name of retained) {
    await stat(resolve(root, 'recipe', name, 'index.html'));
    assert(indexed.has(`${prefix}recipe/${name}/`));
  }
  assert.equal(indexed.has(`${prefix}recipe/`), false);
  assert.equal([...indexed].filter(path => /\/recipe\/rcp-\d+\/$/.test(path)).length, retained.length);
  for (const path of [`recipe/${id}/`, 'recipe/meta-1/']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<title>[^<]+<\/title>/);
    assert(html.includes(`rel="canonical" href="https://t1k2a.github.io${prefix}${path}"`));
    assert.match(html, /property="og:image"/);
    assert(indexed.has(prefix + path));
    if (path === `recipe/${id}/`) assert(html.includes(recipe.name));
  }
  assert.equal((await fetch(base + `card/${entries[0].id}/`)).status, 404);
  const withoutSlash = await fetch(`${legacy}?${utm}`, { redirect: 'manual' });
  assert.equal(withoutSlash.status, 301);
  assert.equal(withoutSlash.headers.get('location'), `${prefix}recipe/${id}/?${utm}`);
  assert.equal((await fetch(`${legacy}/?${utm}`, { redirect: 'manual' })).status, 200);
  assert.equal((await fetch(base + 'recipe/rcp-999999/')).status, 404);
  console.log('HTTP 301 → 200 (旧URL、末尾スラッシュなし)、200 (旧URL、あり)、404 (存在しない旧URL)');

  for (const [name, device] of [['PC', { viewport: { width: 1440, height: 900 } }], ['スマホ', mobile]]) {
    const context = await createContext({ ...device, colorScheme: name === 'PC' ? 'light' : 'dark' });
    const page = await context.newPage();
    const allRequests = [];
    page.on('request', request => allRequests.push(new URL(request.url()).pathname));
    assert.equal((await page.goto(common)).status(), 200);
    await verifyDetail(page);
    assert.equal((await page.reload()).status(), 200);
    await verifyDetail(page);
    for (const suffix of ['/', '']) {
      await page.goto(`${legacy}${suffix}?${utm}`);
      await page.waitForURL(url => url.pathname === prefix + 'recipe/' && url.searchParams.get('id') === id);
      await verifyDetail(page);
      assert.equal(new URL(page.url()).searchParams.get('utm_campaign'), 'qa test');
    }
    await page.goto(base + 'deck-guide/bolmeteus-control/');
    await page.getByRole('link', { name: 'レシピ詳細を見る' }).click();
    await verifyDetail(page);
    assert.equal(new URL(page.url()).searchParams.get('utm_medium'), 'guide');
    assert.equal(await storage(page), null);
    assert(!allRequests.includes(prefix + 'data/recipes.json'));
    assert(!allRequests.includes(prefix + 'cards.json'));
    await context.close();
    console.log(`${name}の直アクセス・再読み込み・旧URL・ガイド OK`);
  }

  const context = await createContext();
  const page = await context.newPage();
  for (const scenario of ['empty', 'cancel', 'replace']) {
    await page.goto(common + '&analytics=off&' + utm);
    await verifyDetail(page);
    await page.evaluate(value => value ? localStorage.setItem('dm_deck', value) : localStorage.removeItem('dm_deck'), scenario === 'empty' ? null : saved);
    if (scenario !== 'empty') {
      page.once('dialog', dialog => scenario === 'cancel' ? dialog.dismiss() : dialog.accept());
    }
    await page.getByRole('link', { name: copyLabel }).click();
    assert.equal(new URL(page.url()).searchParams.get('utm_campaign'), 'qa test');
    assert.equal(new URL(page.url()).searchParams.get('analytics'), 'off');
    await page.waitForFunction(() => typeof window.trackEventOnce === 'function');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('ga-test-traffic')), 'off');
    if (scenario === 'cancel') {
      await page.getByText('共有レシピの読み込みをキャンセルしました。', { exact: true }).waitFor();
      assert.equal(await storage(page), saved);
      assert.deepEqual(await copyEvents(page), []);
    } else {
      await page.waitForFunction(() => window.copyEvents.length > 0);
      const deck = JSON.parse(await storage(page)).map(({ id, count }) => ({ id, count }));
      assert.deepEqual(deck, entries);
      assert.deepEqual(await copyEvents(page), [{ content_id: id, card_count: 40, entry_point: 'recipe_url' }]);
    }
  }
  await page.evaluate(value => localStorage.setItem('dm_deck', value), saved);
  for (const [query, message] of [
    ['', 'レシピ ID を指定してください。'],
    ['?id=rcp-999999', 'レシピが見つかりません。'],
    ['?id=..%2F..%2Fcards', 'レシピが見つかりません。'],
  ]) {
    await page.goto(base + 'recipe/' + query);
    await page.getByRole('status').getByText(message).waitFor();
    assert.equal(await page.getByRole('link', { name: copyLabel }).count(), 0);
    assert.equal(await page.getByRole('link', { name: 'データベース トップへ' }).getAttribute('href'), '../');
  }
  for (const [details, message] of [
    ['rcp-1505', '公開されているカードはありません。'],
    [id, 'レシピを取得できませんでした。時間をおいて再読み込みしてください。'],
  ]) {
    if (details === id) await page.route('**/recipe/details/*.json', route => route.fulfill({ status: 503 }));
    await page.goto(base + 'recipe/?id=' + details);
    await page.getByRole('status').getByText(message).waitFor();
    assert.equal(await page.getByRole('link', { name: copyLabel }).count(), 0);
    assert.equal(await storage(page), saved);
    assert.deepEqual(await copyEvents(page), []);
  }
  await page.goto(base);
  await page.waitForFunction(() => window.recipeStaticPages);
  await page.evaluate(() => {
    window.copiedLinks = [];
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async url => { window.copiedLinks.push(url); },
    });
    copyRecipeURL('rcp-1756');
    copyRecipeURL('rcp-16814');
  });
  assert.deepEqual(await page.evaluate(() => window.copiedLinks), [legacy + '/', base + 'recipe/?id=rcp-16814']);
  await context.close();
  console.log('コピー・キャンセル・置換・単一イベント・エラー表示 OK');

  const metrics = { static: [], common: [] };
  for (let run = 0; run < 3; run++) {
    for (const mode of run % 2 === 0 ? ['static', 'common'] : ['common', 'static']) {
      const fresh = await createContext({ ...mobile, userAgent: mode === 'static' ? 'Offline QA crawler' : mobile.userAgent });
      const sample = await fresh.newPage();
      const cdp = await fresh.newCDPSession(sample);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency: 80, downloadThroughput: 200000, uploadThroughput: 90000,
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await sample.goto(mode === 'static' ? legacy + '/' : common, { waitUntil: 'commit' });
      await sample.getByRole('heading', { name: 'カードリスト' }).waitFor();
      const displayed = await sample.evaluate(() => performance.now());
      await sample.waitForLoadState('networkidle');
      const sampleMetrics = await sample.evaluate(() => {
        const resources = performance.getEntriesByType('resource').filter(resource =>
          new URL(resource.name).origin === location.origin && !resource.name.endsWith('.png'));
        resources.push(...performance.getEntriesByType('navigation'));
        return {
          bodyBytes: resources.reduce((sum, row) => sum + row.encodedBodySize, 0),
          transferBytes: resources.reduce((sum, row) => sum + row.transferSize, 0),
        };
      });
      metrics[mode].push({ ...sampleMetrics, displayedMs: Math.round(displayed) });
      await fresh.close();
    }
  }
  console.log(JSON.stringify(metrics, null, 2));
  assert(metrics.common.every(item => item.transferBytes < metrics.static[0].transferBytes));

  checkingWorker = true;
  useOldWorker = true;
  const controlled = await browser.newContext({ serviceWorkers: 'allow' });
  controlled.setDefaultTimeout(15000);
  const controlledPage = await controlled.newPage();
  await controlledPage.goto(base + 'recipe/');
  await controlledPage.evaluate(async () => { await navigator.serviceWorker.register('../sw.js'); });
  await controlledPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const cachedCards = [{ id: 'dm06-s08', name: '保存済みのボルメテウス' }];
  assert((await controlledPage.evaluate(() => caches.keys())).includes('dmc08-v18-network-first-shell'));
  await controlledPage.evaluate(async ({ recipeUrl, catalogUrl, cards }) => {
    const stale = await caches.open('dmc08-v18-network-first-shell');
    await stale.put(recipeUrl, new Response('old cached recipe', { headers: { 'Content-Type': 'text/html' } }));
    await stale.put(catalogUrl, new Response(JSON.stringify(cards), { headers: { 'Content-Type': 'application/json' } }));
  }, { recipeUrl: legacy + '/', catalogUrl: base + 'cards.json', cards: cachedCards });
  await controlledPage.goto(legacy + '/');
  await verifyDetail(controlledPage, { checkImages: false });
  useOldWorker = false;
  await controlledPage.evaluate(() => {
    window.workerUpdated = false;
    const checkCaches = setInterval(async () => {
      const names = await caches.keys();
      if (names.includes('dmc08-v19-detail-sheet-swipe') && !names.includes('dmc08-v18-network-first-shell') &&
          navigator.serviceWorker.controller?.state === 'activated') {
        window.workerUpdated = true;
        clearInterval(checkCaches);
      }
    }, 100);
    navigator.serviceWorker.getRegistration().then(registration => registration.update()).catch(console.error);
  });
  await controlledPage.waitForFunction(() => window.workerUpdated);
  await controlled.setOffline(true);
  assert.deepEqual(await controlledPage.evaluate(async url => {
    const response = await fetch(url, { cache: 'no-store' });
    return response.json();
  }, base + 'cards.json'), cachedCards);
  await controlled.setOffline(false);
  await controlledPage.goto(legacy + '/?' + utm);
  await verifyDetail(controlledPage, { checkImages: false });
  assert.equal(new URL(controlledPage.url()).searchParams.get('utm_source'), 'issue120');
  assert.equal((await controlledPage.reload()).status(), 200);
  await verifyDetail(controlledPage, { checkImages: false });
  await controlled.close();
  checkingWorker = false;
  console.log('旧 Service Worker・更新後の Service Worker・旧キャッシュ検証 OK');

  checkingWorker = true;
  shellRevision = 'initial';
  const shellContext = await browser.newContext({ serviceWorkers: 'allow' });
  const shellPage = await shellContext.newPage();
  const revision = shellPage.locator('meta[name="qa-shell"]');
  await shellPage.goto(base + '?analytics=off');
  await shellPage.evaluate(() => navigator.serviceWorker.register('./sw.js').then(() => undefined));
  await shellPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  assert.equal(await revision.getAttribute('content'), 'initial');
  shellRevision = 'updated';
  const search = base + 'index.html?q=ドラゴン&analytics=off';
  await shellPage.goto(search);
  assert.equal(await revision.getAttribute('content'), 'updated');
  await shellPage.waitForFunction(async ({ indexUrl, catalogUrl }) => {
    const cache = await caches.open('dmc08-v19-detail-sheet-swipe');
    const shell = await cache.match(indexUrl);
    return (await shell?.text())?.includes('name="qa-shell" content="updated"') && Boolean(await cache.match(catalogUrl));
  }, { indexUrl: base + 'index.html', catalogUrl: base + 'cards.json' });
  await shellContext.setOffline(true);
  await shellPage.goto(base + '?q=ドラゴン');
  assert.equal(await revision.getAttribute('content'), 'updated');
  await shellPage.waitForFunction(() => document.querySelector('#textSearch').value === 'ドラゴン');
  await shellPage.locator('#cardList .card-row').first().waitFor({ state: 'visible' });
  assert.equal(new URL(shellPage.url()).searchParams.get('q'), 'ドラゴン');
  await shellContext.setOffline(false);
  assert.equal((await shellPage.goto(base + '?qa_slow_body=1')).status(), 200);
  assert.equal(await revision.getAttribute('content'), 'updated');
  assert.equal((await shellPage.goto(base + '?qa_status=503')).status(), 200);
  assert.equal(await revision.getAttribute('content'), 'updated');
  assert.equal((await shellPage.goto(base + '?qa_status=404')).status(), 404);
  await shellContext.close();
  console.log('トップHTMLの再取得・オフライン復帰・5xxフォールバック・404の維持 OK');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
