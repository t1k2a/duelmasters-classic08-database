// Run after npm run build: node scripts/e2e-catalog-2009.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = resolve(fileURLToPath(new URL('../public', import.meta.url)))
const mime = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.css': 'text/css' }
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    const file = resolve(root, '.' + path + (path.endsWith('/') ? 'index.html' : ''))
    if (!file.startsWith(root + sep)) return res.writeHead(403).end()
    const body = await readFile(file)
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' }).end(body)
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
const base = `http://127.0.0.1:${server.address().port}`
const label = '2009年追加・クラシック08対象外'
const id = 'dm32-001'
const name = '聖霊王イカズチ'
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', ignoreHTTPSErrors: true })
  page.setDefaultTimeout(8000)
  await page.route('**/*', route => route.request().url().startsWith(base) || new URL(route.request().url()).hostname === 'cdn.tailwindcss.com' ? route.continue() : route.abort())
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error))
  await page.goto(base + '/')
  const reject = page.locator('#ga-consent-reject')
  if (await reject.count()) await reject.click()
  await page.waitForFunction(() => !document.getElementById('include2009').disabled)
  assert.match(await page.locator('#resultCount').textContent(), /2,251件中 2,251件/)
  assert.equal(await page.locator('#cardList').getByText(label).count(), 0)
  await page.locator('#filterPanelToggle').click()
  await page.locator('#textSearch').fill(name)
  await page.waitForFunction(() => document.getElementById('resultCount').textContent.endsWith(' 0件'))
  await page.locator('#include2009').check()
  await page.locator('#cardList').getByText(label).waitFor()
  const light = page.locator('#mobileCivTags button[data-civ="光"]')
  await light.click()
  await page.waitForFunction(() => document.getElementById('resultCount').textContent.endsWith(' 0件'))
  await light.click()
  await page.locator('#cardList').getByText(label).waitFor()
  await page.locator('#viewGridBtn').click()
  await page.locator('#cardList .card-cell').getByText(label).waitFor()
  await page.locator('#viewListBtn').click()
  await page.locator('#include2009').uncheck()
  await page.waitForFunction(() => document.getElementById('resultCount').textContent.endsWith(' 0件'))
  await page.locator('#include2009').check()
  await page.locator('#cardList').getByText(label).click()
  await page.locator('#detailBody').getByText(/対戦相手やイベント主催者/).waitFor()
  await page.locator('#detailBody').getByRole('button', { name: /デッキに追加/ }).click()
  await page.locator('#toast').getByText(/対象外カード/).waitFor()
  assert.equal(await page.locator('#deckCountBadge').textContent(), '0')
  await page.locator('#mobileDetail button[onclick="closeDetail()"]').click()
  await page.locator('#deckFab').click()
  await page.locator('#allow2009').check()
  await page.locator('#deckPanel button[onclick="closeDeckPanel()"]').click()
  await page.locator('#cardList').getByText(label).click()
  await page.locator('#detailBody').getByRole('button', { name: /デッキに追加/ }).click()
  await page.locator('#mobileDetail button[onclick="closeDetail()"]').click()
  await page.locator('#deckFab').click()
  await page.locator('#deckLegality').getByText(/カードが含まれています/).waitFor()
  assert.equal(await page.locator('#deckCountBadge').textContent(), '1')
  await page.locator('#allow2009').uncheck()
  assert.equal(await page.locator('#deckCountBadge').textContent(), '1')
  await page.evaluate(() => {
    addToDeck('dm10-036') // 母なる大地
    addToDeck('dm25-s04') // 龍仙ロマネスク
  })
  await page.locator('#deckLegality').getByText(/同時投入が禁止/).waitFor()

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport)
    await page.goto(base + `/?id=${id}`)
    await page.locator('#mobileDetail').getByRole('heading', { name }).waitFor()
    await page.locator('#detailBody').getByText(label, { exact: true }).waitFor()
    await page.reload()
    await page.getByText(/対戦相手やイベント主催者/).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.goto(base + '/?id=dm14-040')
  const detail = page.locator('#detailBody')
  await detail.getByText(/^DM-32 /).waitFor()
  assert.equal(await detail.getByText(label, { exact: true }).count(), 0)
  await page.goto(base + '/?id=' + id)
  await page.locator('#detailBody').getByText(label, { exact: true }).waitFor()
  assert.equal(await page.locator('#include2009').isChecked(), false)

  await page.route('**/data/cards-2009.json', route => route.fulfill({ status: 503 }), { times: 1 })
  await page.goto(base + '/?id=' + id)
  await page.locator('#sharedCardStatus').filter({ hasText: '2009年追加カードのデータを読み込めない' }).waitFor()
  assert.equal(await page.locator('#mobileDetail').isVisible(), false)
  await page.getByRole('button', { name: 'ページを再読み込み' }).click()
  await page.locator('#detailBody').getByText(label, { exact: true }).waitFor()
  assert.equal(await page.locator('#sharedCardNotice').isVisible(), false)

  await page.goto(base + '/')
  const saved = await page.evaluate(() => localStorage.getItem('dm_deck'))
  await page.locator('#deckFab').click()
  await page.locator('#deckLegality').getByText(/カードが含まれています/).waitFor()
  assert.equal(await page.locator('#allow2009').isChecked(), false)
  const shared = '?d=32-1x2.~promoy1-005~'
  let confirmation
  page.once('dialog', async dialog => {
    confirmation = dialog.message()
    await dialog.dismiss()
  })
  await page.goto(base + '/' + shared)
  await page.waitForFunction(() => !document.getElementById('include2009').disabled)
  assert.match(confirmation, /2009年追加・クラシック08対象外[\s\S]*上書き/)
  assert.equal(await page.evaluate(() => localStorage.getItem('dm_deck')), saved)
  page.once('dialog', dialog => dialog.accept())
  await page.reload()
  await page.waitForFunction(() => !document.getElementById('deckPanel').classList.contains('hidden'))
  assert.equal(await page.locator('#allow2009').isChecked(), true)
  assert.equal(await page.locator('#deckCountBadge').textContent(), '3')
  assert.equal(await page.evaluate(() => new URL(buildDeckURL()).search), '?d=32-1x2.promoy1-005')
  const imageFormat = await page.evaluate(async () => {
    const fillText = CanvasRenderingContext2D.prototype.fillText
    const toBlob = HTMLCanvasElement.prototype.toBlob
    let format
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (text.includes('フォーマット:')) format = text
      return fillText.call(this, text, ...args)
    }
    HTMLCanvasElement.prototype.toBlob = callback => callback(null)
    try {
      await exportDeckImage()
      return format
    } finally {
      CanvasRenderingContext2D.prototype.fillText = fillText
      HTMLCanvasElement.prototype.toBlob = toBlob
    }
  })
  assert.ok(imageFormat.endsWith(label))
  await page.evaluate(() => localStorage.removeItem('dm_deck'))
  await page.goto(base + '/?d=1-52x2')
  await page.waitForFunction(() => !document.getElementById('deckPanel').classList.contains('hidden'))
  assert.equal(await page.locator('#deckCountBadge').textContent(), '2')
  assert.equal(await page.locator('#deckLegality').getByText(new RegExp(label)).count(), 0)
  const classicSaved = await page.evaluate(() => localStorage.getItem('dm_deck'))
  await page.route('**/data/cards-2009.json', route => route.abort())
  await page.goto(base + '/' + shared)
  await page.locator('#toast').getByText(/共有デッキを復元できません/).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('dm_deck')), classicSaved)
  await page.evaluate(deck => localStorage.setItem('dm_deck', deck), saved)
  const recipeConfirmation = page.waitForEvent('dialog').then(async dialog => {
    const message = dialog.message()
    await dialog.dismiss()
    return message
  })
  await page.goto(base + '/?recipe=meta-1')
  assert.match(await recipeConfirmation, /カード情報を確認できないカード.*上書き/)
  assert.equal(await page.evaluate(() => localStorage.getItem('dm_deck')), saved)
  assert.deepEqual(pageErrors, [])
  console.log('PASS 2009 catalog search, deck opt-in, share restore and mobile/desktop details')
} finally {
  await browser?.close()
  server.close()
}
