import sqlite3
import unittest

from build_card_co_adoption import (
    build_all_summaries,
    create_recipe_cards_table,
    deck_signature,
    eligible_decks,
    insert_recipe_cards,
    unique_deck_signatures,
    count_decks_with_card,
    count_co_adoptions,
    select_popular_card,
    select_above_average_card,
    select_co_adoption_cards,
    count_all_co_adoptions
)

BOLMETEUS_WHITE_DRAGON_ID = "dm06-s08"
HELL_SCRAPPER_ID = "dm14-034"
CYBER_BRAIN_ID = "dm01-052"
BAZAGAZEAL_DRAGON_ID = "dm06-031"

class DeckSignatureTest(unittest.TestCase):
    def test_combines_counts_and_sorts_by_card_id(self):
        """同じカードIDの枚数を合算し、カードID順の構成キーを返す。"""
        cards = [
            {"id": HELL_SCRAPPER_ID, "count": 2},
            {"id": BOLMETEUS_WHITE_DRAGON_ID, "count": 1},
            {"id": HELL_SCRAPPER_ID, "count": 2},
        ]

        self.assertEqual(
            deck_signature(cards),
            ((BOLMETEUS_WHITE_DRAGON_ID, 1), (HELL_SCRAPPER_ID, 4))
        )

    def test_deduplicates_identical_decks(self):
        """カードの並び順が違っても、同じ構成なら同じキーを返す。"""
        recipt_a =  [
            {"id": BOLMETEUS_WHITE_DRAGON_ID, "count": 1},
            {"id": HELL_SCRAPPER_ID, "count": 4},
        ]

        recipt_b =  [
            {"id": HELL_SCRAPPER_ID, "count": 4},
            {"id": BOLMETEUS_WHITE_DRAGON_ID, "count": 1},
        ]

        self.assertEqual(
            deck_signature(recipt_a),
            deck_signature(recipt_b)
        )

    def test_same_signature_regardless_of_card_order(self):
        recipe_a = [
            {"id": BOLMETEUS_WHITE_DRAGON_ID, "count": 1},
            {"id": HELL_SCRAPPER_ID, "count": 4},
        ]

        recipe_b = [
            {"id": HELL_SCRAPPER_ID, "count": 4},
            {"id": BOLMETEUS_WHITE_DRAGON_ID, "count": 1},
        ]

        self.assertEqual(
            unique_deck_signatures([recipe_a, recipe_b]),
            {((BOLMETEUS_WHITE_DRAGON_ID, 1), (HELL_SCRAPPER_ID, 4))}
        )

    def test_keeps_decks_with_different_card_counts(self):
        """同じカードでも、採用枚数が異なるデッキは別々に残す"""
        deck_with_four = [{"id": HELL_SCRAPPER_ID, "count": 4}]
        deck_with_three = [{"id": HELL_SCRAPPER_ID, "count": 3}]

        result = unique_deck_signatures([deck_with_four, deck_with_three])

        self.assertEqual(
            result,
            {((HELL_SCRAPPER_ID, 4),), ((HELL_SCRAPPER_ID, 3),)},
        )

    def test_keeps_only_validated_in_pool_recipes(self):
        """対象内かつ検証済みのレシピからカード一覧を取り出す"""
        included_cards = [{"id": BOLMETEUS_WHITE_DRAGON_ID, "count": 1}]
        excluded_cards = [{"id": HELL_SCRAPPER_ID, "count": 4}]
        recipes = [
            {"poolStatus": "in", "validated": True, "cards": included_cards},
            {"poolStatus": "out", "validated": True, "cards": excluded_cards},
            {"poolStatus": "in", "validated": False, "cards": excluded_cards},
        ]

        self.assertEqual(eligible_decks(recipes), [included_cards])

    def test_inserts_one_row_per_card_in_a_deck(self):
        """4枚採用したカードも、同じデッキでは1行だけ登録する"""
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        create_recipe_cards_table(connection)

        signatures = {
            ((BOLMETEUS_WHITE_DRAGON_ID, 1), (HELL_SCRAPPER_ID, 4)),
        }

        insert_recipe_cards(connection, signatures)

        rows = connection.execute(
            "SELECT recipe_id, card_id FROM recipe_cards ORDER BY card_id"
        ).fetchall()

        self.assertEqual(
            rows,
            [(1, BOLMETEUS_WHITE_DRAGON_ID), (1, HELL_SCRAPPER_ID)]
        )

    def test_counts_decks_with_the_requested_card(self):
        """ボルメテウスを採用したデッキだけを数える"""
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        create_recipe_cards_table(connection)

        signatures = {
            ((BOLMETEUS_WHITE_DRAGON_ID, 1), (HELL_SCRAPPER_ID, 4)),
            ((HELL_SCRAPPER_ID, 3),),
        }
        insert_recipe_cards(connection, signatures)

        result = count_decks_with_card(connection, BOLMETEUS_WHITE_DRAGON_ID)

        self.assertEqual(result, 1)

    def test_count_co_adoptions(self):
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        create_recipe_cards_table(connection)

        signatures = {
            ((BOLMETEUS_WHITE_DRAGON_ID, 1), (HELL_SCRAPPER_ID, 4)),
            ((HELL_SCRAPPER_ID, 3),),
        }
        insert_recipe_cards(connection, signatures)

        result = count_co_adoptions(connection, BOLMETEUS_WHITE_DRAGON_ID)

        self.assertEqual(result, {HELL_SCRAPPER_ID: 1})

    def test_selects_two_cards_by_co_adoption_count(self):
        """共採用件数の多い順に、上位2枚のカードIDを返す"""
        co_counts = {
            HELL_SCRAPPER_ID: 3,
            CYBER_BRAIN_ID: 5,
            BAZAGAZEAL_DRAGON_ID: 1,
        }

        result = select_popular_card(co_counts)

        self.assertEqual(result, [CYBER_BRAIN_ID, HELL_SCRAPPER_ID])

    def test_orders_equal_counts_by_card_id(self):
        """共採用件数が同じカードは、カードIDの昇順に並べる"""
        co_counts = {HELL_SCRAPPER_ID: 5, CYBER_BRAIN_ID: 5}

        self.assertEqual(
            select_popular_card(co_counts),
            [CYBER_BRAIN_ID, HELL_SCRAPPER_ID],
        )

    def test_selects_card_with_highest_adoption_ratio(self):
        """全体採用率に対する比が最も高いカードを選ぶ"""
        co_counts = {HELL_SCRAPPER_ID: 30, BAZAGAZEAL_DRAGON_ID: 20}
        overall_counts = {HELL_SCRAPPER_ID: 60, BAZAGAZEAL_DRAGON_ID: 20}

        result = select_above_average_card(
            co_counts, overall_counts, recipe_count=100, target_recipe_count=40
        )

        self.assertEqual(result, BAZAGAZEAL_DRAGON_ID)

    def test_requires_at_least_twenty_co_adoptions(self):
        """共採用19件の候補は、採用率の比が高くても選ばない"""
        co_counts = {HELL_SCRAPPER_ID: 19, BAZAGAZEAL_DRAGON_ID: 20}
        overall_counts = {HELL_SCRAPPER_ID: 19, BAZAGAZEAL_DRAGON_ID: 40}

        result = select_above_average_card(
            co_counts, overall_counts, recipe_count=100, target_recipe_count=40
        )

        self.assertEqual(result, BAZAGAZEAL_DRAGON_ID)

    def test_excludes_card_with_equal_adoption_rates(self):
        """基準カード入りと全体で採用率が同じ候補は選ばない"""
        result = select_above_average_card(
            {HELL_SCRAPPER_ID: 20},
            {HELL_SCRAPPER_ID: 50},
            recipe_count=100,
            target_recipe_count=40,
        )

        self.assertIsNone(result)

    def test_does_not_repeat_popular_cards_in_ratio_slot(self):
        """人気枠で選んだカードは比率枠に重ねて出さない"""
        co_counts = {
            HELL_SCRAPPER_ID: 35,
            CYBER_BRAIN_ID: 30,
            BAZAGAZEAL_DRAGON_ID: 20,
        }
        overall_counts = {
            HELL_SCRAPPER_ID: 35,
            CYBER_BRAIN_ID: 30,
            BAZAGAZEAL_DRAGON_ID: 25,
        }

        result = select_co_adoption_cards(
            co_counts, overall_counts, recipe_count=100, target_recipe_count=40
        )

        self.assertEqual(
            result,
            ([HELL_SCRAPPER_ID, CYBER_BRAIN_ID], BAZAGAZEAL_DRAGON_ID),
        )

    def test_counts_co_adoptions_for_every_card(self):
        """同じデッキに入ったカードの組を数え、両方のカードから参照できる"""
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        create_recipe_cards_table(connection)

        signatures = {
            ((BOLMETEUS_WHITE_DRAGON_ID, 1), (HELL_SCRAPPER_ID, 4)),
            ((BOLMETEUS_WHITE_DRAGON_ID, 1), (HELL_SCRAPPER_ID, 3)),
            ((CYBER_BRAIN_ID, 1), (HELL_SCRAPPER_ID, 2)),
        }
        insert_recipe_cards(connection, signatures)

        self.assertEqual(
            count_all_co_adoptions(connection),
            {
                BOLMETEUS_WHITE_DRAGON_ID: {HELL_SCRAPPER_ID: 2},
                HELL_SCRAPPER_ID: {
                    BOLMETEUS_WHITE_DRAGON_ID: 2,
                    CYBER_BRAIN_ID: 1,
                },
                CYBER_BRAIN_ID: {HELL_SCRAPPER_ID: 1},
            },
        )

    def test_builds_summaries_for_catalog_cards(self):
        """全カードの結果を揃え、共採用と全体の採用を別々に数える。"""
        cards = [
            {"id": BOLMETEUS_WHITE_DRAGON_ID, "name": "ボルメテウス"},
            {"id": HELL_SCRAPPER_ID, "name": "地獄スクラッパー"},
            {"id": CYBER_BRAIN_ID, "name": "サイバー・ブレイン"},
        ]
        target = {"id": BOLMETEUS_WHITE_DRAGON_ID, "count": 1}
        candidate = {"id": HELL_SCRAPPER_ID, "count": 4}
        unknown = {"id": "unknown", "count": 1}
        other = {"id": CYBER_BRAIN_ID, "count": 1}
        decks = [
            [target, candidate, unknown],
            [unknown, candidate, target],
            [target, other],
            [{"id": HELL_SCRAPPER_ID, "count": 3}],
        ]
        recipes = [
            {"poolStatus": "in", "validated": True, "cards": deck}
            for deck in decks
        ]

        summaries = build_all_summaries(cards, recipes)

        self.assertEqual(set(summaries), {card["id"] for card in cards})
        target_summary = summaries[BOLMETEUS_WHITE_DRAGON_ID]
        self.assertEqual(target_summary["recipeCount"], 3)
        self.assertEqual(target_summary["targetRecipeCount"], 2)
        self.assertEqual(target_summary["popular"], [
            {"cardId": CYBER_BRAIN_ID, "name": "サイバー・ブレイン", "coCount": 1, "overallCount": 1},
            {"cardId": HELL_SCRAPPER_ID, "name": "地獄スクラッパー", "coCount": 1, "overallCount": 2},
        ])
        self.assertIsNone(target_summary["aboveAverage"])
