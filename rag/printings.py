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
    printings = load_printings()
    print(f"収録版総数：{len(printings)}件")


def load_printings() -> list[CardPrinting]:
    """cards.jsonを一度だけ読み込み、検証済みの収録版一覧を返す。"""
    cards = [parse_card(raw_card) for raw_card in load_cards()]
    printings = flatten_printings(cards)
    validate_printings(printings)
    return printings


def flatten_printings(cards: list[Card]) -> list[CardPrinting]:
    """親カードからIDと名前を引き継ぎ、効果とレアリティは各版の値を保持する。"""
    printings: list[CardPrinting] = []
    card_ids: set[str] = set()
    for card in cards:
        if not isinstance(card.id, str) or not card.id.strip():
            raise ValueError(f"カードIDが欠損しています。カード名：{card.name}")
        if card.id in card_ids:
            raise ValueError(f"カードIDが重複しています。カードID：{card.id}")
        card_ids.add(card.id)
        if not card.printings:
            raise ValueError(f"収録版が存在しません。カードID：{card.id}")

        parent = next((p for p in card.printings if p.printing_id == card.id), None)
        if parent is None:
            raise ValueError(f"カードIDに一致する収録版が存在しません。カードID：{card.id}")
        if parent.text != card.text or parent.rarity != card.rarity:
            raise ValueError(f"代表版の効果またはレアリティが一致しません。カードID：{card.id}")

        for printing in card.printings:
            printings.append(CardPrinting(
                card_id=card.id,
                name=card.name,
                printing_id=printing.printing_id,
                set_code=printing.set_code,
                card_number=printing.card_number,
                text=printing.text,
                rarity=printing.rarity,
            ))
    return printings


def find_by_printing_id(
    printings: list[CardPrinting],
    target_id: str
) -> CardPrinting | None:
    """指定された収録版IDに一致する収録版を返す。存在しない場合はNoneを返す。"""
    for printing in printings:
        if printing.printing_id == target_id:
            return printing

    return None

def validate_printings(printings: list[CardPrinting]) -> None:
    """収録版データの整合性を検証する。

    以下のいずれかに該当する場合はValueErrorを送出する。
    - 収録版データが0件
    - 収録版IDまたは収録セットと番号の重複
    - 必須項目の欠損
    - 効果またはレアリティが文字列でもNoneでもない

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

        if any(value is not None and not isinstance(value, str)
               for value in (printing.text, printing.rarity)):
            raise ValueError(f"効果またはレアリティの型が不正です。収録版ID：{printing.printing_id}")

    if has_duplicate_printing_ids(printings):
        raise ValueError("収録版ID（printing_id）が重複しています。")

    seen: set[tuple[str, str]] = set()
    for printing in printings:
        prefix = printing.set_code.lower().replace("-", "")
        key = (prefix, printing.card_number.upper())
        if key in seen:
            raise ValueError(f"収録セットと番号が重複しています。対象：{key}")
        seen.add(key)

    printings_without_text = find_printings_without_text(printings)
    if printings_without_text:
        warnings.warn(
           f"効果テキストが存在しない収録版が{len(printings_without_text)}件あります。"
        )

def has_duplicate_printing_ids(
    printings: list[CardPrinting]
) -> bool:
    """収録版IDが重複している場合はTrueを返す。"""
    printing_ids = {printing.printing_id for printing in printings}
    has_duplicates = len(printing_ids) != len(printings)

    return has_duplicates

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

    return any(not isinstance(field, str) or not field.strip() for field in required_fields)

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
