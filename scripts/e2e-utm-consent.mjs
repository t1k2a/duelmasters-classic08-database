/** Isolated consent QA. Google requests are fulfilled locally, never sent. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve('public');
const artifacts = process.env.QA_ARTIFACT_DIR || 'docs/qa/utm-consent';
await fs.mkdir(artifacts, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const filename = path.resolve(root, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname));
    if (!filename.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    const content = await fs.readFile(filename);
    res.writeHead(200, { 'Content-Type': mime[path.extname(filename)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const localBase = `http://127.0.0.1:${server.address().port}`;
const base = 'http://analytics.test';
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const [name, width, theme] of [['pc-light', 1440, 'light'], ['mobile-dark', 390, 'dark']]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, serviceWorkers: 'block' });
    const tagLoads = [];
    const events = [];
    let measurement = 'G-QATEST123';
    await context.exposeBinding('recordAnalyticsEvent', (_, event, params) => { events.push({ event, params }); });
    await context.addInitScript(() => {
      const dataLayer = [];
      dataLayer.push = function (...entries) {
        for (const [type, event, params] of entries) {
          if (type === 'event') window.recordAnalyticsEvent(event, params);
        }
        return Array.prototype.push.apply(this, entries);
      };
      window.dataLayer = dataLayer;
    });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/js/analytics-config.js' && url.origin === base) return route.fulfill({ contentType: 'text/javascript', body: 'window.__GA_ID__=' + JSON.stringify(measurement) + ';' });
      if (url.pathname === '/data/card-co-adoption.json' && url.origin === base) {
        return route.fulfill({ json: { 'dm06-s08': {
          targetRecipeCount: 164, recipeCount: 4511,
          popular: [{ cardId: 'dm14-034', name: '地獄スクラッパー', coCount: 127, overallCount: 1308 }],
        } } });
      }
      if (url.hostname === 'www.googletagmanager.com') {
        tagLoads.push(route.request().frame().url());
        return route.fulfill({ contentType: 'text/javascript', body: '/* isolated QA tag */' });
      }
      if (url.origin === base) return route.fulfill({ response: await route.fetch({ url: localBase + url.pathname + url.search, maxRedirects: 0 }) });
      return route.abort();
    });
    await context.addInitScript(theme => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.toggle('dark', theme === 'dark')), theme);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const query = '?utm_source=x&utm_medium=social&utm_campaign=qa&utm_content=post-001&civs=火#qa';
    await page.goto(base + '/index.html' + query);
    await page.locator('#ga-consent-accept').waitFor();
    await page.locator('#textSearch').fill('ドラゴン');
    await page.waitForFunction(() => new URL(location.href).searchParams.get('q') === 'ドラゴン');
    await page.locator('mark').first().waitFor();
    assert.equal(tagLoads.length, 0);
    assert.equal(new URL(page.url()).searchParams.get('utm_content'), 'post-001');
    assert.equal(new URL(page.url()).hash, '#qa');
    await page.screenshot({ path: path.join(artifacts, `${name}-before-consent.png`), fullPage: false });
    await page.locator('#ga-consent-accept').click();
    await page.waitForFunction(() => typeof window.gtag === 'function');
    await page.waitForFunction(() => document.querySelector('script[src*="googletagmanager"]'));
    // Wait for the intercepted request rather than an arbitrary rendering delay.
    await page.waitForLoadState('networkidle');
    assert.equal(tagLoads.length, 1);
    assert.equal(new URL(tagLoads[0]).searchParams.get('utm_content'), 'post-001');
    await page.reload();
    await page.waitForLoadState('networkidle');
    assert.equal(tagLoads.length, 2);
    assert.equal(await page.locator('#textSearch').inputValue(), 'ドラゴン');
    await page.evaluate(() => localStorage.setItem('ga-consent', 'denied'));
    await page.reload();
    await page.waitForLoadState('networkidle');
    assert.equal(tagLoads.length, 2);
    assert.equal(await page.evaluate(() => typeof window.gtag), 'undefined');
    await page.evaluate(() => localStorage.removeItem('ga-consent'));
    await page.reload();
    await page.locator('#ga-consent-reject').click();
    await page.locator('#textSearch').fill('青銅');
    await page.waitForFunction(() => new URL(location.href).searchParams.get('q') === '青銅');
    assert.equal(tagLoads.length, 2);
    assert.equal(await page.evaluate(() => localStorage.getItem('ga-consent')), 'denied');

    const reasons = [];
    page.on('console', message => {
      if (message.type() === 'warning' && message.text().startsWith('[Analytics]')) reasons.push(message.text());
    });
    events.length = 0;
    const candidate = page.locator('#card-co-adoption a').first();
    await page.goto(base + '/?id=dm06-s08');
    await candidate.scrollIntoViewIfNeeded();
    assert.deepEqual(reasons, []);
    await page.goto(base + '/?id=dm06-s08&analytics_debug=1');
    await candidate.scrollIntoViewIfNeeded();
    assert.equal(tagLoads.length, 2);
    assert.deepEqual(events, []);
    assert.equal(reasons.filter(reason => reason === '[Analytics] consent-denied').length, 1);

    await page.locator('#mobileDetail button[onclick="closeDetail()"]').click();
    await page.locator('.catalog-nav').getByRole('link', { name: '計測設定' }).click();
    const state = page.locator('#ga-consent-state');
    assert.equal(await state.textContent(), '拒否済み');
    await page.getByRole('button', { name: '選択をリセット' }).click();
    assert.equal(await state.textContent(), '未設定');
    await page.getByRole('link', { name: /トップへ/ }).click();
    await page.locator('#ga-consent-accept').waitFor();
    await page.goto(base + '/privacy/');
    await page.getByRole('button', { name: '同意する', exact: true }).click();
    assert.equal(await state.textContent(), '同意済み');
    assert.equal(tagLoads.length, 2);
    assert.deepEqual(events, []);

    await page.goto(base + '/?id=dm06-s08');
    await candidate.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.dataLayer.some(([, event]) => event === 'card_co_adoption_view'));
    await candidate.click();
    await page.waitForFunction(() => selectedCard === 'dm14-034');
    assert.equal(page.url(), base + '/?id=dm06-s08');
    const relevantEvents = ['view_card_detail', 'card_co_adoption_view', 'card_co_adoption_click'];
    assert.deepEqual(events.filter(({ event, params }) => relevantEvents.includes(event) && params.card_id === 'dm06-s08')
      .map(({ event, params }) => [event, params.candidate_card_id]), [
      ['view_card_detail', undefined],
      ['card_co_adoption_view', undefined],
      ['card_co_adoption_click', 'dm14-034'],
    ]);
    await page.getByRole('button', { name: '← 戻る', exact: true }).click();
    await page.waitForFunction(() => selectedCard === 'dm06-s08');

    await page.waitForLoadState('networkidle');
    const loadsBeforeConsentChange = tagLoads.length;
    const settingsTab = await context.newPage();
    await settingsTab.goto(base + '/privacy/');
    await settingsTab.getByRole('button', { name: '同意しない' }).click();
    await page.waitForFunction(() => window['ga-disable-G-QATEST123'] === true);
    assert.equal(await page.evaluate(() => window.trackGrowthEvent('view_card_detail', { card_id: 'dm14-034' })), undefined);
    await settingsTab.getByRole('button', { name: '選択をリセット' }).click();
    await page.locator('#ga-consent-accept').waitFor();
    await settingsTab.getByRole('button', { name: '同意する', exact: true }).click();
    await page.waitForFunction(() => window['ga-disable-G-QATEST123'] === false);
    assert.equal(await page.locator('#ga-consent-banner').count(), 0);
    assert.equal(tagLoads.length, loadsBeforeConsentChange);
    await settingsTab.close();

    // 復元イベントを発火し、キャッシュされたページが現在の停止指定を読み直すことを確認する。
    await page.evaluate(() => {
      sessionStorage.setItem('ga-test-traffic', 'off');
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    assert.equal(await page.evaluate(() => window['ga-disable-G-QATEST123']), true);
    assert.equal(await page.evaluate(() => window.trackGrowthEvent('view_card_detail', { card_id: 'dm14-034' })), undefined);
    await page.evaluate(() => {
      sessionStorage.removeItem('ga-test-traffic');
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    assert.equal(await page.evaluate(() => window['ga-disable-G-QATEST123']), false);

    await page.goto(base + '/privacy/');
    await page.evaluate(() => {
      Storage.prototype.setItem = () => { throw new Error('private input'); };
    });
    await page.getByRole('button', { name: '同意しない' }).click();
    await page.getByRole('alert').getByText('同意設定を保存できませんでした。', { exact: false }).waitFor();
    assert.equal(await state.textContent(), '同意済み');
    await page.reload();
    await page.getByRole('button', { name: '同意しない' }).click();
    assert.equal(await state.textContent(), '拒否済み');
    await page.getByRole('button', { name: '同意する', exact: true }).click();

    const beforeOff = { tags: tagLoads.length, events: events.length };
    await page.goto(base + '/privacy/?analytics=off');
    await page.goto(base + '/?id=dm06-s08&analytics_debug=1');
    await candidate.scrollIntoViewIfNeeded();
    assert.equal(reasons.includes('[Analytics] analytics-off'), true);
    assert.equal(await page.locator('#ga-consent-banner').count(), 0);
    assert.equal((await page.evaluate(() => window.dataLayer.length)), 0);
    assert.deepEqual({ tags: tagLoads.length, events: events.length }, beforeOff);

    measurement = '';
    await page.goto(base + '/?id=dm06-s08&analytics=on&analytics_debug=1');
    await candidate.scrollIntoViewIfNeeded();
    assert.equal(reasons.includes('[Analytics] measurement-id-missing'), true);
    assert.equal(await page.locator('#ga-consent-banner').count(), 0);
    assert.deepEqual({ tags: tagLoads.length, events: events.length }, beforeOff);

    measurement = 'G-QATEST123';
    await page.addInitScript(() => {
      Object.defineProperty(window, 'sessionStorage', {
        get() { throw new Error('private input'); },
      });
    });
    await page.goto(base + '/?id=dm06-s08&analytics_debug=1');
    await candidate.scrollIntoViewIfNeeded();
    assert.equal(reasons.includes('[Analytics] session-storage-unavailable'), true);
    assert.equal(reasons.some(reason => reason.includes('private input')), false);
    assert.equal(await page.locator('#ga-consent-banner').count(), 0);
    assert.deepEqual({ tags: tagLoads.length, events: events.length }, beforeOff);
    console.log(`PASS ${name}: consent lifecycle, storage failure, three card events, tab opt-out and missing ID`);
    await context.close();
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
