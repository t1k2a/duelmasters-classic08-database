/**
 * Build script: parse all raw HTML files → public/cards.json
 *
 * Reads data/raw/{SET}/*.html, deduplicates by card name,
 * collects all printings, and writes public/cards.json.
 *
 * Usage: npm run build
 */

import { readdir, readFile, writeFile, mkdir, rename, rm } from 'fs/promises'
import { randomUUID } from 'node:crypto'
import { requiredPrintings } from '../src/verify/printing-coverage.js'
import { join, dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { parseCardHtml } from '../src/scraper/parse-card.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const RAW_DIR = join(__dirname, '../data/raw')
const OUT_DIR = join(__dirname, '../public')
const OUT_FILE = join(OUT_DIR, 'cards.json')

interface Printing {
  printingId: string
  setCode: string
  cardNumber: string
  rarity: string | null
  text: string | null
}

interface CardJson {
  id: string
  name: string
  cardType: string
  cost: number | null
  power: number | null
  civilizations: string[]
  races: string[]
  rarity: string | null
  text: string | null
  printings: Printing[]
  setsContaining: string[]
}

/** Validate only; never normalize or rewrite the committed catalog. */
export function validateReusableCards(value: unknown): asserts value is CardJson[] {
  const record = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
  const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
  const nullableText = (v: unknown) => v === null || typeof v === 'string'
  const nullableNumber = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v))
  const strings = (v: unknown) => Array.isArray(v) && v.every(text)
  if (!Array.isArray(value) || value.length === 0) throw new Error('Reusable cards.json must be a non-empty array')
  const ids = new Set<string>()
  const names = new Set<string>()
  const printingIds = new Set<string>()
  const slots = new Set<string>()
  for (const [index, card] of value.entries()) {
    if (!record(card) || !text(card.id) || !/^[a-z0-9][a-z0-9+_-]*$/.test(card.id) ||
      !text(card.name) || !text(card.cardType) || !nullableNumber(card.cost) ||
      !nullableNumber(card.power) || !strings(card.civilizations) || !strings(card.races) ||
      !nullableText(card.rarity) || !nullableText(card.text) || !strings(card.setsContaining) ||
      !Array.isArray(card.printings) || card.printings.length === 0 ||
      !card.printings.every(p => record(p) && text(p.printingId) && /^[a-z0-9][a-z0-9+_-]*$/.test(p.printingId) &&
        text(p.setCode) && text(p.cardNumber) && nullableText(p.rarity) && nullableText(p.text))) {
      throw new Error(`Invalid reusable cards.json entry at index ${index}`)
    }
    if (ids.has(card.id)) throw new Error(`Duplicate reusable cards.json ID at index ${index}`)
    ids.add(card.id)
    if (names.has(card.name)) throw new Error(`Duplicate card name: ${card.name}`)
    names.add(card.name)
    let hasParent = false
    for (const printing of card.printings) {
      const { printingId, setCode, cardNumber } = printing
      if (printingIds.has(printingId)) throw new Error(`Duplicate printing ID: ${printingId}`)
      printingIds.add(printingId)
      const prefix = setCode.toLowerCase().replaceAll('-', '')
      if (!printingId.startsWith(prefix + '-')) throw new Error(`Mismatched set: ${setCode} / ${printingId}`)
      const slot = `${prefix}:${cardNumber.toUpperCase()}`
      if (slots.has(slot)) throw new Error(`Conflicting printing: ${slot}`)
      slots.add(slot)
      if (printingId === card.id) {
        hasParent = true
        if (printing.text !== card.text || printing.rarity !== card.rarity) {
          throw new Error(`Conflicting parent data: ${card.id}`)
        }
      }
    }
    if (!hasParent) throw new Error(`Missing parent printing: ${card.id}`)
  }
}

function validateCoverage(cards: CardJson[], required: ReadonlyMap<string, string>) {
  const remaining = new Map(required)
  for (const card of cards) {
    for (const { printingId, cardNumber } of card.printings) {
      const expected = remaining.get(printingId)
      if (expected && expected !== cardNumber.toUpperCase()) {
        throw new Error(`Unexpected number for ${printingId}: ${cardNumber}, expected ${expected}`)
      }
      remaining.delete(printingId)
    }
  }
  if (remaining.size) {
    throw new Error(`Missing ${remaining.size} printings: ${[...remaining.keys()].slice(0, 10).join(', ')}`)
  }
}

export async function buildCards(options: {
  rawDir: string
  outFile: string
  reuse: boolean
  required?: ReadonlyMap<string, string>
}): Promise<void> {
  const required = options.required ?? requiredPrintings()
  if (options.reuse) {
    const existing: unknown = JSON.parse(await readFile(options.outFile, 'utf-8'))
    validateReusableCards(existing)
    validateCoverage(existing, required)
    console.warn(`BUILD_REUSE_CARDS_JSON=true: validated and reused ${existing.length} cards without rewriting cards.json. Raw HTML was not read; this does not verify raw-data ingestion or completeness.`)
    return
  }

  const entries = await readdir(options.rawDir, { withFileTypes: true })
  const setDirs = entries
    .filter(f => f.isDirectory())
    .map(f => f.name)
    .sort()
  const cards = new Map<string, CardJson>()
  let total = 0

  for (const setCode of setDirs) {
    const setDir = join(options.rawDir, setCode)
    const files = (await readdir(setDir))
      .filter(f => f.endsWith('.html'))
      .sort()

    for (const file of files) {
      total++
      const cardId = file.replace('.html', '')
      const html = await readFile(join(setDir, file), 'utf-8')

      const card = parseCardHtml(html, cardId, setCode)
      if (!card || !card.cardNumber || !card.cardType) {
        throw new Error(`Invalid card page: ${setCode}/${file}`)
      }

      const printing: Printing = {
        printingId: card.cardId,
        setCode: card.setCode,
        cardNumber: card.cardNumber,
        rarity: card.rarity ?? null,
        text: card.text ?? null
      }

      if (cards.has(card.name)) {
        // Duplicate name = reprint in another DM set: add printing only
        const existing = cards.get(card.name)!
        existing.printings.push(printing)
        for (const s of card.additionalSetNames) {
          if (!existing.setsContaining.includes(s)) {
            existing.setsContaining.push(s)
          }
        }
      } else {
        cards.set(card.name, {
          id: cardId,
          name: card.name,
          cardType: card.cardType,
          cost: card.cost ?? null,
          power: card.power ?? null,
          civilizations: card.civilizations,
          races: card.races,
          rarity: card.rarity ?? null,
          text: card.text ?? null,
          printings: [printing],
          setsContaining: card.additionalSetNames,
        })
      }
    }
  }

  const result: CardJson[] = Array.from(cards.values())

  validateReusableCards(result)
  validateCoverage(result, required)
  await mkdir(dirname(options.outFile), { recursive: true })
  const tempFile = `${options.outFile}.${randomUUID()}.tmp`
  const json = JSON.stringify(result, null, 2)
  try {
    await writeFile(tempFile, json, { flag: 'wx' })
    await rename(tempFile, options.outFile)
  } finally {
    await rm(tempFile, { force: true })
  }

  const sizeKB = Math.round(Buffer.byteLength(json) / 1024)
  console.log(`HTML files  : ${total}`)
  console.log(`Unique cards: ${result.length}`)
  console.log(`Output      : ${options.outFile} (${sizeKB} KB)`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildCards({ rawDir: RAW_DIR, outFile: OUT_FILE, reuse: process.env.BUILD_REUSE_CARDS_JSON === 'true' })
    .catch(e => { console.error(e); process.exit(1) })
}
