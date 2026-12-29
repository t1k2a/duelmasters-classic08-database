/**
 * スマホのカード詳細ボトムシート (#150) を WebKit で検証する。
 *
 * - 各ビューポート（縦・横・小型幅・縮小/拡大・visualViewport 縮小模擬）で、
 *   ×ボタンが可視領域内にあり 44×44 CSS px 以上で押せること
 * - 長いカード名・長い効果文・関連カード・関連デッキレシピ表示でも×が押せること
 * - 下スワイプ（閾値以上）で閉じ、閾値未満・逆方向・横方向・本文途中・複数指・キャンセル・
 *   ボタン/リンク起点・ピンチズーム中・関連デッキレシピ表示では閉じないこと
 * - 既存の戻る操作・デッキ追加・検索条件・保存データ・背景タップ・PC表示に退行がないこと
 *
 * 外部通信は遮断（カード画像のみローカルのダミーSVGで応答）し、個人のブラウザプロファイルは使わない。
 * 注: Playwright の WebKit は iOS Safari の動的なURLバーを再現しないため、実機確認は別途必要。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const artifacts = process.env.QA_ARTIFACT_DIR ? path.resolve(process.env.QA_ARTIFACT_DIR) : null;
if (artifacts) await fs.mkdir(artifacts, { recursive: true });

const PLACEHOLDER_CARD_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="280"><rect width="200" height="280" fill="#cbd5e1"/></svg>';
const MIME_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

const currentIndexHtml = await fs.readFile(path.join(root, 'index.html'), 'utf8');
const currentCatalogCss = await fs.readFile(path.join(root, 'css/catalog.css'), 'utf8');
const currentWorkerJs = await fs.readFile(path.join(root, 'sw.js'), 'utf8');
const oldCatalogCss = currentCatalogCss.replace(/\/\*\s*\n\s*\* カード詳細ボトムシート \(#150\)[\s\S]*?(?=\.catalog-page \[role="button"\]:focus-visible)/, '');
assert.ok(!oldCatalogCss.includes('.detail-sheet') && !oldCatalogCss.includes('.detail-close-btn'), '旧版 catalog.css フィクスチャから #150 ルールを除外できていない');
const oldIndexHtml = currentIndexHtml.replace('css/catalog.css?v=20', 'css/catalog.css');
const oldWorkerJs = currentWorkerJs
  .replace('v20-detail-height', 'v18-network-first-shell')
  .replace('./css/catalog.css?v=20', './css/catalog.css')
  .replace("  './js/detail-sheet-swipe.js?v=20',\n", '');

// 'current' | 'v18' | 'v20-first-load'
let serverMode = 'current';

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/js/analytics-config.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('window.__GA_ID__="";');
    if (url.pathname === '/sw.js') {
      const body = (serverMode === 'v18' || serverMode === 'v20-first-load') ? oldWorkerJs : currentWorkerJs;
      return res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(body);
    }
    if ((url.pathname === '/' || url.pathname === '/index.html') && serverMode === 'v18') {
      return res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(oldIndexHtml);
    }
    if (url.pathname === '/css/catalog.css' && serverMode === 'v18') {
      return res.writeHead(200, { 'Content-Type': 'text/css', 'Cache-Control': 'no-store' }).end(oldCatalogCss);
    }
    if (url.pathname === '/css/catalog.css' && serverMode === 'v20-first-load' && !url.searchParams.has('v')) {
      return res.writeHead(200, { 'Content-Type': 'text/css', 'Cache-Control': 'no-store' }).end(oldCatalogCss);
    }
    const filename = path.resolve(root, '.' + (url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname));
    if (!filename.startsWith(root + path.sep)) return res.writeHead(403).end();
    const content = await fs.readFile(filename);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(filename)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const REPORTED_CARD = 'dm06-016'; // ジャスティス・バインド（ユーザー報告のカード）
const THRESHOLD = 100;
const phone = devices['iPhone 13 Mini'];
const VIEWPORTS = [
  { name: 'iphone13mini', viewport: phone.viewport },
  { name: '375x480', viewport: { width: 375, height: 480 } },
  { name: '320x568', viewport: { width: 320, height: 568 } },
  { name: 'landscape', viewport: { width: 812, height: 340 } },
];

async function saveScreenshot(page, filename) {
  if (!artifacts) return;
  await page.screenshot({ path: path.join(artifacts, filename) });
}

async function openCard(page, id) {
  await page.evaluate(cardId => selectCard(cardId), id);
  await page.locator('#mobileDetail').waitFor({ state: 'visible' });
}

async function isOpen(page) {
  return page.evaluate(() => !document.getElementById('mobileDetail').classList.contains('hidden'));
}

async function assertCloseReachable(page, label) {
  const result = await page.evaluate(() => {
    const button = document.getElementById('detailCloseBtn');
    const name = document.getElementById('detailName');
    const rect = button.getBoundingClientRect();
    const nameRect = name.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const corners = [
      [rect.left + 1, rect.top + 1], [rect.right - 1, rect.top + 1],
      [rect.left + 1, rect.bottom - 1], [rect.right - 1, rect.bottom - 1], [cx, cy],
    ];
    return {
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
      nameTop: nameRect.top,
      vw: window.innerWidth,
      vh: window.innerHeight,
      hits: corners.map(([x, y]) => document.elementFromPoint(x, y) === button),
    };
  });
  const { rect, vw, vh } = result;
  assert.ok(rect.width >= 44 && rect.height >= 44, `${label}: ×のタップ領域が44×44未満 ${JSON.stringify(rect)}`);
  assert.ok(rect.left >= 0 && rect.top >= 0 && rect.right <= vw && rect.bottom <= vh, `${label}: ×が可視領域外 ${JSON.stringify(result)}`);
  assert.ok(result.nameTop >= 0, `${label}: カード名が上にはみ出している ${JSON.stringify(result)}`);
  assert.deepEqual(result.hits, [true, true, true, true, true], `${label}: ×の一部が他要素に覆われている`);
  return result;
}

function touchAt(x, y, identifier = 1) {
  return { identifier, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y };
}

/** 指定要素を起点にタッチ操作を合成する。WebKit では Touch コンストラクタが無いため Playwright の dispatchEvent を使う。 */
async function swipe(page, selector, { dx = 0, dy = 0, steps = 6, finish = 'end', during } = {}) {
  const target = page.locator(selector).first();
  const box = await target.boundingBox();
  assert.ok(box, `${selector} が表示されていない`);
  const x0 = box.x + box.width / 2;
  const y0 = box.y + Math.min(box.height / 2, 20);
  const start = touchAt(x0, y0);
  await target.dispatchEvent('touchstart', { touches: [start], targetTouches: [start], changedTouches: [start], bubbles: true, cancelable: true });
  let last = start;
  for (let i = 1; i <= steps; i++) {
    last = touchAt(x0 + (dx * i) / steps, y0 + (dy * i) / steps);
    await target.dispatchEvent('touchmove', { touches: [last], targetTouches: [last], changedTouches: [last], bubbles: true, cancelable: true });
    if (during && i === Math.floor(steps / 2)) await during();
  }
  const type = finish === 'cancel' ? 'touchcancel' : 'touchend';
  await target.dispatchEvent(type, { touches: [], targetTouches: [], changedTouches: [last], bubbles: true, cancelable: true });
}

async function waitSettled(page) {
  await page.waitForFunction(() => {
    const sheet = document.getElementById('detailSheet');
    return !sheet.style.transform && !sheet.classList.contains('is-settling') && !sheet.classList.contains('is-dragging');
  });
}

async function setupRoutes(context) {
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    if (url.hostname === 'dm.takaratomy.co.jp' && url.pathname.endsWith('.jpg')) {
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PLACEHOLDER_CARD_SVG });
    }
    return route.abort();
  });
}

async function newPage(browser, viewport, extra = {}) {
  const context = await browser.newContext({ ...phone, viewport, serviceWorkers: 'block', ...extra });
  context.setDefaultTimeout(10000);
  await setupRoutes(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/');
  await page.waitForFunction(() => typeof CARDS !== 'undefined' && CARDS.length && typeof REG !== 'undefined' && REG);
  return { context, page, errors };
}

const browser = await webkit.launch({ headless: true });
const results = [];
try {
  // 実際のスクロールとブラウザが生成するクリックを含むタッチ操作。
  const chrome = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });
  try {
    const pixel = devices['Pixel 7'];
    const { page, context, errors } = await newPage(chrome, pixel.viewport, pixel);
    const cdp = await context.newCDPSession(page);
    async function drag(selector, dy) {
      const box = await page.locator(selector).boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + Math.min(box.height / 2, 150);
      const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await send('touchStart', [{ x, y }]);
      for (let i = 1; i <= 8; i++) await send('touchMove', [{ x, y: y + dy * i / 8 }]);
      await send('touchEnd', []);
      await waitSettled(page);
    }
    await openCard(page, REPORTED_CARD);
    const sheet = page.locator('#detailSheet');
    const normal = await sheet.boundingBox();
    await saveScreenshot(page, 'pixel-normal.png');
    await drag('#detailHeightToggle', -90);
    const full = await sheet.boundingBox();
    assert.ok(Math.abs(full.y) <= 1 && Math.abs(full.height - pixel.viewport.height) <= 1, JSON.stringify(full));
    await saveScreenshot(page, 'pixel-full.png');
    // タッチで展開した直後でも、マウスで縮小して再展開できる。
    const heightToggle = page.locator('#detailHeightToggle');
    await heightToggle.click();
    await waitSettled(page);
    assert.equal(await sheet.getAttribute('data-height'), 'normal');
    await heightToggle.click();
    await waitSettled(page);
    assert.equal(await sheet.getAttribute('data-height'), 'full');
    await drag('#detailScroll', -110);
    const scroll = await page.locator('#detailScroll').evaluate(el => el.scrollTop);
    assert.ok(scroll > 0);
    await drag('#detailHeightToggle', 130);
    assert.equal(await sheet.getAttribute('data-height'), 'normal');
    assert.deepEqual(await sheet.boundingBox(), normal);
    await page.locator('#detailHeightToggle').tap();
    await waitSettled(page);
    assert.equal(await sheet.getAttribute('data-height'), 'full');
    assert.deepEqual(errors, []);
    results.push({ pixel: { normal, full, scroll } });
    await context.close();
  } finally {
    await chrome.close();
  }

  // 1. 各ビューポートで ×ボタンが常に押せる
  for (const { name, viewport } of VIEWPORTS) {
    for (const theme of ['light', 'dark']) {
      const { context, page, errors } = await newPage(browser, viewport, { colorScheme: theme });
      if (theme === 'dark') await page.evaluate(() => document.documentElement.classList.add('dark'));
      const checks = [];
      await openCard(page, REPORTED_CARD);
      checks.push(await assertCloseReachable(page, `${name}/${theme}: 表示直後`));
      await saveScreenshot(page, `${name}-${theme}-open.png`);

      await page.evaluate(() => { const s = document.getElementById('detailScroll'); s.scrollTop = s.scrollHeight; });
      checks.push(await assertCloseReachable(page, `${name}/${theme}: 本文スクロール後`));

      await page.setViewportSize({ width: viewport.width, height: Math.max(280, viewport.height - 160) });
      checks.push(await assertCloseReachable(page, `${name}/${theme}: 縮小後`));
      await page.setViewportSize(viewport);
      checks.push(await assertCloseReachable(page, `${name}/${theme}: 拡大後`));

      // 長いカード名
      const longestName = await page.evaluate(() => CARDS.reduce((a, b) => (b.name.length > a.name.length ? b : a)).id);
      await openCard(page, longestName);
      checks.push(await assertCloseReachable(page, `${name}/${theme}: 長いカード名 ${longestName}`));

      // 長い効果文
      const longestText = await page.evaluate(() => CARDS.reduce((a, b) => ((b.text || '').length > (a.text || '').length ? b : a)).id);
      await openCard(page, longestText);
      checks.push(await assertCloseReachable(page, `${name}/${theme}: 長い効果文 ${longestText}`));
      await page.evaluate(() => { const s = document.getElementById('detailScroll'); s.scrollTop = s.scrollHeight; });
      checks.push(await assertCloseReachable(page, `${name}/${theme}: 長い効果文スクロール後`));

      // 関連カード → 戻るボタン表示中も × が押せる
      const related = await page.evaluate(() => document.querySelector('#detailBody [data-card-id]')?.dataset.cardId);
      if (related) {
        await page.evaluate(id => openRelatedCard(id), related);
        assert.equal(await page.locator('#detailBackBtn').isVisible(), true);
        checks.push(await assertCloseReachable(page, `${name}/${theme}: 関連カード表示中`));
      }

      // 関連デッキレシピ表示
      await openCard(page, REPORTED_CARD);
      await page.locator('#detailRecipeButton button').click();
      await page.waitForFunction(() => document.getElementById('mobileDetail').dataset.analyticsPanel === 'recipe');
      checks.push(await assertCloseReachable(page, `${name}/${theme}: 関連デッキレシピ`));
      await saveScreenshot(page, `${name}-${theme}-recipes.png`);

      await page.locator('#detailCloseBtn').click();
      assert.equal(await isOpen(page), false, `${name}/${theme}: ×で閉じられない`);
      assert.deepEqual(errors, []);
      results.push({ viewport: name, theme, checks: checks.length });
      await context.close();
    }
  }

  // 1b. 実機の「vh / fixed が実際の可視領域より大きい」状態の模擬（CSS 制約 + visualViewport 補正）
  {
    const { context, page, errors } = await newPage(browser, phone.viewport);
    await page.addStyleTag({ content: '#mobileDetail { top: 140px !important; }' });
    await openCard(page, REPORTED_CARD);
    const layout = await page.evaluate(() => ({
      overlayTop: document.getElementById('mobileDetail').getBoundingClientRect().top,
      sheetTop: document.getElementById('detailSheet').getBoundingClientRect().top,
      closeTop: document.getElementById('detailCloseBtn').getBoundingClientRect().top,
      vh85: window.innerHeight * 0.85,
      sheetHeight: document.getElementById('detailSheet').getBoundingClientRect().height,
    }));
    assert.ok(layout.sheetTop >= layout.overlayTop, `シートが可視領域の上端を超えた ${JSON.stringify(layout)}`);
    assert.ok(layout.closeTop >= layout.overlayTop, `×が可視領域の上端を超えた ${JSON.stringify(layout)}`);
    assert.ok(layout.sheetHeight < layout.vh85, `高さ上限が可視領域に追従していない ${JSON.stringify(layout)}`);
    await saveScreenshot(page, 'simulated-browser-ui.png');
    assert.deepEqual(errors, []);
    results.push({ simulatedBrowserUi: layout });
    await context.close();
  }

  // 1c. visualViewport の高さ縮小・上端オフセット変化に対する補正（iOS Safari / WKWebView 想定）
  {
    const { context, page, errors } = await newPage(browser, phone.viewport);
    await openCard(page, REPORTED_CARD);
    const vvCheck = await page.evaluate(() => {
      const mockVv = { offsetTop: 52, height: 420, scale: 1 };
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: mockVv });
      window.detailSheetSwipe.syncViewport();
      const sheet = document.getElementById('detailSheet').getBoundingClientRect();
      const close = document.getElementById('detailCloseBtn').getBoundingClientRect();
      const frame = document.getElementById('detailSheetFrame').getBoundingClientRect();

      // 関連デッキレシピ表示でも visualViewport 補正が効くこと
      document.getElementById('mobileDetail').dataset.analyticsPanel = 'recipe';
      mockVv.offsetTop = 64;
      mockVv.height = 380;
      window.detailSheetSwipe.syncViewport();
      const recipeClose = document.getElementById('detailCloseBtn').getBoundingClientRect();

      // 閉じると inline style がクリアされること
      closeDetail();
      const cleared = {
        top: document.getElementById('detailSheetFrame').style.top,
        height: document.getElementById('detailSheetFrame').style.height,
      };
      return {
        sheetTop: sheet.top, sheetBottom: sheet.bottom,
        closeTop: close.top, closeBottom: close.bottom,
        frameTop: frame.top, frameBottom: frame.bottom,
        recipeCloseTop: recipeClose.top, recipeCloseBottom: recipeClose.bottom,
        cleared,
      };
    });
    assert.ok(vvCheck.closeTop >= 52 && vvCheck.closeBottom <= 52 + 420, `visualViewport 内に×が収まっていない ${JSON.stringify(vvCheck)}`);
    assert.ok(vvCheck.sheetTop >= 52 && vvCheck.sheetBottom <= 52 + 420 + 1, `シートが visualViewport 外 ${JSON.stringify(vvCheck)}`);
    assert.ok(vvCheck.recipeCloseTop >= 64 && vvCheck.recipeCloseBottom <= 64 + 380, `レシピ表示で×が visualViewport 外 ${JSON.stringify(vvCheck)}`);
    assert.deepEqual(vvCheck.cleared, { top: '', height: '' });
    assert.deepEqual(errors, []);
    results.push({ visualViewportClamp: vvCheck });
    await context.close();
  }

  // 1d. 同じ「開いている」状態でも、枠との位置関係から通常・全画面を区別する。
  {
    const { context, page, errors } = await newPage(browser, { width: 375, height: 480 });
    const toggle = page.locator('#detailHeightToggle');
    const body = page.locator('#detailScroll');
    const geometry = () => page.evaluate(() => {
      const sheet = document.getElementById('detailSheet');
      const rect = sheet.getBoundingClientRect();
      const frame = document.getElementById('detailSheetFrame').getBoundingClientRect();
      return {
        state: sheet.dataset.height, topGap: rect.top - frame.top, bottomGap: frame.bottom - rect.bottom,
        radius: getComputedStyle(sheet).borderTopLeftRadius,
        scroll: document.getElementById('detailScroll').scrollTop,
      };
    });
    const check = async state => {
      await waitSettled(page);
      const rect = await geometry();
      assert.equal(rect.state, state, JSON.stringify(rect));
      assert.ok(Math.abs(rect.bottomGap) <= 1, JSON.stringify(rect));
      if (state === 'full') {
        assert.ok(Math.abs(rect.topGap) <= 1, JSON.stringify(rect));
        assert.equal(rect.radius, '0px');
      } else {
        assert.ok(Math.abs(rect.topGap - 72) <= 1, JSON.stringify(rect));
      }
      return rect;
    };
    await openCard(page, REPORTED_CARD);
    const normal = await check('normal');
    const hit = await toggle.boundingBox();
    assert.ok(hit && hit.width >= 44 && hit.height >= 44, JSON.stringify(hit));
    await swipe(page, '#detailBody img', { dy: -60 });
    await check('normal');
    await swipe(page, '#detailName', { dy: -60, finish: 'cancel' });
    await check('normal');
    await swipe(page, '#detailName', { dy: -35 });
    await check('normal');
    let midway;
    await swipe(page, '.detail-sheet-handle', {
      dy: -36,
      during: async () => {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
        midway = await geometry();
        assert.ok(Math.abs(midway.topGap - 54) <= 1 && Math.abs(midway.bottomGap) <= 1, JSON.stringify(midway));
        await saveScreenshot(page, 'height-drag.png');
      },
    });
    const full = await check('full');
    await assertCloseReachable(page, '全画面');
    await saveScreenshot(page, 'height-full.png');
    await swipe(page, '#detailName', { dy: 35 });
    await check('full');
    await swipe(page, '#detailBody img', { dy: 36 });
    await check('normal');
    await saveScreenshot(page, 'height-restored.png');
    await swipe(page, '#detailName', { dy: -37 });
    await check('full');
    await swipe(page, '#detailName', { dy: 101 });
    await check('normal');
    await swipe(page, '#detailName', { dy: 99 });
    await check('normal');
    await swipe(page, '#detailName', { dy: 100 });
    assert.equal(await isOpen(page), false);

    await openCard(page, REPORTED_CARD);
    await body.evaluate(el => { el.scrollTop = 100; });
    await toggle.tap();
    assert.equal((await check('full')).scroll, 100);
    await toggle.focus();
    await page.keyboard.press('Enter');
    assert.equal((await check('normal')).scroll, 100);
    await page.keyboard.press('Space');
    await page.evaluate(() => {
      const sheet = document.getElementById('detailSheet');
      const scroller = document.getElementById('detailScroll');
      if (!sheet.classList.contains('is-settling')) throw new Error('高さ遷移中に is-settling が付与されていない');
      scroller.scrollTop = 180;
    });
    assert.equal((await check('full')).scroll, 180);
    assert.ok(await toggle.evaluate(el => document.activeElement === el));
    await page.locator('#detailRecipeButton button').click();
    await page.locator('#mobileDetail[data-analytics-panel=recipe]').waitFor();
    assert.equal(await toggle.isVisible(), false);
    await page.locator('#detailBackBtn').click();
    await check('full');
    await page.locator('#detailCloseBtn').click();
    await openCard(page, 'dm01-s03');
    await check('full');
    await page.reload();
    await page.waitForFunction(() => typeof CARDS !== 'undefined' && CARDS.length && typeof REG !== 'undefined' && REG);
    await openCard(page, REPORTED_CARD);
    await check('full');
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await saveScreenshot(page, 'height-full-dark.png');
    await page.setViewportSize({ width: 812, height: 340 });
    await check('full');
    await assertCloseReachable(page, '全画面・横向き');
    await saveScreenshot(page, 'height-landscape.png');
    await page.setViewportSize({ width: 768, height: 1024 });
    await check('full');
    await assertCloseReachable(page, '全画面・タブレット');
    await saveScreenshot(page, 'height-tablet.png');
    assert.deepEqual(errors, []);
    results.push({ heightTransition: { normal, midway, full, hit } });
    await context.close();
  }

  // 2. 下スワイプの判定（iPhone 13 Mini）
  {
    const { context, page, errors } = await newPage(browser, phone.viewport);
    const swipeResults = {};
    const expectState = async (label, open) => {
      if (!open) {
        assert.equal(await isOpen(page), false, `${label}: 閉じるべきが開いたまま`);
      } else {
        assert.equal(await isOpen(page), true, `${label}: 閉じてはいけないのに閉じた`);
        await waitSettled(page);
      }
      swipeResults[label] = open ? 'open' : 'closed';
    };

    // ハンドルの表示
    await openCard(page, REPORTED_CARD);
    const handle = await page.locator('.detail-sheet-handle').boundingBox();
    assert.ok(handle && handle.width >= 24 && handle.height >= 3 && handle.y >= 0, 'ドラッグハンドルが表示されていない');

    // ヘッダー起点・閾値以上 → 閉じる
    await swipe(page, '#detailName', { dy: THRESHOLD + 30 });
    await expectState('header-over-threshold', false);

    // ハンドル起点
    await openCard(page, REPORTED_CARD);
    await swipe(page, '.detail-sheet-handle', { dy: THRESHOLD + 10 });
    await expectState('handle-over-threshold', false);

    // 本文最上部（カード画像）起点 → 閉じる
    await openCard(page, REPORTED_CARD);
    await swipe(page, '#detailBody img', { dy: THRESHOLD + 30 });
    await expectState('body-top-over-threshold', false);

    // ドラッグ中はシートが指に追従する
    await openCard(page, REPORTED_CARD);
    let followOffset = null;
    await swipe(page, '#detailName', {
      dy: 60,
      finish: 'cancel',
      during: async () => { followOffset = await page.evaluate(() => document.getElementById('detailSheet').style.transform); },
    });
    assert.match(followOffset ?? '', /translate3d\(0(px)?, \d+(\.\d+)?px, 0(px)?\)/, `追従していない: ${followOffset}`);
    await expectState('cancel', true);

    // 閾値未満 → 戻る
    await swipe(page, '#detailName', { dy: THRESHOLD - 30 });
    await expectState('below-threshold', true);

    // 上方向・横方向
    await swipe(page, '#detailName', { dy: -(THRESHOLD + 30) });
    await expectState('upward', true);
    assert.equal(await page.locator('#detailSheet').getAttribute('data-height'), 'full');
    await swipe(page, '#detailName', { dy: THRESHOLD + 30 });
    await expectState('down-from-full', true);
    assert.equal(await page.locator('#detailSheet').getAttribute('data-height'), 'normal');
    await swipe(page, '#detailName', { dx: THRESHOLD + 40, dy: 20 });
    await expectState('horizontal', true);

    // 下へ引いた後に戻した（逆方向で離した）
    await page.locator('#detailName').dispatchEvent('touchstart', { touches: [touchAt(100, 40)], changedTouches: [touchAt(100, 40)], bubbles: true, cancelable: true });
    await page.locator('#detailName').dispatchEvent('touchmove', { touches: [touchAt(100, 200)], changedTouches: [touchAt(100, 200)], bubbles: true, cancelable: true });
    await page.locator('#detailName').dispatchEvent('touchmove', { touches: [touchAt(100, 60)], changedTouches: [touchAt(100, 60)], bubbles: true, cancelable: true });
    await page.locator('#detailName').dispatchEvent('touchend', { touches: [], changedTouches: [touchAt(100, 60)], bubbles: true, cancelable: true });
    await expectState('pulled-back', true);

    // ボタン・リンク起点（×・デッキに追加・外部リンク）
    await swipe(page, '#detailCloseBtn', { dy: THRESHOLD + 50 });
    await expectState('start-on-close-button', true);
    await swipe(page, '#detailBody button', { dy: THRESHOLD + 50 });
    await expectState('start-on-body-button', true);
    await swipe(page, '#detailBody a[href]', { dy: THRESHOLD + 50 });
    await expectState('start-on-body-link', true);

    // 複数指（2本目が加わったら中止）
    {
      const a = touchAt(100, 40, 1);
      const b = touchAt(200, 40, 2);
      const el = page.locator('#detailName');
      await el.dispatchEvent('touchstart', { touches: [a], changedTouches: [a], bubbles: true, cancelable: true });
      await el.dispatchEvent('touchmove', { touches: [touchAt(100, 80, 1)], changedTouches: [touchAt(100, 80, 1)], bubbles: true, cancelable: true });
      await el.dispatchEvent('touchstart', { touches: [touchAt(100, 80, 1), b], changedTouches: [b], bubbles: true, cancelable: true });
      await el.dispatchEvent('touchmove', { touches: [touchAt(100, 260, 1), touchAt(200, 260, 2)], changedTouches: [touchAt(100, 260, 1), touchAt(200, 260, 2)], bubbles: true, cancelable: true });
      await el.dispatchEvent('touchend', { touches: [touchAt(200, 260, 2)], changedTouches: [touchAt(100, 260, 1)], bubbles: true, cancelable: true });
      await el.dispatchEvent('touchend', { touches: [], changedTouches: [touchAt(200, 260, 2)], bubbles: true, cancelable: true });
      await expectState('multi-touch', true);
    }

    // 複数指（2本目がシート外の背景に加わって先に離れた場合も中止し、最初の指で引き続けても閉じない）
    {
      const el = page.locator('#detailName');
      const backdrop = page.locator('#mobileDetail');
      await el.dispatchEvent('touchstart', { touches: [touchAt(100, 40, 1)], changedTouches: [touchAt(100, 40, 1)], bubbles: true, cancelable: true });
      await el.dispatchEvent('touchmove', { touches: [touchAt(100, 60, 1)], changedTouches: [touchAt(100, 60, 1)], bubbles: true, cancelable: true });
      await backdrop.dispatchEvent('touchstart', { touches: [touchAt(100, 60, 1), touchAt(10, 10, 2)], changedTouches: [touchAt(10, 10, 2)], bubbles: true, cancelable: true });
      await backdrop.dispatchEvent('touchend', { touches: [touchAt(100, 60, 1)], changedTouches: [touchAt(10, 10, 2)], bubbles: true, cancelable: true });
      await el.dispatchEvent('touchmove', { touches: [touchAt(100, 220, 1)], changedTouches: [touchAt(100, 220, 1)], bubbles: true, cancelable: true });
      await el.dispatchEvent('touchend', { touches: [], changedTouches: [touchAt(100, 220, 1)], bubbles: true, cancelable: true });
      await expectState('multi-touch-outside-sheet', true);
    }

    // 本文の途中から → 閉じない。途中で最上部に到達しても閉じない。次のスワイプで閉じる。
    await page.evaluate(() => {
      const cell = document.querySelector('#detailBody table td');
      cell.setAttribute('data-qa-mid', '');
      cell.scrollIntoView({ block: 'center' });
    });
    assert.ok(await page.evaluate(() => document.getElementById('detailScroll').scrollTop) > 0, '本文がスクロールできない');
    await swipe(page, '[data-qa-mid]', {
      dy: THRESHOLD + 60,
      during: () => page.evaluate(() => { document.getElementById('detailScroll').scrollTop = 0; }),
    });
    await expectState('mid-body-reaches-top', true);
    await swipe(page, '#detailBody img', { dy: THRESHOLD + 30 });
    await expectState('next-swipe-after-top', false);

    // 関連デッキレシピ表示では下スワイプ無効、ハンドル非表示
    await openCard(page, REPORTED_CARD);
    await page.locator('#detailRecipeButton button').click();
    await page.waitForFunction(() => document.getElementById('mobileDetail').dataset.analyticsPanel === 'recipe');
    assert.equal(await page.locator('.detail-sheet-handle').evaluate(el => getComputedStyle(el).visibility), 'hidden');
    await swipe(page, '#detailName', { dy: THRESHOLD + 50 });
    await expectState('recipe-panel-disabled', true);

    // 閉じた後の再表示で状態がリセットされている
    await page.locator('#detailCloseBtn').click();
    await openCard(page, REPORTED_CARD);
    const reopened = await page.evaluate(() => {
      const sheet = document.getElementById('detailSheet');
      return { transform: sheet.style.transform, classes: sheet.className, scrollTop: document.getElementById('detailScroll').scrollTop };
    });
    assert.equal(reopened.transform, '');
    assert.doesNotMatch(reopened.classes, /is-dragging|is-settling/);
    assert.equal(reopened.scrollTop, 0);
    await assertCloseReachable(page, '再表示');

    // 既存操作の退行確認: デッキ追加・関連カードの戻る・検索条件・保存データ・背景タップ
    await page.locator(`#detailBody button[onclick="addToDeck('${REPORTED_CARD}')"]`).click();
    assert.equal(await page.evaluate(() => deckTotalCount()), 1);
    const related = await page.evaluate(() => document.querySelector('#detailBody [data-card-id]')?.dataset.cardId);
    if (related) {
      await page.evaluate(id => openRelatedCard(id), related);
      await page.locator('#detailBackBtn').click();
      assert.equal(await page.evaluate(() => selectedCard), REPORTED_CARD);
    }
    await swipe(page, '#detailName', { dy: THRESHOLD + 30 });
    await expectState('close-after-related-back', false);
    assert.equal(await page.evaluate(() => detailHistory.length), 0);
    await page.locator('#textSearch').fill('ボルバル');
    await openCard(page, REPORTED_CARD);
    await swipe(page, '#detailName', { dy: THRESHOLD + 30 });
    await expectState('close-keeps-search', false);
    assert.equal(await page.locator('#textSearch').inputValue(), 'ボルバル');
    assert.match(await page.evaluate(() => localStorage.getItem('dm_deck') || ''), new RegExp(REPORTED_CARD));
    await openCard(page, REPORTED_CARD);
    await page.mouse.click(5, 5);
    await expectState('backdrop-tap', false);

    assert.deepEqual(errors, []);
    results.push({ swipe: swipeResults });
    await context.close();
  }

  // 3. 動きの軽減設定でも戻り処理が即座に完了する
  {
    const { context, page, errors } = await newPage(browser, phone.viewport, { reducedMotion: 'reduce' });
    await openCard(page, REPORTED_CARD);
    await swipe(page, '#detailName', { dy: 50 });
    assert.equal(await isOpen(page), true);
    await waitSettled(page);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('detailSheet')).transitionDuration), '0s');
    assert.deepEqual(errors, []);
    results.push({ reducedMotion: 'settled' });
    await context.close();
  }

  // 4. PC 表示（タッチなし）でも × と背景タップが従来どおり動く
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await setupRoutes(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base + '/');
    await page.waitForFunction(() => typeof CARDS !== 'undefined' && CARDS.length);
    await openCard(page, REPORTED_CARD);
    await assertCloseReachable(page, 'PC');
    await saveScreenshot(page, 'pc-open.png');
    await page.locator('#detailCloseBtn').click();
    assert.equal(await isOpen(page), false);
    await openCard(page, REPORTED_CARD);
    await page.mouse.click(20, 20);
    assert.equal(await isOpen(page), false);
    assert.deepEqual(errors, []);
    results.push({ pc: 'ok' });
    await context.close();
  }

  // 5. v18 Service Worker キャッシュが残った状態での初回更新表示（Chromium）
  // v18 は HTML がネットワーク優先・旧 catalog.css がキャッシュ優先のため、
  // v20 有効化前の初回表示でも新 catalog.css?v=20 が取得され、×(44×44)・本文スクロール・背景タップが正常動作することを検証する。
  {
    const chromiumBrowser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
    });
    try {
      serverMode = 'v18';
      const context = await chromiumBrowser.newContext({ viewport: { width: 375, height: 480 }, serviceWorkers: 'allow' });
      context.setDefaultTimeout(15000);
      await setupRoutes(context);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));

      // v18 を登録し、旧 catalog.css がキャッシュされている状態を作る
      await page.goto(base + '/');
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      const v18State = await page.evaluate(async url => {
        const names = await caches.keys();
        const cache = await caches.open('dmc08-v18-network-first-shell');
        const cachedCss = await (await cache.match(url))?.text();
        return { names, hasOldCss: Boolean(cachedCss) && !cachedCss.includes('.detail-sheet') };
      }, base + '/css/catalog.css');
      assert.equal(v18State.names.includes('dmc08-v18-network-first-shell'), true);
      assert.equal(v18State.hasOldCss, true, 'v18 キャッシュに旧版 catalog.css が入っていない');

      // 新版 HTML/CSS を配信しつつ v18 SW がまだ制御している初回読み込みを再現
      serverMode = 'v20-first-load';
      await page.reload();
      await page.waitForFunction(() => typeof CARDS !== 'undefined' && CARDS.length && typeof REG !== 'undefined' && REG);
      const cachesOnFirstLoad = await page.evaluate(() => caches.keys());
      assert.deepEqual(cachesOnFirstLoad, ['dmc08-v18-network-first-shell'], '初回更新表示は v18 SW 制御下であるべき');

      await openCard(page, REPORTED_CARD);
      const closeCheck = await assertCloseReachable(page, 'SW v18→v20 初回更新表示');
      const scrollCheck = await page.evaluate(() => {
        const s = document.getElementById('detailScroll');
        const before = { scrollHeight: s.scrollHeight, clientHeight: s.clientHeight, scrollTop: s.scrollTop };
        s.scrollTop = 200;
        return { ...before, scrolledTop: s.scrollTop };
      });
      assert.ok(scrollCheck.scrollHeight > scrollCheck.clientHeight && scrollCheck.scrolledTop > 0, `初回更新表示で本文がスクロールできない ${JSON.stringify(scrollCheck)}`);
      await assertCloseReachable(page, 'SW v18→v20 初回更新表示・スクロール後');
      await saveScreenshot(page, 'sw-v18-first-load.png');

      // 背景タップで閉じられること（.detail-sheet-frame の pointer-events: none が効いている）
      await page.mouse.click(5, 5);
      assert.equal(await isOpen(page), false, '初回更新表示で背景タップで閉じられない');

      // v20 SW へ更新後、catalog.css?v=20 がプリキャッシュされること
      serverMode = 'current';
      await page.evaluate(() => {
        window.__swUpdated = false;
        const timer = setInterval(async () => {
          const names = await caches.keys();
          if (names.includes('dmc08-v20-detail-height') && !names.includes('dmc08-v18-network-first-shell') &&
              navigator.serviceWorker.controller?.state === 'activated') {
            window.__swUpdated = true;
            clearInterval(timer);
          }
        }, 100);
        navigator.serviceWorker.getRegistration().then(reg => reg?.update()).catch(console.error);
      });
      await page.waitForFunction(() => window.__swUpdated === true);
      const precached = await page.evaluate(async ({ cssUrl, jsUrl }) => {
        const cache = await caches.open('dmc08-v20-detail-height');
        return {
          hasVersionedCssCached: Boolean(await cache.match(cssUrl)),
          hasSwipeScriptCached: Boolean(await cache.match(jsUrl)),
        };
      }, { cssUrl: base + '/css/catalog.css?v=20', jsUrl: base + '/js/detail-sheet-swipe.js?v=20' });
      assert.equal(precached.hasVersionedCssCached, true, 'v20 SW に catalog.css?v=20 がプリキャッシュされていない');
      assert.equal(precached.hasSwipeScriptCached, true, 'v20 SW に detail-sheet-swipe.js?v=20 がプリキャッシュされていない');

      assert.deepEqual(errors, []);
      results.push({ swFirstLoad: { closeRect: closeCheck.rect, scrollCheck, ...precached } });
      await context.close();
    } finally {
      serverMode = 'current';
      await chromiumBrowser.close();
    }
  }

  // 6. 防御的フォールバック: 旧版 catalog.css が混在しても max-h-[85vh] により × が画面外に出ずスクロール可能（WebKit）
  {
    const context = await browser.newContext({ ...phone, viewport: { width: 375, height: 480 }, serviceWorkers: 'block' });
    context.setDefaultTimeout(10000);
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === base && url.pathname === '/css/catalog.css') {
        return route.fulfill({ status: 200, contentType: 'text/css', body: oldCatalogCss });
      }
      if (url.origin === base) return route.continue();
      if (url.hostname === 'dm.takaratomy.co.jp' && url.pathname.endsWith('.jpg')) {
        return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PLACEHOLDER_CARD_SVG });
      }
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base + '/');
    await page.waitForFunction(() => typeof CARDS !== 'undefined' && CARDS.length && typeof REG !== 'undefined' && REG);
    await openCard(page, REPORTED_CARD);
    const fallback = await page.evaluate(() => {
      const sheet = document.getElementById('detailSheet').getBoundingClientRect();
      const close = document.getElementById('detailCloseBtn').getBoundingClientRect();
      const s = document.getElementById('detailScroll');
      const scrollHeight = s.scrollHeight;
      const clientHeight = s.clientHeight;
      s.scrollTop = 200;
      return {
        sheetHeight: sheet.height,
        closeTop: close.top,
        closeBottom: close.bottom,
        scrollHeight,
        clientHeight,
        scrolledTop: s.scrollTop,
      };
    });
    assert.ok(fallback.closeTop >= 0 && fallback.closeBottom <= 480, `旧版CSS混在時に×が画面外に出た ${JSON.stringify(fallback)}`);
    assert.ok(fallback.sheetHeight <= 480 * 0.85 + 1, `max-h-[85vh] フォールバックが効いていない ${JSON.stringify(fallback)}`);
    assert.ok(fallback.scrollHeight > fallback.clientHeight && fallback.scrolledTop > 0, `旧版CSS混在時に本文がスクロールできない ${JSON.stringify(fallback)}`);
    // 旧版 CSS でも HTML 側の pointer-events-none / pointer-events:auto により背景タップで閉じられること
    await page.mouse.click(5, 5);
    assert.equal(await isOpen(page), false, '旧版CSS混在時に背景タップで閉じられない');
    assert.deepEqual(errors, []);
    results.push({ staleCssFallback: { ...fallback, backdropTapClosed: true } });
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  if (artifacts) await fs.writeFile(path.join(artifacts, 'results.json'), JSON.stringify(results, null, 2));
}
console.log(JSON.stringify(results, null, 2));
