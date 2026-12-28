import sqlite3
from dataclasses import dataclass

@dataclass
class PrintingSearchResult:
    printing_id: str
    card_id: str
    set_code: str
    card_number: str
    effect_text: str | None
    rarity: str | None
    release_date: str | None
    source_type: str

@dataclass
class CardSearchResult:
    card_id: str
    name: str
    normalized_name: str

def find_cards_by_name(
    conn: sqlite3.Connection,
    normalized_name: str
) -> list[CardSearchResult]:
    """正規化されたカード名で完全一致検索する。"""

    sql = """
    SELECT
        card_id,
        name,
        normalized_name
    FROM
        cards
    WHERE
        normalized_name = ?
"""

    cursor = conn.execute(sql, (normalized_name,))
    rows = cursor.fetchall()

    return [
        CardSearchResult(*row)
        for row in rows
    ]

def find_cards_by_partial_name(
    conn: sqlite3.Connection,
    normalized_name: str
) -> list[CardSearchResult]:
    """正規化されたカード名で部分一致検索をする"""

    if not normalized_name.strip():
        return []

    sql = """
    SELECT
        card_id,
        name,
        normalized_name
    FROM
        cards
    WHERE
        instr(normalized_name, ?) > 0
"""
    cursor = conn.execute(sql, (normalized_name,))
    rows = cursor.fetchall()

    return [
        CardSearchResult(*row)
        for row in rows
    ]

def find_printings_by_card_id_and_set_code(
    conn: sqlite3.Connection,
    card_id: str,
    set_code: str | None = None
) -> list[PrintingSearchResult]:
    """カードIDと収録弾コードに一致する収録版を取得する"""

    sql = """
    SELECT
        printing_id,
        card_id,
        set_code,
        card_number,
        effect_text,
        rarity,
        release_date,
        source_type
    FROM
        printings
    WHERE
        card_id = :card_id
    AND
        (:set_code IS NULL OR set_code = :set_code)
"""

    cursor = conn.execute(sql, {
        "card_id": card_id,
        "set_code": set_code
    })
    rows = cursor.fetchall()

    return [
        PrintingSearchResult(*row)
        for row in rows
    ]
