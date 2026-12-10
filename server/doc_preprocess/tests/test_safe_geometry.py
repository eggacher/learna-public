"""验证保守裁图、线段格式和仿射变换的边界保留。"""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.safe_geometry import line_segments, retain_full_image, warp_with_full_canvas


class GeometryTests(unittest.TestCase):
    def test_retain_full_image_keeps_content_and_returns_a_copy(self):
        image = np.arange(90, dtype=np.uint8).reshape(5, 6, 3)
        output = retain_full_image(image)
        self.assertTrue(np.array_equal(image, output))
        self.assertFalse(np.shares_memory(image, output))

    def test_line_segments_accepts_opencv_four_and_five_shapes(self):
        class Detector:
            def __init__(self, shape):
                self.shape = shape

            def detect(self, _gray):
                return np.array([1, 2, 3, 4], dtype=np.float32).reshape(self.shape), None, None, None

        for shape in ((1, 4), (1, 1, 4)):
            with self.subTest(shape=shape), patch.object(cv2, 'createLineSegmentDetector', return_value=Detector(shape)):
                output = line_segments(np.zeros((10, 10), dtype=np.uint8))
                np.testing.assert_array_equal(output, [[1, 2, 3, 4]])

    def test_shear_extends_canvas_to_preserve_both_edges(self):
        image = np.full((40, 30, 3), 255, dtype=np.uint8)
        image[0:5, 0:5] = 0
        image[-5:, -5:] = 0
        matrix = np.array([[1, 0.5, 0], [0, 1, 0]], dtype=np.float64)
        output = warp_with_full_canvas(image, matrix)
        self.assertEqual(output.shape, (40, 50, 3))
        self.assertLess(output[2, 3, 0], 128)
        self.assertLess(output[37, 46, 0], 128)


if __name__ == '__main__':
    unittest.main()
