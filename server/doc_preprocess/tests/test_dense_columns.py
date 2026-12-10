"""密集题号只能提出保守分栏候选，跨栏行仍必须保留。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.dense_columns import find_dense_columns
from app.core.ocr_engine import OcrLine


class DenseColumnTests(unittest.TestCase):
    def test_aligned_sequences_propose_columns_and_keep_crossing_lines(self):
        lines = [OcrLine(f'{i}. 题目', .95, (50, 50 + i * 50, 530, 85 + i * 50)) for i in range(1, 7)]
        lines += [OcrLine(f'{i}. 题目', .95, (520, 50 + (i - 6) * 50, 900, 85 + (i - 6) * 50))
                  for i in range(7, 13)]
        lines.append(OcrLine('跨栏笔迹', .9, (450, 180, 590, 210)))
        result = find_dense_columns(lines, 1000, 600)
        self.assertIsNotNone(result)
        self.assertIn(0, result.left_lines)
        self.assertIn(0, result.spanning_lines)
        self.assertIn(12, result.spanning_lines)
        self.assertEqual(len(result.right_lines), 6)

    def test_single_column_with_scattered_numbers_does_not_force_split(self):
        lines = [OcrLine(f'{i}. 题目', .95, (50, i * 50, 900, i * 50 + 30)) for i in range(1, 9)]
        lines += [OcrLine(f'{i}.', .9, (520 + i * 3, 50 + i * 20, 570 + i * 3, 70 + i * 20))
                  for i in (7, 3, 10, 2)]
        self.assertIsNone(find_dense_columns(lines, 1000, 600))

    def test_too_few_numbered_lines_does_not_force_split(self):
        lines = [OcrLine(f'{i}. 题目', .95, (50, i * 50, 430, i * 50 + 30)) for i in range(1, 4)]
        lines += [OcrLine(f'{i}. 题目', .95, (520, i * 50, 900, i * 50 + 30)) for i in range(4, 7)]
        self.assertIsNone(find_dense_columns(lines, 1000, 600))


if __name__ == '__main__':
    unittest.main()
