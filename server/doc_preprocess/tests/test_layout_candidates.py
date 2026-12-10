"""局部分栏只是候选，通栏行必须保留且单栏不能硬拆。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import find_column_candidate
from app.core.ocr_engine import OcrLine


class LayoutCandidateTests(unittest.TestCase):
    def test_two_columns_keep_spanning_title(self):
        boxes = [(20, 5, 980, 20)]
        boxes += [(20, y, 430, y + 15) for y in (100, 150, 200, 250)]
        boxes += [(570, y, 980, y + 15) for y in (100, 150, 200, 250)]
        lines = [OcrLine('文字', 0.9, box) for box in boxes]
        candidate = find_column_candidate(lines, 1000)
        self.assertIsNotNone(candidate)
        self.assertLess(430, candidate.divider_x)
        self.assertGreater(570, candidate.divider_x)
        self.assertEqual(candidate.spanning_lines, (0,))
        self.assertEqual(len(candidate.left_lines), 4)
        self.assertEqual(len(candidate.right_lines), 4)

    def test_slight_overlap_with_divider_stays_in_majority_column(self):
        boxes = [(20, y, 430, y + 15) for y in (100, 150, 200, 250)]
        boxes += [(570, y, 980, y + 15) for y in (100, 150, 200, 250)]
        boxes += [(20, 300, 504, 315), (535, 350, 980, 365)]
        lines = [OcrLine('文字', 0.9, box) for box in boxes]
        candidate = find_column_candidate(lines, 1000)
        self.assertIsNotNone(candidate)
        self.assertIn(8, candidate.left_lines)
        self.assertIn(9, candidate.right_lines)

    def test_single_column_not_forced_into_two(self):
        lines = [OcrLine('文字', 0.9, (40, y, 950, y + 10)) for y in range(20, 200, 20)]
        self.assertIsNone(find_column_candidate(lines, 1000))


if __name__ == '__main__':
    unittest.main()
