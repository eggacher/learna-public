"""无大题号计算小问的候选必须保留例题并拒绝跳号。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.standalone_calculations import propose_standalone_calculations


class StandaloneCalculationTests(unittest.TestCase):
    def setUp(self):
        self.lines = [
            OcrLine('【例5】计算', 0.9, (20, 10, 300, 30)),
            OcrLine('强化训练', 0.9, (20, 100, 300, 120)),
            OcrLine('计算（使用简便方法）', 0.9, (20, 140, 300, 160)),
            OcrLine('(1) 算式', 0.9, (20, 180, 300, 200)),
            OcrLine('(2) 算式', 0.9, (20, 300, 300, 320)),
            OcrLine('(3) 算式', 0.9, (520, 20, 800, 40)),
            OcrLine('(4) 算式', 0.9, (520, 200, 800, 220)),
        ]
        self.columns = ColumnCandidate(500, (0, 1, 2, 3, 4), (5, 6), ())

    def test_contiguous_questions_share_instruction_and_exclude_example(self):
        result = propose_standalone_calculations(self.lines, 1000, 500, self.columns)
        self.assertIsNotNone(result)
        self.assertEqual([item.label for item in result.questions], ['(1)', '(2)', '(3)', '(4)'])
        self.assertTrue(all(item.materials == ((20, 140, 300, 160),) for item in result.questions))
        self.assertIn((0, 0, 500, 180), result.unassigned)

    def test_gap_does_not_invent_missing_question(self):
        self.lines[5] = OcrLine('(5) 算式', 0.9, (520, 20, 800, 40))
        self.assertIsNone(propose_standalone_calculations(self.lines, 1000, 500, self.columns))

    def test_indented_outlier_is_kept_for_review(self):
        self.lines.append(OcrLine('(9) 干扰', .8, (570, 100, 700, 120)))
        columns = ColumnCandidate(500, (0, 1, 2, 3, 4), (5, 7, 6), ())
        result = propose_standalone_calculations(self.lines, 1000, 500, columns)
        self.assertEqual([item.label for item in result.questions], ['(1)', '(2)', '(3)', '(4)'])
        self.assertIn(self.lines[7].box, result.unassigned)

    def test_calculation_instruction_does_not_depend_on_heading_name(self):
        self.lines[1] = OcrLine('随堂练习', 0.9, (20, 100, 300, 120))
        result = propose_standalone_calculations(self.lines, 1000, 500, self.columns)
        self.assertIsNotNone(result)
        self.assertEqual([item.label for item in result.questions], ['(1)', '(2)', '(3)', '(4)'])

    def test_section_heading_preserves_missing_ocr_instruction_area(self):
        self.lines[2] = OcrLine('未识别的说明', .4, (20, 140, 300, 160))
        result = propose_standalone_calculations(self.lines, 1000, 500, self.columns)
        self.assertEqual(result.questions[0].materials, ((0, 100, 500, 180),))
        self.assertTrue(result.reasons)

    def test_example_subquestion_before_instruction_stays_unassigned(self):
        self.lines[0] = OcrLine('(1) 例题', 0.9, (20, 10, 300, 30))
        result = propose_standalone_calculations(self.lines, 1000, 500, self.columns)
        self.assertIsNotNone(result)
        self.assertEqual([item.label for item in result.questions], ['(1)', '(2)', '(3)', '(4)'])
        self.assertIn((0, 0, 500, 180), result.unassigned)

    def test_same_height_anchors_do_not_invent_vertical_questions(self):
        self.lines[4] = OcrLine('(2) 算式', 0.9, (320, 180, 480, 200))
        self.assertIsNone(propose_standalone_calculations(self.lines, 1000, 500, self.columns))

    def test_question_boundaries_preserve_uncertain_content_for_review(self):
        result = propose_standalone_calculations(self.lines, 1000, 500, self.columns)
        first, second = result.questions[:2]
        self.assertLess(second.regions[0][1], self.lines[4].box[1])
        self.assertGreater(first.regions[0][3], self.lines[4].box[1])
        self.assertIn((0, second.regions[0][1], 500, first.regions[0][3]), result.unassigned)

    def test_multiline_ocr_box_does_not_expand_overlap_without_limit(self):
        self.lines[4] = OcrLine('(2) 算式', 0.9, (20, 300, 300, 450))
        result = propose_standalone_calculations(self.lines, 1000, 500, self.columns)
        first, second = result.questions[:2]
        self.assertEqual(second.regions[0][1], 270)
        self.assertEqual(first.regions[0][3], 315)
        self.assertIn((0, 270, 500, 315), result.unassigned)

    def test_spanning_instruction_remains_available_for_material(self):
        self.lines[2] = OcrLine('计算（使用简便方法）', 0.9, (20, 140, 530, 160))
        columns = ColumnCandidate(500, (0, 1, 3, 4), (5, 6), (2,))
        result = propose_standalone_calculations(self.lines, 1000, 500, columns)
        self.assertIsNotNone(result)
        self.assertEqual(len(result.questions), 4)
        self.assertEqual(result.questions[0].materials, ((20, 140, 530, 160),))
        self.assertIn((20, 140, 530, 160), result.unassigned)


if __name__ == '__main__':
    unittest.main()
