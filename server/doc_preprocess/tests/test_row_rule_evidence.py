"""邻接线条既可能是栏线残片，也可能是贴线的真实笔画。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.row_rule_evidence import collect_rule_proximity
from app.core.segmenter import QuestionProposal


class RuleProximityTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((120, 200), 255, dtype=np.uint8)
        self.image[:, 95] = 0
        self.questions = (QuestionProposal('1', ((0, 10, 100, 60),), ()),
                          QuestionProposal('2', ((0, 60, 100, 110),), ()))

    def test_rule_fragment_is_recorded_without_discarding_it(self):
        self.image[54:68, 96] = 0
        original = self.image.copy()
        evidence = collect_rule_proximity(self.image, self.questions)
        self.assertEqual(len(evidence), 1)
        self.assertTrue(evidence[0].touches_vertical_rule)
        self.assertEqual(evidence[0].status, 'needs-review')
        np.testing.assert_array_equal(self.image, original)

    def test_handwriting_touching_rule_also_remains_as_evidence(self):
        self.image[54:68, 96] = 0
        self.image[58:63, 85:97] = 0
        evidence = collect_rule_proximity(self.image, self.questions)
        handwriting = [item for item in evidence if item.component[0] < 95]
        self.assertEqual(len(handwriting), 1)
        self.assertTrue(handwriting[0].touches_vertical_rule)

    def test_stroke_separated_from_rule_is_not_flagged(self):
        self.image[54:68, 30:35] = 0
        evidence = collect_rule_proximity(self.image, self.questions)
        self.assertFalse(evidence[0].touches_vertical_rule)


if __name__ == '__main__':
    unittest.main()
