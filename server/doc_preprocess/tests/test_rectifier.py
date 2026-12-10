"""回正缺少横纵证据时不能凭空制造校正结果。"""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.rectifier import rectify_page


class RectifierTests(unittest.TestCase):
    def test_no_lines_preserves_input_and_requires_review(self):
        image = np.full((100, 100, 3), 255, dtype=np.uint8)
        with patch('app.core.rectifier.line_segments', return_value=np.empty((0, 4))):
            result = rectify_page(image)
        self.assertTrue(result.needs_review)
        self.assertIsNone(result.horizontal_angle)
        self.assertTrue(np.array_equal(image, result.image))

    def test_orthogonal_lines_keep_full_canvas(self):
        image = np.full((100, 100, 3), 255, dtype=np.uint8)
        lines = np.array([
            [10, 10, 80, 10], [10, 30, 80, 30], [10, 50, 80, 50],
            [10, 10, 10, 80], [30, 10, 30, 80], [50, 10, 50, 80],
        ], dtype=np.float32)
        with patch('app.core.rectifier.line_segments', return_value=lines):
            result = rectify_page(image)
        self.assertEqual(result.image.shape, image.shape)
        self.assertAlmostEqual(result.horizontal_angle, 0)
        self.assertAlmostEqual(result.vertical_angle, 0)
        self.assertTrue(result.needs_review)


if __name__ == '__main__':
    unittest.main()
