import json
from pathlib import Path
import argparse

def count_civilizations(cards):
    by_civilization = {}
    seen_ids = set()
    for card in cards:
        card_id = card["id"]
        if card_id in seen_ids:
            raise ValueError(f"カードIDが重複しています: {card_id}")
        seen_ids.add(card_id)

        for civilization in set(card['civilizations']):
            by_civilization[civilization] = by_civilization.get(civilization, 0) + 1

    return [len(cards), by_civilization];

def load_cards(path: Path):
    with path.open(encoding="utf-8") as file:
        return json.load(file)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", type=Path, help="比較元のカードJSON")
    args = parser.parse_args()
    cards_path = Path(__file__).resolve().parents[2] / "public" / "cards.json"
    cards = load_cards(cards_path)
    total, by_civilization = count_civilizations(cards)
    print(total, by_civilization)

    if args.base is not None:
        base_cards = load_cards(args.base)
        base_total, base_by_civilization = count_civilizations(base_cards)
        total_delta = total - base_total

        civilizations = by_civilization.keys() | base_by_civilization.keys()
        for civilization in sorted(civilizations):
            current_count = by_civilization.get(civilization, 0)
            base_count = base_by_civilization.get(civilization, 0)
            print(f"- {civilization}: {current_count - base_count:+d}")
        
        print(f"総件数の差分: {total_delta:+d}")

if __name__ == "__main__":
    main()