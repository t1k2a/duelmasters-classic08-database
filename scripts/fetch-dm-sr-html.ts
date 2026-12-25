/**
 * DB不要で DM拡張パックの「SR枠」(ID: dm27-s01 形式) の生HTMLを取得・キャッシュする補助スクリプト。
 *
 * 本体スクレイパー src/scraper/run-dm.ts は取得と同時に prisma(PostgreSQL) へ upsert するため
 * DB稼働が前提。一方 cards.json は scripts/build-json.ts が data/raw/{SET}/*.html を直接パースして
 * 生成する設計（DB非依存）なので、Postgres を用意できない環境では「このスクリプトで生HTMLを
 * キャッシュ → build-json.ts で cards.json 再生成」という経路で取り込みできる。
 * 位置づけは scripts/fetch-dmc-html.ts と同じ（あちらは通常枠の連番、こちらは SR 枠）。
 *
 * 取得ループの挙動（ID列挙・既知の空ページが3件連続で打ち切り・fetch-detail.ts の2秒レート制御）は
 * run-dm.ts の SR 列挙部と同じ。違いは prisma への upsert を行わない点のみ。
 *
 * Usage:
 *   SETS=DM-27,DM-28,DM-29,DM-30 tsx scripts/fetch-dm-sr-html.ts
 */

import { fetchSet, intFromEnv } from '../src/scraper/fetch-set.js'

async function main() {
  const sets = (process.env['SETS'] ?? '').split(',').map(s => s.trim()).filter(Boolean)
  if (!sets.length) {
    console.error('No SETS provided. Example: SETS=DM-27,DM-28 tsx scripts/fetch-dm-sr-html.ts')
    process.exit(1)
  }
  const maxMiss = intFromEnv('MAX_MISS', 3)
  const maxSr = intFromEnv('MAX_SR', 99)

  console.log(`Fetching SR pages for ${sets.length} set(s): ${sets.join(', ')} (MAX_MISS=${maxMiss}, MAX_SR=${maxSr})`)
  let total = 0
  const allErrors: string[] = []
  for (const setCode of sets) {
    console.log(`\n=== ${setCode} ===`)
    const { valid, errors } = await fetchSet(setCode, 'sr', maxMiss, maxSr)
    console.log(`  → ${valid} valid SR card pages cached${errors.length ? ` / ${errors.length} 件失敗` : ''}`)
    total += valid
    allErrors.push(...errors.map(e => `${setCode} ${e}`))
  }
  console.log(`\nTotal valid SR pages: ${total}`)

  if (allErrors.length) {
    console.error(`\n=== ${allErrors.length} 件の取得エラー ===`)
    for (const e of allErrors) console.error(`  ${e}`)
    console.error('再実行すると未取得分のみ取得されます（既存ファイルはキャッシュヒット）。')
    process.exit(1)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
