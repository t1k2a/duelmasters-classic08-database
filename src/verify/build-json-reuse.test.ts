import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildCards, validateReusableCards } from '../../scripts/build-json.js'

function card() {
  return {
    id: 'dm01-001', name: 'テストカード', cardType: 'クリーチャー', cost: 1, power: null,
    civilizations: ['光'], races: [], rarity: null, text: null,
    printings: [{ printingId: 'dm01-001', text: null, setCode: 'DM-01', cardNumber: '1/110', rarity: null }], setsContaining: [],
  }
}

test('reuse validation accepts nullable fields without mutating the catalog', () => {
  const cards = [card()]
  const before = structuredClone(cards)
  validateReusableCards(cards)
  assert.deepEqual(cards, before)
})

test('reuse rejects empty, incomplete, malformed and duplicate catalogs', () => {
  const invalid: unknown[] = [null, {}, [], [null], [card(), card()]]
  for (const field of Object.keys(card())) {
    const missing = { ...card() } as Record<string, unknown>
    delete missing[field]
    invalid.push([missing])
  }
  for (const change of [
    { id: '../escape' }, { id: '' }, { name: '' }, { cardType: 1 },
    { cost: '1' }, { power: Infinity }, { races: [null] }, { civilizations: '光' },
    { text: {} }, { rarity: false }, { setsContaining: [1] },
    { printings: [] }, { printings: [null] },
    { printings: [{ setCode: 'DM-01', cardNumber: '1/110' }] },
    { printings: [{ setCode: '', cardNumber: '1/110', rarity: null }] },
  ]) invalid.push([{ ...card(), ...change }])
  for (const value of invalid) assert.throws(() => validateReusableCards(value))
})

test('explicit reuse leaves catalog bytes unchanged and never reads raw input', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cards-reuse-'))
  try {
    const outFile = join(dir, 'cards.json')
    const rawDir = join(dir, 'raw')
    const contents = `  ${JSON.stringify([card()])}\n\n`
    await writeFile(outFile, contents)
    // A file instead of a directory makes any raw-directory traversal fail.
    await writeFile(rawDir, 'not a raw directory')
    await buildCards({ rawDir, outFile, reuse: true, required: new Map([['dm01-001', '1/110']]) })
    await assert.rejects(buildCards({ rawDir, outFile, reuse: true }), /Missing .* printings/)
    assert.equal(await readFile(outFile, 'utf-8'), contents)
    await assert.rejects(buildCards({ rawDir, outFile, reuse: false }))
    assert.equal(await readFile(outFile, 'utf-8'), contents)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('reuse fails closed on missing, malformed or invalid catalog without writing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cards-reuse-invalid-'))
  try {
    const outFile = join(dir, 'cards.json')
    const options = { rawDir: join(dir, 'missing-raw'), outFile, reuse: true }
    await assert.rejects(buildCards(options))
    for (const contents of ['{invalid', '[]', '[{}]']) {
      await writeFile(outFile, contents)
      await assert.rejects(buildCards(options))
      assert.equal(await readFile(outFile, 'utf-8'), contents)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('rejects missing edition fields, duplicate IDs, conflicting slots and parent mismatches', () => {
  const first = card().printings[0]
  for (const change of [
    { printingId: undefined }, { printingId: '../abc' }, { text: undefined }, { text: 1 },
    { text: '異なる効果' }, { rarity: 'R' }, { setCode: 'DM-02' }, { printingId: 'dm01-002' },
  ]) {
    assert.throws(() => validateReusableCards([{ ...card(), printings: [{ ...first, ...change }] }]))
  }
  assert.throws(() => validateReusableCards([{ ...card(), printings: [first, first] }]), /Duplicate printing/)
  const other = { ...card(), id: 'dm01-002', name: '別カード', printings: [{ ...first, printingId: 'dm01-002' }] }
  assert.throws(() => validateReusableCards([card(), other]), /Conflicting printing/)
})

test('raw build preserves edition text and leaves the previous catalog intact on failure', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cards-build-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const rawDir = join(dir, 'raw')
  const outFile = join(dir, 'cards.json')
  const setDir = join(rawDir, 'DM-01')
  await mkdir(setDir, { recursive: true })
  await writeFile(join(rawDir, '.gitkeep'), '')
  const required = new Map([['dm01-001', '1/110'], ['dm01-002', '2/110']])
  const options = { rawDir, outFile, reuse: false, required }
  const page = (n: number, text: string) => `<div class="cardDetail">
    <h3 class="card-name">同名カード<span class="packname">(DM1 ${n}/110)</span></h3>
    <table><tr><td class="type">呪文</td><td class="skills">${text}</td></tr></table></div>`
  const second = join(setDir, 'dm01-002.html')
  await writeFile(join(setDir, 'dm01-001.html'), page(1, '初版の効果'))
  await writeFile(second, page(2, ''))
  await buildCards(options)
  const before = await readFile(outFile, 'utf8')
  const cards = JSON.parse(before)
  validateReusableCards(cards)
  assert.equal(cards.length, 1)
  assert.deepEqual(cards[0].printings.map(p => [p.printingId, p.text]), [
    ['dm01-001', '初版の効果'], ['dm01-002', null],
  ])
  for (const [html, error] of [
    ['<html>unknown</html>', /Invalid card page/],
    ['<div class="cardDetail"></div>', /Invalid card page/],
    [page(1, '重複'), /Conflicting printing/],
    [page(3, '番号違い'), /Unexpected number/],
  ] as const) {
    await writeFile(second, html)
    await assert.rejects(buildCards(options), error)
    assert.equal(await readFile(outFile, 'utf8'), before)
  }
  await rm(second)
  await assert.rejects(buildCards(options), /Missing 1 printings: dm01-002/)
  assert.equal(await readFile(outFile, 'utf8'), before)

  await writeFile(second, page(2, '再録'))
  const occupied = join(dir, 'occupied')
  await mkdir(occupied)
  await assert.rejects(buildCards({ ...options, outFile: occupied }))
  assert.deepEqual((await readdir(dir)).filter(name => name.endsWith('.tmp')), [])
})

test('committed catalog includes every known printing, even without raw HTML in CI', async () => {
  await buildCards({ rawDir: 'data/raw', outFile: 'public/cards.json', reuse: true })
})
