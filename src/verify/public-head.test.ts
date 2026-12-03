import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { load } from 'cheerio'

const publicDir = new URL('../../public/', import.meta.url)
const site = new URL('https://t1k2a.github.io/duelmasters-classic08-database/')
const favicon = 'icons/icon-192.png'

function readHead(page: string) {
  const $ = load(readFileSync(new URL(page, publicDir), 'utf8'))
  return $('head')
}

const pages = [
  '',
  'meta.html',
  'regulations.html',
  'privacy/',
  'guides/',
  'guide/classic08-getting-started/',
  'deck-guide/bolmeteus-control/',
  'card/dm01-001/',
  'recipe/rcp-0001/',
  'recipe/meta-1/',
]

for (const route of pages) {
  test(`favicon resolves from /${route}`, () => {
    const page = route === '' || route.endsWith('/') ? `${route}index.html` : route
    const link = readHead(page).find('link[rel="icon"]')
    assert.equal(link.length, 1)
    const href = link.attr('href')
    assert.ok(href)
    assert.equal(link.attr('type'), 'image/png')
    for (const base of [site, new URL('https://example.test/')]) {
      for (const path of [route, page]) {
        assert.equal(new URL(href, new URL(path, base)).href, new URL(favicon, base).href)
      }
    }
    assert.ok(readFileSync(new URL(favicon, publicDir)).length > 0)
  })
}

for (const page of ['meta.html', 'regulations.html']) {
  test(`${page} advertises its own title, description and URL for sharing`, () => {
    const head = readHead(page)
    const title = head.find('title').text()
    const description = head.find('meta[name="description"]').attr('content')
    const pageUrl = new URL(page, site).href
    const image = new URL('ogp.png', site).href
    assert.ok(title.trim())
    assert.ok(description?.trim())
    assert.equal(head.find('link[rel="canonical"]').attr('href'), pageUrl)
    const expected = {
      'property="og:type"': 'website',
      'property="og:title"': title,
      'property="og:description"': description,
      'property="og:url"': pageUrl,
      'property="og:image"': image,
      'name="twitter:card"': 'summary_large_image',
      'name="twitter:title"': title,
      'name="twitter:description"': description,
      'name="twitter:image"': image,
    }
    for (const [attribute, content] of Object.entries(expected)) {
      const tag = head.find(`meta[${attribute}]`)
      assert.equal(tag.length, 1, attribute)
      assert.equal(tag.attr('content'), content, attribute)
    }
    assert.ok(readFileSync(new URL('ogp.png', publicDir)).length > 0)
  })
}

test('card sharing still uses the individual card image', () => {
  const head = readHead('card/dm01-001/index.html')
  const image = 'https://dm.takaratomy.co.jp/wp-content/card/cardimage/dm01-001.jpg'
  assert.equal(head.find('meta[property="og:image"]').attr('content'), image)
  assert.equal(head.find('meta[name="twitter:image"]').attr('content'), image)
})
