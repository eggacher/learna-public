"""题号候选按栏排序，跨栏孤立小问不能静默归到上一栏。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.structure_candidates import structure_candidates


class StructureTests(unittest.TestCase):
    def test_column_order_and_unresolved_cross_column_parent(self):
        lines = [
            OcrLine('(2) 续题', 0.9, (600, 20, 700, 40)),
            OcrLine('2. 下一题', 0.9, (50, 300, 200, 320)),
            OcrLine('(1) 小问', 0.9, (50, 150, 200, 170)),
            OcrLine('1. 大题', 0.9, (50, 100, 200, 120)),
        ]
        columns = ColumnCandidate(500, (1, 2, 3), (0,), ())
        candidates = structure_candidates(lines, columns)
        self.assertEqual([item.anchor.line_index for item in candidates], [3, 2, 1, 0])
        self.assertEqual(candidates[1].parent_line_index, 3)
        self.assertIsNone(candidates[-1].parent_line_index)


if __name__ == '__main__':
    unittest.main()
