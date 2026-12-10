"""跨栏来源复检须由两个尺度给出一致的题号和覆盖区域。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.crossing_ink import CrossingInkEvidence
from app.core.crossing_source_recovery import recover_crossing_sources
from app.core.ocr_engine import OcrLine
from app.core.segmenter import QuestionProposal


class Detector:
    def __init__(self, second_number=1):
        self.second_number = second_number

    def detect(self, image):
        scale = 1.5 if image.shape[1] > 130 else 1
        number = self.second_number if scale == 1.5 else 1
        return [OcrLine(f'{number}.题干', .9,
                        tuple(round(value * scale) for value in (20, 23, 112, 40)))]


class SourceRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((200, 200, 3), 255, dtype=np.uint8)
        self.questions = (QuestionProposal('1', ((0, 20, 100, 44),), ()),
                          QuestionProposal('2', ((0, 44, 100, 80),), ()))
        self.evidence = (CrossingInkEvidence((100, 40, 110, 48), None, ()),)

    def test_two_views_recover_source_line_covering_crossing(self):
        result = recover_crossing_sources(self.image, 100, self.questions, self.evidence, Detector())
        self.assertEqual(len(result), 1)
        self.assertTrue(result[0].text.startswith('1.'))
        self.assertLessEqual(result[0].box[1], 40)
        self.assertGreaterEqual(result[0].box[3], 48)

    def test_disagreeing_question_numbers_are_rejected(self):
        result = recover_crossing_sources(self.image, 100, self.questions, self.evidence, Detector(2))
        self.assertEqual(result, [])

    def test_conflicting_right_text_is_not_recovered(self):
        evidence = (CrossingInkEvidence((100, 40, 110, 48), None, ((105, 40, 130, 50),)),)
        self.assertEqual(recover_crossing_sources(self.image, 100, self.questions, evidence, Detector()), [])


if __name__ == '__main__':
    unittest.main()
