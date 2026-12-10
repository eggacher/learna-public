"""OCR 行倾角只作统计，不能将缺少数据当作水平。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from audit_ocr_skew import summarize_ocr_skew


class OcrSkewAuditTests(unittest.TestCase):
    def test_reports_approximate_angles_per_region_without_text(self):
        lines = [([[10, y], [110, y + 10], [110, y + 20], [10, y + 10]], '私密内容', .9)
                 for y in (10, 20, 30)]
        result = summarize_ocr_skew(lines, 300, 300, 150)
        left_top = result['groups'][0]
        self.assertEqual(left_top['line_count'], 3)
        self.assertEqual(left_top['angle_quartiles'], [5.71, 5.71, 5.71])
        self.assertNotIn('私密内容', str(result))
        self.assertNotIn('angle_quartiles', result['groups'][1])

    def test_rejects_short_low_confidence_and_invalid_lines(self):
        lines = [([[10, 10], [20, 10], [20, 20], [10, 20]], '短', .9),
                 ([[10, 10], [100, 10], [100, 20], [10, 20]], '低置信', .2),
                 ([[10, 10]], '无效', .9)]
        result = summarize_ocr_skew(lines, 300, 300, 150)
        self.assertEqual(sum(group['line_count'] for group in result['groups']), 0)

    def test_invalid_divider_is_rejected(self):
        with self.assertRaises(ValueError):
            summarize_ocr_skew([], 300, 300, 300)


if __name__ == '__main__':
    unittest.main()
