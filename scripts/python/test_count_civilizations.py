# テスト実行コマンド
# python3 scripts/python/count_civilizations.py
# python3 -m unittest discover -s scripts/python

import unittest

from count_civilizations import count_civilizations

class CountCivilizationsTest(unittest.TestCase):
    def test_count_multicolor_card_in_each_civilization(self):
        cards = [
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

    def test_duplicate_id(self):
        cards = [
            {"id": "card-1", "civilizations": ["火"]},
            {"id": "card-1", "civilizations": ["自然"]},
            {"id": "card-3", "civilizations": ["火", "自然"]},
        ]

        with self.assertRaisesRegex(ValueError, "card-1"):
            count_civilizations(cards)