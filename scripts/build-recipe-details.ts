import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

interface Recipe {
  id: string
  name: string
  cards?: { id: string; name?: string; count: number }[]
}

const publicDir = fileURLToPath(new URL('../public/', import.meta.url))
const outputDir = join(publicDir, 'recipe/details')
const [cards, recipes]: [{ id: string; name: string }[], Recipe[]] = await Promise.all([
  readFile(join(publicDir, 'cards.json'), 'utf8').then(JSON.parse),
  readFile(join(publicDir, 'data/recipes.json'), 'utf8').then(JSON.parse),
])
const cardNames = new Map(cards.map(card => [card.id, card.name]))
const seen = new Set<string>()
for (const { id } of recipes) {
  if (!/^rcp-\d{4,}$/.test(id) || seen.has(id)) throw new Error(`Invalid or duplicate recipe ID: ${id}`)
  seen.add(id)
}

// このディレクトリには配信用の生成データだけを置く。
await rm(outputDir, { recursive: true, force: true })
await mkdir(outputDir, { recursive: true })
for (const recipe of recipes) {
  const detail = {
    id: recipe.id,
    name: recipe.name || '無題のデッキ',
    cards: (recipe.cards ?? []).map(({ id, name, count }) => ({
      id,
      name: cardNames.get(id) ?? name ?? id,
      count,
    })),
  }
  await writeFile(join(outputDir, `${recipe.id}.json`), JSON.stringify(detail))
}
console.log(`Recipe detail JSON: ${recipes.length}`)
