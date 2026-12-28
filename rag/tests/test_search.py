import unittest
from pathlib import Path

from rag.database.build_index import connect_db, create_tables
from rag.database.repository import CardSearchResult, PrintingSearchResult
from rag.retrieval.search import search_cards, search_printings


class SearchTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = connect_db(Path(":memory:"))
        self.addCleanup(self.conn.close)
        create_tables(self.conn)
        self.conn.executemany("""
            INSERT INTO cards (
                card_id, name, normalized_name, card_type, civilizations, races, pool
            ) VALUES (?, ?, ?, 'クリーチャー', '[]', '[]', 'classic08')
        """, [
            ("a", "試験竜Ａ", "試験竜A"),
            ("b", "試験竜Ａ改", "試験竜A改"),
        ])
        self.first = CardSearchResult("a", "試験竜Ａ", "試験竜A")
        self.second = CardSearchResult("b", "試験竜Ａ改", "試験竜A改")


class SearchCardsTest(SearchTestCase):
    def test_exact_match_takes_priority(self) -> None:
        """[UT-116] 完全一致した場合は部分一致だけの候補を含めない"""
        self.assertEqual(search_cards(self.conn, "試験竜A"), [self.first])

    def test_partial_match(self) -> None:
        """[UT-117] 完全一致がない場合は部分一致した候補をすべて返す"""
        self.assertCountEqual(search_cards(self.conn, "試験竜"), [self.first, self.second])

    def test_normalize_keyword(self) -> None:
        """[UT-118] 完全一致・部分一致ともに全角英字を正規化して検索する"""
        self.assertEqual(search_cards(self.conn, "試験竜Ａ"), [self.first])
        self.assertCountEqual(search_cards(self.conn, "竜Ａ"), [self.first, self.second])

    def test_no_match(self) -> None:
        """[UT-119] どちらの検索でも該当しない場合は空リストを返す"""
        self.assertEqual(search_cards(self.conn, "該当なし"), [])

    def test_blank_keyword(self) -> None:
        """[UT-120] 空文字や空白のみの場合は空リストを返す"""
        for keyword in ("", " ", "　", "\t"):
            with self.subTest(keyword=keyword):
                self.assertEqual(search_cards(self.conn, keyword), [])


class SearchPrintingsTest(SearchTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.conn.executemany("""
            INSERT INTO printings (printing_id, card_id, set_code, card_number, source_type)
            VALUES (?, ?, ?, ?, 'official')
        """, [
            ("a1", "a", "DM-01", "1/3"),
            ("a2", "a", "DM-01", "2/3"),
            ("b1", "b", "DM-01", "3/3"),
            ("b2", "b", "DM-02", "1/1"),
        ])
        self.a1 = PrintingSearchResult("a1", "a", "DM-01", "1/3", None, None, None, "official")
        self.a2 = PrintingSearchResult("a2", "a", "DM-01", "2/3", None, None, None, "official")
        self.b1 = PrintingSearchResult("b1", "b", "DM-01", "3/3", None, None, None, "official")

    def test_exact_match(self) -> None:
        """[UT-121] 完全一致したカードの指定弾にある収録版をすべて返す"""
        result = search_printings(self.conn, "試験竜Ａ", "DM-01")
        self.assertCountEqual(result, [self.a1, self.a2])

    def test_missing_set(self) -> None:
        """[UT-122] 指定弾に未収録なら別の弾や部分一致のカードで補わない"""
        self.assertEqual(search_printings(self.conn, "試験竜A", "DM-02"), [])

    def test_partial_matches(self) -> None:
        """[UT-123] 複数カードの指定弾の収録版を一つのリストにまとめる"""
        result = search_printings(self.conn, "試験竜", "DM-01")
        self.assertCountEqual(result, [self.a1, self.a2, self.b1])

    def test_no_card(self) -> None:
        """[UT-124] カード名が一致しない場合は空リストを返す"""
        self.assertEqual(search_printings(self.conn, "該当なし", "DM-01"), [])

    def test_omitted_set(self) -> None:
        """[UT-125] 収録弾を省略すると該当カードの全収録版を返す"""
        result = search_printings(self.conn, "試験竜A改")
        self.assertCountEqual(result, [
            self.b1,
            PrintingSearchResult("b2", "b", "DM-02", "1/1", None, None, None, "official"),
        ])
