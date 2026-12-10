"""细颈只是线索，歧义带中的像素必须完整保留。"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.connected_ink_probe import find_ink_necks, partition_ink_for_review


class ConnectedInkProbeTests(unittest.TestCase):
    def test_multiple_equal_necks_are_not_silently_resolved(self):
        component = np.ones((15, 5), dtype=np.uint8)
        component[5, 1:] = 0
        component[9, 1:] = 0
        probe = find_ink_necks(component)
        self.assertEqual(probe.min_row_ink, 1)
        self.assertEqual(probe.candidate_bands, ((5, 6), (9, 10)))
        self.assertEqual(probe.uncertain_band, (5, 10))

    def test_three_regions_preserve_every_pixel_without_ownership_claim(self):
        component = np.ones((15, 5), dtype=np.uint8)
        component[5, 1:] = 0
        component[9, 1:] = 0
        probe = find_ink_necks(component)
        upper, uncertain, lower = partition_ink_for_review(component, probe)
        self.assertTrue(np.array_equal(upper | uncertain | lower, component.astype(bool)))
        self.assertFalse(np.any(upper & uncertain | upper & lower | uncertain & lower))
        self.assertTrue(np.any(uncertain[5:10]))

    def test_blank_and_tiny_inputs_have_no_split_candidate(self):
        self.assertIsNone(find_ink_necks(np.zeros((20, 5), dtype=np.uint8)))
        self.assertIsNone(find_ink_necks(np.ones((4, 5), dtype=np.uint8)))

    def test_disconnected_parts_are_not_described_as_a_single_neck(self):
        component = np.ones((15, 5), dtype=np.uint8)
        component[7, :] = 0
        self.assertIsNone(find_ink_necks(component))


if __name__ == '__main__':
    unittest.main()
