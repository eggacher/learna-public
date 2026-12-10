"""计算小问相邻题框应在可证实的空白处分开，歧义仍可复核。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.ink_boundaries import refine_standalone_boundaries
from app.core.segmenter import QuestionProposal, SegmentationProposal


class InkBoundaryTests(unittest.TestCase):
    def proposal(self):
        return SegmentationProposal(
            (QuestionProposal('(1)', ((0, 10, 300, 160),), ()),
             QuestionProposal('(2)', ((0, 110, 300, 220),), ())),
            ((0, 110, 300, 160),), ('需要核对',),
        )

    def test_uses_gap_after_previous_answer_and_retains_review_area(self):
        image = np.full((240, 300, 3), 255, dtype=np.uint8)
        image[110:130, 40:180] = 0
        image[150:170, 40:180] = 0
        result = refine_standalone_boundaries(image, self.proposal())
        first, second = result.questions
        boundary = first.regions[0][3]
        self.assertEqual(boundary, second.regions[0][1])
        self.assertGreaterEqual(boundary, 130)
        self.assertLessEqual(boundary, 150)
        self.assertIn((0, 110, 300, 160), result.unassigned)

    def test_continuous_ink_does_not_force_a_cut(self):
        image = np.full((240, 300, 3), 255, dtype=np.uint8)
        image[110:160, 40:180] = 0
        result = refine_standalone_boundaries(image, self.proposal())
        self.assertEqual(result.questions, self.proposal().questions)

    def test_multiple_possible_gaps_are_not_confused_with_last_answer(self):
        image = np.full((240, 300, 3), 255, dtype=np.uint8)
        image[120:135, 40:180] = 0
        image[150:165, 40:180] = 0
        result = refine_standalone_boundaries(image, self.proposal())
        self.assertEqual(result.questions, self.proposal().questions)


if __name__ == '__main__':
    unittest.main()
