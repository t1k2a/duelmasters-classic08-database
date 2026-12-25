import unittest
from rag.models import Card, Printing, parse_card, parse_printing, load_cards, find_by_card_id, display_card
from io import StringIO
from contextlib import redirect_stdout
from unittest.mock import patch
from json import JSONDecodeError

class ParsePrintingTest(unittest.TestCase):
    def test_parse_printing(self) -> None:
        """[UT-01] 収録情報の辞書をPrintingに変換できることを確認する"""

        raw_printing = {
            "printingId": "dm01-100",
            "text": "このクリーチャーは、毎ターン攻撃しなければならない。",
            "setCode": "DM-01",
            "cardNumber": "100/110",
            "rarity": "C"
        }

        expected = Printing(
            printing_id="dm01-100",
            text="このクリーチャーは、毎ターン攻撃しなければならない。",
            set_code = "DM-01",
            card_number ="100/110",
            rarity ="C"
        )

        result = parse_printing(raw_printing)

        self.assertEqual(result, expected)

    def test_parse_printing_with_none_rarity(self) -> None:
        """[UT-02] rarityがNoneの場合にNoneが保持されることを確認する"""

        raw_printing = {
            "printingId": "dm01-100",
            "text": "このクリーチャーは、毎ターン攻撃しなければならない。",
            "setCode": "DM-01",
            "cardNumber": "100/110",
            "rarity": None
        }

        result = parse_printing(raw_printing)

        self.assertIsNone(result.rarity)

    def test_missing_set_code(self) -> None:
        """[UT-03] setCodeが存在しない場合にKeyErrorが発生すること"""

        raw_printing = {
            "printingId": "dm01-100",
            "text": "このクリーチャーは、毎ターン攻撃しなければならない。",
            "cardNumber": "100/110",
            "rarity": "C"
        }

        with self.assertRaisesRegex(KeyError, "setCode"):
            parse_printing(raw_printing)


class ParseCardTest(unittest.TestCase):
    def setUp(self) -> None:
        self.raw_card = {
            "id": "dm01-100",
            "name": "凶戦士ブレイズ・クロー",
            "cardType": "クリーチャー",
            "cost": 1,
            "power": 1000,
            "civilizations": ["火"],
            "races": ["ドラゴノイド"],
            "rarity": "C",
            "text": "このクリーチャーは、毎ターン攻撃しなければならない。",
            "printings": [
                {"printingId": "dm01-100", "text": "このクリーチャーは、毎ターン攻撃しなければならない。",
                 "setCode": "DM-01", "cardNumber": "100/110", "rarity": "C"},
                {"printingId": "dm18-128", "text": "このクリーチャーは、可能であれば毎ターン攻撃する。",
                 "setCode": "DM-18", "cardNumber": "128/140", "rarity": "C"},
            ],
            "setsContaining": ["DM-18 ベスト・チャレンジャー", "DM-01"],
        }

    def test_parse_card(self) -> None:
        """[UT-04] カードの全属性と複数の収録情報が正しくCardに変換されることを確認する"""

        expected = Card(
            id="dm01-100",
            name="凶戦士ブレイズ・クロー",
            card_type="クリーチャー",
            cost=1,
            power=1000,
            civilizations=["火"],
            races=["ドラゴノイド"],
            rarity="C",
            text="このクリーチャーは、毎ターン攻撃しなければならない。",
            printings=[
                Printing(printing_id="dm01-100", text="このクリーチャーは、毎ターン攻撃しなければならない。",
                         set_code="DM-01", card_number="100/110", rarity="C"),
                Printing(printing_id="dm18-128", text="このクリーチャーは、可能であれば毎ターン攻撃する。",
                         set_code="DM-18", card_number="128/140", rarity="C"),
            ],
            sets_containing=["DM-18 ベスト・チャレンジャー", "DM-01"],
        )

        result = parse_card(self.raw_card)

        self.assertEqual(result, expected)

    def test_parse_card_with_none_power_and_text(self) -> None:
        """[UT-05] powerとtextがNoneの場合に、変換後も両方の値がNoneであることを確認する"""

        self.raw_card["power"] = self.raw_card["text"] = None

        result = parse_card(self.raw_card)
        self.assertIsNone(result.power)
        self.assertIsNone(result.text)

    def test_missing_card_id(self) -> None:
        """[UT-06] カード情報の辞書にidキーがない場合にKeyErrorが発生することを確認する"""

        del self.raw_card["id"]

        with self.assertRaisesRegex(KeyError, "id"):
            parse_card(self.raw_card)


class FindByCardIdTest(unittest.TestCase):
    def setUp(self) -> None:
        self.cards = [
            Card(
                id="dm01-100",
                name="凶戦士ブレイズ・クロー",
                card_type="クリーチャー",
                cost=1,
                power=1000,
                civilizations=["火"],
                races=["ドラゴノイド"],
                rarity="C",
                text="このクリーチャーは、毎ターン攻撃しなければならない。",
                printings=[Printing(printing_id="dm01-100", text="このクリーチャーは、毎ターン攻撃しなければならない。",
                         set_code="DM-01", card_number="100/110", rarity="C")],
                sets_containing=["DM-01"],
            ),
            Card(
                id="dm06-085",
                name="エナジー・ライト",
                card_type="呪文",
                cost=3,
                power=None,
                civilizations=["水"],
                races=[],
                rarity="C",
                text="カードを２枚引く。",
                printings=[Printing(printing_id="dm06-085", text="カードを２枚引く。",
                         set_code="DM-06", card_number="85/110", rarity="C")],
                sets_containing=["DM-06"],
            ),
        ]

    def test_find_by_card_id(self) -> None:
        """[UT-07] 指定したカードIDに一致するCardが返されることを確認する"""

        expected = self.cards[1]
        result = find_by_card_id(self.cards, expected.id)

        self.assertEqual(expected, result)

    def test_card_id_not_found(self) -> None:
        """[UT-08] 指定したカードIDが一覧に存在しない場合にNoneが返されることを確認する"""

        result = find_by_card_id(self.cards, "9090909090")

        self.assertIsNone(result)

    def test_find_by_card_id_with_empty_list(self) -> None:
        """[UT-09] カード一覧が空の場合にNoneが返されることを確認する"""

        result = find_by_card_id([], self.cards[0].id)

        self.assertIsNone(result)


class DisplayCardTest(unittest.TestCase):
    def setUp(self) -> None:
        self.card = Card(
            id="dm01-100",
            name="凶戦士ブレイズ・クロー",
            card_type="クリーチャー",
            cost=1,
            power=1000,
            civilizations=["火"],
            races=["ドラゴノイド"],
            rarity="C",
            text="このクリーチャーは、毎ターン攻撃しなければならない。",
            printings=[Printing(printing_id="dm01-100", text="このクリーチャーは、毎ターン攻撃しなければならない。",
                         set_code="DM-01", card_number="100/110", rarity="C")],
            sets_containing=["DM-01"],
        )

    def test_display_card(self) -> None:
        """[UT-10] カードの基本情報が正しく表示されることを確認する"""
        output = StringIO()

        with redirect_stdout(output):
            display_card(self.card)

        expected = (
            "カードID：dm01-100\n"
            "カード名：凶戦士ブレイズ・クロー\n"
            "コスト：1\n"
            "パワー：1000\n"
            "効果：このクリーチャーは、毎ターン攻撃しなければならない。\n"
        )

        result = output.getvalue()

        self.assertEqual(expected, result)

    def test_display_card_power(self) -> None:
        """[UT-11] パワーがNoneの場合はハイフン、0の場合は0と表示されることを確認する"""
        test_cases = [
            (None, "パワー：-"),
            (0, "パワー：0"),
        ]
        for power, expected in test_cases:
            with self.subTest(power):
                self.card.power = power
                output = StringIO()

                with redirect_stdout(output):
                    display_card(self.card)

                result = output.getvalue()

                self.assertIn(expected, result.splitlines())

class LoadCardsTest(unittest.TestCase):
    def test_load_cards(self) -> None:
        """[UT-12] JSONファイルからカード一覧を取得できることを確認する"""

        raw_json = '[{"id": "dm22-001", "name": "光神龍スペル・デル・フィン"}]'

        expected = [
            {
                "id": "dm22-001",
                "name": "光神龍スペル・デル・フィン"
            }
        ]

        with patch("rag.models.Path.read_text", return_value=raw_json):
            result = load_cards()

        self.assertEqual(expected, result)

    def test_load_cards_file_not_found(self) -> None:
        """[UT-13] JSONファイルが存在しない場合にFileNotFoundErrorが発生することを確認する"""

        with self.assertRaises(FileNotFoundError):
            with patch("rag.models.Path.read_text", side_effect=FileNotFoundError):
                load_cards()

    def test_load_cards_invalid_json(self) -> None:
        """[UT-14]JSONの構文が不正な場合にJSONDecodeErrorが発生することを確認する"""

        raw_json = '[{"id": "dm04-s03", "name": "悪魔神バロム"}'

        with self.assertRaises(JSONDecodeError):
            with patch("rag.models.Path.read_text", return_value=raw_json):
                load_cards()