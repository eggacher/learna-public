"""前后诊断应区分题目匹配变化和边界穿越变化。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from compare_boundary_audits import compare_audits


def boundary(previous, following, crossing):
    return {'previous_label': previous, 'next_label': following,
            'crossing_components': [[1, 1, 2, 3]] if crossing else []}


class CompareBoundaryAuditsTests(unittest.TestCase):
    def test_only_matched_pairs_contribute_to_crossing_comparison(self):
        before = {'boundaries': [boundary('1', '2', True), boundary('2', '3', True)]}
        after = {'boundaries': [boundary('1', '2', False), boundary('2', '4', False)]}
        result = compare_audits(before, after)
        self.assertEqual(result['matched_count'], 1)
        self.assertEqual(result['crossing_only_before'], 1)
        self.assertEqual(result['only_before'], [('2', '3')])
        self.assertEqual(result['only_after'], [('2', '4')])

    def test_duplicate_question_pairs_are_rejected(self):
        repeated = boundary('1', '2', True)
        with self.assertRaises(ValueError):
            compare_audits({'boundaries': [repeated, repeated]}, {'boundaries': []})


if __name__ == '__main__':
    unittest.main()
