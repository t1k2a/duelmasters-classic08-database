/**
 * DB不要で DMC/DMS セットの生HTMLを取得・キャッシュする補助スクリプト。
 *
 * 本体スクレイパー src/scraper/run-dmc.ts は取得と同時に prisma(PostgreSQL) へ
 * upsert するためDB稼働が前提。一方 cards.json は scripts/build-json.ts が
 * data/raw/{SET}/*.html を直接パースして生成する設計（DB非依存）なので、
 * Postgres を用意できない環境では「このスクリプトで生HTMLをキャッシュ →
 * build-json.ts で cards.json 再生成」という経路で取り込みできる。
 *
 * DMCセットはID連番が大きく歯抜けのことがある（例: DMC-46 は 005 の後 010/011/012/
 * 018/020... と飛ぶ）。run-dmc.ts 既定の「5連続ミスで打ち切り」では取りこぼすため、
 * 打ち切り閾値(MAX_MISS)と探索上限(MAX_ID)を環境変数で広げられるようにしている。
 *
 * Usage:
 *   SETS=DMC-46 tsx scripts/fetch-dmc-html.ts
 *   SETS=DMC-34,DMC-42 MAX_MISS=40 MAX_ID=150 tsx scripts/fetch-dmc-html.ts
 */

import { fetchSet, intFromEnv } from '../src/scraper/fetch-set.js'

async function main() {
  const sets = (process.env['SETS'] ?? '').split(',').map(s => s.trim()).filter(Boolean)
  if (!sets.length) {
    console.error('No SETS provided. Example: SETS=DMC-34,DMC-37 tsx scripts/fetch-dmc-html.ts')
    process.exit(1)
  }
  const maxMiss = intFromEnv('MAX_MISS', 5)
  const maxId = intFromEnv('MAX_ID', 999)

  console.log(`Fetching ${sets.length} set(s): ${sets.join(', ')} (MAX_MISS=${maxMiss}, MAX_ID=${maxId})`)
  let total = 0
  for (const setCode of sets) {
    console.log(`\n=== ${setCode} ===`)
    const { valid, errors } = await fetchSet(setCode, 'normal', maxMiss, maxId)
    if (errors.length) {
      console.error(`  Failed: ${errors.join(', ')}`)
      process.exitCode = 1
    }
    console.log(`  → ${valid} valid card pages cached`)
    total += valid
  }
  console.log(`\nTotal valid pages: ${total}`)
}

main().catch(e => { console.error(e); process.exit(1) })
