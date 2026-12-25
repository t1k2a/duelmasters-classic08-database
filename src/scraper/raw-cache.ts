import { link, lstat, mkdir, readFile, rmdir, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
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
    try {
      await link(path, destination)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || resolve(path) === resolve(destination)) throw err

      // link 成功後の中断からは、同じ通常ファイルへのハードリンクが残っている場合だけ復旧する。
      const [source, backup] = await Promise.all([
        lstat(path, { bigint: true }),
        lstat(destination, { bigint: true }),
      ])
      if (!source.isFile() || !backup.isFile() || source.nlink < 2n ||
          source.dev !== backup.dev || source.ino !== backup.ino) throw err
    }
    await unlink(path)
    return true
  })
}
