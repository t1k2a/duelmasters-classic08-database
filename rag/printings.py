import json
from pathlib import Path
from dataclasses import dataclass
import warnings
from rag.models import Card, load_cards, parse_card

@dataclass
class CardPrinting:
    printing_id: str
    card_id: str
    name: str
    set_code: str
    card_number: str
    text: str | None
    rarity: str | None

def main() -> None:
    """収録版データを読み込み、CardPrintingに変換して総件数を表示する。"""
    raw_printings = load_printings()
    printings = [
        parse_card_printing(raw_printing)
        for raw_printing in raw_printings
    ]
    print(f"収録版総数：{len(printings)}件")

    raw_cards = load_cards()
    cards = [
        parse_card(raw_card)
        for raw_card in raw_cards
    ]

    validate_printings(printings, cards)

def load_printings() -> list[dict]:
    """収録版JSONファイルを読み込み、辞書型のリストとして返す。"""
    rag_dir = Path(__file__).resolve().parents[1] / "data/rag/"
    raw_printings = json.loads((rag_dir / "card-printings.json").read_text(encoding="utf-8"))
    return raw_printings

def parse_card_printing(raw_printing: dict) -> CardPrinting:
    """収録版データ1件を辞書型からCardPrintingに変換する。"""
    return CardPrinting(
        printing_id = raw_printing["printingId"],
        card_id = raw_printing["cardId"],
        name = raw_printing["name"],
        set_code = raw_printing["setCode"],
        card_number = raw_printing["cardNumber"],
        text = raw_printing["text"],
        rarity = raw_printing["rarity"]
    )

def find_by_printing_id(
    printings: list[CardPrinting],
    target_id: str
) -> CardPrinting | None:
    """指定された収録版IDに一致する収録版を返す。存在しない場合はNoneを返す。"""
    for printing in printings:
        if printing.printing_id == target_id:
            return printing

    return None

def validate_printings(
    printings: list[CardPrinting],
    cards: list[Card]
) -> None:
    """収録版データの整合性を検証する。

    以下のいずれかに該当する場合はValueErrorを送出する。
    - 収録版データが0件
    - 収録版IDの重複
    - カード一覧に存在しないカードIDの参照
    - 必須項目の欠損

    効果テキストが存在しない場合は警告を出力する。
    """
    if not printings:
        raise ValueError("収録版データが1件も存在しません。")

    for printing in printings:
        if has_missing_required_fields(printing):
            raise ValueError(
                f"収録版データの必須項目が欠損しています。"
                f" 収録版ID：{printing.printing_id}"
            )

    if has_duplicate_printing_ids(printings):
        raise ValueError("収録版ID（printing_id）が重複しています。")

    missing_card_ids = find_missing_card_ids(printings, cards)
    if missing_card_ids:
        raise ValueError(
            f"カード一覧に存在しないカードIDが含まれています。"
            f" 対象ID：{sorted(missing_card_ids)}"
        )

    printings_without_text = find_printings_without_text(printings)
    if printings_without_text:
        warnings.warn(
           f"効果テキストが存在しない収録版が{len(printings_without_text)}件あります。"
        )

def has_duplicate_printing_ids(
    printings: list[CardPrinting]
)-> bool:
    """収録版IDが重複している場合はTrueを返す。"""
    printing_ids = {printing.printing_id for printing in printings}
    has_duplicates= len(printing_ids) != len(printings)

    return has_duplicates

def find_missing_card_ids(
    printings: list[CardPrinting],
    cards: list[Card]
) -> set[str]:
    """収録版が参照するカードIDのうち、カード一覧に存在しないIDを集合で返す。"""
    printing_card_ids  = {printing.card_id for printing in printings}
    catalog_card_ids = {card.id for card in cards}
    missing_card_ids = printing_card_ids  - catalog_card_ids

    return missing_card_ids

def has_missing_required_fields(
    printing: CardPrinting
) -> bool:
    """収録版1件の必須項目にNone、空文字、空白のみの値が存在する場合はTrueを返す。"""
    required_fields = (
        printing.printing_id,
        printing.card_id,
        printing.name,
        printing.set_code,
        printing.card_number
    )

    return any(field is None or not field.strip() for field in required_fields)

def find_printings_without_text(
        printings: list[CardPrinting]
) -> list[CardPrinting]:
    """効果テキストがNone、空文字、空白のみの収録版を一覧で返す。"""
    without_text_card: list[CardPrinting] = [
        printing
        for printing in printings
        if printing.text is None or not printing.text.strip()]

    return without_text_card

if __name__ == "__main__":
    main()