import json
import sqlite3
from contextlib import closing
from pathlib import Path
from fractions import Fraction

def deck_signature(cards):
    """1デッキ分のカードを受け取り、カードID順の構成キーを返す

    同じカードIDが複数行にある場合は、採用枚数を合算する
    """
    counts_by_id = {}

    for card in cards:
        card_id = card["id"]
        current_count = counts_by_id.get(card_id, 0)
        counts_by_id[card_id] = current_count + card["count"]
    return tuple(sorted(counts_by_id.items()))

def unique_deck_signatures(decks):
    """複数のデッキを受け取り、重複のない構成キーの集合を返す

    カードIDと採用枚数がすべて一致する構成は1件にまとめる
    """
    signatures = set()

    for cards in decks:
        signature = deck_signature(cards)
        signatures.add(signature)

    return signatures

def eligible_decks(recipes):
    """クラシック08対象内かつ検証済みのレシピから、カード一覧を返す"""
    decks = []

    for recipe in recipes:
        if recipe.get("poolStatus") == "in" and recipe.get("validated") is True:
            decks.append(recipe["cards"])

    return decks

def create_recipe_cards_table(connection):
    """デッキごとの採用カードを記録するテーブルを作る"""
    connection.execute("""
        CREATE TABLE recipe_cards (
            recipe_id INTEGER NOT NULL,
            card_id TEXT NOT NULL,
            PRIMARY KEY (recipe_id, card_id)
        )
    """)

def insert_recipe_cards(connection, signatures):
    """重複を除いたデッキの採用カードをSQLiteに登録する"""
    rows = []

    for recipe_id, signature in enumerate(sorted(signatures), start=1):
        for card_id, _ in signature:
            rows.append((recipe_id, card_id))

    connection.executemany(
        "INSERT INTO recipe_cards (recipe_id, card_id) VALUES (?, ?)",
        rows,
    )

def count_decks_with_card(connection, card_id):
    """"指定したカードを採用しているデッキの件数を返す"""
    row = connection.execute(
        "SELECT COUNT(*) FROM recipe_cards WHERE card_id = ?",
        (card_id, ),
    ).fetchone()

    return row[0]

def count_co_adoptions(connection, target_card_id):
    """基準カードと一緒に採用されたデッキ数を、候補カードごとに返す"""
    rows = connection.execute(
        """
        SELECT card_id, COUNT(*)
        FROM recipe_cards
        WHERE recipe_id IN (
            SELECT recipe_id
            FROM recipe_cards
            WHERE card_id = ?
        )
        AND card_id <> ?
        GROUP BY card_id
        """,
        (target_card_id, target_card_id),
    ).fetchall()

    return dict(rows)

def select_popular_card(co_counts):
    """共採用件数の多い順に、上位2枚のカードIDを返す"""
    card_ids = sorted(co_counts)
    ranked_card_ids = sorted(
        card_ids,
        key=co_counts.get,
        reverse=True
    )
    return ranked_card_ids[:2]

def select_above_average_card(co_counts, overall_counts, recipe_count, target_recipe_count):
    """"全体に比べて採用率が最も高い候補のカードIDを返す"""
    if recipe_count <= 0 or target_recipe_count <= 0:
        return None

    candidates = []

    for card_id, co_count in co_counts.items():
        overall_count = overall_counts.get(card_id, 0)
        if co_count < 20 or overall_count <= 0:
            continue

        target_rate = Fraction(co_count, target_recipe_count)
        overall_rate = Fraction(overall_count, recipe_count)
        ratio = target_rate / overall_rate

        if ratio > 1:
            candidates.append((-ratio, -co_count, card_id))

    if not candidates:
        return None

    _, _, card_id = min(candidates)
    return card_id

def select_co_adoption_cards(co_counts, overall_counts, recipe_count, target_recipe_count):
    """共採用件数の上位2枚と、残りの候補から比率枠の1枚を選ぶ"""
    popular_card_ids = select_popular_card(co_counts)

    remaining_counts = {}
    for card_id, co_count in co_counts.items():
        if card_id not in popular_card_ids:
            remaining_counts[card_id] = co_count

    above_average_card_id = select_above_average_card(
        remaining_counts,
        overall_counts,
        recipe_count,
        target_recipe_count
    )

    return popular_card_ids, above_average_card_id

def count_all_co_adoptions(connection):
    """全カードの共採用件数を、組み合わせの両側から引ける辞書で返す"""
    rows = connection.execute("""
        SELECT a.card_id, b.card_id, COUNT(*)
        FROM recipe_cards AS a
        JOIN recipe_cards AS b
            ON a.recipe_id = b.recipe_id AND a.card_id < b.card_id
        GROUP BY a.card_id, b.card_id
    """)

    counts = {}
    for card_a, card_b, count in rows:
        counts.setdefault(card_a, {})[card_b] = count
        counts.setdefault(card_b, {})[card_a] = count

    return counts

def build_card_summary(target_card_id, recipe_count, card_names, co_counts, overall_counts):
    """集計済みの件数から、カード1枚分の表示データを作る"""
    target_recipe_count = overall_counts.get(target_card_id, 0)
    co_counts = {
        card_id: count
        for card_id, count in co_counts.items()
        if card_id in card_names
    }
    popular_ids, above_average_id = select_co_adoption_cards(
        co_counts, overall_counts, recipe_count, target_recipe_count
    )

    def candidate_row(card_id):
        return {
            "cardId": card_id,
            "name": card_names[card_id],
            "coCount": co_counts[card_id],
            "overallCount": overall_counts[card_id],
        }

    return {
        "cardId": target_card_id,
        "recipeCount": recipe_count,
        "targetRecipeCount": target_recipe_count,
        "popular": [candidate_row(card_id) for card_id in popular_ids],
        "aboveAverage": (
            candidate_row(above_average_id) if above_average_id is not None else None
        ),
    }

def build_all_summaries(cards, recipes):
    """候補があるクラシック08カードの表示データを、カードIDごとに返す"""
    card_names = {card["id"]: card["name"] for card in cards}
    signatures = unique_deck_signatures(eligible_decks(recipes))
    recipe_count = len(signatures)

    with closing(sqlite3.connect(":memory:")) as connection:
        create_recipe_cards_table(connection)
        insert_recipe_cards(connection, signatures)
        co_counts_by_card = count_all_co_adoptions(connection)
        overall_counts = dict(connection.execute(
            "SELECT card_id, COUNT(*) FROM recipe_cards GROUP BY card_id"
        ))

    summaries = {}
    for card_id in sorted(card_names):
        summary = build_card_summary(
            card_id,
            recipe_count,
            card_names,
            co_counts_by_card.get(card_id, {}),
            overall_counts,
        )
        if summary["popular"]:
            summaries[card_id] = summary

    return summaries


def main():
    """公開データを読み込み、全カードの共採用JSONを書き出す"""
    public_dir = Path(__file__).resolve().parents[2] / "public"

    cards = json.loads((public_dir / "cards.json").read_text(encoding="utf-8"))
    recipes = json.loads(
        (public_dir / "data" / "recipes.json").read_text(encoding="utf-8")
    )

    summary = build_all_summaries(cards, recipes)
    output_path = public_dir / "data" / "card-co-adoption.json"
    output_path.write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8"
    )

if __name__ == "__main__":
    main()
