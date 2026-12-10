"""大题缺号复检只接收两个尺度均支持的位置，拒绝互相矛盾的命中。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.ocr_engine import OcrLine
from app.core.layout_candidates import ColumnCandidate
from app.core.recover_major_gaps import _scan_missing_number, recover_major_gaps


class Detector:
    def __init__(self, *, conflict=False, missing_second=False, weak_first=False, weak_both=False):
        self.conflict = conflict
        self.missing_second = missing_second
        self.weak_first = weak_first
        self.weak_both = weak_both

    def detect(self, image):
        scaled = image.shape[1] > 120
        if scaled and self.missing_second:
            return []
        scale = 1.5 if scaled else 1.0
        top = 55 if scaled and self.conflict else 20
        confidence = .69 if self.weak_both or (self.weak_first and not scaled) else .95
        return [OcrLine('7.题目', confidence, (int(10 * scale), int(top * scale),
                                       int(70 * scale), int((top + 20) * scale)))]


class MajorGapTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((200, 200, 3), 255, dtype=np.uint8)

    def test_two_scales_recognize_same_number_and_location(self):
        result = _scan_missing_number(self.image, Detector(), 7, 0, 100, 0, 80, 30)
        self.assertIsNotNone(result)
        self.assertEqual(result.text, '7.题目')
        self.assertEqual(result.box[1], 20)

    def test_disagreeing_positions_are_rejected(self):
        result = _scan_missing_number(self.image, Detector(conflict=True), 7, 0, 100, 0, 80, 30)
        self.assertIsNone(result)

    def test_single_scale_recognition_is_insufficient(self):
        result = _scan_missing_number(self.image, Detector(missing_second=True), 7, 0, 100, 0, 80, 30)
        self.assertIsNone(result)

    def test_one_weak_recognition_can_be_supported_by_a_strong_matching_view(self):
        result = _scan_missing_number(self.image, Detector(weak_first=True), 7, 0, 100, 0, 80, 30)
        self.assertIsNotNone(result)

    def test_two_weak_recognitions_are_insufficient(self):
        result = _scan_missing_number(self.image, Detector(weak_both=True), 7, 0, 100, 0, 80, 30)
        self.assertIsNone(result)

    def test_empty_enlarged_window_does_not_run_second_view(self):
        class EmptyDetector:
            calls = 0

            def detect(self, _image):
                self.calls += 1
                return []

        detector = EmptyDetector()
        self.assertIsNone(_scan_missing_number(self.image, detector, 7, 0, 100, 0, 80, 30))
        self.assertEqual(detector.calls, 1)

    def test_large_gap_is_scanned_with_a_bounded_number_of_windows(self):
        class MarkerDetector:
            calls = 0

            def detect(self, image):
                self.calls += 1
                positions = np.argwhere(image[:, :, 0] == 0)
                if len(positions) == 0:
                    return []
                y1, x1 = positions.min(axis=0)
                y2, x2 = positions.max(axis=0) + 1
                return [OcrLine('7.题目', .95, (int(x1), int(y1), int(x2), int(y2)))]

        image = np.full((900, 200, 3), 255, dtype=np.uint8)
        image[450:460, 30:60] = 0
        detector = MarkerDetector()
        result = _scan_missing_number(image, detector, 7, 0, 100, 0, 800, 45)
        self.assertIsNotNone(result)
        self.assertLessEqual(detector.calls, 20)

    def test_recovered_marker_retains_upper_context(self):
        class MarkerDetector:
            def detect(self, image):
                positions = np.argwhere(image[:, :, 0] == 0)
                if len(positions) == 0:
                    return []
                y1, x1 = positions.min(axis=0)
                y2, x2 = positions.max(axis=0) + 1
                if y2 - y1 < 8:
                    return []
                return [OcrLine('2.题目', .95, (int(x1), int(y1), int(x2), int(y2)))]

        image = np.full((500, 200, 3), 255, dtype=np.uint8)
        image[125:135, 20:30] = 0
        lines = [OcrLine('1.题目', .9, (20, 50, 80, 70)),
                 OcrLine('3.题目', .9, (20, 200, 80, 220)),
                 OcrLine('4.题目', .9, (110, 50, 180, 70)),
                 OcrLine('5.题目', .9, (110, 100, 180, 120))]
        columns = ColumnCandidate(100, (0, 1), (2, 3), ())
        recovered = recover_major_gaps(image, lines, columns, MarkerDetector())
        self.assertEqual(len(recovered), 1)
        self.assertLess(recovered[0].box[1], 125)


if __name__ == '__main__':
    unittest.main()
