"""密集双栏候选须保持漏题和越栏内容可追溯。"""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.crossing_ink import CrossingInkEvidence
from app.core.dense_page import preserve_overlapping_rows, propose_dense_page
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.segmenter import QuestionProposal, SegmentationProposal


class Detector:
    def detect(self, _image):
        return []


class DensePageTests(unittest.TestCase):
    def test_ocr_line_crossing_next_anchor_is_preserved_and_marked_uncertain(self):
        lines = [OcrLine('1.题目和作答', .9, (20, 50, 480, 115)),
                 OcrLine('2.下一题', .9, (20, 100, 400, 130))]
        proposal = SegmentationProposal((
            QuestionProposal('1', ((0, 50, 500, 100),), ()),
            QuestionProposal('2', ((0, 100, 500, 200),), ()),
        ), (), ('待确认',))
        result = preserve_overlapping_rows(proposal, lines, ColumnCandidate(500, (0, 1), (), ()))
        self.assertEqual(result.questions[0].regions[0][3], 115)
        self.assertIn((0, 100, 500, 115), result.unassigned)

    def test_excessively_tall_ocr_line_does_not_swallow_multiple_questions(self):
        lines = [OcrLine('1.题目', .9, (20, 50, 480, 250)),
                 OcrLine('2.题目', .9, (20, 100, 400, 130)),
                 OcrLine('3.题目', .9, (20, 160, 400, 190))]
        proposal = SegmentationProposal(tuple(QuestionProposal(str(number), ((0, top, 500, bottom),), ())
                                              for number, top, bottom in [(1, 50, 100), (2, 100, 160), (3, 160, 300)]), (), ())
        result = preserve_overlapping_rows(proposal, lines, ColumnCandidate(500, (0, 1, 2), (), ()))
        self.assertEqual(result.questions[0].regions[0][3], 160)
        self.assertIn((0, 100, 500, 160), result.unassigned)

    def test_crossing_regions_attach_without_discarding_ambiguity(self):
        image = np.full((500, 1000, 3), 255, dtype=np.uint8)
        parent = QuestionProposal('1', ((0, 50, 500, 100),), ())
        proposal = SegmentationProposal((parent,), (), ('待确认',))
        attached = CrossingInkEvidence((500, 70, 515, 108), '1', (), (470, 100, 500, 108))
        uncertain = CrossingInkEvidence((500, 120, 530, 140), None, ((510, 120, 550, 140),))
        with patch('app.core.dense_page.recover_major_gaps', return_value=[]), \
             patch('app.core.dense_page.propose_segments', return_value=proposal), \
             patch('app.core.dense_page.find_crossing_ink', return_value=[attached, uncertain]), \
             patch('app.core.dense_page.recover_crossing_sources', return_value=[]):
            result = propose_dense_page(image, [], ColumnCandidate(500, (), (), ()), Detector())
        self.assertEqual(result.questions[0].regions, (parent.regions[0], attached.region, attached.left_context))
        self.assertIn(uncertain.region, result.unassigned)
        self.assertIn(attached.region, result.unassigned)

    def test_arabic_question_numbers_remain_distinct_across_sections(self):
        image = np.full((500, 1000, 3), 255, dtype=np.uint8)
        lines = [OcrLine('一、解词', .9, (10, 10, 300, 30)),
                 OcrLine('二、句子翻译', .9, (510, 200, 900, 220))]
        proposal = SegmentationProposal((
            QuestionProposal('1', ((0, 50, 500, 100),), ()),
            QuestionProposal('30', ((500, 20, 1000, 80),), ()),
            QuestionProposal('1', ((500, 250, 1000, 300),), ()),
        ), (), ('待确认',))
        columns = ColumnCandidate(500, (0,), (1,), ())
        with patch('app.core.dense_page.recover_major_gaps', return_value=[]), \
             patch('app.core.dense_page.propose_segments', return_value=proposal), \
             patch('app.core.dense_page.find_crossing_ink', return_value=[]), \
             patch('app.core.dense_page.recover_crossing_sources', return_value=[]):
            result = propose_dense_page(image, lines, columns, Detector())
        self.assertEqual([q.label for q in result.questions], ['一、1', '一、30', '二、1'])


if __name__ == '__main__':
    unittest.main()
