"""例题候选保留整题和方法标题，不把题内小问当作已确认独立题。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.example_candidates import propose_examples
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine


class ExampleCandidatesTests(unittest.TestCase):
    def test_examples_keep_method_heading_unassigned(self):
        lines = [
            OcrLine('【例1】计算', .9, (20, 50, 200, 70)),
            OcrLine('(1) 算式', .9, (40, 100, 200, 120)),
            OcrLine('方法2', .9, (20, 180, 200, 195)),
            OcrLine('【例2】计算', .9, (20, 200, 200, 220)),
            OcrLine('【例3】计算', .9, (520, 50, 700, 70)),
        ]
        result = propose_examples(lines, 1000, 500, ColumnCandidate(500, (0, 1, 2, 3), (4,), ()))
        self.assertIsNotNone(result)
        self.assertEqual([question.label for question in result.questions], ['例1', '例2', '例3'])
        self.assertEqual(result.questions[0].regions, ((0, 50, 500, 190),))
        self.assertIn((0, 180, 500, 200), result.unassigned)

    def test_duplicate_examples_do_not_guess(self):
        lines = [OcrLine('【例1】计算', .9, (20, 50, 200, 70)),
                 OcrLine('【例1】计算', .9, (520, 50, 700, 70))]
        self.assertIsNone(propose_examples(lines, 1000, 500, ColumnCandidate(500, (0,), (1,), ())))

    def test_spanning_method_heading_is_detected_from_its_starting_column(self):
        lines = [OcrLine('【例1】计算', .9, (20, 50, 200, 70)),
                 OcrLine('方法2', .9, (20, 180, 550, 195)),
                 OcrLine('【例2】计算', .9, (20, 220, 200, 240))]
        result = propose_examples(lines, 1000, 500, ColumnCandidate(500, (0, 2), (), (1,)))
        self.assertEqual(result.questions[0].regions, ((0, 50, 500, 190),))
        self.assertIn((0, 180, 500, 220), result.unassigned)


if __name__ == '__main__':
    unittest.main()
