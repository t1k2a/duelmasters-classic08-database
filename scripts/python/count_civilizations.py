import json
from pathlib import Path
import argparse
from typing import TypedDict

class Card(TypedDict):
    id: str
    civilizations: list[str]

CardCounts = tuple[int, dict[str, int]]

def count_civilizations(cards: list[Card]) -> CardCounts:
    """総カード件数と文明別件数を返す

    多色カードは所属する各文明に1回ずつ数える
    カードIDが重複した場合は、ValueErrorを送出する
    """
    by_civilization = {}
    seen_ids = set()
    for card in cards:
        card_id = card["id"]
        if card_id in seen_ids:
            raise ValueError(f"カードIDが重複しています: {card_id}")
        seen_ids.add(card_id)

        for civilization in set(card['civilizations']):
            by_civilization[civilization] = by_civilization.get(civilization, 0) + 1

    return len(cards), by_civilization

def load_cards(path: Path) -> list[Card]:
    """指定されたUTF-8のJSONファイルからカード一覧を読み込む"""

    with path.open(encoding="utf-8") as file:
        return json.load(file)

def calculate_count_delta(current: CardCounts, base: CardCounts) -> CardCounts:
    """現在の集計から比較元の集計を引き、総件数と文明件数の差を返す

    片方にしか登場しない文明は、もう片方で0件として扱う
    """
    current_total, current_counts = current
    base_total, base_counts = base

    civilizations = current_counts.keys() | base_counts.keys()
    civilization_deltas = {}

    for civilization in civilizations:
        current_count = current_counts.get(civilization, 0)
        base_count = base_counts.get(civilization, 0)
        civilization_deltas[civilization] = current_count - base_count

    return current_total - base_total, civilization_deltas

def main() -> None:
    """カード件数を表示し、--baseが指定された場合は件数差も表示する"""
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", type=Path, help="比較元のカードJSON")
    args = parser.parse_args()
    cards_path = Path(__file__).resolve().parents[2] / "public" / "cards.json"
    cards = load_cards(cards_path)
    total, by_civilization = count_civilizations(cards)
    print(total, by_civilization)

    if args.base is not None:
        base_counts = count_civilizations(load_cards(args.base))
        total_delta, civilization_deltas = calculate_count_delta(
            (total, by_civilization), base_counts
        )

        for civilization, delta in sorted(civilization_deltas.items()):
            print(f"- {civilization}: {delta:+d}")

        print(f"総件数の差分: {total_delta:+d}")

if __name__ == "__main__":
    main()
