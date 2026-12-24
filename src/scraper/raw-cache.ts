import { link, mkdir, readFile, rmdir, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isKnownEmptyCardPage } from './parse-card.js'

/** 別プロセスの再取得と退避が同じパスを更新しないよう、競合時は処理を中止する。 */
export async function withCacheLock<T>(path: string, update: () => Promise<T>): Promise<T> {
  const lock = `${path}.lock`
  await mkdir(lock)
  try {
    return await update()
  } finally {
    await rmdir(lock)
  }
}

export async function quarantineEmptyPage(path: string, destination: string): Promise<boolean> {
  return withCacheLock(path, async () => {
    if (!isKnownEmptyCardPage(await readFile(path, 'utf8'))) return false
    await mkdir(dirname(destination), { recursive: true })
    await link(path, destination)
    await unlink(path)
    return true
  })
}
