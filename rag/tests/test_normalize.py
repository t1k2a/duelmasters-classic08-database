import unittest

from rag.retrieval.normalize import normalize_name


class NormalizeNameTest(unittest.TestCase):
    def test_half_width_katakana(self) -> None:
        """[UT-64] 半角カタカナと濁点を全角に正規化する"""
        self.assertEqual(normalize_name("ﾎﾞﾙﾒﾃｳｽ"), "ボルメテウス")

    def test_full_width_alphanumeric(self) -> None:
        """[UT-65] 全角英数字とハイフンを半角に正規化する"""
        self.assertEqual(normalize_name("ＤＭ－０１"), "DM-01")

    def test_normalized_name(self) -> None:
        """[UT-66] 正規化済みの名前は変化しない"""
        name = "凶戦士ブレイズ・クロー"
        self.assertEqual(normalize_name(name), name)

    def test_empty_name(self) -> None:
        """[UT-67] 空文字はそのまま返す"""
        self.assertEqual(normalize_name(""), "")
