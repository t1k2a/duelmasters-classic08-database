import { fetchSet, intFromEnv } from '../src/scraper/fetch-set.js'

async function main() {
  const setsArg = process.env['SETS'] ?? 'PROMO-Y1,PROMO-Y2,PROMO-Y3,PROMO-Y4,PROMO-Y5,PROMO-Y6,PROMO-Y7'
  const sets = setsArg.split(',').map(s => s.trim()).filter(Boolean)
  if (!sets.length) throw new Error('No promo sets provided')
  const maxMiss = intFromEnv('MAX_MISS', 20)
  const maxId = intFromEnv('MAX_ID', 75)

  console.log(`Fetching promo sets: ${sets.join(', ')} (MAX_MISS=${maxMiss}, MAX_ID=${maxId})`)
  let total = 0
  for (const setCode of sets) {
    console.log(`\n=== ${setCode} ===`)
    const { valid, errors } = await fetchSet(setCode, 'normal', maxMiss, maxId)
    if (errors.length) {
      console.error(`  Failed: ${errors.join(', ')}`)
      process.exitCode = 1
    }
    console.log(`  → ${valid} valid card pages cached for ${setCode}`)
    total += valid
  }
  console.log(`\nTotal valid promo pages across processed sets: ${total}`)
}

main().catch(e => { console.error(e); process.exit(1) })
