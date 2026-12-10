"""断号补检须有两种窗口的真实识别证据，不能仅凭数字顺序猜框。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.recover_missing_standalone_anchor import recover_missing_standalone_anchor


class Recognizer:
    def __init__(self, results):
        self.results = iter(results)

    def recognize_line(self, _image):
        return next(self.results, None)


class RecoverMissingStandaloneTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((600, 1000, 3), 255, np.uint8)
        self.lines = [
            OcrLine('计算：', 0.9, (20, 20, 200, 40)),
            OcrLine('(1) 算式', 0.9, (40, 80, 250, 110)),
            OcrLine('(2) 算式', 0.9, (40, 180, 250, 210)),
            OcrLine('(4) 算式', 0.9, (40, 400, 250, 430)),
            OcrLine('(5) 算式', 0.9, (540, 80, 750, 110)),
        ]
        self.columns = ColumnCandidate(500, (0, 1, 2, 3), (4,), ())

    def test_two_views_recognize_marker_followed_by_expression(self):
        result = recover_missing_standalone_anchor(
            self.image, self.lines, self.columns, Recognizer([('(3)+2', 0.8), ('(3)', 0.7)]),
        )
        self.assertIsNotNone(result)
        self.assertEqual(result[0].text, '(3)')
        self.assertEqual(result[1], 'left')

    def test_single_or_conflicting_recognition_does_not_fill_gap(self):
        result = recover_missing_standalone_anchor(
            self.image, self.lines, self.columns, Recognizer([('(3)', 0.8), ('(8)', 0.9)]),
        )
        self.assertIsNone(result)

    def test_shifted_view_can_confirm_when_narrow_view_cannot(self):
        result = recover_missing_standalone_anchor(
            self.image, self.lines, self.columns, Recognizer([('(3)', .8), ('?', .6), ('(3)', .7)]),
        )
        self.assertIsNotNone(result)
        self.assertEqual(result[0].text, '(3)')

    def test_missing_number_between_columns_is_not_guessed(self):
        self.lines[3] = OcrLine('(3) 算式', 0.9, (40, 400, 250, 430))
        self.lines[4] = OcrLine('(5) 算式', 0.9, (540, 80, 750, 110))
        result = recover_missing_standalone_anchor(self.image, self.lines, self.columns, Recognizer([]))
        self.assertIsNone(result)

    def test_more_than_one_gap_is_not_guessed(self):
        self.lines[4] = OcrLine('(7) 算式', 0.9, (540, 80, 750, 110))
        result = recover_missing_standalone_anchor(self.image, self.lines, self.columns, Recognizer([]))
        self.assertIsNone(result)

    def test_indented_outlier_between_consecutive_anchors_does_not_block_two_view_recovery(self):
        self.lines.extend([
            OcrLine('(3) 干扰', 0.8, (590, 250, 700, 275)),
            OcrLine('(6) 算式', 0.8, (540, 350, 750, 380)),
        ])
        columns = ColumnCandidate(500, (0, 1, 2, 3), (4, 5, 6), ())
        result = recover_missing_standalone_anchor(
            self.image, self.lines, columns, Recognizer([('(3)', 0.8), ('(3)', 0.8)]),
        )
        self.assertIsNotNone(result)
        self.assertEqual(result[0].text, '(3)')


if __name__ == '__main__':
    unittest.main()
