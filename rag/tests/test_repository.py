import unittest
from pathlib import Path

from rag.database.build_index import connect_db, create_tables
from rag.database.repository import (
    CardSearchResult,
    PrintingSearchResult,
    find_cards_by_name,
    find_cards_by_partial_name,
    find_printings_by_card_id_and_set_code,
)


class FindCardsByNameTest(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = connect_db(Path(":memory:"))
        self.addCleanup(self.conn.close)
        create_tables(self.conn)
        self.conn.execute("""
            INSERT INTO cards (
                card_id, name, normalized_name, card_type, civilizations, races, pool
            ) VALUES ('dm29-014', 'ＪＫヤミノグーデリアン', 'JKヤミノグーデリアン',
                      'クリーチャー', '[]', '[]', 'classic08')
        """)

    def test_exact_normalized_name(self) -> None:
        """[UT-103] 正規化名で検索し、カードID・正式名称・正規化名を持つCardSearchResultを返す"""
        self.assertEqual(
            find_cards_by_name(self.conn, "JKヤミノグーデリアン"),
            [CardSearchResult("dm29-014", "ＪＫヤミノグーデリアン", "JKヤミノグーデリアン")],
        )

    def test_no_exact_match(self) -> None:
        """[UT-104] 部分一致・該当なし・空文字では空リストを返す"""
        for name in ("ヤミノグーデリアン", "存在しないカード", "", "JK%"):
            with self.subTest(name=name):
                self.assertEqual(find_cards_by_name(self.conn, name), [])

    def test_partial_name(self) -> None:
        """[UT-105] 正規化した名前の途中にある文字列で検索できる"""
        self.assertEqual(
            find_cards_by_partial_name(self.conn, "Kヤミノ"),
            [CardSearchResult("dm29-014", "ＪＫヤミノグーデリアン", "JKヤミノグーデリアン")],
        )

    def test_multiple_partial_matches(self) -> None:
        """[UT-106] 部分一致した候補だけをすべて返す"""
        self.conn.executemany("""
            INSERT INTO cards (
                card_id, name, normalized_name, card_type, civilizations, races, pool
            ) VALUES (?, ?, ?, 'クリーチャー', '[]', '[]', 'classic08')
        """, [
            ("a", "試験竜Ａ", "試験竜A"),
            ("b", "試験竜Ｂ", "試験竜B"),
        ])
        self.assertCountEqual(
            find_cards_by_partial_name(self.conn, "試験竜"),
            [
                CardSearchResult("a", "試験竜Ａ", "試験竜A"),
                CardSearchResult("b", "試験竜Ｂ", "試験竜B"),
            ],
        )

    def test_no_partial_match(self) -> None:
        """[UT-107] 部分一致するカードがない場合は空リストを返す"""
        self.assertEqual(find_cards_by_partial_name(self.conn, "該当なし"), [])

    def test_blank_partial_name(self) -> None:
        """[UT-108] 空文字や空白だけの検索ではSQLを実行せず空リストを返す"""
        statements = []
        self.conn.set_trace_callback(statements.append)
        for name in ("", " ", "　", "\t", " \t　\n"):
            with self.subTest(name=name):
                self.assertEqual(find_cards_by_partial_name(self.conn, name), [])
        self.assertEqual(statements, [])

    def assert_literal_symbol(self, symbol: str) -> None:
        self.assertEqual(find_cards_by_partial_name(self.conn, symbol), [])
        name = f"試験{symbol}竜"
        self.conn.execute("""
            INSERT INTO cards (
                card_id, name, normalized_name, card_type, civilizations, races, pool
            ) VALUES ('test', ?, ?, 'クリーチャー', '[]', '[]', 'classic08')
        """, (name, name))
        self.assertEqual(
            find_cards_by_partial_name(self.conn, symbol),
            [CardSearchResult("test", name, name)],
        )

    def test_literal_percent(self) -> None:
        """[UT-109] %を含むカードだけを取得する"""
        self.assert_literal_symbol("%")

    def test_literal_underscore(self) -> None:
        """[UT-110] アンダースコアを含むカードだけを取得する"""
        self.assert_literal_symbol("_")

    def test_uppercase_partial_name(self) -> None:
        """[UT-111] 大文字のJKで正規化名がJKを含むカードを取得する"""
        self.assertEqual(
            find_cards_by_partial_name(self.conn, "JK"),
            [CardSearchResult("dm29-014", "ＪＫヤミノグーデリアン", "JKヤミノグーデリアン")],
        )

    def test_lowercase_partial_name(self) -> None:
        """[UT-112] 小文字のjkは大文字のJKに一致しない"""
        self.assertEqual(find_cards_by_partial_name(self.conn, "jk"), [])


class FindPrintingsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = connect_db(Path(":memory:"))
        self.addCleanup(self.conn.close)
        create_tables(self.conn)
        self.conn.executemany("""
            INSERT INTO cards (card_id, name, normalized_name, card_type, civilizations, races, pool)
            VALUES (?, ?, ?, '呪文', '[]', '[]', 'classic08')
        """, [("a", "試験Ａ", "試験A"), ("b", "試験Ｂ", "試験B")])
        self.rows = [
            ("a", "a", "DM-01", "1/110", "初版", "R", None, "official"),
            ("b", "b", "DM-01", "2/110", "別カード", "C", None, "official"),
            ("p1", "a", "PROMO-Y2", "P01/Y2", "再録版", "U", None, "official"),
            ("p2", "a", "PROMO-Y2", "P02/Y2", None, None, None, "official"),
        ]
        self.conn.executemany("""
            INSERT INTO printings (printing_id, card_id, set_code, card_number,
                                   effect_text, rarity, release_date, source_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, self.rows)

    def test_specific_printing(self) -> None:
        """[UT-113] 指定したカードと収録弾に一致する版の8列を返す"""
        result = find_printings_by_card_id_and_set_code(self.conn, "a", "DM-01")
        expected = PrintingSearchResult(
            printing_id="a", card_id="a", set_code="DM-01", card_number="1/110",
            effect_text="初版", rarity="R", release_date=None, source_type="official",
        )
        self.assertEqual(result, [expected])

    def test_missing_printing(self) -> None:
        """[UT-114] 指定版がなければ他の版で補わず空リストを返す"""
        result = find_printings_by_card_id_and_set_code(self.conn, "b", "PROMO-Y2")
        self.assertEqual(result, [])

    def test_multiple_printings_in_same_set(self) -> None:
        """[UT-115] 同一弾の別番号を区別し、版ごとの原文とNULLを保持する"""
        result = find_printings_by_card_id_and_set_code(self.conn, "a", "PROMO-Y2")
        self.assertCountEqual(result, [
            PrintingSearchResult("p1", "a", "PROMO-Y2", "P01/Y2", "再録版", "U", None, "official"),
            PrintingSearchResult("p2", "a", "PROMO-Y2", "P02/Y2", None, None, None, "official"),
        ])

    def test_optional_set_code(self) -> None:
        """[UT-126] 収録弾を省略またはNoneにしてもカードIDで絞り込む"""
        for args in [(), (None,)]:
            with self.subTest(args=args):
                result = find_printings_by_card_id_and_set_code(self.conn, "a", *args)
                self.assertCountEqual([row.printing_id for row in result], ["a", "p1", "p2"])
