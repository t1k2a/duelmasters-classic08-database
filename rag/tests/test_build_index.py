import json
import sqlite3
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from rag.database import build_index as db
from rag.models import parse_card
from rag.printings import CardPrinting


def raw_card() -> dict:
    """テストごとに独立した、代表版と再録版を持つ架空のカードを返す。"""
    return {
        "id": "dm01-001", "name": "試験竜Ａ", "cardType": "クリーチャー",
        "cost": 5, "power": 4000, "civilizations": ["光", "闇"],
        "races": ["ドラゴン"], "setsContaining": ["DM-01", "DM-02"],
        "text": "代表版の効果", "rarity": "R",
        "printings": [
            {"printingId": "dm01-001", "setCode": "DM-01", "cardNumber": "1/110",
             "text": "代表版の効果", "rarity": "R"},
            {"printingId": "dm02-002", "setCode": "DM-02", "cardNumber": "2/55",
             "text": "再録版の効果", "rarity": "C"},
        ],
    }


CARD = ("dm01-001", "試験竜Ａ", "試験竜A", "クリーチャー", 5, 4000,
        '["光", "闇"]', '["ドラゴン"]', "classic08")
PRINTINGS = [
    ("dm01-001", "dm01-001", "DM-01", "1/110", "代表版の効果", "R", None, "official"),
    ("dm02-002", "dm01-001", "DM-02", "2/55", "再録版の効果", "C", None, "official"),
]


def snapshot(conn: sqlite3.Connection) -> tuple[list[tuple], list[tuple]]:
    cards = conn.execute("""
        SELECT card_id, name, normalized_name, card_type, cost, power, civilizations, races, pool
        FROM cards ORDER BY card_id
    """).fetchall()
    printings = conn.execute("""
        SELECT printing_id, card_id, set_code, card_number, effect_text, rarity, release_date, source_type
        FROM printings ORDER BY printing_id
    """).fetchall()
    return cards, printings


class ConnectDbTest(unittest.TestCase):
    def test_connect(self) -> None:
        """[UT-53] SQLiteに接続してSQLを実行できる"""
        with closing(db.connect_db(Path(":memory:"))) as conn:
            self.assertEqual(conn.execute("SELECT 1").fetchone(), (1,))

    def test_missing_directory(self) -> None:
        """[UT-54] 親ディレクトリが存在しない場合、接続は失敗する"""
        with TemporaryDirectory() as directory:
            with self.assertRaises(sqlite3.OperationalError):
                db.connect_db(Path(directory) / "missing" / "cards.db")

    def test_foreign_keys(self) -> None:
        """[UT-60] 接続直後から外部キー制約が有効になる"""
        with closing(db.connect_db(Path(":memory:"))) as conn:
            self.assertEqual(conn.execute("PRAGMA foreign_keys").fetchone(), (1,))


class RowConversionTest(unittest.TestCase):
    def test_card_row(self) -> None:
        """[UT-68〜71] 9列の順序、正規化名、文明と種族のJSONを確認する"""
        row = db.to_card_row(parse_card(raw_card()))
        self.assertEqual(row, CARD)
        self.assertEqual(json.loads(row[6]), ["光", "闇"])
        self.assertEqual(json.loads(row[7]), ["ドラゴン"])

    def test_nullable_card_fields(self) -> None:
        """[UT-72] コストとパワーのNone、空の種族リストを保持する"""
        card = replace(parse_card(raw_card()), cost=None, power=None, races=[])
        row = db.to_card_row(card)
        self.assertEqual(row[4:6], (None, None))
        self.assertEqual(row[7], "[]")

    def setUp(self) -> None:
        self.printing = CardPrinting(
            printing_id="dm02-002", card_id="dm01-001", name="試験竜Ａ",
            set_code="DM-02", card_number="2/55", text="再録版の効果", rarity="C",
        )

    def test_printing_row(self) -> None:
        """[UT-79, UT-80, UT-82] 8列の順序、版別の原文、未確定の発売日を確認する"""
        self.assertEqual(db.to_printing_row(self.printing), PRINTINGS[1])

    def test_missing_effect(self) -> None:
        """[UT-81] 効果とレアリティのNoneを維持する"""
        printing = replace(self.printing, text=None, rarity=None)
        self.assertEqual(db.to_printing_row(printing)[4:6], (None, None))


class CatalogDatabaseTest(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = db.connect_db(Path(":memory:"))
        self.addCleanup(self.conn.close)
        db.create_tables(self.conn)

    def test_create_tables_twice(self) -> None:
        """[UT-55, UT-56] DDL再実行後も両テーブルのデータとインデックスが残る"""
        db.insert_cards(self.conn, [CARD])
        db.insert_printings(self.conn, PRINTINGS)
        db.create_tables(self.conn)
        self.assertEqual(snapshot(self.conn), ([CARD], PRINTINGS))
        index = self.conn.execute("PRAGMA index_info(idx_printings_card_id)").fetchall()
        self.assertEqual([column[2] for column in index], ["card_id"])

    def test_null_constraints(self) -> None:
        """[UT-58, UT-59] 必須項目のNULLは拒否し、コストとパワーのNULLは許可する"""
        for i in (0, 1, 2, 3, 6, 7, 8):
            with self.subTest(column=i), self.assertRaises(sqlite3.IntegrityError):
                db.insert_cards(self.conn, [(*CARD[:i], None, *CARD[i + 1:])])
        row = (*CARD[:4], None, None, *CARD[6:])
        db.insert_cards(self.conn, [row])
        self.assertEqual(snapshot(self.conn)[0], [row])

    def test_insert_cards(self) -> None:
        """[UT-73, UT-74, UT-76] 空リストと複数行の登録結果を確認する"""
        db.insert_cards(self.conn, [])
        self.assertEqual(snapshot(self.conn)[0], [])
        other = ("dm01-002", "試験竜Ｂ", "試験竜B", *CARD[3:])
        db.insert_cards(self.conn, [CARD, other])
        self.assertEqual(snapshot(self.conn)[0], [CARD, other])

    def test_duplicate_card_id(self) -> None:
        """[UT-57, UT-75] 同じカードIDは二重登録できない"""
        db.insert_cards(self.conn, [CARD])
        with self.assertRaises(sqlite3.IntegrityError):
            db.insert_cards(self.conn, [CARD])

    def test_insert_printings(self) -> None:
        """[UT-83, UT-84, UT-87] 空リストと複数の収録版の登録結果を確認する"""
        db.insert_cards(self.conn, [CARD])
        db.insert_printings(self.conn, [])
        self.assertEqual(snapshot(self.conn)[1], [])
        db.insert_printings(self.conn, PRINTINGS)
        self.assertEqual(snapshot(self.conn)[1], PRINTINGS)

    def test_printing_constraints(self) -> None:
        """[UT-61, UT-85, UT-86] 版ID重複、収録枠重複、存在しない親IDを拒否する"""
        db.insert_cards(self.conn, [CARD])
        db.insert_printings(self.conn, PRINTINGS[:1])
        for case, row in [
            ("版ID重複", (PRINTINGS[0][0], *PRINTINGS[1][1:])),
            ("収録枠重複", (PRINTINGS[1][0], *PRINTINGS[0][1:])),
            ("親ID欠落", (PRINTINGS[1][0], "missing", *PRINTINGS[1][2:])),
        ]:
            with self.subTest(case=case), self.assertRaises(sqlite3.IntegrityError):
                db.insert_printings(self.conn, [row])

    def test_delete_and_rollback(self) -> None:
        """[UT-92〜95] 親子の全件削除と再削除の後にロールバックで復元できる"""
        db.insert_cards(self.conn, [CARD])
        db.insert_printings(self.conn, PRINTINGS)
        self.conn.commit()
        for _ in range(2):
            db.delete_all_cards(self.conn)
            self.assertEqual(snapshot(self.conn), ([], []))
        self.conn.rollback()
        self.assertEqual(snapshot(self.conn), ([CARD], PRINTINGS))


class RebuildTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "data" / "rag" / "cards.db"
        path_patch = patch.object(db, "DB_PATH", self.path)
        path_patch.start()
        self.addCleanup(path_patch.stop)
        self.card = raw_card()
        self.cards = [self.card]
        loader = patch.object(db, "load_cards", return_value=self.cards)
        loader.start()
        self.addCleanup(loader.stop)

    def test_build_and_rebuild(self) -> None:
        """[UT-62, UT-63, UT-77, UT-78, UT-88, UT-96, UT-97] 初回構築と再構築で同じ内容が永続化される"""
        self.assertFalse(self.path.parent.exists())
        for _ in range(2):
            db.main()
            with closing(db.connect_db(self.path)) as conn:
                self.assertEqual(snapshot(conn), ([CARD], PRINTINGS))
                self.assertEqual(conn.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_rebuild_removes_reprint(self) -> None:
        """[UT-100] 入力から外した再録版だけが削除され、代表版は残る"""
        db.main()
        self.card["printings"].pop()
        db.main()
        with closing(db.connect_db(self.path)) as conn:
            self.assertEqual(snapshot(conn), ([CARD], PRINTINGS[:1]))

    def test_rebuild_updates_card_name(self) -> None:
        """[UT-101] 改名後は原名と正規化名が更新され、収録版は変化しない"""
        db.main()
        self.card["name"] = "試験竜Ｂ"
        db.main()
        renamed = (CARD[0], "試験竜Ｂ", "試験竜B", *CARD[3:])
        with closing(db.connect_db(self.path)) as conn:
            self.assertEqual(snapshot(conn), ([renamed], PRINTINGS))

    def test_rebuild_removes_card_and_printings(self) -> None:
        """[UT-102] 入力から外したカードとその収録版が残らない"""
        removed = raw_card()
        removed.update(id="dm03-003", name="削除対象", setsContaining=["DM-03"], printings=[{
            "printingId": "dm03-003", "setCode": "DM-03", "cardNumber": "3/55",
            "text": removed["text"], "rarity": removed["rarity"],
        }])
        self.cards.append(removed)
        db.main()
        with closing(db.connect_db(self.path)) as conn:
            cards, printings = snapshot(conn)
            self.assertEqual((len(cards), len(printings)), (2, 3))

        self.cards.pop()
        db.main()
        with closing(db.connect_db(self.path)) as conn:
            self.assertEqual(snapshot(conn), ([CARD], PRINTINGS))

    def test_invalid_printing_before_connect(self) -> None:
        """[UT-99] 収録版IDの重複はDB接続前に検出する"""
        self.card["printings"][1]["printingId"] = self.card["id"]
        with patch.object(db, "connect_db") as connect:
            with self.assertRaisesRegex(ValueError, "printing_id"):
                db.main()
        connect.assert_not_called()
        self.assertFalse(self.path.exists())

    def test_failed_rebuild(self) -> None:
        """[UT-89〜91, UT-98] 再録版の登録失敗時に旧データを復元し、例外を伝播して接続を閉じる"""
        db.main()
        self.card["name"] = "更新後の名前"
        conn = db.connect_db(self.path)
        self.addCleanup(conn.close)
        # 代表版まで登録された状態で2件目のINSERTだけを失敗させる。
        conn.execute("""
            CREATE TEMP TRIGGER fail_reprint BEFORE INSERT ON printings
            WHEN NEW.printing_id = 'dm02-002'
            BEGIN SELECT RAISE(ABORT, '再録版の登録失敗'); END
        """)
        statements: list[str] = []
        conn.set_trace_callback(statements.append)
        with patch.object(db, "connect_db", return_value=conn):
            with self.assertRaisesRegex(sqlite3.IntegrityError, "再録版の登録失敗"):
                db.main()
        self.assertIn("ROLLBACK", statements)
        with self.assertRaises(sqlite3.ProgrammingError):
            conn.cursor()
        with closing(db.connect_db(self.path)) as reopened:
            self.assertEqual(snapshot(reopened), ([CARD], PRINTINGS))
