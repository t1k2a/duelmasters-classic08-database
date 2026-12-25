import { enumerateCards } from './fetch-detail.js'

export async function fetchSet(
  setCode: string, slot: 'normal' | 'sr', maxMiss: number, maxId: number
) {
  let valid = 0
  const errors: string[] = []
  for await (const result of enumerateCards(setCode, slot, maxMiss, maxId)) {
    if (result.kind === 'error') {
      errors.push(result.cardId)
      console.error(`  ! ${result.cardId}: 取得に失敗（継続します）`)
      continue
    }
    valid++
    console.log(`  ✓ ${result.card.cardId}${result.cached ? ' (cached)' : ''}`)
  }
  return { valid, errors }
}

/** 不正値を黙って NaN にして「1件も取得せず正常終了」するのを防ぐ */
export function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    console.error(`Invalid ${name}: "${raw}" (1以上の整数を指定してください)`)
    process.exit(1)
  }
  return value
}
