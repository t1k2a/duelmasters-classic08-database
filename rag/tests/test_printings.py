import unittest
from rag.printings import (
    CardPrinting,
    load_printings,
    flatten_printings,
    find_by_printing_id,
    has_duplicate_printing_ids,
    has_missing_required_fields,
    find_printings_without_text,
    validate_printings
)
from rag.models import Card, Printing
from unittest.mock import patch
from json import JSONDecodeError, dumps
from dataclasses import replace

class LoadPrintingTest(unittest.TestCase):
    def setUp(self) -> None:
        self.printing: dict[str, str | None] = {
            "printingId": "dmc44-009",
            "setCode": "DMC-44",
            "cardNumber": "9/36",
            "text": "再録版の効果",
            "rarity": "SR",
        }
        self.card = {
            "id": "dm22-s03",
            "name": "黒神龍グールジェネレイド",
            "cardType": "クリーチャー",
            "cost": 7,
            "power": 6000,
            "civilizations": ["闇"],
            "races": ["ドラゴン・ゾンビ"],
            "rarity": "SR",
            "text": "代表版の効果",
            "printings": [
                self.printing,
                {
                    "printingId": "dm22-s03",
                    "setCode": "DM-22",
                    "cardNumber": "S3/S5",
                    "text": "代表版の効果",
                    "rarity": "SR",
                },
            ],
            "setsContaining": ["DMC-44", "DM-22"],
        }

    def test_load_printings(self) -> None:
        """[UT-15] cards.jsonを一度だけ読み込み、検証済みの収録版を返す"""
        with patch("rag.models.Path.read_text", return_value=dumps([self.card])) as read:
            result = load_printings()

        read.assert_called_once_with(encoding="utf-8")
        self.assertEqual([p.printing_id for p in result], ["dmc44-009", "dm22-s03"])

    def test_load_printings_file_not_found(self) -> None:
        """[UT-16] JSONファイルが存在しない場合にFileNotFoundErrorが発生することを確認する"""

        with self.assertRaises(FileNotFoundError):
            with patch("rag.models.Path.read_text", side_effect=FileNotFoundError):
                load_printings()

    def test_load_printings_invalid_json(self) -> None:
        """[UT-17] JSONの構文が不正な場合にJSONDecodeErrorが発生することを確認する"""

        raw_json = '[{"id": "dm04-s03", "name": "悪魔神バロム"}'

        with self.assertRaises(JSONDecodeError):
            with patch("rag.models.Path.read_text", return_value=raw_json):
                load_printings()

    def test_load_reprint(self) -> None:
        """[UT-18] 親カードのID・名前と再録版の各属性を組み合わせる"""
        expected = CardPrinting(
            printing_id="dmc44-009",
            card_id="dm22-s03",
            name="黒神龍グールジェネレイド",
            set_code="DMC-44",
            card_number="9/36",
            text="再録版の効果",
            rarity="SR",
        )
        with patch("rag.printings.load_cards", return_value=[self.card]):
            self.assertEqual(load_printings()[0], expected)

    def test_preserve_none_text_and_rarity(self) -> None:
        """[UT-19] 再録版のNoneを代表版の効果やレアリティで補完しない"""
        self.printing["text"] = self.printing["rarity"] = None
        with patch("rag.printings.load_cards", return_value=[self.card]):
            with self.assertWarnsRegex(UserWarning, "1件"):
                result = load_printings()
        self.assertIsNone(result[0].text)
        self.assertIsNone(result[0].rarity)

    def test_missing_printing_fields(self) -> None:
        """[UT-20] 旧形式の収録版に追加項目が欠けている場合は読み込まない"""
        for key in ("printingId", "text"):
            with self.subTest(key=key):
                printing = self.printing.copy()
                del printing[key]
                card = {**self.card, "printings": [printing]}
                with patch("rag.printings.load_cards", return_value=[card]):
                    with self.assertRaisesRegex(KeyError, key):
                        load_printings()


class FindByPrintingTest(unittest.TestCase):
    def setUp(self) -> None:
        text = (
            "自分の、《黒神龍グールジェネレイド》以外のドラゴンが破壊された時、"
            "このクリーチャーが自分の墓地にあれば、このクリーチャーをバトルゾーンに戻してもよい。\n"
            "W・ブレイカー(このクリーチャーはシールドを２枚ブレイクする)"
        )
        self.dm22 = CardPrinting(
            printing_id="dm22-s03",
            card_id="dm22-s03",
            name="黒神龍グールジェネレイド",
            set_code="DM-22",
            card_number="S3/S5",
            text=text,
            rarity="SR",
        )
        self.dmc44 = CardPrinting(
            printing_id="dmc44-009",
            card_id="dm22-s03",
            name="黒神龍グールジェネレイド",
            set_code="DMC-44",
            card_number="9/36",
            text=text,
            rarity="SR",
        )
        self.printings = [self.dm22, self.dmc44]

    def test_find_by_printing_id(self) -> None:
        """[UT-21] 指定した収録版IDに一致するCardPrintingが返されることを確認する"""

        result = find_by_printing_id(self.printings, self.dmc44.printing_id)

        expected = CardPrinting(
            printing_id="dmc44-009",
            card_id="dm22-s03",
            name="黒神龍グールジェネレイド",
            set_code="DMC-44",
            card_number="9/36",
            text=(
                "自分の、《黒神龍グールジェネレイド》以外のドラゴンが破壊された時、"
                "このクリーチャーが自分の墓地にあれば、このクリーチャーをバトルゾーンに戻してもよい。\n"
                "W・ブレイカー(このクリーチャーはシールドを２枚ブレイクする)"
            ),
            rarity="SR",
        )

        self.assertEqual(expected, result)

    def test_printing_id_not_found(self) -> None:
        """[UT-22] 指定した収録版IDが一覧に存在しない場合にNoneが返されることを確認する"""

        result = find_by_printing_id([self.dm22, self.dmc44], "9090909090")
        self.assertIsNone(result)

    def test_find_by_printing_id_with_empty_list(self) -> None:
        """[UT-23] 収録版一覧が空の場合にNoneが返されることを確認する"""

        result = find_by_printing_id([], self.dmc44.printing_id)

        self.assertIsNone(result)

class HasDuplicatePrintingIdsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.bolmeteus_dm06 = CardPrinting(
            printing_id="dm06-s08",
            card_id="dm06-s08",
            name="ボルメテウス・ホワイト・ドラゴン",
            set_code="DM-06",
            card_number="S8/S10",
            text=(
                "W(ダブル)・ブレイカー(シールドを攻撃したとき、このクリーチャーはシールドを２枚ブレイクする)\n"
                "このクリーチャーがシールドをブレイクしたとき、相手はそのシールドを持ち主の墓地に置く。"
                "(その「S(シールド)・トリガー」は使えない)"
            ),
            rarity="SR",
        )
        self.bolmeteus_dmc42 = CardPrinting(
            printing_id="dmc42-006",
            card_id="dm06-s08",
            name="ボルメテウス・ホワイト・ドラゴン",
            set_code="DMC-42",
            card_number="6/90",
            text=(
                "W・ブレイカー(このクリーチャーはシールドを２枚ブレイクする)\n"
                "このクリーチャーがシールドをブレイクする時、"
                "相手はそのシールドを手札に加えるかわりに持ち主の墓地に置く。"
            ),
            rarity="SR",
        )
        self.barom_dm04 = CardPrinting(
            printing_id="dm04-s03",
            card_id="dm04-s03",
            name="悪魔神バロム",
            set_code="DM-04",
            card_number="S3/S5",
            text=(
                "進化-自分のデーモン・コマンド１体の上に置く。\n"
                "W(ダブル)・ブレイカー(シールドを攻撃したとき、このクリーチャーはシールドを２枚ブレイクする)\n"
                "このクリーチャーがバトルゾーンに出たとき、"
                "バトルゾーンにある闇以外のクリーチャーをすべて、持ち主の墓地に置く。"
            ),
            rarity="SR",
        )
        self.printings = [
            self.bolmeteus_dm06,
            self.bolmeteus_dmc42,
            self.barom_dm04,
        ]

    def test_no_duplicate_printing_ids(self) -> None:
        """[UT-24] 収録版IDに重複がない場合にFalseが返されることを確認する"""

        result = has_duplicate_printing_ids(self.printings)

        self.assertFalse(result)

    def test_duplicate_printing_ids(self) -> None:
        """[UT-25] 収録版IDが重複している場合にTrueが返されることを確認する"""

        result = has_duplicate_printing_ids([self.bolmeteus_dm06, self.bolmeteus_dm06])

        self.assertTrue(result)

    def test_same_card_id_with_different_printing_ids(self) -> None:
        """[UT-26] card_idが同じでprinting_idが異なる場合にFalseが返されることを確認する"""

        result = has_duplicate_printing_ids([self.bolmeteus_dm06, self.bolmeteus_dmc42])

        self.assertFalse(result)

    def test_has_duplicate_printing_ids_with_empty_list(self) -> None:
        """[UT-27] 収録版一覧が空の場合にFalseが返されることを確認する"""

        result = has_duplicate_printing_ids([])

        self.assertFalse(result)

class FlattenPrintingsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.alcadeias_dm04 = CardPrinting(
            printing_id="dm04-001",
            card_id="dm04-001",
            name="聖霊王アルカディアス",
            set_code="DM-04",
            card_number="1/55",
            text=(
                "進化―自分のエンジェル・コマンド１体の上に置く。\n"
                "W(ダブル)・ブレイカー(シールドを攻撃したとき、このクリーチャーはシールドを２枚ブレイクする)\n"
                "このクリーチャーがバトルゾーンにある間、誰も光以外の呪文を唱えることができない。"
            ),
            rarity="VR",
        )
        self.alcadeias_dmc37 = CardPrinting(
            printing_id="dmc37-007",
            card_id="dm04-001",
            name="聖霊王アルカディアス",
            set_code="DMC-37",
            card_number="7/26",
            text=(
                "進化-自分のエンジェル・コマンド１体の上に置く。\n"
                "W・ブレイカー(このクリーチャーはシールドを２枚ブレイクする)\n"
                "誰も光以外の呪文を唱えることができない。"
            ),
            rarity="VR",
        )
        self.faerie_life_dm06 = CardPrinting(
            printing_id="dm06-110",
            card_id="dm06-110",
            name="フェアリー・ライフ",
            set_code="DM-06",
            card_number="110/110",
            text=(
                "S(シールド)・トリガー(この呪文をシールドゾーンから手札に加えるとき、コストを支払わずにすぐ唱えてよい)\n"
                "自分の山札の上から１枚目を、自分のマナゾーンに置く。"
            ),
            rarity="C",
        )
        self.printings = [
            self.alcadeias_dm04,
            self.alcadeias_dmc37,
            self.faerie_life_dm06,
        ]

        self.alcadeias_card = Card(
            id="dm04-001",
            name="聖霊王アルカディアス",
            card_type="進化クリーチャー",
            cost=6,
            power=12500,
            civilizations=["光"],
            races=["エンジェル・コマンド"],
            rarity="VR",
            text=self.alcadeias_dm04.text,
            printings=[
                Printing(printing_id=self.alcadeias_dm04.printing_id, text=self.alcadeias_dm04.text,
                         set_code="DM-04", card_number="1/55", rarity="VR"),
                Printing(printing_id=self.alcadeias_dmc37.printing_id, text=self.alcadeias_dmc37.text,
                         set_code="DMC-37", card_number="7/26", rarity="VR"),
            ],
            sets_containing=["DM-04", "DMC-37"],
        )
        self.faerie_life_card = Card(
            id="dm06-110",
            name="フェアリー・ライフ",
            card_type="呪文",
            cost=2,
            power=None,
            civilizations=["自然"],
            races=[],
            rarity="C",
            text=self.faerie_life_dm06.text,
            printings=[
                Printing(printing_id=self.faerie_life_dm06.printing_id, text=self.faerie_life_dm06.text,
                         set_code="DM-06", card_number="110/110", rarity="C"),
            ],
            sets_containing=["DM-06"],
        )
        self.cards = [
            self.alcadeias_card,
            self.faerie_life_card,
        ]

    def test_flatten_multiple_cards(self) -> None:
        """[UT-28] 各カードの全収録版を順番に取り出す"""
        self.assertEqual(flatten_printings(self.cards), self.printings)

    def test_missing_printings(self) -> None:
        """[UT-29] 収録版のないカードが混在する場合は対象IDを報告する"""
        with self.assertRaisesRegex(ValueError, "dm06-110"):
            flatten_printings([self.alcadeias_card, replace(self.faerie_life_card, printings=[])])

    def test_multiple_printings_of_same_card(self) -> None:
        """[UT-30] 同じカードの別版は親IDを共有し、別々の効果を持つ"""
        result = flatten_printings([self.alcadeias_card])
        self.assertEqual(result, [self.alcadeias_dm04, self.alcadeias_dmc37])

    def test_same_set_different_numbers(self) -> None:
        """[UT-31] 同一セット内の別番号を保持する"""
        first = self.alcadeias_card.printings[0]
        another = replace(first, printing_id="dm04-002", card_number="2/55")
        card = replace(self.alcadeias_card, printings=[first, another])
        self.assertEqual([p.card_number for p in flatten_printings([card])], ["1/55", "2/55"])

    def test_duplicate_card_id(self) -> None:
        """[UT-32] 同一の親IDが複数のカードに割り当てられている場合は拒否する"""
        with self.assertRaisesRegex(ValueError, "重複"):
            flatten_printings([self.alcadeias_card, replace(self.faerie_life_card, id=self.alcadeias_card.id)])


    def test_missing_parent_printing(self) -> None:
        """[UT-51] 親カードのIDに一致する収録版がそのカードに含まれない場合は拒否する"""
        card = replace(self.alcadeias_card, printings=self.alcadeias_card.printings[1:])
        with self.assertRaisesRegex(ValueError, "カードIDに一致する収録版"):
            flatten_printings([card])

    def test_conflicting_parent_printing(self) -> None:
        """[UT-52] 親カードと代表版の効果・レアリティの不一致を検出する"""
        for field in ("text", "rarity"):
            with self.subTest(field=field):
                card = replace(self.alcadeias_card, **{field: None})
                with self.assertRaisesRegex(ValueError, "代表版"):
                    flatten_printings([card])


class HasMissingRequiredFieldsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.printing = CardPrinting(
            printing_id="dm10-009",
            card_id="dm10-009",
            name="無双竜機ボルバルザーク",
            set_code="DM-10",
            card_number="9/110",
            text=(
                "マナゾーンに置く時、このカードはタップして置く。\n"
                "このクリーチャーをバトルゾーンに出した時、他のパワー6000のクリーチャーをすべて破壊する。"
                "その後、このターンの後にもう一度自分のターンを行う。そのターンの終わりに、自分はゲームに負ける。\n"
                "スピードアタッカー(このクリーチャーは召喚酔いしない)\n"
                "W・ブレイカー"
            ),
            rarity="VR",
        )

    def test_all_required_fields_present(self) -> None:
        """[UT-33] 必須項目がすべて正常に設定されている場合にFalseが返されることを確認する"""

        result = has_missing_required_fields(self.printing)

        self.assertFalse(result)

    def test_required_field_is_none(self) -> None:
        """[UT-34] 必須項目がいずれかNoneの場合にTrueが返されることを確認する"""

        required_fields = ("printing_id", "card_id", "name", "set_code", "card_number")

        for field in required_fields:
            with self.subTest(field=field):
                printing = replace(self.printing, **{field: None})
                result = has_missing_required_fields(printing)

                self.assertTrue(result)

    def test_required_field_is_empty_string(self) -> None:
        """[UT-35] 必須項目がいずれか空文字の場合にTrueが返されることを確認する"""

        required_fields = ("printing_id", "card_id", "name", "set_code", "card_number")

        for field in required_fields:
            with self.subTest(field=field):
                printing = replace(self.printing, **{field: ""})
                result = has_missing_required_fields(printing)

                self.assertTrue(result)

    def test_required_field_is_whitespace_only(self) -> None:
        """[UT-36] 必須項目がいずれか空白のみの場合にTrueが返されることを確認する"""

        required_fields = ("printing_id", "card_id", "name", "set_code", "card_number")

        for field in required_fields:
            with self.subTest(field=field):
                printing = replace(self.printing, **{field: "　"})
                result = has_missing_required_fields(printing)

                self.assertTrue(result)

    def test_optional_fields_are_none(self) -> None:
        """[UT-37] 任意項目（text・rarity）のみNoneの場合にFalseが返されることを確認する"""

        printing = replace(self.printing, text=None, rarity=None)
        result = has_missing_required_fields(printing)

        self.assertFalse(result)

class FindPrintingsWithoutTextTest(unittest.TestCase):
    def setUp(self) -> None:
        self.bronze_arm = CardPrinting(
            printing_id="dm01-106",
            card_id="dm01-106",
            name="青銅の鎧",
            set_code="DM-01",
            card_number="106/110",
            text="このクリーチャーがバトルゾーンに出たとき、自分の山札の一番上のカードを表にして自分のマナゾーンに置く。",
            rarity="C",
        )
        self.aqua_hulcus = CardPrinting(
            printing_id="dm01-080",
            card_id="dm01-080",
            name="アクア・ハルカス",
            set_code="DM-01",
            card_number="80/110",
            text="このクリーチャーがバトルゾーンに出たとき、カードを１枚引いてよい。",
            rarity="C",
        )
        self.none_text = CardPrinting(
            printing_id="dm01-097",
            card_id="dm01-097",
            name="不死身男爵ボーグ",
            set_code="DM-01",
            card_number="97/110",
            text=None,
            rarity="C",
        )
        self.empty_text = CardPrinting(
            printing_id="dm01-083",
            card_id="dm01-083",
            name="アクア・ビークル",
            set_code="DM-01",
            card_number="83/110",
            text="",
            rarity="C",
        )
        self.whitespace_text = CardPrinting(
            printing_id="dm01-108",
            card_id="dm01-108",
            name="炎のたてがみ",
            set_code="DM-01",
            card_number="108/110",
            text="　",
            rarity="C",
        )

    def test_all_printings_have_text(self) -> None:
        """[UT-38] すべての収録版に効果テキストがある場合に空リストが返されることを確認する"""

        result = find_printings_without_text([self.bronze_arm, self.aqua_hulcus])
        expected = []

        self.assertEqual(expected, result)

    def test_printings_without_text(self) -> None:
        """[UT-39] 効果テキストがNone・空文字・空白のみの収録版がすべて抽出されることを確認する"""

        result = find_printings_without_text([self.none_text, self.empty_text, self.whitespace_text])
        expected = [self.none_text, self.empty_text, self.whitespace_text]

        self.assertEqual(expected, result)

    def test_mixed_printings_returns_only_without_text(self) -> None:
        """[UT-40] 効果あり・なしの収録版が混在する場合に効果なしのみ抽出されることを確認する"""

        result = find_printings_without_text([self.bronze_arm, self.none_text, self.aqua_hulcus, self.empty_text, self.whitespace_text])
        expected = [self.none_text, self.empty_text, self.whitespace_text]

        self.assertEqual(expected, result)

    def test_find_printings_without_text_with_empty_list(self) -> None:
        """[UT-41] 収録版一覧が空の場合に空リストが返されることを確認する"""

        result = find_printings_without_text([])
        expected = []

        self.assertEqual(expected, result)

class ValidatePrintingsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.blaze_dm01 = CardPrinting(
            printing_id="dm01-100",
            card_id="dm01-100",
            name="凶戦士ブレイズ・クロー",
            set_code="DM-01",
            card_number="100/110",
            text="このクリーチャーは、毎ターン攻撃しなければならない。",
            rarity="C",
        )
        self.blaze_dm18 = CardPrinting(
            printing_id="dm18-128",
            card_id="dm01-100",
            name="凶戦士ブレイズ・クロー",
            set_code="DM-18",
            card_number="128/140",
            text="このクリーチャーは、可能であれば毎ターン攻撃する。",
            rarity="C",
        )
        self.terror_pit_dm01 = CardPrinting(
            printing_id="dm01-027",
            card_id="dm01-027",
            name="デーモン・ハンド",
            set_code="DM-01",
            card_number="27/110",
            text=(
                "S(シールド)・トリガー(このカードをシールドゾーンから手札に戻すとき、コストを支払わずにすぐ使ってよい。) \n"
                "バトルゾーンにある相手のクリーチャーを１体選び、持ち主の墓地に置く。"
            ),
            rarity="R",
        )
        self.printings = [
            self.blaze_dm01,
            self.blaze_dm18,
            self.terror_pit_dm01,
        ]

    def test_valid_printings(self) -> None:
        """[UT-42] すべての収録版データが正常な場合に例外なく終了することを確認する"""

        result = validate_printings(self.printings)

        self.assertIsNone(result)

    def test_duplicate_printing_ids_raises_value_error(self) -> None:
        """[UT-43] 収録版IDが重複している場合にValueErrorが発生することを確認する"""

        with self.assertRaisesRegex(ValueError, "重複"):
            validate_printings([self.blaze_dm01, self.blaze_dm01])

    def test_invalid_optional_fields(self) -> None:
        """[UT-44] 効果とレアリティに文字列とNone以外の値が入っている場合は拒否する"""
        for field in ("text", "rarity"):
            with self.subTest(field=field):
                with self.assertRaisesRegex(ValueError, "型が不正"):
                    validate_printings([replace(self.blaze_dm01, **{field: 123})])

    def test_missing_required_fields_raises_value_error(self) -> None:
        """[UT-45] 収録版データの必須項目が欠損している場合にValueErrorが発生することを確認する"""

        printing = replace(self.blaze_dm01, name="")

        with self.assertRaisesRegex(ValueError, "必須項目が欠損"):
            validate_printings([printing])

    def test_printings_without_text_warns(self) -> None:
        """[UT-46] 効果テキストが存在しない収録版がある場合にUserWarningが発生することを確認する"""

        printing = replace(self.blaze_dm01, text=None)

        with self.assertWarnsRegex(UserWarning, "効果テキストが存在しない"):
            validate_printings([printing])

    def test_empty_printings_raises_value_error(self) -> None:
        """[UT-47] 収録版データが0件の場合にValueErrorが発生することを確認する"""

        with self.assertRaisesRegex(ValueError, "収録版データが1件も存在しません。"):
            validate_printings([])

    def test_missing_card_id(self) -> None:
        """[UT-48] 親カードのIDがNoneの場合は必須項目欠損として拒否する"""
        invalid = replace(self.blaze_dm01, **{"card_id": None})
        with self.assertRaisesRegex(ValueError, "必須項目が欠損"):
            validate_printings([invalid, self.terror_pit_dm01])

    def test_duplicate_set_and_number(self) -> None:
        """[UT-49] 同一カードの同一収録枠に異なる収録版IDがある場合は拒否する"""
        duplicate = replace(self.blaze_dm01, printing_id="dm01-999")
        with self.assertRaisesRegex(ValueError, "セットと番号が重複"):
            validate_printings([self.blaze_dm01, duplicate])

    def test_duplicate_slot_across_cards(self) -> None:
        """[UT-50] 異なるカードでも表記ゆれを除いた収録セットと番号の重複を拒否する"""
        first = replace(self.blaze_dm01, card_number="S1/S5")
        second = replace(self.terror_pit_dm01, set_code="dm01", card_number="s1/s5")
        with self.assertRaisesRegex(ValueError, "セットと番号が重複"):
            validate_printings([first, second])
