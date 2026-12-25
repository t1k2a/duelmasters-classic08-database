/** 旧キャッシュの既知の空ページだけを退避する。既存の退避ファイルは上書きしない。 */
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { RAW_DIR } from '../src/scraper/fetch-detail.js'
import { quarantineEmptyPage } from '../src/scraper/raw-cache.js'

const backup = resolve(RAW_DIR, '../raw-empty')
let count = 0
for (const set of await readdir(RAW_DIR, { withFileTypes: true })) {
  if (!set.isDirectory()) continue
  const dir = join(RAW_DIR, set.name)
  for (const file of await readdir(dir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith('.html')) continue
    const path = join(dir, file.name)
    if (await quarantineEmptyPage(path, join(backup, set.name, file.name))) count++
  }
}
console.log(`${count} 件の空ページを ${backup} に退避しました。`)
