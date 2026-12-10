"""末题补检必须在相邻窗口中重复识别到连续序号。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.recover_standalone_anchor import recover_next_standalone_anchor


class Recognizer:
    def __init__(self, results):
        self.results = iter(results)

    def recognize_line(self, _image):
        return next(self.results, None)


class RecoverStandaloneTests(unittest.TestCase):
    def test_two_overlapping_detections_recover_next_label(self):
        image = np.full((500, 1000, 3), 255, np.uint8)
        lines = [OcrLine('(7) 算式', 0.9, (520, 100, 700, 140))]
        columns = ColumnCandidate(500, (), (0,), ())
        result = recover_next_standalone_anchor(image, lines, columns, Recognizer([('(8)', 0.7), ('(8)', 0.6)]))
        self.assertIsNotNone(result)
        self.assertEqual(result.text, '(8)')

    def test_single_detection_does_not_create_question(self):
        image = np.full((500, 1000, 3), 255, np.uint8)
        lines = [OcrLine('(7) 算式', 0.9, (520, 100, 700, 140))]
        result = recover_next_standalone_anchor(image, lines, ColumnCandidate(500, (), (0,), ()), Recognizer([('(8)', 0.7)]))
        self.assertIsNone(result)


if __name__ == '__main__':
    unittest.main()
