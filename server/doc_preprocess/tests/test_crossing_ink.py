"""越栏墨迹原型只能提出线索，冲突和不确定内容不得静默归属。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.crossing_ink import find_crossing_ink, find_right_column_text
from app.core.ocr_engine import OcrLine
from app.core.segmenter import QuestionProposal


class CrossingInkTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((200, 200, 3), 255, dtype=np.uint8)
        self.image[:, 98:100] = 0
        self.image[40:48, 80:112] = 0
        self.questions = (QuestionProposal('1', ((0, 20, 100, 80),), ()),)

    def test_crossing_ink_is_only_a_review_candidate(self):
        lines = [OcrLine('1.题干', .95, (20, 35, 112, 52))]
        results = find_crossing_ink(self.image, 100, self.questions, (), lines)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0].label, '1')
        self.assertEqual(results[0].status, 'needs-review')
        self.assertFalse(results[0].conflicts)

    def test_same_height_without_source_line_does_not_prove_left_origin(self):
        results = find_crossing_ink(self.image, 100, self.questions, ())
        self.assertEqual(len(results), 1)
        self.assertIsNone(results[0].label)

    def test_overlap_with_right_column_text_is_ambiguous(self):
        results = find_crossing_ink(self.image, 100, self.questions, ((105, 38, 130, 55),))
        self.assertEqual(len(results), 1)
        self.assertTrue(results[0].conflicts)
        self.assertIsNone(results[0].label)

    def test_ink_crossing_question_boundary_has_no_automatic_parent(self):
        questions = (QuestionProposal('1', ((0, 20, 100, 44),), ()),
                     QuestionProposal('2', ((0, 44, 100, 80),), ()))
        results = find_crossing_ink(self.image, 100, questions, ())
        self.assertEqual(len(results), 1)
        self.assertIsNone(results[0].label)

    def test_source_line_can_support_crossing_boundary_and_preserve_left_tail(self):
        questions = (QuestionProposal('1', ((0, 20, 100, 44),), ()),
                     QuestionProposal('2', ((0, 44, 100, 80),), ()))
        lines = [OcrLine('1.题干', .95, (20, 35, 112, 52)),
                 OcrLine('2.题干', .95, (20, 44, 70, 65))]
        results = find_crossing_ink(self.image, 100, questions, (), lines)
        self.assertEqual(results[0].label, '1')
        self.assertEqual(results[0].left_context, (90, 44, 100, 48))

    def test_other_question_ocr_in_required_context_prevents_assignment(self):
        questions = (QuestionProposal('1', ((0, 20, 100, 44),), ()),
                     QuestionProposal('2', ((0, 44, 100, 80),), ()))
        lines = [OcrLine('1.题干', .95, (20, 35, 112, 52)),
                 OcrLine('2.题干', .95, (20, 44, 99, 65))]
        results = find_crossing_ink(self.image, 100, questions, (), lines)
        self.assertIsNone(results[0].label)

    def test_right_column_text_without_left_ink_is_not_a_crossing(self):
        self.image[40:48, 80:100] = 255
        self.image[:, 98:100] = 0
        self.assertEqual(find_crossing_ink(self.image, 100, self.questions, ()), [])

    def test_nearby_disconnected_stroke_fragments_are_kept_together(self):
        self.image[40:48, 113:120] = 0
        results = find_crossing_ink(self.image, 100, self.questions, ())
        self.assertEqual(len(results), 1)
        self.assertGreaterEqual(results[0].region[2], 120)

    def test_unconnected_right_text_is_not_absorbed(self):
        self.image[40:48, 125:140] = 0
        results = find_crossing_ink(self.image, 100, self.questions, ())
        self.assertEqual(len(results), 1)
        self.assertLess(results[0].region[2], 125)

    def test_nearby_detached_piece_is_preserved_as_unassigned_evidence(self):
        self.image[40:48, 116:119] = 0
        results = find_crossing_ink(self.image, 100, self.questions, ())
        self.assertEqual(len(results), 2)
        detached = next(item for item in results if item.region[0] >= 116)
        self.assertIsNone(detached.label)

    def test_stacked_components_from_adjacent_rows_are_not_merged(self):
        self.image[50:55, 100:110] = 0
        results = find_crossing_ink(self.image, 100, self.questions, ())
        self.assertEqual(len(results), 2)

    def test_joined_fragment_overlapping_right_text_becomes_ambiguous(self):
        self.image[40:48, 113:119] = 0
        results = find_crossing_ink(self.image, 100, self.questions, ((117, 38, 130, 55),))
        self.assertEqual(len(results), 1)
        self.assertTrue(results[0].conflicts)
        self.assertIsNone(results[0].label)

    def test_fragment_reaching_search_edge_cannot_be_assigned(self):
        self.image[40:48, 100:130] = 0
        results = find_crossing_ink(self.image, 100, self.questions, ())
        self.assertEqual(len(results), 1)
        self.assertIsNone(results[0].label)

    def test_misaligned_gutter_line_does_not_assign_right_handwriting_to_left(self):
        self.image[:] = 255
        self.image[:, 90:92] = 0
        self.image[40:48, 93:112] = 0
        results = find_crossing_ink(self.image, 100, self.questions, ())
        self.assertEqual(len(results), 1)
        self.assertIsNone(results[0].label)

    def test_ocr_box_starting_slightly_left_of_divider_is_protected(self):
        lines = [OcrLine('右栏笔迹', .9, (99, 30, 180, 60)),
                 OcrLine('左栏文字', .9, (10, 30, 110, 60))]
        self.assertEqual(find_right_column_text(lines, 100, 200), ((99, 30, 180, 60),))

    def test_right_origin_ocr_text_blocks_false_left_assignment(self):
        lines = [OcrLine('右栏笔迹', .9, (99, 30, 180, 60))]
        protected = find_right_column_text(lines, 100, 200)
        results = find_crossing_ink(self.image, 100, self.questions, protected)
        self.assertEqual(len(results), 1)
        self.assertTrue(results[0].conflicts)
        self.assertIsNone(results[0].label)

    def test_missing_visible_gutter_does_not_assign_parent(self):
        self.image[:] = 255
        self.image[40:48, 80:112] = 0
        results = find_crossing_ink(self.image, 100, self.questions, ())
        self.assertEqual(len(results), 1)
        self.assertIsNone(results[0].label)


if __name__ == '__main__':
    unittest.main()
