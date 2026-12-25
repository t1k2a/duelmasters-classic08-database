import json
from pathlib import Path
from dataclasses import dataclass

@dataclass
class Printing:
    printing_id: str
    text: str | None
    set_code: str
    card_number: str
    rarity: str | None

@dataclass
class Card:
    id: str
    name: str
    cost: int | None
    power: int | None
    text: str | None
    civilizations: list[str]
    races: list[str]
    rarity: str | None
    printings: list[Printing]
    sets_containing: list[str]
    card_type: str

def main() -> None:
    raw_cards = load_cards()
    cards = [
        parse_card(raw_card)
        for raw_card in raw_cards
    ]
    target_id = "dm01-100"
    cards_count = len(cards)
    print(f"カード総数：{cards_count}枚")
    card = find_by_card_id(cards, target_id)
    if card is None:
        print("見つかりませんでした")
    else:
        display_card(card)


def load_cards() -> list[dict]:
    public_dir = Path(__file__).resolve().parents[1] / "public"
    cards = json.loads((public_dir / "cards.json").read_text(encoding="utf-8"))
    return cards


def find_by_card_id(cards: list[Card], target_id: str) -> Card | None:
    for card in cards:
        if card.id == target_id:
            return card

    return None


def display_card(card: Card) -> None:
    card_id = card.id
    card_name = card.name
    card_cost = card.cost
    card_power = card.power if card.power is not None else "-"
    card_text = card.text
    print(f"カードID：{card_id}")
    print(f"カード名：{card_name}")
    print(f"コスト：{card_cost}")
    print(f"パワー：{card_power}")
    print(f"効果：{card_text}")

def parse_printing(raw_printing: dict) -> Printing:
    return Printing(
        printing_id = raw_printing["printingId"],
        text = raw_printing["text"],
        set_code = raw_printing["setCode"],
        card_number = raw_printing["cardNumber"],
        rarity = raw_printing["rarity"],
    )

def parse_card(raw_card: dict) -> Card:
    printings = [
        parse_printing(printing)
        for printing in raw_card["printings"]
    ]

    return Card(
            id = raw_card["id"],
            name = raw_card["name"],
            cost = raw_card["cost"],
            power = raw_card["power"],
            text = raw_card["text"],
            civilizations = raw_card["civilizations"],
            races = raw_card["races"],
            rarity = raw_card["rarity"],
            printings = printings,
            sets_containing = raw_card["setsContaining"],
            card_type = raw_card["cardType"])

if __name__ == "__main__":
    main()
