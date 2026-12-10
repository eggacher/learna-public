"""无标点题号必须由真实 OCR、正文位置和连续题号共同支持。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.recover_bare_major import recover_bare_major


class BareMajorTests(unittest.TestCase):
    def setUp(self):
        self.lines = [
            OcrLine('12.计算', .95, (60, 400, 400, 430)),
            OcrLine('13', .95, (55, 740, 90, 770)),
            OcrLine('某公路养护小组乘车沿公路出发', .95, (85, 728, 480, 770)),
            OcrLine('14.下一题', .95, (550, 400, 900, 430)),
        ]
        self.columns = ColumnCandidate(500, (0, 1, 2), (3,), ())

    def test_recovers_digit_only_marker_with_adjacent_question_text(self):
        found = recover_bare_major(self.lines, 1000, 1000, self.columns)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].text, '13.')
        self.assertEqual(found[0].box, (55, 728, 90, 770))

    def test_answer_number_far_from_question_indent_is_not_a_marker(self):
        self.lines[1] = OcrLine('13', .95, (250, 740, 285, 770))
        self.assertEqual(recover_bare_major(self.lines, 1000, 1000, self.columns), [])

    def test_does_not_invent_number_without_matching_ocr(self):
        self.lines[1] = OcrLine('18', .95, (55, 740, 90, 770))
        self.assertEqual(recover_bare_major(self.lines, 1000, 1000, self.columns), [])

    def test_ambiguous_duplicate_marker_is_not_selected(self):
        self.lines.extend([OcrLine('13', .95, (55, 820, 90, 850)),
                           OcrLine('另一个位置也存在类似正文', .95, (85, 815, 480, 850))])
        columns = ColumnCandidate(500, (0, 1, 2, 4, 5), (3,), ())
        self.assertEqual(recover_bare_major(self.lines, 1000, 1000, columns), [])

    def test_body_text_must_be_adjacent(self):
        self.lines[2] = OcrLine('某公路养护小组乘车沿公路出发', .95, (130, 650, 480, 690))
        self.assertEqual(recover_bare_major(self.lines, 1000, 1000, self.columns), [])


if __name__ == '__main__':
    unittest.main()
