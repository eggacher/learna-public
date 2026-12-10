"""题号候选识别不得把小数当题号，也不得声称候选已独立成题。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.anchors import find_anchors
from app.core.ocr_engine import OcrLine


class AnchorTests(unittest.TestCase):
    def test_major_minor_and_decimal(self):
        texts = ['10.计算', '2.5+3', '（2）求值', '①作答', '【实际应用】']
        lines = [OcrLine(text, 0.9, (0, n, 10, n + 1)) for n, text in enumerate(texts)]
        self.assertEqual(
            [(anchor.level, anchor.number, anchor.line_index) for anchor in find_anchors(lines)],
            [('major', 10, 0), ('minor', 2, 2), ('minor', 1, 3)],
        )


if __name__ == '__main__':
    unittest.main()
