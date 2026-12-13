"""Generate WebP thumbnails for the search results list from official card images."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from http.client import HTTPException
from io import BytesIO
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from time import monotonic
from urllib.request import Request, urlopen

from PIL import Image


PUBLIC = Path(__file__).resolve().parents[2] / "public"
OUTPUT = PUBLIC / "images" / "card-thumbnails"
IMAGE_BASE = "https://dm.takaratomy.co.jp/wp-content/card/cardimage"
CARD_ID = re.compile(r"[A-Za-z0-9-]+")
WIDTH = 128


def catalog_ids():
    classic = json.loads((PUBLIC / "cards.json").read_text(encoding="utf-8"))
    extra = json.loads((PUBLIC / "data/cards-2009.json").read_text(encoding="utf-8"))
    return {card["id"] for card in classic + extra["cards"] if CARD_ID.fullmatch(card["id"])}


def build_thumbnail(card_id, deadline, staging):
    destination = OUTPUT / f"{card_id}.webp"
    if destination.is_file():
        return card_id, None
    if monotonic() >= deadline:
        return card_id, "generation time limit reached"

    request = Request(
        f"{IMAGE_BASE}/{card_id}.jpg",
        headers={"Accept": "image/jpeg", "User-Agent": "DuelMastersClassic08/thumbnail-builder"},
    )
    try:
        with urlopen(request, timeout=8) as response:
            if response.headers.get_content_maintype() != "image":
                return card_id, "expected an image response"
            source = response.read(2 * 1024 * 1024 + 1)
        if len(source) > 2 * 1024 * 1024:
            return card_id, "image larger than 2 MiB"
        with Image.open(BytesIO(source), formats=("JPEG", "WEBP", "PNG")) as image:
            height = max(1, round(image.height * WIDTH / image.width))
            image.thumbnail((WIDTH, height), Image.Resampling.LANCZOS)
            thumbnail = BytesIO()
            image.save(thumbnail, "WEBP", quality=78)
    except (OSError, HTTPException, Image.DecompressionBombError) as error:
        return card_id, str(error)

    temporary = staging / destination.name
    temporary.write_bytes(thumbnail.getvalue())
    temporary.replace(destination)
    return card_id, None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("card_ids", nargs="*", help="Optional subset of catalog IDs for local checks")
    args = parser.parse_args()
    ids = catalog_ids()
    if set(args.card_ids) - ids:
        parser.error("card IDs must exist in the catalog")

    OUTPUT.mkdir(parents=True, exist_ok=True)
    failures = []
    # 公式画像の取得が長引いても、取得済みのサムネイルでデプロイを続ける。
    with TemporaryDirectory(dir=OUTPUT) as temporary_dir:
        staging = Path(temporary_dir)
        build = partial(build_thumbnail, deadline=monotonic() + 12 * 60, staging=staging)
        with ThreadPoolExecutor(max_workers=4) as workers:
            for card_id, error in workers.map(build, sorted(set(args.card_ids) or ids)):
                if error:
                    failures.append((card_id, error))

        available = sorted(card_id for card_id in ids if (OUTPUT / f"{card_id}.webp").is_file())
        manifest = staging / "index.json"
        manifest.write_text(json.dumps(available, separators=(",", ":")), encoding="utf-8")
        manifest.replace(OUTPUT / manifest.name)
    print(f"Card thumbnails: {len(available)}/{len(ids)} available")
    for card_id, error in failures[:10]:
        print(f"  {card_id}: {error}")
    if failures:
        print(f"  {len(failures)} unavailable in this run (the site falls back to official images)")


if __name__ == "__main__":
    main()
