"""检查识别行坐标与置信度边界。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.ocr_engine import parse_ocr_lines


class OcrLinesTests(unittest.TestCase):
    def test_polygon_is_converted_to_clipped_pixel_box(self):
        result = [[[[-1.2, 2.1], [20.2, 1.5], [21.0, 11.1], [-0.5, 12.0]], ' 题号 ', 0.9]]
        line = parse_ocr_lines(result, 20, 10)[0]
        self.assertEqual(line.box, (0, 1, 20, 10))
        self.assertEqual(line.text, '题号')

    def test_invalid_geometry_and_confidence_are_rejected(self):
        polygon = [[1, 1], [3, 1], [3, 4], [1, 4]]
        for result in ([[polygon, '题', float('nan')]], [[[[-1, -1]] * 4, '题', 0.8]]):
            with self.subTest(result=result), self.assertRaises(ValueError):
                parse_ocr_lines(result, 10, 10)

    def test_no_detection_is_empty(self):
        self.assertEqual(parse_ocr_lines(None, 10, 10), [])


if __name__ == '__main__':
    unittest.main()
