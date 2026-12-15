/**
 * Build script: generate recipe and meta deck pages, robots.txt and sitemap.xml.
 *
 * Reads public/cards.json, public/data/recipes.json, public/data/meta-decks.json and emits:
 *   - public/recipe/{rcp-id}/index.html  (deck OGP + 静的カードリスト + アプリへのリンク)
 *   - public/recipe/meta-{n}/index.html  (meta deck OGP + 静的カードリスト + アプリへのリンク)
 *   - public/robots.txt
 *   - public/sitemap.xml
 *
 * クローラにリダイレクト扱いされてロングテール検索資産が死ぬのを防ぐため、
 * <body> には実コンテンツを静的描画し、即時リダイレクト（refresh=0 / location.replace）は行わない。
 * アプリ（SPA）へは通常リンク / 遷移ボタンで案内する。
 *
 * Usage: npm run build:static-pages
 */

import { readFile, writeFile, mkdir, unlink } from 'fs/promises'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

import { extractSitemapLastModified, growthSitemapUrls, validateGrowthPages, type GrowthPage } from '../src/growth/growth-pages.js'
import { renderStaticPageGuideLinks } from '../src/growth/render-growth-page.js'
import { verify2009Catalog, type Card2009 } from '../src/verify/catalog-2009.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = join(__dirname, '../public')
const CARDS_FILE = join(PUBLIC_DIR, 'cards.json')
const CARDS_2009_FILE = join(PUBLIC_DIR, 'data/cards-2009.json')
const RECIPES_FILE = join(PUBLIC_DIR, 'data/recipes.json')
const META_FILE = join(PUBLIC_DIR, 'data/meta-decks.json')
const GROWTH_CONTENT_FILE = join(__dirname, '../data/content/growth-pages.json')
const STATIC_RECIPE_POLICY_FILE = join(__dirname, '../data/content/recipe-static-pages.json')

const SITE = 'https://t1k2a.github.io/duelmasters-classic08-database'
const IMG_BASE = 'https://dm.takaratomy.co.jp/wp-content/card/cardimage'

interface CardJson {
  id: string
  name: string
  cardType: string
  cost: number | null
  rarity: string | null
}

interface DeckCard {
  id: string
  name?: string
  count: number
}

interface RecipeJson {
  id: string
  name: string
  cards: DeckCard[]
  civilizations?: string[]
  archetype?: string
  author?: string
  poolStatus?: string
}

interface MetaDeckJson {
  name: string
  description?: string
  civilization?: string[]
  cards: DeckCard[]
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function jsonLdEscape(s: string): string {
  // Escape for embedding inside a <script type="application/ld+json"> block.
  return s.replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
}

/** Write generated HTML only when its rendered content differs from the prior build. */
async function writeGeneratedHtml(file: string, html: string): Promise<boolean> {
  const previous = await readFile(file, 'utf8').catch(() => undefined)
  if (previous === html) return false
  await writeFile(file, html)
  return true
}

// SPA(public/index.html)と同じ文明カラー。静的ページでも見た目を揃える。
const PAGE_STYLE = `
    body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    .civ-光  { background:#fef9c3; border-color:#ca8a04; color:#713f12; }
    .civ-水  { background:#dbeafe; border-color:#3b82f6; color:#1e3a8a; }
    .civ-闇  { background:#f3e8ff; border-color:#9333ea; color:#581c87; }
    .civ-火  { background:#fee2e2; border-color:#ef4444; color:#7f1d1d; }
    .civ-自然 { background:#dcfce7; border-color:#22c55e; color:#14532d; }`

const CIV_CLASS: Record<string, string> = {
  光: 'civ-光', 水: 'civ-水', 闇: 'civ-闇', 火: 'civ-火', 自然: 'civ-自然',
}

function civBadges(civs: string[]): string {
  return civs
    .map(c => `<span class="${CIV_CLASS[c] ?? ''} border rounded-full px-2 py-0.5 text-xs font-medium">${escapeHtml(c)}</span>`)
    .join(' ')
}

// <script> ブロック内に文字列を埋め込む際、"</script>" で早期クローズされるのを防ぐ。
// JSON-LD 側と同様に < を < へ退避する。
function scriptJson(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

// X投稿intentリンクを組み立てる（public/index.html shareDeckX() と同方式）。
// hashtags パラメータはカンマ区切り・#なし。
const SHARE_HASHTAGS_PARAM = 'デュエマ,デュエマクラシック08'

function xIntentUrl(shareTitle: string, shareUrl: string): string {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareTitle)}&url=${encodeURIComponent(shareUrl)}&hashtags=${encodeURIComponent(SHARE_HASHTAGS_PARAM)}`
}

// navigator.share + クリップボード fallback（public/index.html:1231 shareDeck() と同方式）。
function shareScript(shareTitle: string, shareUrl: string): string {
  return `<script>
function shareCard() {
  const url = ${scriptJson(shareUrl)};
  const title = ${scriptJson(shareTitle)};
  if (navigator.share) {
    navigator.share({ title: title, text: title, url: url })
      .then(function () { showToast('共有しました'); })
      .catch(function (error) {
        if (error.name !== 'AbortError') showToast('共有に失敗しました');
      });
    return;
  }
  if (!navigator.clipboard) {
    showToast('この環境では共有に対応していません');
    return;
  }
  navigator.clipboard.writeText(title + '\\n' + url)
    .then(function () { showToast('共有URLをコピーしました'); })
    .catch(function () { showToast('コピーに失敗しました'); });
}
function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  // display:none だとライブリージョンがアクセシビリティツリーから外れ、
  // textContent の更新が支援技術に通知されない。opacity で視覚的にのみ隠す。
  t.classList.remove('opacity-0', 'pointer-events-none');
  t.textContent = msg;
  setTimeout(function () { t.classList.add('opacity-0', 'pointer-events-none'); }, 2000);
}
</script>`
}

// 生成するレシピページ（2階層下）共通のフッター＋GA4スニペット。
// 測定IDは public/js/analytics.js の1箇所で設定する（プレースホルダなら何もしない安全側実装）。
// リダイレクトを廃止した実コンテンツページに載るため、同意バナー＋計測がそのまま機能する。
const PAGE_FOOTER = `  <script src="../../js/shop-links.js"></script>
  <script src="../../js/analytics-config.js"></script>
  <script src="../../js/analytics.js"></script>`


// カード詳細ページ専用の自己完結型Vanilla CSS
function getRepresentativeCard(
  deckCards: DeckCard[],
  deckName: string = '',
  byId: Map<string, CardJson>
): CardJson | null {
  let best: CardJson | null = null
  let maxScore = -1

  const cleanDeckName = (deckName || '')
    .toLowerCase()
    .replace(/[\s・\-_【】『』「」()（）]/g, '')

  // デッキ名から2文字以上の部分文字列キーワードを抽出
  const deckKeywords: string[] = []
  if (cleanDeckName.length >= 2) {
    for (let len = cleanDeckName.length; len >= 2; len--) {
      for (let i = 0; i <= cleanDeckName.length - len; i++) {
        deckKeywords.push(cleanDeckName.substring(i, i + len))
      }
    }
  }

  for (const dc of deckCards) {
    const card = byId.get(dc.id)
    if (!card) continue

    let score = 0
    const rawCardName = card.name || ''
    const cleanCardName = rawCardName.toLowerCase().replace(/[\s・\-_]/g, '')

    // 1. デッキ名との部分一致・最長一致判定
    let matchedKwLen = 0
    for (const kw of deckKeywords) {
      if (cleanCardName.includes(kw)) {
        if (kw.length > matchedKwLen) matchedKwLen = kw.length
      }
    }

    if (matchedKwLen >= 3 || (cleanDeckName.length <= 2 && matchedKwLen >= 2)) {
      score += 1000 + matchedKwLen * 10
    } else if (matchedKwLen === 2) {
      score += 500 + matchedKwLen * 10
    }

    // 2. レアリティ重み付け
    const rarity = card.rarity ?? ''
    const rarityWeights: Record<string, number> = { SR: 50, VR: 40, R: 30, U: 20, C: 10 }
    score += rarityWeights[rarity] ?? 35

    // 3. 採用枚数
    score += (dc.count || 1) * 10

    // 4. タイプ・コスト補正
    const type = card.cardType ?? ''
    if (type.includes('進化')) score += 20
    if (type.includes('クリーチャー')) score += 10
    const cost = Number(card.cost) || 0
    if (cost >= 6) score += 15

    if (score > maxScore) {
      maxScore = score
      best = card
    }
  }

  return best
}

function deckTotal(deckCards: DeckCard[]): number {
  return deckCards.reduce((s, c) => s + (c.count || 0), 0)
}

// デッキ内のカードを画像サムネイル + 名前 + 枚数の静的リストで描画する。
function deckCardListHtml(deckCards: DeckCard[], byId: Map<string, CardJson>): string {
  const items = deckCards
    .map(dc => {
      const card = byId.get(dc.id)
      const name = card?.name ?? dc.name ?? dc.id
      const image = `${IMG_BASE}/${dc.id}.jpg`
      return `    <li class="flex items-center gap-2 bg-white rounded-lg border border-gray-200 p-2">
      <img src="${escapeHtml(image)}" alt="${escapeHtml(name)}" width="40" height="56" class="w-10 rounded" loading="lazy">
      <span class="flex-1 text-sm">${escapeHtml(name)}</span>
      <span class="text-sm font-semibold text-gray-500">×${dc.count || 0}</span>
    </li>`
    })
    .join('\n')
  return `<ul class="grid sm:grid-cols-2 gap-2 mt-4">\n${items}\n  </ul>`
}

/**
 * Generate a deck OGP page (used for both recipes and meta decks).
 * `pathSlug` is the path segment under /recipe/ ; `redirectId` is the rcp-id used in ?recipe=.
 */
function deckPageHtml(opts: {
  pathSlug: string
  redirectId: string
  deckName: string
  cards: DeckCard[]
  civilizations: string[]
  byId: Map<string, CardJson>
  extraDesc?: string
  relatedGuide?: GrowthPage
  commonDetail?: boolean
}): string {
  const { pathSlug, redirectId, deckName, cards, civilizations, byId, extraDesc, relatedGuide } = opts
  const url = `${SITE}/recipe/${pathSlug}/`
  const top = getRepresentativeCard(cards, deckName, byId)
  const total = deckTotal(cards)
  const image = top ? `${IMG_BASE}/${top.id}.jpg` : `${SITE}/ogp.png`

  const title = `${deckName} — デッキレシピ | デュエマ クラシック08`
  const rarityTag = top && top.rarity ? `【${top.rarity}】` : ''
  const topPart = top ? `${rarityTag}${top.name}入り。` : ''
  const civPart = civilizations.length ? `文明: ${civilizations.join('・')}。` : ''
  const desc = `${topPart}${total}枚デッキ。${civPart}${extraDesc ? ` ${extraDesc}` : ''}`
    .replace(/\s+/g, ' ')
    .trim()
  // recipe/{slug}/index.html から SPA トップへは2階層上（相対パス）。
  const appLink = `../../?recipe=${encodeURIComponent(redirectId)}`

  const detailRedirect = opts.commonDetail
    ? `const detail = new URL('../', location.href);
      detail.search = location.search;
      detail.searchParams.set('id', ${jsonLdEscape(JSON.stringify(pathSlug))});
      window.location.replace(detail.href);`
    : `window.location.replace('${escapeHtml(appLink)}');`

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: deckName,
    description: desc,
    image,
    url,
  })

  const civs = civBadges(civilizations)
  const cardList = deckCardListHtml(cards, byId)

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(desc)}">
  <link rel="icon" type="image/png" sizes="192x192" href="../../icons/icon-192.png">
  <link rel="canonical" href="${escapeHtml(url)}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(desc)}">
  <meta property="og:url" content="${escapeHtml(url)}">
  <meta property="og:image" content="${escapeHtml(image)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(desc)}">
  <meta name="twitter:image" content="${escapeHtml(image)}">
  <link rel="stylesheet" href="../../css/tailwind.css">
  <style>${PAGE_STYLE}</style>
  <script type="application/ld+json">
${jsonLdEscape(jsonLd)}
  </script>
  <script>
    if (!/bot|googlebot|crawler|spider|robot|crawling|facebookexternalhit|slurp|flipboard/i.test(navigator.userAgent)) {
      ${detailRedirect}
    }
  </script>
</head>
<body class="bg-gray-50 text-gray-900">
  <main class="max-w-3xl mx-auto px-4 py-8">
    <h1 class="text-2xl font-bold">${escapeHtml(deckName)}</h1>
    <div class="flex flex-wrap items-center gap-1.5 mt-3">
      ${civs}
      <span class="border border-gray-300 rounded-full px-2 py-0.5 text-xs">${total}枚</span>
    </div>
    <div class="flex flex-wrap gap-3 mt-6">
      <a href="${escapeHtml(appLink)}"
         class="inline-block bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg px-4 py-2">アプリで開く（デッキ構築）</a>
      <button type="button" onclick="shareCard()"
         class="inline-block border border-gray-300 hover:bg-gray-100 text-sm font-medium rounded-lg px-4 py-2">共有</button>
      <a href="${escapeHtml(xIntentUrl(title, url))}" target="_blank" rel="noopener"
         class="inline-block bg-black hover:bg-gray-800 text-white text-sm font-medium rounded-lg px-4 py-2">Xで共有</a>
    </div>
    <div class="mt-6 pt-6 border-t border-gray-200">
      <p class="text-xs font-semibold text-gray-600 mb-2 flex items-center justify-between">
        <span>🛒 このデッキのカードを探す</span>
        <span class="text-[10px] text-gray-400 font-normal">一括検索</span>
      </p>
      <div class="grid grid-cols-2 gap-2">
        <a href="https://jp.mercari.com/" data-shop="mercari" data-shop-query="${escapeHtml((deckName || 'クラシック08 デッキ'))}"
           target="_blank" rel="noopener noreferrer"
           onclick="if(window.trackEvent)trackEvent('click_buy_deck',{deck_name:${escapeHtml(JSON.stringify(deckName || ''))},shop:'mercari'})"
           class="text-center py-2 px-3 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium transition-colors">
          メルカリで探す
        </a>
        <a href="https://www.suruga-ya.jp/" data-shop="surugaya" data-shop-query="${escapeHtml((deckName || 'クラシック08 デッキ'))}"
           target="_blank" rel="noopener noreferrer"
           onclick="if(window.trackEvent)trackEvent('click_buy_deck',{deck_name:${escapeHtml(JSON.stringify(deckName || ''))},shop:'surugaya'})"
           class="text-center py-2 px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-medium transition-colors">
          駿河屋で探す
        </a>
      </div>
    </div>
    <h2 class="text-lg font-semibold mt-8">カードリスト</h2>
    ${cardList}${relatedGuide ? `\n    ${renderStaticPageGuideLinks([relatedGuide], '../../')}` : ''}
    <p class="mt-6"><a href="../../" class="text-indigo-600 hover:underline text-sm">デュエルマスターズ クラシック08 データベース トップへ</a></p>
  </main>
  <div id="toast" role="status" aria-live="polite" aria-atomic="true" class="opacity-0 pointer-events-none transition-opacity fixed bottom-8 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white text-sm rounded-lg px-4 py-2 shadow-lg"></div>
  ${shareScript(title, url)}
${PAGE_FOOTER}
</body>
</html>
`
}

async function main() {
  const [cards, recipes, metaDecks, growthInput, staticPolicy, catalog2009]: [
    CardJson[], RecipeJson[], MetaDeckJson[], unknown, { lastPublishedId: number; additionalIds: string[] }, { cards: Card2009[] },
  ] = await Promise.all([
    readFile(CARDS_FILE, 'utf-8').then(JSON.parse),
    readFile(RECIPES_FILE, 'utf-8').then(JSON.parse),
    readFile(META_FILE, 'utf-8').then(JSON.parse),
    readFile(GROWTH_CONTENT_FILE, 'utf-8').then(JSON.parse),
    readFile(STATIC_RECIPE_POLICY_FILE, 'utf-8').then(JSON.parse),
    readFile(CARDS_2009_FILE, 'utf-8').then(JSON.parse),
  ])
  verify2009Catalog(cards, catalog2009.cards)
  const byId = new Map(cards.map(c => [c.id, c]))
  const { pages: growthPages } = validateGrowthPages(growthInput, { cards, recipes })
  const staticRecipeIds = new Set(recipes.filter(recipe =>
    Number(recipe.id.slice(4)) <= staticPolicy.lastPublishedId || staticPolicy.additionalIds.includes(recipe.id),
  ).map(recipe => recipe.id))
  for (const page of growthPages) {
    if (page.featuredRecipeId && !staticRecipeIds.has(page.featuredRecipeId)) {
      throw new Error(`Register the featured recipe in recipe-static-pages.json: ${page.featuredRecipeId}`)
    }
  }
  await writeFile(join(PUBLIC_DIR, 'js/recipe-static-pages.js'),
    `// Generated from data/content/recipe-static-pages.json by build:static-pages.\nwindow.recipeStaticPages = ${jsonLdEscape(JSON.stringify(staticPolicy))};\n`)
  const changedSitemapUrls = new Set<string>()
  const growthChangeFile = join(PUBLIC_DIR, 'data/.growth-pages-changes.json')
  const changedGrowthUrls = await readFile(growthChangeFile, 'utf8')
    .then(value => JSON.parse(value) as unknown)
    .catch(() => [])
  if (Array.isArray(changedGrowthUrls)) {
    for (const url of changedGrowthUrls) {
      if (typeof url === 'string') changedSitemapUrls.add(url)
    }
  }
  await unlink(growthChangeFile).catch(() => undefined)
  const guideByRecipeId = new Map<string, GrowthPage>()
  for (const page of growthPages) {
    if (page.featuredRecipeId) guideByRecipeId.set(page.featuredRecipeId, page)
  }

  // --- recipe pages ---
  let recipePages = 0
  const recipeUrls: string[] = []
  for (const recipe of recipes) {
    if (!/^rcp-\d{4,}$/.test(recipe.id)) throw new Error(`Invalid recipe ID: ${recipe.id}`)
    const relatedGuide = guideByRecipeId.get(recipe.id)
    if (!staticRecipeIds.has(recipe.id)) continue
    const dir = join(PUBLIC_DIR, 'recipe', recipe.id)
    await mkdir(dir, { recursive: true })
    const url = `${SITE}/recipe/${recipe.id}/`
    if (await writeGeneratedHtml(
      join(dir, 'index.html'),
      deckPageHtml({
        pathSlug: recipe.id,
        redirectId: recipe.id,
        deckName: recipe.name || '無題のデッキ',
        cards: recipe.cards || [],
        civilizations: recipe.civilizations ?? [],
        byId,
        extraDesc: recipe.archetype ? `アーキタイプ: ${recipe.archetype}。` : undefined,
        relatedGuide,
        commonDetail: recipe.id === 'rcp-1756',
      }),
    )) {
      changedSitemapUrls.add(url)
    }
    recipeUrls.push(url)
    recipePages++
  }

  // --- meta deck pages ---
  // meta-decks.json には id が無いため meta-{n} を採番する。
  // SPA の ?recipe= は RECIPES（recipes.json）の id しか解決できないため、
  // メタデッキのリダイレクト先は name 一致で対応する recipe があればその id、
  // 無ければトップ（/）へフォールバックする。
  let metaPages = 0
  const metaUrls: string[] = []
  const recipeByName = new Map(recipes.map(r => [r.name, r.id]))
  for (let i = 0; i < metaDecks.length; i++) {
    const deck = metaDecks[i]
    const slug = `meta-${i + 1}`
    const dir = join(PUBLIC_DIR, 'recipe', slug)
    const top = getRepresentativeCard(deck.cards || [], deck.name, byId)
    const matchedRecipeId = recipeByName.get(deck.name)
    // SPA で開ける recipe があればその id、無ければ meta-{n} で直接 SPA のデッキビルダーを開く。
    // recipe/meta-{n}/index.html から SPA トップへは2階層上（相対パス）。
    const appLink = `../../?recipe=${encodeURIComponent(matchedRecipeId || slug)}`
    const url = `${SITE}/recipe/${slug}/`
    const total = deckTotal(deck.cards || [])
    const rarityTag = top && top.rarity ? `【${top.rarity}】` : ''
    const civ = deck.civilization ?? []
    const title = `${deck.name} — メタデッキ | デュエマ クラシック08`
    // OGP description は短く保つ（deck.description は長文なので含めない）。
    const desc = `${top ? `${rarityTag}${top.name}入り。` : ''}${total}枚デッキ。${
      civ.length ? `文明: ${civ.join('・')}。` : ''
    }`
      .replace(/\s+/g, ' ')
      .trim()
    const image = top ? `${IMG_BASE}/${top.id}.jpg` : `${SITE}/ogp.png`
    const jsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: deck.name,
      description: desc,
      image,
      url,
    })
    const civs = civBadges(civ)
    const cardList = deckCardListHtml(deck.cards || [], byId)
    const descBlock = deck.description
      ? `<p class="mt-4 text-sm leading-relaxed text-gray-800 whitespace-pre-wrap">${escapeHtml(deck.description)}</p>`
      : ''
    const html = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(desc)}">
  <link rel="icon" type="image/png" sizes="192x192" href="../../icons/icon-192.png">
  <link rel="canonical" href="${escapeHtml(url)}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(desc)}">
  <meta property="og:url" content="${escapeHtml(url)}">
  <meta property="og:image" content="${escapeHtml(image)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(desc)}">
  <meta name="twitter:image" content="${escapeHtml(image)}">
  <link rel="stylesheet" href="../../css/tailwind.css">
  <style>${PAGE_STYLE}</style>
  <script type="application/ld+json">
${jsonLdEscape(jsonLd)}
  </script>
  <script>
    if (!/bot|googlebot|crawler|spider|robot|crawling|facebookexternalhit|slurp|flipboard/i.test(navigator.userAgent)) {
      window.location.replace('${escapeHtml(appLink)}');
    }
  </script>
</head>
<body class="bg-gray-50 text-gray-900">
  <main class="max-w-3xl mx-auto px-4 py-8">
    <h1 class="text-2xl font-bold">${escapeHtml(deck.name)}</h1>
    <div class="flex flex-wrap items-center gap-1.5 mt-3">
      ${civs}
      <span class="border border-gray-300 rounded-full px-2 py-0.5 text-xs">${total}枚</span>
      <span class="border border-gray-300 rounded-full px-2 py-0.5 text-xs">メタデッキ</span>
    </div>
    ${descBlock}
    <div class="flex flex-wrap gap-3 mt-6">
      <a href="${escapeHtml(appLink)}"
         class="inline-block bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg px-4 py-2">アプリで開く（デッキ構築）</a>
      <button type="button" onclick="shareCard()"
         class="inline-block border border-gray-300 hover:bg-gray-100 text-sm font-medium rounded-lg px-4 py-2">共有</button>
      <a href="${escapeHtml(xIntentUrl(title, url))}" target="_blank" rel="noopener"
         class="inline-block bg-black hover:bg-gray-800 text-white text-sm font-medium rounded-lg px-4 py-2">Xで共有</a>
    </div>
    <div class="mt-6 pt-6 border-t border-gray-200">
      <p class="text-xs font-semibold text-gray-600 mb-2 flex items-center justify-between">
        <span>🛒 このメタデッキのカードを探す</span>
        <span class="text-[10px] text-gray-400 font-normal">一括検索</span>
      </p>
      <div class="grid grid-cols-2 gap-2">
        <a href="https://jp.mercari.com/" data-shop="mercari" data-shop-query="${escapeHtml(deck.name)}"
           target="_blank" rel="noopener noreferrer"
           onclick="if(window.trackEvent)trackEvent('click_buy_deck',{deck_name:${escapeHtml(JSON.stringify(deck.name))},shop:'mercari',is_meta:true})"
           class="text-center py-2 px-3 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium transition-colors">
          メルカリで探す
        </a>
        <a href="https://www.suruga-ya.jp/" data-shop="surugaya" data-shop-query="${escapeHtml(deck.name)}"
           target="_blank" rel="noopener noreferrer"
           onclick="if(window.trackEvent)trackEvent('click_buy_deck',{deck_name:${escapeHtml(JSON.stringify(deck.name))},shop:'surugaya',is_meta:true})"
           class="text-center py-2 px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-medium transition-colors">
          駿河屋で探す
        </a>
      </div>
    </div>
    <h2 class="text-lg font-semibold mt-8">カードリスト</h2>
    ${cardList}
    <p class="mt-6"><a href="../../" class="text-indigo-600 hover:underline text-sm">デュエルマスターズ クラシック08 データベース トップへ</a></p>
  </main>
  <div id="toast" role="status" aria-live="polite" aria-atomic="true" class="opacity-0 pointer-events-none transition-opacity fixed bottom-8 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white text-sm rounded-lg px-4 py-2 shadow-lg"></div>
  ${shareScript(title, url)}
${PAGE_FOOTER}
</body>
</html>
`
    await mkdir(dir, { recursive: true })
    if (await writeGeneratedHtml(join(dir, 'index.html'), html)) changedSitemapUrls.add(url)
    metaUrls.push(url)
    metaPages++
  }

  // robots.txt
  const robots = `User-agent: *
Allow: /
Sitemap: ${SITE}/sitemap.xml
`
  await writeFile(join(PUBLIC_DIR, 'robots.txt'), robots)

  // sitemap.xml（レシピ・メタデッキ・ガイドを一括生成）
  const today = new Date().toISOString().slice(0, 10)
  const previousSitemap = await readFile(join(PUBLIC_DIR, 'sitemap.xml'), 'utf8').catch(() => '')
  const previousLastModified = extractSitemapLastModified(previousSitemap)
  const sitemapEntry = (url: string): string =>
    `  <url><loc>${escapeXml(url)}</loc><lastmod>${changedSitemapUrls.has(url) ? today : previousLastModified.get(url) ?? today}</lastmod></url>`
  const urls = [
    sitemapEntry(`${SITE}/`),
    ...recipeUrls.map(sitemapEntry),
    ...metaUrls.map(sitemapEntry),
    ...growthSitemapUrls(growthPages, SITE).map(sitemapEntry),
  ]
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`
  await writeFile(join(PUBLIC_DIR, 'sitemap.xml'), sitemap)

  console.log(`Recipe pages : ${recipePages}`)
  console.log(`Meta pages   : ${metaPages}`)
  console.log(`Growth URLs  : ${growthPages.length + 1}`)
  console.log(`robots.txt   : ${join(PUBLIC_DIR, 'robots.txt')}`)
  console.log(`sitemap.xml  : ${join(PUBLIC_DIR, 'sitemap.xml')} (${urls.length} urls)`)
}

main().catch(e => { console.error(e); process.exit(1) })
