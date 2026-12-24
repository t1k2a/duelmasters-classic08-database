/**
 * One-shot fix: re-fetch and upsert the 3 cards that were
 * missed due to transient network errors during the main scrape.
 */
import { fetchCardDetail } from './fetch-detail.js'
import { upsertCard, prisma } from '../ingest/upsert-card.js'
const MISSING = [
  { cardId: 'dm10-067', setCode: 'DM-10' },
  { cardId: 'dm14-078', setCode: 'DM-14' },
  { cardId: 'dm28-062', setCode: 'DM-28' },
]

async function main() {
  for (const { cardId, setCode } of MISSING) {
    const result = await fetchCardDetail(cardId, setCode, { refresh: true })
    if (result.kind !== 'card') {
      console.error(`Failed to fetch ${cardId}`)
      process.exitCode = 1
      continue
    }

    const { card } = result
    await upsertCard(card)
    console.log(`✓ ${card.name} [${card.setCode} ${card.cardNumber}] ${card.rarity ?? ''}`)
  }

  console.log(`\nDB cards: ${await prisma.card.count()}`)
  console.log(`DB printings: ${await prisma.printing.count()}`)
}

main()
  .catch(e => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())
