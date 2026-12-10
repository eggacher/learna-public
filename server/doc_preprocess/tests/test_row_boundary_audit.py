"""题框诊断只报告被边界切开的笔迹，不声称完成归属。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.row_boundary_audit import audit_row_boundaries
from app.core.segmenter import QuestionProposal


class RowBoundaryAuditTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((120, 200), 255, dtype=np.uint8)
        self.questions = (
            QuestionProposal('1', ((0, 10, 100, 65),), ()),
            QuestionProposal('2', ((0, 60, 100, 110),), ()),
            QuestionProposal('3', ((100, 10, 200, 110),), ()),
        )

    def test_reports_stroke_crossing_boundary_in_same_column(self):
        self.image[54:68, 30:35] = 0
        result = audit_row_boundaries(self.image, self.questions)
        self.assertEqual(len(result), 1)
        self.assertEqual((result[0].previous_label, result[0].next_label), ('1', '2'))
        self.assertEqual(result[0].crossing_components, ((30, 54, 35, 68),))

    def test_vertical_rule_does_not_create_false_crossing(self):
        self.image[:, 98:100] = 0
        self.image[35:40, 20:25] = 0
        self.image[75:80, 20:25] = 0
        result = audit_row_boundaries(self.image, self.questions)
        self.assertEqual(result[0].crossing_components, ())

    def test_overlapping_question_rectangles_are_not_treated_as_a_cut(self):
        self.image[61:65, 30:35] = 0
        result = audit_row_boundaries(self.image, self.questions)
        self.assertEqual(result[0].crossing_components, ())

    def test_invalid_region_is_rejected(self):
        questions = (QuestionProposal('1', ((0, 10, 250, 50),), ()),)
        with self.assertRaises(ValueError):
            audit_row_boundaries(self.image, questions)


if __name__ == '__main__':
    unittest.main()
