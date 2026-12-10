"""多缺号试验只返回有视图证据且位置唯一、顺序明确的候选。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.multi_gap_candidates import find_multi_gap_candidates


class Recognizer:
    def __init__(self, results):
        self.results = iter(results)

    def recognize_line(self, _image):
        return next(self.results, None)


class MultiGapCandidatesTests(unittest.TestCase):
    def setUp(self):
        self.image = np.zeros((100, 100, 3), dtype=np.uint8)

    def scan(self, results, expected=(2, 3)):
        return find_multi_gap_candidates(self.image, Recognizer(results), left=0, right=40,
                                         top=0, bottom=60, expected=expected, window_height=20, step=20)

    def test_two_distinct_views_and_order_are_required(self):
        result = self.scan([('(2)', .8), ('(2)', .7), None, ('(3)', .9), ('(3)', .8)])
        self.assertEqual([line.text for line in result], ['(2)', '(3)'])

    def test_conflicting_view_does_not_invent_anchor(self):
        self.assertEqual(self.scan([('(2)', .8), ('(8)', .9), None, ('(3)', .9), ('(3)', .8)]), [])

    def test_same_number_at_separate_positions_is_ambiguous(self):
        results = [('(2)', .8), ('(2)', .7), None, ('(2)', .9), ('(2)', .8)]
        self.assertEqual(self.scan(results, expected=(2,)), [])


if __name__ == '__main__':
    unittest.main()
