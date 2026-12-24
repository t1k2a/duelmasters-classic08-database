# デュエル・マスターズ クラシック08 データベース

デュエル・マスターズ **クラシック08環境** のカード検索・デッキ構築・メタ分析ができる静的Webデータベースです。**2,251種類** のカードを収録しています（2026-10-03確認）。収録範囲の欠落・再録の扱いは[カード収録監査](docs/data/card-coverage-audit-2026-10-03.md)を参照してください。

🔗 **デモ:** https://t1k2a.github.io/duelmasters-classic08-database/

![トップページ](docs/screenshots/top.png)

> ⚠️ 本プロジェクトは非営利のファンメイドであり、株式会社タカラトミー様および関係各社とは一切関係ありません。カード情報・画像の権利はすべて権利者に帰属します。

## 主な機能

- **カード検索** — 2,251種類（2026-10-03確認）を文明（光/水/闇/火/自然）・種類・コスト・種族・パック・パワー・レアリティ・特殊能力で絞り込み。名前/テキストのインクリメンタル検索とハイライト対応。リスト/グリッドの表示切替。
- **カード詳細** — 共有リンク（`/?id=dm01-001`）を開くと、検索画面上のモーダルにカード画像や詳細を表示。
- **デッキビルダー** — カードを選んで40枚デッキを組み立て。
- **デッキレシピ推薦** — カード詳細から、そのカードを採用している実戦レシピを推薦表示。関連カードも提示。
- **メタデッキTier表** — クラシック08環境の主要メタデッキ（ボルメテウスコントロール / 天門 / サバキストライク / 除去サファイア / ネクラコントロール）を解説。
- **今日の1枚** — 日替わりでカードをピックアップ。

![メタデッキページ](docs/screenshots/meta.png)

## 使い方

### オンライン

ブラウザで [デモサイト](https://t1k2a.github.io/duelmasters-classic08-database/) を開くだけで利用できます。

### ローカルで動かす

```bash
# 依存をインストール
npm install

# 静的サイトをビルド（cards.json と個別カードページを生成）
npm run build

# public/ をローカルサーバで配信
npm run serve
# → http://localhost:3000 などで開く
```

`data/raw/` がない環境で、追跡済み `public/cards.json` を使って全ページ生成を検証する場合は、`BUILD_REUSE_CARDS_JSON=true npm run build` を実行できます。この明示モードでは既存カタログの形式を検証し、`cards.json` を書き換えず再利用します。raw HTMLは存在しても読み込まないため、再取り込みやカード収録の完全性の検証にはなりません。不正・空・欠損カタログでは失敗します。通常の `npm run build` は従来どおり完全な `data/raw/` が必要です。ビルドはその他の `public/` 生成物を更新するため、検証用コピーでの実行を推奨します。

### カードと収録版の更新

サイトとPythonのRAGは `public/cards.json` を共有します。同名カードをまとめた親の `id` は既存のサイト用IDです。版を指定するときは `printings[]` の `printingId` で特定し、その版の `text` と `rarity` を使います。効果が `null` の版に親の効果は補いません。

- 以前のキャッシュに公式の空ページが残っている場合は、初回に `npx tsx scripts/quarantine-empty-pages.ts` を実行します。既知の空ページだけをセット別に `data/raw-empty/` へ退避します。再取得と退避が同じファイルで競合すると、後からロックを取得しようとした処理が停止します。強制終了で `*.html.lock` が残った場合は、取得・退避処理の停止を確認して該当する空のロックディレクトリを削除し、再実行してください。
- 取得時は通信失敗や一時的なHTTPエラーを最大3回再試行します。失敗したIDを記録して次へ進み、5件連続で失敗した場合は中断します。失敗があれば終了コードは非ゼロです。`MAX_ID`（SR枠は `MAX_SR`）が対象セットの既知の最終番号を下回ると、そのセットの探索開始前にエラーになります。
- `npx tsx scripts/build-json.ts` はHTMLを解析し、収録版の重複・矛盾・欠落を検証してからカタログを置き換えます。再利用モードでも既知の収録版を検証します。検証対象を追加するときは `src/verify/printing-coverage.ts` の期待値も更新してください。DMCとプロモについては確認済みの番号のみを対象としています。
- `python3 -m rag.printings` で収録版総数を確認できます。Pythonテストは `python3 -m unittest discover -s rag/tests` で実行します。

> 📝 静的レシピページ（`public/recipe/`）と `sitemap.xml` は CI ではビルドされません。データ更新時は `npm run build:static-pages` でローカル生成し、`public/` ごとコミットしてください。

## 本人用 GA4 レポート

GA4 レポートは本人の端末でのみ生成し、Git 除外済みの `.private-reports/` に保存します。公開 Actions での定期取得、Summary・artifact・main への保存は行いません。自動の非公開配送は未確立です。

`npm run ga4:report:mock` は合成データのローカル検証、`npm run ga4:report` は既存の認証設定を使う明示的な実測取得です。[ローカル生成・保存手順](docs/ga4-private-report.md) と [確認スキル](.agents/skills/ga4-report/SKILL.md) を参照してください。過去の公開レポートはこの変更では削除・非公開化しません。
## 技術スタック

スクレイピングで収集したデータを正規化し、静的サイトとして GitHub Pages に配信するパイプライン構成です。

| レイヤー | 使用技術 |
|---|---|
| スクレイピング | TypeScript / Playwright / Cheerio |
| データ整形・永続化 | Prisma / PostgreSQL（Docker Compose）|
| ビルド | tsx（`scripts/build-json.ts`・`scripts/build-static-pages.ts`）|
| フロントエンド | 静的HTML + Tailwind CSS（CDN）+ バニラJS |
| 配信 | GitHub Pages（`public/`）|
| E2E / 検証 | Playwright（`scripts/e2e.mjs`・`npm run test:e2e`）|

```
スクレイピング (src/scraper) → DB/JSON整形 (Prisma, scripts/build-json.ts)
   → 静的ページ生成 (scripts/build-static-pages.ts) → public/ → GitHub Pages
```

### 主なディレクトリ

```
public/        配信される静的サイト（index.html / meta.html / recipe/ / *.json）
src/scraper/   カード・デッキレシピのスクレイパー
src/api/       検索API・CLI（ローカル開発用）
scripts/       JSON/カードページのビルド、E2E、OGP・スクショ生成
prisma/        スキーマ・マイグレーション・シード
data/          スクレイピング元データ・シード
```

## データ検証・品質保証

データの正確性と完全性を担保するため、各種検証スクリプトが用意されています：

```bash
# 全セット（DM-01〜DM-30）のカード完全性検証（実績: 全60系列・2,310ページ 100% OK）
npm run verify:sets

# クラシック08対象カードプールのスコープ判定検証（実績: 16,813件のレシピ分類 100% 判定完了）
npm run verify:pool

# データ整合性フェーズ3検証（※要PostgreSQL起動）
npm run verify
```

> 💡 `npm run verify` はローカルDBのカードデータを検査するため、事前に `.env` の準備と `npm run db:up`（および `npm run migrate`）によるPostgreSQL起動が必要です。

### 文明別のカード件数を集計する

リポジトリのルートで次のコマンドを実行すると、Python 3 で `public/cards.json` を読み込み、総件数と文明別件数を表示できます。元データは読み取り専用です。

```bash
python3 scripts/python/count_civilizations.py
```

- 総件数はカードID単位で数えます。同じ名前のカードでも、IDが異なれば別々に数えます。
- 文明別では、カード1枚を所属する各文明に1回ずつ数えます。たとえば火／自然のカードは総件数では1件、文明別では火と自然にそれぞれ1件です。多色カードがあるため、文明別件数の合計は総件数を上回ることがあります。
- 同じカードIDが複数行にある場合は、集計結果を表示する前に該当IDを含むエラーで終了します。

集計と重複検知のテストは次のコマンドで実行できます。

```bash
python3 -m unittest discover -s scripts/python -v
```

### 一緒によく使われるカードのデータを再生成する

収録レシピをもとに、同じデッキで一緒に使われるカードを集計します。集計には Python 3 の標準ライブラリ `sqlite3` を使います。

- 入力はクラシック08のカードカタログ `public/cards.json` とレシピ `public/data/recipes.json` です。集計対象は `poolStatus` が `"in"` で、`validated` が `true` のレシピです。
- カードIDと採用枚数がすべて一致するデッキは、カードの並び順にかかわらず1件にまとめます。1デッキ内に同じカードが複数枚入っていても、そのカードの採用件数は1件です。
- 候補にはクラシック08のカタログ掲載カードを使い、集計の基準にしたカード自身を除きます。一緒に入っているデッキが多い順に最大2枚を選びます。残りの候補からは、基準カードと一緒に入っているデッキが20件以上あり、基準カード入りでの採用率を全デッキでの採用率で割った値が1を超えるカードのうち、その値が最も高い1枚を選びます。

レシピを更新したときは、リポジトリのルートで対象判定を更新してから、このデータを再生成します。

```bash
npm run build:recipe-pool
npm run build:card-co-adoption
```

出力先は `public/data/card-co-adoption.json` です。カードIDごとに候補と採用件数が入り、通常ビルドとGitHub Pagesへのデプロイ時にも再生成されます。

公開後の最初の4週間は、GA4 の `card_co_adoption_view`（欄の表示数）と `card_co_adoption_click`（候補カードのクリック数）を確認します。クリック数を表示数で割った率と、表示数・クリック数を併記します。

## データ収録規模

- カード: **2,251種類**（2026-10-03の `public/cards.json` 件数。同名再録は統合。DM通常・SR枠の検証はDMC・プロモ・特別版の網羅性を保証しません）
- レシピJSON: **16,813レコード**（2026-10-03の `public/data/recipes.json` 件数。全件がクラシック08適合・画面表示対象という意味ではありません）
- 文明: **5文明**（光・水・闇・火・自然）完全網羅
- メタデッキ解説: **5アーキタイプ**

### サイトのお知らせを掲載する

`public/data/announcements.json` の配列に、掲載日 `date`（`YYYY-MM-DD`）、件名 `title`、短い説明 `description`、リンク先 `link` を追加します。サイト内へのリンクは `./?id=dm06-s08` のように、トップページからの相対パスで書けます。

ヘッダーの「お知らせ」には掲載日の新しい順に最大3件が表示されます。配列が空のときは入口が非表示になります。

## コントリビュート

不具合報告・データ修正・機能提案を歓迎します 🙌

- バグや誤データを見つけたら [Issue](https://github.com/t1k2a/duelmasters-classic08-database/issues) を立ててください。
- 改善のプルリクエストも歓迎です。変更内容と意図を簡潔に添えてください。

## ライセンス・免責

本リポジトリのソースコードは個人の学習・ファン活動を目的としています。カードのテキスト・画像等の著作権は各権利者に帰属し、本プロジェクトはそれらの権利を主張しません。権利者からの要請があれば速やかに対応します。
