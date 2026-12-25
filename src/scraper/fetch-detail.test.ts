import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readFile, readdir, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { requiredPrintings } from '../verify/printing-coverage.js'
import { quarantineEmptyPage, withCacheLock } from './raw-cache.js'
import { enumerateCards, fetchCardDetail } from './fetch-detail.js'

const valid = `<div class="cardDetail"><h3 class="card-name">カード<span class="packname">(DM1 1/110)</span></h3>
<table><tr><td class="type">呪文</td></tr></table></div>`
const empty = '<title>(DM /) | デュエル・マスターズ</title>'

async function fixture(t: TestContext, responses: Array<Response | Error>) {
  const rawDir = await mkdtemp(join(tmpdir(), 'fetch-detail-'))
  t.after(() => rm(rawDir, { recursive: true, force: true }))
  const delays: number[] = []
  t.mock.method(globalThis, 'setTimeout', (resolve: () => void, ms: number) => {
    delays.push(ms)
    resolve()
  })
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  const request = t.mock.fn(async () => {
    const response = responses.shift()
    if (response instanceof Error) throw response
    assert.ok(response)
    return response
  })
  globalThis.fetch = request
  const fetchCard = (refresh = false) => fetchCardDetail('dm01-001', 'DM-01', { rawDir, refresh })
  return { rawDir, delays, request, fetchCard }
}

test('通信失敗と一時的なHTTPエラーを再試行し、有効なページだけを再利用する', async t => {
  const { delays, request, fetchCard } = await fixture(t, [
    new Error('offline'), new Response(null, { status: 503 }),
    new Response(null, { status: 429, headers: { 'Retry-After': '10' } }), new Response(valid),
  ])
  const result = await fetchCard()
  assert.equal(result.kind, 'card')
  assert.deepEqual(await fetchCard(), { ...result, cached: true })
  assert.deepEqual(delays, [2000, 2000, 4000, 10000])
  assert.equal(request.mock.callCount(), 4)
})

test('初回と再試行3回が失敗したら終了し、空ページ扱いにしない', async t => {
  const { delays, fetchCard, rawDir } = await fixture(t,
    Array.from({ length: 4 }, () => new Response(null, { status: 500 })))
  assert.equal((await fetchCard()).kind, 'error')
  assert.deepEqual(delays, [2000, 2000, 4000, 8000])
  assert.deepEqual(await readdir(rawDir), [])
})

test('既知の空ページと想定外のHTMLを区別し、どちらも保存しない', async t => {
  const { delays, fetchCard, rawDir } = await fixture(t, [
    new Response(empty), new Response('maintenance'), new Response('<div class="cardDetail"></div>'),
  ])
  assert.equal((await fetchCard()).kind, 'empty')
  assert.equal((await fetchCard()).kind, 'error')
  assert.equal((await fetchCard()).kind, 'error')
  assert.deepEqual(delays, [2000, 2000, 2000])
  assert.deepEqual(await readdir(rawDir), [])
})

test('再取得時に404が返るとリトライせず、既存キャッシュを保持する', async t => {
  const { delays, fetchCard, rawDir } = await fixture(t, [new Response(valid), new Response(null, { status: 404 })])
  await fetchCard()
  assert.equal((await fetchCard(true)).kind, 'error')
  assert.deepEqual(delays, [2000, 2000])
  assert.equal(await readFile(join(rawDir, 'DM-01', 'dm01-001.html'), 'utf8'), valid)
})

test('取得失敗を挟むと空ページの連続判定をリセットする', async () => {
  const ids: string[] = []
  const errors: string[] = []
  for await (const result of enumerateCards('DM-99', 'sr', 2, 99, async cardId => {
    ids.push(cardId)
    return ids.length === 2 ? { kind: 'error', cardId } : { kind: 'empty' }
  })) {
    if (result.kind === 'error') errors.push(result.cardId)
  }
  assert.deepEqual(ids, ['dm99-s01', 'dm99-s02', 'dm99-s03', 'dm99-s04'])
  assert.deepEqual(errors, ['dm99-s02'])
})

test('障害が連続した場合は正常なセット終端とせず中断する', async () => {
  await assert.rejects(async () => {
    for await (const _ of enumerateCards('DMC-01', 'normal', 5, 999, async cardId => ({ kind: 'error', cardId }))) {
      // 列挙のみ
    }
  }, /dmc01-005/)
})

test('og:url のカードIDが異なるページは保存しない', async t => {
  const mismatch = '<meta property="og:url" content="https://dm.takaratomy.co.jp/card/detail/?id=dm01-002">'
  const { fetchCard, rawDir } = await fixture(t, [new Response(mismatch + valid)])
  assert.equal((await fetchCard()).kind, 'error')
  assert.deepEqual(await readdir(rawDir), [])
})

test('DMC-46の欠番013〜017を超えて探索し、既知のカードが空なら失敗として報告する', async () => {
  const visited: string[] = []
  const expected = requiredPrintings()
  const errors: string[] = []
  for await (const result of enumerateCards('DMC-46', 'normal', 5, 40, async cardId => {
    visited.push(cardId)
    if (cardId === 'dmc46-018' || !expected.has(cardId)) return { kind: 'empty' }
    return { kind: 'card', cached: true, card: {
      cardId, setCode: 'DMC-46', cardNumber: '1/35', cardType: '呪文', name: 'カード', races: [], civilizations: [], additionalSetNames: [],
    } }
  })) {
    if (result.kind === 'error') errors.push(result.cardId)
  }
  assert.deepEqual(errors, ['dmc46-018'])
  assert.equal(visited.at(-1), 'dmc46-040')
})

test('退避と再取得が競合しても他の処理のロックや有効なHTMLを削除しない', async t => {
  const { rawDir, fetchCard } = await fixture(t, [new Response(valid), new Response(valid)])
  const dir = join(rawDir, 'DM-01')
  await mkdir(dir)
  const path = join(dir, 'dm01-001.html')
  const backup = join(rawDir, 'backup', 'dm01-001.html')
  await writeFile(path, empty)
  await withCacheLock(path, async () => {
    await assert.rejects(fetchCard(true), { code: 'EEXIST' })
    await assert.rejects(quarantineEmptyPage(path, backup), { code: 'EEXIST' })
    assert.equal(await readFile(path, 'utf8'), empty)
  })
  assert.deepEqual(await readdir(dir), ['dm01-001.html'])
  assert.equal((await fetchCard(true)).kind, 'card')
  assert.equal(await quarantineEmptyPage(path, backup), false)
  assert.equal(await readFile(path, 'utf8'), valid)
  await assert.rejects(readFile(backup), { code: 'ENOENT' })
})

test('リンク作成直後に中断した退避はロック解除後に再開できる', async t => {
  const { rawDir } = await fixture(t, [])
  const path = join(rawDir, 'page.html')
  const backup = join(rawDir, 'backup.html')
  await writeFile(path, empty)
  await mkdir(path + '.lock')
  await link(path, backup)
  await assert.rejects(quarantineEmptyPage(path, backup), { code: 'EEXIST' })
  await rmdir(path + '.lock')

  assert.equal(await quarantineEmptyPage(path, backup), true)
  assert.equal(await readFile(backup, 'utf8'), empty)
  assert.deepEqual(await readdir(rawDir), ['backup.html'])
})

test('内容が同じ別ファイルやシンボリックリンクは退避済みとみなさない', async t => {
  const { rawDir } = await fixture(t, [])
  const path = join(rawDir, 'page.html')
  const copy = join(rawDir, 'copy.html')
  const alias = join(rawDir, 'alias.html')
  await writeFile(path, empty)
  await writeFile(copy, empty)
  await symlink(path, alias)
  for (const destination of [copy, alias]) {
    await assert.rejects(quarantineEmptyPage(path, destination), { code: 'EEXIST' })
    assert.equal(await readFile(path, 'utf8'), empty)
    assert.equal(await readFile(destination, 'utf8'), empty)
  }
})

test('退避先が存在するときは両方のファイルを保持してロックを解放する', async t => {
  const { rawDir } = await fixture(t, [])
  const path = join(rawDir, 'page.html')
  const backup = join(rawDir, 'backup', 'page.html')
  await writeFile(path, empty)
  assert.equal(await quarantineEmptyPage(path, backup), true)
  await assert.rejects(readFile(path), { code: 'ENOENT' })
  await writeFile(path, empty + '\n')
  await assert.rejects(quarantineEmptyPage(path, backup), { code: 'EEXIST' })
  assert.equal(await readFile(backup, 'utf8'), empty)
  assert.equal(await readFile(path, 'utf8'), empty + '\n')
  await assert.rejects(readdir(path + '.lock'), { code: 'ENOENT' })
})

test('既知の最終番号に届かない上限は取得前に拒否し、同じ上限は許可する', async () => {
  for (const [set, slot, option, last] of [
    ['DMC-42', 'normal', 'MAX_ID', 90],
    ['DM-01', 'sr', 'MAX_SR', 10],
    ['PROMO-Y5', 'normal', 'MAX_ID', 59],
  ] as const) {
    const fetch = async () => { throw new Error('取得開始') }
    const short = enumerateCards(set, slot, 3, last - 1, fetch)
    await assert.rejects(short.next(), new RegExp(`${set}: ${option}=${last - 1} .* ${last} `))
    const exact = enumerateCards(set, slot, 3, last, fetch)
    await assert.rejects(exact.next(), /取得開始/)
  }
})
