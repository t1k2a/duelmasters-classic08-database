import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { isVerified2009, verify2009Catalog } from './catalog-2009.js'
import { checkDeckLegality } from './deck-legality.js'

const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const classic = readJson('../../public/cards.json') as { id: string; name: string }[]
const catalog = readJson('../../public/data/cards-2009.json')
const restrictions = readJson('../../public/data/classic08-restrictions.json')
const card = catalog.cards[0]

test('2009 classification uses explicit first-release evidence', () => {
  assert.equal(isVerified2009(card.firstRelease), true)
  for (const period of ['2008-12', '2010-01', '', '2009-13']) {
    assert.equal(isVerified2009({ ...card.firstRelease, period }), false)
  }
  assert.equal(isVerified2009(undefined), false)
  assert.doesNotThrow(() => verify2009Catalog([], [{
    ...card, id: 'promo-example',
    firstRelease: { ...card.firstRelease, source: 'https://dm.takaratomy.co.jp/card/detail/?id=promo-example' },
  }]))
  assert.throws(() => verify2009Catalog(classic, [{ ...card, name: '進化設計図' }]), /重複/)
  assert.throws(() => verify2009Catalog([], [{ ...card, firstRelease: undefined }]), /根拠/)
})

test('DM-31 through DM-34 preserve old IDs and all numbered printings', () => {
  verify2009Catalog(classic, catalog.cards)
  const ids = new Set(classic.map(c => c.id))
  assert.equal(ids.size, classic.length)
  assert.equal(classic.length, 2251)
  assert.equal(catalog.cards.length, 291)
  const printings = new Map<string, Set<string>>()
  for (const entry of catalog.cards) {
    const { setCode, cardNumber } = entry.firstRelease
    assert.ok(entry.printings.some((p: { setCode: string; cardNumber: string }) =>
      p.setCode === setCode && p.cardNumber === cardNumber))
    for (const printing of entry.printings) {
      if (!printings.has(printing.setCode)) printings.set(printing.setCode, new Set())
      printings.get(printing.setCode)!.add(printing.cardNumber.toLowerCase())
    }
  }
  for (const [id, variants] of Object.entries(catalog.reprints) as [string, { setCode: string; cardNumber: string }[]][]) {
    assert.ok(ids.has(id), id)
    for (const variant of variants) printings.get(variant.setCode)!.add(variant.cardNumber.toLowerCase())
  }
  for (const [set, count, supers] of [['DM-31', 55, 5], ['DM-32', 110, 10], ['DM-33', 55, 5], ['DM-34', 55, 5]] as const) {
    const expected = [
      ...Array.from({ length: count }, (_, i) => `${i + 1}/${count}`),
      ...Array.from({ length: supers }, (_, i) => `s${i + 1}/s${supers}`),
    ]
    assert.deepEqual(printings.get(set), new Set(expected), set)
  }
  assert.ok(catalog.reprints['dm14-040'].some((p: { setCode: string }) => p.setCode === 'DM-32'))
  assert.equal(catalog.cards.find((c: { id: string }) => c.id === 'dm32-092').firstRelease.cardNumber, 'P4/Y8')
  assert.equal(catalog.cards.find((c: { id: string }) => c.id === 'dm34-049').firstRelease.cardNumber, 'P42/Y8')
})

test('2009 cards make a 40-card deck outside Classic 08 and keep existing limit checks', () => {
  const restricted = restrictions.restricted[0]
  const deck = [{ id: card.id, name: card.name, count: 38 }, { id: 'restricted', name: restricted.name, count: 2 }]
  const result = checkDeckLegality(deck, restrictions, new Set([card.id]))
  assert.equal(result.legal, false)
  assert.deepEqual(result.violations.map(v => v.type), ['out-of-pool', 'restricted'])
  assert.equal(checkDeckLegality(deck, restrictions).violations.some(v => v.type === 'out-of-pool'), false)
})
