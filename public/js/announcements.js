(() => {
  'use strict'

  const disclosure = document.getElementById('siteAnnouncements')
  if (!disclosure) return
  const summary = disclosure.querySelector('summary')
  const list = disclosure.querySelector('ul')

  function parseAnnouncement(entry) {
    if (!entry || typeof entry.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) ||
        typeof entry.title !== 'string' || !entry.title.trim() ||
        typeof entry.description !== 'string' || !entry.description.trim() ||
        typeof entry.link !== 'string' || !entry.link.trim()) return null

    const date = new Date(entry.date + 'T00:00:00Z')
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== entry.date) return null

    try {
      const url = new URL(entry.link, document.baseURI)
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        return { date: entry.date, title: entry.title.trim(), description: entry.description.trim(), href: url.href }
      }
    } catch {
      // URLを解釈できない項目は一覧から除く。
    }
    return null
  }

  function announcementItem(entry) {
    const item = document.createElement('li')
    const date = document.createElement('time')
    date.dateTime = entry.date
    date.textContent = entry.date.replaceAll('-', '/')

    const link = document.createElement('a')
    link.href = entry.href
    link.textContent = entry.title

    const description = document.createElement('p')
    description.textContent = entry.description
    item.append(date, link, description)
    return item
  }

  fetch('./data/announcements.json')
    .then(response => response.ok ? response.json() : null)
    .then(data => {
      if (!Array.isArray(data)) return
      const latest = data.map(parseAnnouncement).filter(Boolean)
        .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3)
      if (!latest.length) return

      list.replaceChildren(...latest.map(announcementItem))
      disclosure.hidden = false

      document.addEventListener('click', event => {
        if (disclosure.open && !disclosure.contains(event.target)) disclosure.open = false
      })
      disclosure.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !disclosure.open) return
        event.preventDefault()
        disclosure.open = false
        summary.focus()
      })
    })
    .catch(() => { /* お知らせが取得できない場合は入口を非表示にする。 */ })
})()
