import { mkdir, writeFile, readFile, rename, rm } from 'fs/promises'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { randomUUID } from 'node:crypto'
import { requiredPrintings } from '../verify/printing-coverage.js'
import { withCacheLock } from './raw-cache.js'
import type { CardData } from '../types.js'
import { isKnownEmptyCardPage, parseCardHtml } from './parse-card.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
export const RAW_DIR = join(__dirname, '../../data/raw')

const BASE_URL = 'https://dm.takaratomy.co.jp'
const USER_AGENT = 'DuelMasters-Classic08-DB/1.0 (+https://github.com/t1k2a/duelmasters-classic08-database)'
const DELAY_MS = 2000
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 2000
const RETRYABLE_STATUS_CODES = new Set<number>([
  408, 429, 500, 502, 503, 504
])

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function retryAfterMs(header: string | null): number {
  if (!header) return 0
  if (/^\d+$/.test(header)) return Number(header) * 1000
  const date = Date.parse(header)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0
}

function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUS_CODES.has(status)
}

function calculateRetryDelay(retryCount: number): number {
  // 1回目は基準待機時間の2,000msをそのまま使用したいため、-1を指定する
  return RETRY_BASE_DELAY_MS * 2 ** (retryCount - 1)
}

/**
 * カード詳細ページのHTMLを取得する
 * 一時的な通信エラーの場合はリトライする
 */
async function fetchWithRetry(
  url: string,
  cardId: string
): Promise<string | null> {
  let retryAfter = 0
  for (let retryCount = 0; retryCount <= MAX_RETRIES; retryCount++) {
    if (retryCount >= 1) {
      const waitTime = Math.max(calculateRetryDelay(retryCount), retryAfter)
      await sleep(waitTime)
    }

    retryAfter = 0
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      })
      if (res.ok) return await res.text()

      console.warn(`HTTP ${res.status} for ${cardId}`)
      await res.body?.cancel().catch(() => {})
      if (!isRetryableStatus(res.status)) return null
      retryAfter = retryAfterMs(res.headers.get('Retry-After'))
      // Node.js のタイマー上限を超えると即座に再試行してしまう。
      if (retryAfter > 2_147_483_647) return null
    } catch (err) {
      console.error(`Fetch error for ${cardId}:`, err)
    }
  }

  return null
}

type DetailResult =
  | { kind: 'card'; card: CardData; cached: boolean }
  | { kind: 'empty' }
  | { kind: 'error'; cardId: string }

interface FetchOptions {
  rawDir?: string
  refresh?: boolean
}

/** 通信失敗と既知の空ページを区別し、解析できたカードだけを保存する。 */
export async function fetchCardDetail(
  cardId: string, setCode: string, options: FetchOptions = {}
): Promise<DetailResult> {
  const setDir = join(options.rawDir ?? RAW_DIR, setCode)
  const filePath = join(setDir, `${cardId}.html`)
  let html: string | null = null

  if (!options.refresh) {
    try {
      html = await readFile(filePath, 'utf-8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }

  const cached = html !== null
  if (html === null) {
    await sleep(DELAY_MS)
    html = await fetchWithRetry(`${BASE_URL}/card/detail/?id=${cardId}`, cardId)
    if (html === null) return { kind: 'error', cardId }
  }

  if (isKnownEmptyCardPage(html)) return { kind: 'empty' }
  const card = parseCardHtml(html, cardId, setCode)
  if (!card?.cardNumber || !card.cardType) {
    console.error(`Unexpected card page: ${cardId}`)
    return { kind: 'error', cardId }
  }

  if (!cached) {
    await mkdir(setDir, { recursive: true })
    const tempPath = `${filePath}.${randomUUID()}.tmp`
    try {
      await writeFile(tempPath, html, 'utf-8')
      await withCacheLock(filePath, () => rename(tempPath, filePath))
    } finally {
      await rm(tempPath, { force: true })
    }
  }
  return { kind: 'card', card, cached }
}

/** 空ページの連続だけをセット終端とする。長時間の障害は異常終了する。 */
export async function* enumerateCards(
  setCode: string, slot: 'normal' | 'sr', maxMiss: number, maxId: number,
  fetchDetail = fetchCardDetail
) {
  const prefix = setCode.replace(/-/g, '').toLowerCase()
  // DMCなどの欠番が続くセットでも、既知の最終IDまでは探索する。
  const expected = requiredPrintings()
  const idPrefix = prefix + (slot === 'sr' ? '-s' : '-')
  let lastKnown = 0
  for (const id of expected.keys()) {
    if (!id.startsWith(idPrefix)) continue
    const index = Number(id.slice(idPrefix.length))
    if (Number.isInteger(index)) lastKnown = Math.max(lastKnown, index)
  }
  if (maxId < lastKnown) {
    const option = slot === 'sr' ? 'MAX_SR' : 'MAX_ID'
    throw new Error(`${setCode}: ${option}=${maxId} では既知の最終番号 ${lastKnown} まで探索できません`)
  }
  let empty = 0
  let failures = 0
  for (let i = 1; i <= maxId; i++) {
    const suffix = slot === 'sr' ? `s${String(i).padStart(2, '0')}` : String(i).padStart(3, '0')
    const cardId = `${prefix}-${suffix}`
    let result = await fetchDetail(cardId, setCode)
    if (result.kind === 'empty' && expected.has(cardId)) {
      console.error(`Missing known card: ${cardId}`)
      result = { kind: 'error', cardId }
    }
    failures = result.kind === 'error' ? failures + 1 : 0
    if (failures >= 5) throw new Error(`${cardId}: 5件連続でカード取得に失敗したため中断しました`)
    if (result.kind === 'empty') {
      if (++empty >= maxMiss && i >= lastKnown) break
      continue
    }
    empty = 0
    yield result
  }
}
