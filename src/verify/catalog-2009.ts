import { canonicalCardName } from '../scraper/recipe-match.js'

export interface FirstRelease {
  setCode: string
  cardNumber: string
  period: string
  source: string
  productName?: string
  periodSource?: string
}

interface CatalogCard {
  id: string
  name: string
}

export interface Card2009 extends CatalogCard {
  pool: '2009'
  firstRelease: FirstRelease
}

export function isVerified2009(release?: FirstRelease): boolean {
  return !!release &&
    /^2009(?:-(0[1-9]|1[0-2]))?$/.test(release.period) &&
    !!release.setCode && !!release.cardNumber &&
    /^https:\/\/[^\s]+$/.test(release.source) &&
    (!release.periodSource || /^https:\/\/[^\s]+$/.test(release.periodSource))
}

export function verify2009Catalog(classic: CatalogCard[], additional: Card2009[]): void {
  const ids = new Set(classic.map(card => card.id))
  const names = new Set(classic.map(card => canonicalCardName(card.name)))
  for (const card of additional) {
    const name = canonicalCardName(card.name)
    if (!/^[a-z0-9+_-]+$/.test(card.id) || card.pool !== '2009' || !isVerified2009(card.firstRelease)) {
      throw new Error(`2009年初出の根拠が無効です: ${card.id}`)
    }
    if (ids.has(card.id) || names.has(name)) {
      throw new Error(`2009年追加カードのIDまたは名前が重複しています: ${card.id} ${card.name}`)
    }
    ids.add(card.id)
    names.add(name)
  }
}
