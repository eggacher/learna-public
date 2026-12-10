"""栏首补检只能恢复有实际识别证据的连续题号。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.recover_initial_anchor import recover_initial_anchors


class Recognizer:
    def __init__(self, text):
        self.text = text

    def recognize_line(self, _image):
        return self.text, 0.9


class InitialAnchorTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((500, 1000, 3), 255, dtype=np.uint8)
        self.lines = [
            OcrLine('知识点', 0.9, (20, 40, 300, 100)),
            OcrLine('选择项', 0.9, (20, 120, 300, 140)),
            OcrLine('2.题目', 0.9, (20, 200, 300, 220)),
            OcrLine('8.题目', 0.9, (520, 200, 800, 220)),
        ]
        self.columns = ColumnCandidate(500, (0, 1, 2), (3,), ())

    def test_recovers_preceding_number_from_recognized_line(self):
        result = recover_initial_anchors(self.image, self.lines, self.columns, Recognizer('1.把数相加'))
        self.assertEqual(len(result), 1)
        self.assertTrue(result[0].text.startswith('1.'))

    def test_recovers_number_when_detector_omits_it_from_normal_height_line(self):
        lines = [
            OcrLine('下列去括号中，正确的是', 0.98, (80, 120, 300, 144)),
            OcrLine('选项', 0.9, (80, 160, 300, 180)),
            OcrLine('3.下一题', 0.9, (60, 200, 300, 220)),
            OcrLine('8.右栏', 0.9, (520, 200, 800, 220)),
        ]
        columns = ColumnCandidate(500, (0, 1, 2), (3,), ())
        result = recover_initial_anchors(self.image, lines, columns, Recognizer('2.下列去括号中，正确的是'))
        self.assertEqual([line.text for line in result], ['2.下列去括号中，正确的是'])
        self.assertLessEqual(result[0].box[1], 120)

    def test_recovers_number_with_spurious_opening_parenthesis(self):
        lines = [
            OcrLine('下列去括号中，正确的是', 0.98, (80, 120, 300, 144)),
            OcrLine('3.下一题', 0.9, (60, 200, 300, 220)),
            OcrLine('8.右栏', 0.9, (520, 200, 800, 220)),
        ]
        columns = ColumnCandidate(500, (0, 1), (2,), ())
        result = recover_initial_anchors(self.image, lines, columns, Recognizer('（2.下列去括号中，正确的是'))
        self.assertEqual([line.text for line in result], ['2.下列去括号中，正确的是'])

    def test_unrelated_recognized_line_is_not_recovered(self):
        lines = [
            OcrLine('页眉', 0.98, (80, 120, 300, 144)),
            OcrLine('3.下一题', 0.9, (60, 200, 300, 220)),
            OcrLine('8.右栏', 0.9, (520, 200, 800, 220)),
        ]
        columns = ColumnCandidate(500, (0, 1), (2,), ())
        result = recover_initial_anchors(self.image, lines, columns, Recognizer('2.完全无关的内容'))
        self.assertEqual(result, [])

    def test_decimal_does_not_become_a_question_number(self):
        result = recover_initial_anchors(self.image, self.lines, self.columns, Recognizer('1.5+2'))
        self.assertEqual(result, [])


if __name__ == '__main__':
    unittest.main()
