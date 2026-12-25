import sqlite3
from pathlib import Path
from rag.models import Card, load_cards, parse_card
import json
from rag.retrieval.normalize import normalize_name
from rag.printings import CardPrinting, flatten_printings, validate_printings

DB_PATH  = Path(__file__).resolve().parents[2] / "data/rag/cards.db"

def connect_db(db_path: Path) -> sqlite3.Connection:
    """SQLiteに接続し、接続オブジェクトを返す。"""
    conn = sqlite3.connect(db_path)
    conn.execute("PRAGMA foreign_keys = ON")
    return conn

def create_tables(conn: sqlite3.Connection) -> None:
    """DDLファイルを読み込み、テーブルとインデックスを作成する。"""
    schema_path = Path(__file__).with_name("schema.sql")
    sql = schema_path.read_text(encoding="utf-8")
    # 複数のSQL文をまとめて実行
    conn.executescript(sql)

def to_card_row(card: Card) -> tuple:
    """CardインスタンスをDB登録用のタプルに変換する。"""
    civilizations_json = json.dumps(card.civilizations, ensure_ascii=False)
    races_json = json.dumps(card.races, ensure_ascii=False)
    normalized_name = normalize_name(card.name)

    return (
        card.id,
        card.name,
        normalized_name,
        card.card_type,
        card.cost,
        card.power,
        civilizations_json,
        races_json,
        "classic08"
    )

def to_printing_row(printing: CardPrinting) -> tuple:
    """収録版データをDB登録用のタプルに変換する"""

    return (
        printing.printing_id,
        printing.card_id,
        printing.set_code,
        printing.card_number,
        printing.text,
        printing.rarity,
        None,
        "official"
    )

def insert_cards(
    conn: sqlite3.Connection,
    card_rows: list[tuple]
) -> None:
    """カードマスタにカードデータを一括登録する。"""
    sql = """
    INSERT INTO cards (
        card_id,
        name,
        normalized_name,
        card_type,
        cost,
        power,
        civilizations,
        races,
        pool
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
"""
    conn.executemany(sql, card_rows)

def insert_printings(
    conn: sqlite3.Connection,
    printing_rows: list[tuple]
) -> None:
    """収録版マスタに収録版データを一括登録する。"""
    sql = """
    INSERT INTO printings (
        printing_id,
        card_id,
        set_code,
        card_number,
        effect_text,
        rarity,
        release_date,
        source_type
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
"""
    conn.executemany(sql, printing_rows)

def delete_all_cards(conn: sqlite3.Connection) -> None:
    """カードマスタと収録版マスタの全データを削除する。"""
    sql = """
    DELETE FROM cards
"""

    conn.execute(sql)

def main() -> None:
    raw_cards = load_cards()
    cards = [
        parse_card(raw_card)
        for raw_card in raw_cards
    ]
    card_rows = [
        to_card_row(card)
        for card in cards
    ]
    printings = flatten_printings(cards)
    validate_printings(printings)
    printing_rows = [
        to_printing_row(printing)
        for printing in printings
    ]
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = connect_db(DB_PATH)

    try:
        create_tables(conn)
        delete_all_cards(conn)
        insert_cards(conn, card_rows)
        insert_printings(conn, printing_rows)
        conn.commit()
    except sqlite3.Error:
        conn.rollback()
        raise
    finally:
        conn.close()

if __name__ == "__main__":
    main()
