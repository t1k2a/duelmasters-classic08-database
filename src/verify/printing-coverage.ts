// 統合前に確認できた収録版を最低限の期待値とする。DMC・プロモの未確認枠は要求しない。
export function requiredPrintings(): Map<string, string> {
  const expected = new Map<string, string>()
  const sequence = (total: number) => Array.from({ length: total }, (_, i) => i + 1)
  const add = (prefix: string, total: number, indices = sequence(total), sr = false) => {
    for (const i of indices) {
      const suffix = sr ? 's' + String(i).padStart(2, '0') : String(i).padStart(3, '0')
      expected.set(`${prefix}-${suffix}`, sr ? `S${i}/S${total}` : `${i}/${total}`)
    }
  }

  for (const set of sequence(30)) {
    const prefix = 'dm' + String(set).padStart(2, '0')
    const normal = set === 18 ? 140 : [1, 6, 10, 14, 19, 24, 28].includes(set) ? 110 : 55
    add(prefix, normal)
    add(prefix, normal === 55 ? 5 : 10, undefined, true)
  }

  add('dmc34', 55)
  add('dmc37', 26, [1, 2, 7, 8, 9, 10, 11, 12, 13, 14, 15, 19, 24, 25, 26])
  add('dmc38', 33, [1, 2, 5, 6, 7, 8, 9, 14, 15, 17, 18, 19, 20, 21, 26, 29, 30])
  add('dmc40', 14)
  add('dmc41', 14)
  add('dmc42', 90)
  add('dmc44', 36, [1, 6, 9, 10, 13, 15, 16, 17, 18, 23, 24, 25, 26, 27, 30, 33, 35, 36])
  add('dmc46', 35, [1, 2, 3, 4, 5, 10, 11, 12, 18, 20, 21, 22, 25, 26, 27, 28, 32, 35])

  const promos = [
    sequence(26), sequence(27).filter(i => i !== 19), sequence(39), sequence(42),
    [7, 13, 15, 17, 18, 33, 34, 36, 37, 38, 44, 48, 57, 59],
    [1, 2, 3, 9, 10, 22, 23, 32, 37, 38, 41], [7, 8, 14, 22, 23],
  ]
  for (const [index, numbers] of promos.entries()) {
    const year = index + 1
    for (const n of numbers) {
      expected.set(`promoy${year}-${String(n).padStart(3, '0')}`, `P${String(n).padStart(2, '0')}/Y${year}`)
    }
  }
  return expected
}
