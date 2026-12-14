/**
 * Build script: generate public/js/analytics-config.js from an environment variable.
 *
 * 測定IDをリポジトリのソースに直書きしないため、GA4 測定ID は
 * 環境変数 GA_MEASUREMENT_ID からビルド時に注入する。
 * 出力ファイル public/js/analytics-config.js は .gitignore 対象で追跡しない。
 *
 * GA_MEASUREMENT_ID 未設定なら空値を書き出す（→ analytics.js が完全ノーオペ）。
 *
 * Usage: npm run build:analytics-config [-- --require-measurement-id]
 */

import { writeFile, mkdir } from 'fs/promises'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

// ローカル実行時は .env を process.env へ読み込む。
// CI（deploy.yml）には .env が無く process.loadEnvFile は throw するため握りつぶす。
// その場合は CI が渡す process.env.GA_MEASUREMENT_ID をそのまま使う。
try {
  process.loadEnvFile?.('.env')
} catch {
  /* .env が無い環境（CI等）は正常。注入済みの process.env を使う */
}

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = join(__dirname, '../public/js')
const OUT_FILE = join(OUT_DIR, 'analytics-config.js')

const configuredId = (process.env.GA_MEASUREMENT_ID ?? '').trim()
const PLACEHOLDER = 'G-XXXXXXXXXX'
const required = process.argv.includes('--require-measurement-id')
const disabled = (process.env.GA_ANALYTICS_DISABLED ?? '').trim()

if (required && disabled !== '' && disabled !== 'true' && disabled !== 'false') {
  throw new Error('GA_ANALYTICS_DISABLED には true または false を指定してください。')
}

const id = disabled === 'true' ? '' : configuredId
const problem = !id ? '設定されていません'
  : id === PLACEHOLDER ? 'プレースホルダーのままです'
  : !/^G-[A-Z0-9]+$/.test(id) ? 'GA4の測定ID形式（G- に続く英大文字と数字）に一致しません'
  : null

if (required && disabled !== 'true' && problem) {
  throw new Error(`GA_MEASUREMENT_ID が${problem}。`)
}
if (id && problem && id !== PLACEHOLDER) {
  console.warn(`[build-analytics-config] 警告 GA_MEASUREMENT_ID が${problem}。`)
}

// JSON.stringify で文字列化しつつ、<script> の途中終了を防ぐため < / を退避する（多層防御）。
const idLiteral = JSON.stringify(id).replace(/</g, '\\u003c').replace(/\//g, '\\/')
const content = `// 自動生成ファイル（scripts/build-analytics-config.ts）。手で編集しない。
// GA4測定ID。ビルド時に env GA_MEASUREMENT_ID から注入される。未設定なら空 → 計測ノーオペ。
window.__GA_ID__ = ${idLiteral};
`

await mkdir(OUT_DIR, { recursive: true })
await writeFile(OUT_FILE, content)

console.log(
  disabled === 'true' ? 'analytics-config.js: GA_ANALYTICS_DISABLED により計測は無効'
    : id ? 'analytics-config.js: GA_MEASUREMENT_ID を注入しました'
    : 'analytics-config.js: GA_MEASUREMENT_ID 未設定 → 空値（計測は無効）'
)
