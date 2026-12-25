/**
 * Phase 2 scraper — DM expansion packs (DM-01 to DM-30)
 *
 * Strategy: enumerate card IDs sequentially (dm01-001, dm01-002, ...)
 * until 3 consecutive known empty pages are encountered.
 * Each valid HTML is saved to data/raw/{setCode}/{cardId}.html (idempotent).
 *
 * Usage:
 *   npx tsx src/scraper/run-dm.ts                    # all DM-01..DM-30
 *   TEST_SET=DM-06 npx tsx src/scraper/run-dm.ts     # single set
 */

import { enumerateCards } from './fetch-detail.js'
import { upsertCard, prisma } from '../ingest/upsert-card.js'

// All DM expansion packs in scope (DM-01 to DM-30)
const DM_SETS = Array.from({ length: 30 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0')
  return `DM-${n}`
})

async function scrapeSet(setCode: string): Promise<{ scraped: number; failed: number }> {
  let scraped = 0
  let failed = 0
  for (const slot of ['normal', 'sr'] as const) {
    for await (const result of enumerateCards(setCode, slot, 3, slot === 'sr' ? 99 : 999)) {
      if (result.kind === 'error') {
        console.error(`  ✗ Fetch failed: ${result.cardId}`)
        failed++
        continue
      }
      const { card } = result
      try {
        await upsertCard(card)
        console.log(`  ✓ ${card.name} [${card.setCode} ${card.cardNumber}] ${card.rarity ?? ''}`)
        scraped++
      } catch (err) {
        console.error(`  ✗ DB error for ${card.cardId}:`, err)
        failed++
      }
    }
  }

  return { scraped, failed }
}

async function main() {
  const testSet = process.env['TEST_SET']
  const sets = testSet ? [testSet] : DM_SETS

  let totalScraped = 0
  let totalFailed = 0

  for (const setCode of sets) {
    console.log(`\n=== ${setCode} ===`)
    const { scraped, failed } = await scrapeSet(setCode)
    console.log(`  → ${scraped} cards scraped, ${failed} failed`)
    totalScraped += scraped
    totalFailed += failed
  }

  if (totalFailed) process.exitCode = 1
  const cardCount = await prisma.card.count()
  const printingCount = await prisma.printing.count()
  const raceCount = await prisma.race.count()

  console.log('\n=== Final Summary ===')
  console.log(`Sets processed : ${sets.length}`)
  console.log(`Cards scraped  : ${totalScraped}`)
  console.log(`Errors         : ${totalFailed}`)
  console.log(`DB cards       : ${cardCount}`)
  console.log(`DB printings   : ${printingCount}`)
  console.log(`DB races       : ${raceCount}`)
}

main()
  .catch(e => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())
