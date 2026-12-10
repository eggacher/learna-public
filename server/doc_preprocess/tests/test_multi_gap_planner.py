"""多断号规划只在同栏的递增锚点之间复查，并保留重复锚点。"""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import ColumnCandidate
from app.core.multi_gap_planner import MultiGapPlan, propose_multi_gap_repairs, propose_multi_gap_segments
from app.core.ocr_engine import OcrLine


class MultiGapPlannerTests(unittest.TestCase):
    def test_derives_gaps_and_preserves_duplicate(self):
        image = np.zeros((800, 1000, 3), dtype=np.uint8)
        lines = [OcrLine('(1)', .9, (30, 50, 80, 80)), OcrLine('(1)', .6, (30, 200, 80, 230)),
                 OcrLine('(4)', .9, (30, 500, 80, 530)), OcrLine('(5)', .9, (530, 50, 580, 80)),
                 OcrLine('(6)', .9, (530, 200, 580, 230)), OcrLine('(8)', .9, (530, 500, 580, 530)),
                 OcrLine('计算：', .9, (30, 10, 200, 30))]
        columns = ColumnCandidate(500, (0, 1, 2, 6), (3, 4, 5), ())

        def found(_image, _recognizer, **kwargs):
            return [OcrLine(f'({number})', .8, (kwargs['left'], kwargs['top'] + index * 50,
                                                kwargs['right'], kwargs['top'] + index * 50 + 40))
                    for index, number in enumerate(kwargs['expected'])]

        with patch('app.core.multi_gap_planner.find_multi_gap_candidates', side_effect=found):
            result = propose_multi_gap_repairs(image, lines, columns, object())
        self.assertEqual([item.text for item in result.candidates], ['(2)', '(3)', '(7)'])
        self.assertEqual(result.ambiguous, (lines[1],))

    def test_unconfirmed_missing_anchor_abandons_entire_plan(self):
        image = np.zeros((500, 1000, 3), dtype=np.uint8)
        lines = [OcrLine('(1)', .9, (30, 30, 80, 50)), OcrLine('(3)', .9, (30, 300, 80, 320)),
                 OcrLine('(4)', .9, (530, 30, 580, 50)), OcrLine('计算：', .9, (30, 5, 200, 20))]
        with patch('app.core.multi_gap_planner.find_multi_gap_candidates', return_value=[]):
            result = propose_multi_gap_repairs(image, lines, ColumnCandidate(500, (0, 1), (2,), ()), object())
        self.assertIsNone(result)

    def test_late_duplicate_is_preserved_as_ambiguous(self):
        image = np.zeros((800, 1000, 3), dtype=np.uint8)
        lines = [OcrLine('强化训练', .9, (30, 10, 200, 30)), OcrLine('(1)', .9, (30, 50, 80, 80)),
                 OcrLine('(2)', .9, (30, 160, 80, 190)), OcrLine('(1)', .6, (30, 280, 80, 310)),
                 OcrLine('(4)', .9, (30, 500, 80, 530)), OcrLine('(5)', .9, (530, 50, 580, 80))]
        def found(_image, _recognizer, **kwargs):
            return [OcrLine('(3)', .8, (kwargs['left'], kwargs['top'] + 40, kwargs['right'], kwargs['top'] + 80))]
        with patch('app.core.multi_gap_planner.find_multi_gap_candidates', side_effect=found):
            result = propose_multi_gap_repairs(image, lines, ColumnCandidate(500, (0, 1, 2, 3, 4), (5,), ()), object())
        self.assertEqual([item.text for item in result.candidates], ['(3)'])
        self.assertEqual(result.ambiguous, (lines[3],))

    def test_without_calculation_instruction_never_calls_recognizer(self):
        image = np.zeros((500, 1000, 3), dtype=np.uint8)
        lines = [OcrLine('(1)', .9, (30, 30, 80, 50)), OcrLine('(3)', .9, (30, 300, 80, 320)),
                 OcrLine('(4)', .9, (530, 30, 580, 50))]
        with patch('app.core.multi_gap_planner.find_multi_gap_candidates') as scan:
            result = propose_multi_gap_repairs(image, lines, ColumnCandidate(500, (0, 1), (2,), ()), object())
        self.assertIsNone(result)
        scan.assert_not_called()

    def test_rebuilt_segments_preserve_original_ambiguous_area(self):
        image = np.zeros((800, 1000, 3), dtype=np.uint8)
        lines = [OcrLine('计算：', .9, (30, 10, 200, 30)), OcrLine('(1)', .9, (30, 50, 80, 80)),
                 OcrLine('(1)', .6, (30, 200, 80, 230)), OcrLine('(4)', .9, (30, 500, 80, 530)),
                 OcrLine('(5)', .9, (530, 50, 580, 80)), OcrLine('(6)', .9, (530, 200, 580, 230)),
                 OcrLine('(8)', .9, (530, 500, 580, 530))]
        new = (OcrLine('(2)', .8, (30, 150, 100, 180)), OcrLine('(3)', .8, (30, 350, 100, 380)),
               OcrLine('(7)', .8, (530, 350, 600, 380)))
        columns = ColumnCandidate(500, (0, 1, 2, 3), (4, 5, 6), ())
        with patch('app.core.multi_gap_planner.propose_multi_gap_repairs', return_value=MultiGapPlan(new, (lines[2],))):
            result = propose_multi_gap_segments(image, lines, columns, object())
        self.assertEqual([item.label for item in result.questions], [f'({number})' for number in range(1, 9)])
        self.assertIn(lines[2].box, result.unassigned)


if __name__ == '__main__':
    unittest.main()
