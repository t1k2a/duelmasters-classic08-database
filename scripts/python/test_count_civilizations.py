import unittest

from count_civilizations import Card, calculate_count_delta, count_civilizations


class CountCivilizationsTest(unittest.TestCase):
    def test_count_multicolor_card_in_each_civilization(self) -> None:
        """多色カードが総件数では1件、所属する各文明でも1件ずつになることを確認する"""

        cards: list[Card] = [
            {"id": "card-1", "civilizations": ["火"]},
            {"id": "card-2", "civilizations": ["自然"]},
            {"id": "card-3", "civilizations": ["火", "自然"]},
        ]

        total, by_civilization = count_civilizations(cards)
        expected_total = 3
        expected_fire_count = expected_nature_count = 2

        self.assertEqual(total, expected_total)
        self.assertEqual(
            by_civilization,
            {"火": expected_fire_count, "自然": expected_nature_count}
        )

    def test_duplicate_id(self) -> None:
        """重複したカードIDがエラーメッセージに含まれることを確認する"""
        cards: list[Card] = [
            {"id": "card-1", "civilizations": ["火"]},
            {"id": "card-1", "civilizations": ["自然"]},
            {"id": "card-3", "civilizations": ["火", "自然"]},
        ]

        with self.assertRaisesRegex(ValueError, "card-1"):
            count_civilizations(cards)

    def test_calculates_count_delta_from_base(self) -> None:
        """片方の集計にしかない文明と、件数が同じ文明の差分を確認する"""

        # 集計結果は（総件数、文明別件数）の形
        base = (2, {"火": 1, "水": 1})
        current = (3, {"自然": 2, "水": 1})

        total_delta, civilization_deltas = calculate_count_delta(current, base)

        expected_total_delta = 1
        expected_civilization_deltas = {"火": -1, "自然": 2, "水": 0}
        self.assertEqual(total_delta, expected_total_delta)
        self.assertEqual(civilization_deltas, expected_civilization_deltas)
