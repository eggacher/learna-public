"""方向模块：模型标签到纠正角的映射、可靠性判据与预处理参数。"""

import sys
import unittest
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.orientation import (
    MIN_MARGIN,
    DocumentOrientationModel,
    preprocess_for_orientation,
    rotate_by_correction,
)


class StubSession:
    """替身会话：只回放给定分数，便于验证判定逻辑而不依赖权重文件。"""

    def __init__(self, scores):
        self.scores = np.asarray(scores, dtype=np.float32)
        self.fed = []

    def get_inputs(self):
        class Input:
            name = 'x'

        return [Input()]

    def run(self, _outputs, feed):
        self.fed.append(next(iter(feed.values())))
        return [self.scores.reshape(1, -1)]


def model_with(scores):
    session = StubSession(scores)
    return DocumentOrientationModel(Path('unused.onnx'), session=session), session


class OrientationDecisionTests(unittest.TestCase):
    def test_label_is_clockwise_offset_and_correction_is_inverse(self):
        for index, expected_correction in enumerate((0, 270, 180, 90)):
            scores = [0.02, 0.02, 0.02, 0.02]
            scores[index] = 0.95
            model, _ = model_with(scores)
            decision = model.decide(np.zeros((64, 64, 3), dtype=np.uint8))
            self.assertEqual(decision.correction, expected_correction)
            self.assertTrue(decision.decided)

    def test_margin_below_threshold_is_undecided(self):
        model, _ = model_with([0.30, 0.28, 0.21, 0.21])
        decision = model.decide(np.zeros((64, 64, 3), dtype=np.uint8))
        self.assertLess(decision.margin, MIN_MARGIN)
        self.assertFalse(decision.decided)

    def test_margin_above_threshold_is_decided(self):
        model, _ = model_with([0.60, 0.10, 0.20, 0.10])
        decision = model.decide(np.zeros((64, 64, 3), dtype=np.uint8))
        self.assertGreaterEqual(decision.margin, MIN_MARGIN)
        self.assertTrue(decision.decided)

    def test_model_output_shape_is_validated(self):
        model, _ = model_with([0.9, 0.1])
        with self.assertRaises(ValueError):
            model.decide(np.zeros((64, 64, 3), dtype=np.uint8))


class OrientationPreprocessTests(unittest.TestCase):
    def test_tensor_is_imagenet_normalized_chw(self):
        # 纯白图：三个通道都应是 (1-mean)/std。
        image = np.full((300, 400, 3), 255, dtype=np.uint8)
        expected = (np.ones(3, dtype=np.float32) - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / \
                   np.array([0.229, 0.224, 0.225], dtype=np.float32)
        tensor = preprocess_for_orientation(image)
        self.assertEqual(tensor.shape, (1, 3, 224, 224))
        self.assertEqual(tensor.dtype, np.float32)
        for channel in range(3):
            self.assertAlmostEqual(float(tensor[0, channel, 0, 0]), float(expected[channel]), places=5)

    def test_small_image_still_yields_valid_tensor(self):
        # 短边固定缩到 256，小图只是被放大；是否可信交给领先幅度判定。
        tensor = preprocess_for_orientation(np.zeros((10, 12, 3), dtype=np.uint8))
        self.assertEqual(tensor.shape, (1, 3, 224, 224))


class RotateByCorrectionTests(unittest.TestCase):
    def setUp(self):
        # 120×180 横版，右上角标记；顺时针 90° 后标记应落到 (row 170, col 109)。
        self.image = np.full((120, 180, 3), 255, dtype=np.uint8)
        self.image[5:15, 165:175] = (10, 20, 200)

    def test_zero_keeps_image_untouched(self):
        self.assertIs(rotate_by_correction(self.image, 0), self.image)

    def test_clockwise_quarter_turn(self):
        rotated = rotate_by_correction(self.image, 90)
        self.assertEqual(rotated.shape, (180, 120, 3))
        np.testing.assert_array_equal(rotated[170, 109], [10, 20, 200])

    def test_three_quarter_turn_moves_marker_to_upper_left(self):
        rotated = rotate_by_correction(self.image, 270)
        self.assertEqual(rotated.shape, (180, 120, 3))
        np.testing.assert_array_equal(rotated[9, 10], [10, 20, 200])

    def test_half_turn_moves_marker_to_lower_left(self):
        rotated = rotate_by_correction(self.image, 180)
        self.assertEqual(rotated.shape, (120, 180, 3))
        np.testing.assert_array_equal(rotated[109, 9], [10, 20, 200])

    def test_unsupported_angle_is_rejected(self):
        with self.assertRaises(ValueError):
            rotate_by_correction(self.image, 45)


class ModelFileTests(unittest.TestCase):
    def test_missing_weight_file_fails_loudly(self):
        with self.assertRaises(FileNotFoundError):
            DocumentOrientationModel(Path('/tmp/learna-nonexistent-doc-ori.onnx'))


if __name__ == '__main__':
    unittest.main()
