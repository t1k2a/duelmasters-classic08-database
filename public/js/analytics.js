/**
 * Google Analytics 4 + 同意バナー（共通スニペット）。
 *
 * SPA(public/index.html) と、scripts/build-card-pages.ts が生成する
 * カード/レシピ個別ページの両方から読み込まれる。
 *
 * 方針:
 *   - 測定IDはソースに直書きしない。ビルド時に env(GA_MEASUREMENT_ID) から生成される
 *     js/analytics-config.js が window.__GA_ID__ にセットした値を読む。
 *   - 未設定（空 or プレースホルダ）なら gtag を読み込まず、バナーも出さず、何もしない。
 *   - gtag.js の読み込み・送信は「同意後のみ」。初回は同意バナーを表示し、
 *     選択を localStorage に保存。拒否時は一切トラッキングしない。再訪問時はバナーを出さない。
 *   - IP匿名化など、プライバシー配慮のデフォルトを付与する。
 *   - window.trackEvent(eventName, params) で安全にカスタムイベントを送信可能。
 *
 * ★測定IDの設定方法: 環境変数 GA_MEASUREMENT_ID を設定して `npm run build:analytics-config`
 *   （build にも組込み済み）を実行すると js/analytics-config.js が生成される。
 *   このファイルは .gitignore 対象でリポジトリには追跡されない。
 */
(function () {
  'use strict'

  // 測定IDは js/analytics-config.js（ビルド時に env から生成、gitignore対象）が
  // window.__GA_ID__ にセットする。ソースには直書きしない。
  const MEASUREMENT_ID = (typeof window !== 'undefined' && window.__GA_ID__) || ''
  const PLACEHOLDER = 'G-XXXXXXXXXX'
  const CONSENT_KEY = 'ga-consent' // 'granted' | 'denied'
  const query = new URLSearchParams(window.location.search)
  const reportedReasons = new Set()
  function debugReason(reason) {
    if (query.get('analytics_debug') !== '1' || reportedReasons.has(reason)) return
    reportedReasons.add(reason)
    console.warn('[Analytics]', reason)
  }

  // 検証用の計測停止は、アプリ・カード・レシピの画面を移動しても同じタブ内で維持する。
  // ?analytics=on は停止指定だけを解除し、同意やローカルアクセスの除外条件は変えない。
  // 保存先やURLを読み書きできない場合は、安全のため計測を停止する。
  const TEST_TRAFFIC_KEY = 'ga-test-traffic'
  const TEST_TRAFFIC_PROBE_KEY = 'ga-test-traffic-probe'
  function testTrafficReason(mode) {
    try {
      const hostname = window.location.hostname.toLowerCase().replace(/\.$/, '')
      if (mode === 'off') sessionStorage.setItem(TEST_TRAFFIC_KEY, 'off')
      if (mode === 'on') sessionStorage.removeItem(TEST_TRAFFIC_KEY)
      if (hostname === 'localhost' || /\.localhost$/.test(hostname) ||
        /^127\./.test(hostname) || hostname === '[::1]' || hostname === '::1') return 'local-host'
      if (sessionStorage.getItem(TEST_TRAFFIC_KEY) === 'off') return 'analytics-off'

      // 停止指定を前のページで保存できなかった場合に備え、遷移先でも書き込みを確認する。
      sessionStorage.setItem(TEST_TRAFFIC_PROBE_KEY, '1')
      sessionStorage.removeItem(TEST_TRAFFIC_PROBE_KEY)
      return null
    } catch (e) {
      return 'session-storage-unavailable'
    }
  }
  const testTraffic = testTrafficReason(query.get('analytics'))
  let disabledReason = testTraffic || (!MEASUREMENT_ID || MEASUREMENT_ID === PLACEHOLDER ? 'measurement-id-missing' : null)

  function getConsent() {
    try {
      const consent = localStorage.getItem(CONSENT_KEY)
      return consent === 'granted' || consent === 'denied' ? consent : null
    } catch {
      return 'unavailable'
    }
  }

  function setConsent(v) {
    try {
      if (v === null) localStorage.removeItem(CONSENT_KEY)
      else localStorage.setItem(CONSENT_KEY, v)
      return true
    } catch {
      debugReason('consent-storage-write-failed')
      return false
    }
  }

  function consentReason(consent) {
    if (consent === 'unavailable') return 'consent-storage-unavailable'
    return consent === 'denied' ? 'consent-denied' : 'consent-unset'
  }

  const settings = document.getElementById('ga-consent-settings')
  if (settings) {
    const state = document.getElementById('ga-consent-state')
    const error = document.getElementById('ga-consent-settings-error')

    function renderConsent() {
      const consent = getConsent()
      if (consent === 'unavailable') debugReason(consentReason(consent))
      state.textContent = {
        granted: '同意済み',
        denied: '拒否済み',
        unavailable: '確認できません',
      }[consent] || '未設定'
    }

    settings.addEventListener('click', event => {
      const choice = event.target.closest('button[data-consent]')?.dataset.consent
      if (!choice) return
      error.textContent = setConsent(choice === 'reset' ? null : choice)
        ? '' : '同意設定を保存できませんでした。ブラウザの設定を確認してください。'
      renderConsent()
    })
    window.addEventListener('storage', event => {
      if (event.key === CONSENT_KEY || event.key === null) renderConsent()
    })
    renderConsent()
    return
  }

  // クエリ・ハッシュ・動的タイトルは手動イベントと初期configに渡さない。
  // 拡張計測の自動イベントはGA管理画面側の確認も必要（docs参照）。
  function safePageContext() {
    let pageLocation = 'https://t1k2a.github.io/duelmasters-classic08-database/'
    let pageReferrer = ''
    try {
      const url = new URL(window.location.href)
      if (url.origin === 'https://t1k2a.github.io' &&
          url.pathname.startsWith('/duelmasters-classic08-database/')) {
        pageLocation = url.origin + url.pathname
      }
      if (document.referrer) pageReferrer = new URL(document.referrer).origin + '/'
    } catch (e) { /* URL不明時は固定値を使用する。 */ }
    return { page_location: pageLocation, page_referrer: pageReferrer,
      page_title: 'デュエマ クラシック08 データベース' }
  }

  // 直接呼び出す購買リンク等にも許可リストを適用。名称・自由入力は捨てる。
  function analyticsEventParams(eventName, params) {
    const source = params && typeof params === 'object' ? params : {}
    if (eventName === 'panel_view') {
      return PANEL_NAMES.has(source.panel_name) ? { panel_name: source.panel_name } : null
    }
    if (eventName === 'click_buy_card' || eventName === 'click_buy_deck') {
      if (!['surugaya', 'mercari', 'ka-nabell'].includes(source.shop)) return null
      const clean = { shop: source.shop }
      if (typeof source.card_id === 'string' && /^[a-z0-9-]{1,80}$/i.test(source.card_id)) clean.card_id = source.card_id
      if (Number.isInteger(source.card_count) && source.card_count >= 1 && source.card_count <= 40) clean.card_count = source.card_count
      return clean
    }
    return growthEventParams(eventName, source)
  }

  // カスタムイベント送信用のグローバル関数
  window.trackEvent = function (eventName, params) {
    try {
      if (disabledReason) return debugReason(disabledReason)
      const consent = getConsent()
      if (consent !== 'granted') return debugReason(consentReason(consent))
      if (typeof window.gtag !== 'function') return debugReason('tag-unavailable')
      const clean = analyticsEventParams(eventName, params)
      if (clean === null) return debugReason('invalid-event')
      const context = eventName === 'panel_view'
        ? { page_location: 'https://t1k2a.github.io/duelmasters-classic08-database/', page_referrer: '', page_title: 'デュエマ クラシック08 データベース' }
        : safePageContext()
      window.gtag('event', eventName, { ...clean, ...context })
      return true
    } catch {
      debugReason('event-send-failed')
    }
  }

  // 成長ファネル用イベントは、名前や自由入力を送らないよう
  // イベントごとの許可パラメータだけに正規化する。
  const GROWTH_EVENT_PARAMS = {
    view_card_detail: ['card_id'],
    card_co_adoption_view: ['card_id'],
    card_co_adoption_click: ['card_id', 'candidate_card_id'],
    add_to_deck: ['card_id', 'card_count'],
    copy_deck: ['content_id', 'card_count', 'entry_point'],
    content_cta_click: ['content_id', 'destination_type'],
    deck_complete: ['card_count'],
    share_deck: ['method', 'card_count'],
    pwa_install_prompt: [],
    pwa_install: [],
  }
  const GROWTH_SHARE_METHODS = ['x', 'web_share', 'image_download']
  const GROWTH_DESTINATION_TYPES = ['deck_builder']

  /**
   * Build a new allowlisted payload without forwarding names or free-form input.
   * Unknown fields and invalid optional values are omitted; unknown events or
   * missing/invalid required values return null so callers suppress the event.
   * This validates payloads only; trackEvent applies the separate consent check.
   * @param {string} eventName Growth event defined in GROWTH_EVENT_PARAMS.
   * @param {object} params Untrusted event parameters; non-objects use an empty payload.
   * @returns {object|null} Sanitized parameters, or null when the event must be dropped.
   */
  function growthEventParams(eventName, params) {
    if (!Object.prototype.hasOwnProperty.call(GROWTH_EVENT_PARAMS, eventName)) return null
    const allowed = GROWTH_EVENT_PARAMS[eventName]
    if (!allowed) return null
    const source = params && typeof params === 'object' ? params : {}
    const clean = {}
    for (let i = 0; i < allowed.length; i += 1) {
      const key = allowed[i]
      const value = source[key]
      if ((key === 'card_id' || key === 'content_id' || key === 'candidate_card_id') && typeof value === 'string' && /^[a-z0-9-]{1,80}$/i.test(value)) {
        clean[key] = value
      } else if (key === 'entry_point' && (value === 'recipe_list' || value === 'recipe_url')) {
        clean[key] = value
      } else if (key === 'method' && GROWTH_SHARE_METHODS.indexOf(value) !== -1) {
        clean[key] = value
      } else if (key === 'destination_type' && GROWTH_DESTINATION_TYPES.indexOf(value) !== -1) {
        clean[key] = value
      } else if (key === 'card_count' && Number.isInteger(value) && value >= 1 && value <= 40) {
        clean[key] = value
      }
    }
    if ((eventName === 'view_card_detail' || eventName === 'card_co_adoption_view') && !clean.card_id) return null
    if (eventName === 'card_co_adoption_click' && (!clean.card_id || !clean.candidate_card_id)) return null
    if (eventName === 'add_to_deck' && (!clean.card_id || !clean.card_count)) return null
    if (eventName === 'copy_deck' && !clean.content_id) return null
    if (eventName === 'content_cta_click' && (!clean.content_id || !clean.destination_type)) return null
    if (eventName === 'deck_complete' && clean.card_count !== 40) return null
    if (eventName === 'share_deck' && (!clean.method || !clean.card_count)) return null
    return clean
  }

  window.trackGrowthEvent = function (eventName, params) {
    const clean = growthEventParams(eventName, params)
    if (clean === null) return debugReason('invalid-event')
    return window.trackEvent(eventName, clean)
  }

  // 画面名は固定値のみ。URL・参照元・タイトルに自由入力が混ざるのを防ぐ。
  const PANEL_NAMES = new Set(['search', 'deck', 'recipe', 'card_detail'])
  window.trackPanelView = function (panelName) {
    return window.trackEvent('panel_view', { panel_name: panelName }) === true
  }

  const sentOnce = new Set()
  window.trackEventOnce = function (key, eventName, params) {
    if (typeof key !== 'string' || !key || sentOnce.has(key)) return
    const clean = growthEventParams(eventName, params)
    if (clean === null) return debugReason('invalid-event')
    sentOnce.add(key)
    window.trackEvent(eventName, clean)
  }

  // 未設定（空 or プレースホルダ）なら安全側で何もしない。バナーもタグも出さない。
  if (disabledReason) {
    debugReason(disabledReason)
    return
  }

  // このスクリプト自身の src からサイトのベースパスを導出する。
  // GitHub Pages のサブパス配信でも、各ページの階層差に依存せずリンクできる。
  const self = document.currentScript
  const base = self ? self.src.replace(/js\/analytics\.js.*$/, '') : ''
  const PRIVACY_URL = base + 'privacy/'
  const DISABLE_KEY = 'ga-disable-' + MEASUREMENT_ID

  // 同意後にのみ gtag.js を読み込んで初期化する。
  function loadGtag() {
    if (disabledReason || getConsent() !== 'granted' || window.__gaLoaded) return
    window.__gaLoaded = true

    const s = document.createElement('script')
    s.async = true
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(MEASUREMENT_ID)
    s.addEventListener('error', () => debugReason('tag-load-failed'), { once: true })
    document.head.appendChild(s)

    window.dataLayer = window.dataLayer || []
    window.gtag = function () { window.dataLayer.push(arguments) }
    window.gtag('js', new Date())
    window.gtag('config', MEASUREMENT_ID, {
      ...safePageContext(),
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    })
    window.dispatchEvent(new Event('analytics-consent-granted'))
  }

  function removeBanner() {
    const el = document.getElementById('ga-consent-banner')
    if (el) el.remove()
  }

  function showBanner() {
    if (document.getElementById('ga-consent-banner')) return
    const banner = document.createElement('div')
    banner.id = 'ga-consent-banner'
    banner.className =
      'fixed bottom-0 inset-x-0 z-[60] bg-gray-900 text-white text-sm px-4 py-3 shadow-lg'
    banner.innerHTML =
      '<div class="max-w-3xl mx-auto flex flex-col sm:flex-row sm:items-center gap-3">' +
      '<p class="flex-1 leading-relaxed">' +
      'このサイトではアクセス解析に Google Analytics 4 を使用します（Cookie利用）。' +
      '<a href="' + PRIVACY_URL + '" class="underline text-indigo-300 hover:text-indigo-200">プライバシーポリシー</a>' +
      '<span id="ga-consent-banner-error" role="alert" class="block"></span>' +
      '</p>' +
      '<div class="flex gap-2 shrink-0">' +
      '<button id="ga-consent-accept" class="bg-indigo-600 hover:bg-indigo-700 rounded-lg px-4 py-1.5 font-medium">同意する</button>' +
      '<button id="ga-consent-reject" class="border border-gray-500 hover:bg-gray-800 rounded-lg px-4 py-1.5">拒否する</button>' +
      '</div></div>'
    document.body.appendChild(banner)

    function saveBannerConsent(consent) {
      if (!setConsent(consent)) {
        document.getElementById('ga-consent-banner-error').textContent = '同意設定を保存できませんでした。'
        return
      }
      syncConsent()
    }
    document.getElementById('ga-consent-accept').addEventListener('click', () => saveBannerConsent('granted'))
    document.getElementById('ga-consent-reject').addEventListener('click', () => saveBannerConsent('denied'))
  }

  function syncConsent() {
    const consent = getConsent()
    const wasDisabled = window[DISABLE_KEY] === true
    const inactiveReason = disabledReason || (consent === 'granted' ? null : consentReason(consent))
    // 既に読み込まれた Google タグの自動計測にも、別タブでの同意変更を反映する。
    window[DISABLE_KEY] = Boolean(inactiveReason)
    if (!inactiveReason) {
      removeBanner()
      if (!window.__gaLoaded) loadGtag()
      else if (wasDisabled) window.dispatchEvent(new Event('analytics-consent-granted'))
    } else {
      debugReason(inactiveReason)
      if (!disabledReason && consent === null) showBanner()
      else removeBanner()
    }
  }

  window.addEventListener('storage', event => {
    if (event.key === CONSENT_KEY || event.key === null) syncConsent()
  })
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return
    disabledReason = testTrafficReason()
    syncConsent()
  })

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncConsent)
  } else {
    syncConsent()
  }
})()
