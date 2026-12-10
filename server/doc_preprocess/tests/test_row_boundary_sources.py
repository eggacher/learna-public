"""OCR 位置可提供线索，但不能自动断定笔迹所属题目。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.ocr_engine import OcrLine
from app.core.row_boundary_sources import collect_boundary_sources
from app.core.segmenter import QuestionProposal


class BoundarySourcesTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((120, 200), 255, dtype=np.uint8)
        self.image[54:68, 30:35] = 0
        self.questions = (QuestionProposal('1', ((0, 10, 100, 60),), ()),
                          QuestionProposal('2', ((0, 60, 100, 110),), ()))

    def test_previous_and_next_line_overlap_is_kept_ambiguous(self):
        lines = [OcrLine('1.作答', .9, (20, 50, 50, 68)),
                 OcrLine('2.题目', .9, (20, 60, 50, 80))]
        item = collect_boundary_sources(self.image, self.questions, lines)[0]
        self.assertEqual(item.previous_position_lines, (0,))
        self.assertEqual(item.next_position_lines, (1,))
        self.assertEqual(item.status, 'needs-review')

    def test_cross_column_line_and_uncovered_ink_are_not_assigned(self):
        lines = [OcrLine('跨栏', .9, (20, 50, 150, 70))]
        item = collect_boundary_sources(self.image, self.questions, lines)[0]
        self.assertEqual(item.uncertain_lines, (0,))
        self.assertEqual(item.previous_position_lines, ())
        no_lines = collect_boundary_sources(self.image, self.questions, [])[0]
        self.assertEqual(no_lines.previous_position_lines, ())
        self.assertEqual(no_lines.next_position_lines, ())
        self.assertEqual(no_lines.status, 'needs-review')

    def test_duplicate_label_cannot_be_used_to_attribute_lines(self):
        questions = self.questions + (QuestionProposal('1', ((100, 10, 200, 60),), ()),)
        lines = [OcrLine('1.题目', .9, (20, 50, 50, 70))]
        item = collect_boundary_sources(self.image, questions, lines)[0]
        self.assertEqual(item.uncertain_lines, (0,))


if __name__ == '__main__':
    unittest.main()
