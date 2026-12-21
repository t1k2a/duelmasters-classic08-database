import { readFile, readdir, mkdir, writeFile } from 'fs/promises'
import { parseCardHtml } from '../src/scraper/parse-card.js'
import type { CardData } from '../src/types.js'
import { fileURLToPath } from 'url'
import { join, dirname, resolve } from 'path'

interface CardPrinting {
    printingId: string,
    cardId: string,
    name: string,
    setCode: string,
    cardNumber: string,
    text: string | null,
    rarity: string | null
}

interface CatalogCard {
    id: string
    name: string
}

function toCardPrinting(
    card: CardData | null,
    catalogCardId: string
): CardPrinting | null {
    if (card == null) {
        return null
    }

    return {
        printingId: card.cardId,
        cardId: catalogCardId,
        name: card.name,
        setCode: card.setCode,
        cardNumber: card.cardNumber,
        text: card.text ?? null,
        rarity: card.rarity ?? null
    }
}

async function loadPrinting(setCode: string, cardId: string) {
    const filePath = `data/raw/${setCode}/${cardId}.html`
    const card = await readFile(filePath, 'utf-8')
    const parsedHtml = parseCardHtml(card, cardId, setCode)

    return parsedHtml
}

const __dirname = dirname(fileURLToPath(import.meta.url))
const rawDir = join(__dirname, '../data/raw')
const entries = await readdir(rawDir, {
    withFileTypes: true
})
const setDirs = entries
    .filter(f => f.isDirectory())
    .map(f => f.name)
    .sort()

const projectRoot = resolve(__dirname , '..')
const cardsFile = join(projectRoot, 'public/cards.json')
const cards: CatalogCard[] = JSON.parse(await readFile(cardsFile, 'utf-8'))
const cardIdByName = new Map<string, string>(cards.map(card => [card.name, card.id]))
const printings: CardPrinting[] = []

for (const setCode of setDirs) {
    let files
    try {
        files = (await readdir(join(rawDir, setCode))).filter(f => f.endsWith('.html')).sort()
    } catch(e) {
        continue
    }

    for (const file of files) {
        const printingId = file.replace('.html', '')
        const parsedHtml = await loadPrinting(setCode, printingId)

        if (!parsedHtml) {
            continue
        }

        const catalogCardId = cardIdByName.get(parsedHtml.name)

        if (!catalogCardId) {
            continue
        }

        const printedCard = toCardPrinting(parsedHtml, catalogCardId)

        if (!printedCard) {
            continue
        }

        printings.push(printedCard)
    }
}


const outputDir = join(__dirname, '../data/rag')
const outputFile = join(outputDir, 'card-printings.json')
const json = JSON.stringify(printings, null, 2)
await mkdir(outputDir, { recursive: true })
await writeFile(outputFile, json)
