import sqlite3

from rag.database.repository import (
    CardSearchResult,
    PrintingSearchResult,
    find_cards_by_name,
    find_cards_by_partial_name,
    find_printings_by_card_id_and_set_code
)
from rag.retrieval.normalize import normalize_name

def search_cards(
    conn: sqlite3.Connection,
    keyword: str
) -> list[CardSearchResult]:
    """検索ワードを正規化し、完全一致を優先してカードを検索する"""

    normalized_name = normalize_name(keyword)
    result = find_cards_by_name(conn, normalized_name)

    if result:
        return result

    return find_cards_by_partial_name(conn, normalized_name)

def search_printings(
    conn: sqlite3.Connection,
    keyword: str,
    set_code: str | None = None
) -> list[PrintingSearchResult]:
    """カード名と収録弾コードから収録版を検索する。"""
    search_card_result = search_cards(conn, keyword)
    search_printing_result: list[PrintingSearchResult] = []

    for card in search_card_result:
        printings = find_printings_by_card_id_and_set_code(
            conn, card.card_id, set_code
        )
        search_printing_result.extend(printings)

    return search_printing_result
