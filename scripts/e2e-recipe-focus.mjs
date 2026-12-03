/** Exercise delayed recipe responses locally, without personal storage or analytics. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const artifacts = process.env.QA_ARTIFACT_DIR || path.resolve('qa-recipe-focus');
await fs.mkdir(artifacts, { recursive: true });
const recipes = await fs.readFile(path.join(root, 'data/recipes.json'), 'utf8');
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const filename = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!filename.startsWith(root + path.sep)) return res.writeHead(403).end();
    const content = await fs.readFile(filename);
    res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' })[path.extname(filename)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
const results = [];
try {
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [390, 1440]) for (const theme of ['light', 'dark']) {
    for (const scenario of ['open', 'moved', 'switch', 'closed', 'empty', 'failed', 'restrictions']) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, serviceWorkers: 'block' });
      context.setDefaultTimeout(10000);
      await context.addInitScript(theme => {
        document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.toggle('dark', theme === 'dark'));
      }, theme);
      let releaseRecipes, releaseRestrictions, requests = 0;
      const recipeGate = new Promise(resolve => { releaseRecipes = resolve; });
      const restrictionGate = new Promise(resolve => { releaseRestrictions = resolve; });
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== base) return route.abort();
        if (url.pathname === '/js/analytics-config.js') return route.fulfill({ contentType: 'text/javascript', body: 'window.__GA_ID__="";' });
        if (url.pathname === '/data/classic08-restrictions.json' && scenario === 'restrictions') await restrictionGate;
        if (url.pathname === '/data/recipes.json') {
          const attempt = ++requests;
          await recipeGate;
          if (scenario === 'failed' && attempt === 1) return route.fulfill({ status: 503 });
          return route.fulfill({ contentType: 'application/json', body: scenario === 'empty' ? '[]' : recipes });
        }
        return route.continue();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.goto(base);
        await page.waitForFunction(() => typeof CARDS !== 'undefined' && CARDS.length);
        await page.locator('#textSearch').fill('ボルメテウス');
        await page.locator('#cardList [onclick]').first().click();
        const button = page.getByRole('button', { name: '関連デッキを見る', exact: true });
        await button.waitFor();
        assert.equal(requests, 0, 'catalog and card detail must not fetch recipes');
        const pending = page.waitForRequest(url => url.url().endsWith('/data/recipes.json'));
        await button.press('Enter');
        await pending;
        await page.waitForFunction(() => document.getElementById('detailRecipeStatus').textContent.includes('読み込み中'));
        await button.press('Enter');
        if (scenario === 'switch') {
          await page.evaluate(() => selectCard(CARDS.find(c => c.id !== selectedCard).id));
          await page.locator('#detailBody button[onclick^="addToDeck"]').focus();
        } else if (scenario === 'moved') {
          await page.getByRole('button', { name: 'デッキを見る', exact: true }).focus();
        } else if (scenario === 'closed') {
          await page.getByRole('button', { name: 'デッキを見る', exact: true }).press('Enter');
        } else if (scenario === 'restrictions') {
          await page.evaluate(() => { window.recipeButtonBeforeRestrictions = document.querySelector('#detailRecipeButton button'); });
          releaseRestrictions();
          await page.waitForFunction(() => REG && !document.getElementById('detailRecipeStatus').textContent.includes('失敗'));
          assert.equal(await page.evaluate(() => document.activeElement === window.recipeButtonBeforeRestrictions), true);
        }
        const before = await page.evaluate(() => {
          window.focusBeforeRecipe = document.activeElement;
          return { saved: localStorage.getItem('dm_deck'), selected: selectedCard };
        });
        releaseRecipes();

        if (scenario === 'failed') {
          await page.getByText('レシピを取得できませんでした。').waitFor();
          const retry = page.getByRole('button', { name: '再試行', exact: true });
          assert.equal(await retry.evaluate(node => node === document.activeElement), true);
          await retry.press('Enter');
          await page.getByRole('heading', { name: '📋 デッキレシピ' }).waitFor();
          assert.equal(requests, 2);
        } else {
          await page.waitForFunction(() => recipeLoader.data !== null);
          assert.equal(requests, 1, 'double activation shares one request');
          if (['moved', 'switch', 'closed'].includes(scenario)) {
            assert.equal(await page.evaluate(() => document.activeElement === window.focusBeforeRecipe), true);
            assert.equal(await page.getByRole('heading', { name: '📋 デッキレシピ' }).count(), 0);
            if (scenario === 'closed') assert.equal(await page.locator('#mobileDetail').isVisible(), false);
          } else {
            await page.getByRole('heading', { name: '📋 デッキレシピ' }).waitFor();
            assert.equal(await page.evaluate(() => document.activeElement.id), 'detailName');
            if (scenario === 'empty') await page.getByText('このカードを使ったデッキレシピはまだありません。').waitFor();
            if (scenario === 'open') await page.screenshot({ path: path.join(artifacts, `${width}-${theme}.png`) });
            await page.getByRole('button', { name: '← カードに戻る' }).press('Enter');
            assert.equal(await button.evaluate(node => node === document.activeElement), true);
            await button.press('Enter');
            await page.getByRole('heading', { name: '📋 デッキレシピ' }).waitFor();
            assert.equal(requests, 1, 'subsequent views reuse the loaded data');
          }
        }
        assert.deepEqual(await page.evaluate(() => ({ saved: localStorage.getItem('dm_deck'), selected: selectedCard })), before);
        assert.deepEqual(errors, []);
        results.push({ width, theme, scenario, passed: true });
      } finally {
        releaseRecipes();
        releaseRestrictions();
        await context.close();
      }
    }
  }
  const validRecipe = JSON.parse(recipes).find(recipe => recipe.id === 'rcp-2628');
  const brokenRecipeId = 'rcp-99999';
  const mixedRecipes = JSON.stringify([null, {
    ...validRecipe, id: brokenRecipeId, name: '壊れたレシピ', cards: [...validRecipe.cards, null],
  }, validRecipe]);
  for (const scenario of ['delayed URL', 'failed URL and retry', 'meta URL', 'mixed valid and broken recipes']) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    let recipeRequests = 0;
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === '/js/analytics-config.js') return route.fulfill({ contentType: 'text/javascript', body: 'window.__GA_ID__="";' });
      if (url.pathname === '/data/recipes.json') {
        recipeRequests++;
        if (scenario === 'delayed URL') await new Promise(resolve => setTimeout(resolve, 5300));
        if (scenario === 'mixed valid and broken recipes') return route.fulfill({ contentType: 'application/json', body: mixedRecipes });
        if (scenario === 'failed URL and retry' && recipeRequests === 1) {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '{' });
        }
      }
      return route.continue();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      const id = scenario === 'meta URL' ? 'meta-1' : 'rcp-2628';
      if (scenario === 'mixed valid and broken recipes') {
        await page.goto(`${base}/?recipe=${brokenRecipeId}`);
        await page.getByText('レシピが不正です。カードと枚数を確認してください。').waitFor();
        assert.equal(await page.locator('#sharedRecipeRetry').isVisible(), false);
        assert.equal(await page.evaluate(() => localStorage.getItem('dm_deck')), null);
        await page.evaluate(cardId => selectCard(cardId), validRecipe.cards[0].id);
        await page.getByRole('button', { name: '関連デッキを見る', exact: true }).click();
        await page.getByRole('heading', { name: '📋 デッキレシピ' }).waitFor();
        assert.equal(await page.getByText(validRecipe.name, { exact: true }).count(), 1);
        assert.equal(await page.getByText('壊れたレシピ', { exact: true }).count(), 0);
        assert.equal(recipeRequests, 1);
      }
      await page.goto(`${base}/?recipe=${id}`);
      if (scenario === 'delayed URL') {
        await page.getByText('共有レシピを読み込み中…').waitFor();
        await page.locator('#cardList [onclick]').first().waitFor();
        assert.equal(await page.locator('#deckPanel').isVisible(), false);
      }
      if (scenario === 'failed URL and retry') {
        await page.getByText('共有レシピを取得できませんでした。').waitFor();
        assert.equal(await page.evaluate(() => localStorage.getItem('dm_deck')), null);
        await page.getByRole('button', { name: '再試行', exact: true }).click();
      }
      await page.locator('#deckPanel').waitFor({ state: 'visible' });
      assert.equal(await page.evaluate(() => restoredRecipeId), id);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'deckHeading');
      assert.equal(recipeRequests, scenario === 'meta URL' ? 0 : ['failed URL and retry', 'mixed valid and broken recipes'].includes(scenario) ? 2 : 1);
      assert.deepEqual(errors, []);
      results.push({ scenario, passed: true });
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  await fs.writeFile(path.join(artifacts, 'results.json'), JSON.stringify(results, null, 2));
}
console.log(JSON.stringify(results, null, 2));
