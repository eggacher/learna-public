"""初标比较必须保留漏配及冲突案例，不把不确定当作预测正确。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from app.core.row_boundary_sources import BoundarySourceEvidence
from evaluate_boundary_sources import compare_initial_labels


class CompareInitialLabelsTests(unittest.TestCase):
    def test_counts_wrong_mixed_assignment_and_unmatched_separately(self):
        records = [
            {'previous_label': '1', 'next_label': '2', 'component_box': [1, 2, 3, 4], 'ownership': 'mixed'},
            {'previous_label': '1', 'next_label': '2', 'component_box': [5, 6, 7, 8], 'ownership': 'previous'},
        ]
        evidence = [BoundarySourceEvidence('1', '2', (1, 2, 3, 4), (0,), (), ())]
        result = compare_initial_labels(records, evidence)
        self.assertEqual(result['matched'], 1)
        self.assertEqual(result['counts'], [{'initial_label': 'mixed', 'prediction': 'previous', 'count': 1}])
        self.assertEqual(len(result['unmatched']), 1)

    def test_conflicting_ocr_stays_uncertain(self):
        records = [{'previous_label': '1', 'next_label': '2', 'component_box': [1, 2, 3, 4],
                    'ownership': 'previous'}]
        evidence = [BoundarySourceEvidence('1', '2', (1, 2, 3, 4), (0,), (1,), ())]
        self.assertEqual(compare_initial_labels(records, evidence)['counts'][0]['prediction'], 'uncertain')

    def test_next_position_can_disagree_with_previous_owner(self):
        records = [{'previous_label': '1', 'next_label': '2', 'component_box': [1, 2, 3, 4],
                    'ownership': 'previous'}]
        evidence = [BoundarySourceEvidence('1', '2', (1, 2, 3, 4), (), (0,), ())]
        result = compare_initial_labels(records, evidence, allow_next=True)
        self.assertEqual(result['counts'][0]['prediction'], 'next')


if __name__ == '__main__':
    unittest.main()
