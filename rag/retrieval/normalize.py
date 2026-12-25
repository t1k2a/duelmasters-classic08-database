import unicodedata

def normalize_name(name: str) -> str:
    """カード名の表記揺れを正規化する。"""

    return unicodedata.normalize("NFKC", name)