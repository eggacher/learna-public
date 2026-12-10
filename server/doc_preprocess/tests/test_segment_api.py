"""内部切题接口拒绝越权和无效图片，并保留待确认语义。"""

import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import cv2
from fastapi import FastAPI
from fastapi import HTTPException
from fastapi.testclient import TestClient
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.ocr_engine import OcrLine
from app.segment_api import router, run_admitted, _edge_warnings, _segment
from app.core.layout_candidates import ColumnCandidate
from app.core.segmenter import QuestionProposal, SegmentationProposal


class FakeDetector:
    def detect(self, _image):
        boxes = [(20, 50, 430, 70), (20, 100, 430, 120), (20, 150, 430, 170)]
        boxes += [(570, 50, 980, 70), (570, 100, 980, 120), (570, 150, 980, 170)]
        return [OcrLine(f'{index + 1}.题目', 0.9, box) for index, box in enumerate(boxes)]


class SegmentApiTests(unittest.TestCase):
    def test_edge_text_is_reported_as_possible_truncation(self):
        edge = OcrLine('文字', 0.9, (20, 40, 997, 60))
        interior = OcrLine('文字', 0.9, (20, 40, 800, 60))
        self.assertEqual(_edge_warnings([interior], 1000, 300), [])
        self.assertIn('可能存在内容截断', _edge_warnings([edge], 1000, 300)[0])

    def setUp(self):
        app = FastAPI()
        app.state.service_token = 'test-token'
        app.state.ocr_engine = FakeDetector()
        app.include_router(router)
        self.client = TestClient(app)
        _, encoded = cv2.imencode('.png', np.full((300, 1000, 3), 255, dtype=np.uint8))
        self.image = encoded.tobytes()

    def test_requires_service_token(self):
        response = self.client.post('/api/v1/segment', files={'file': ('page.png', self.image, 'image/png')})
        self.assertEqual(response.status_code, 401)

    def test_returns_candidates_as_needs_review(self):
        response = self.client.post(
            '/api/v1/segment', headers={'X-Service-Token': 'test-token'},
            files={'file': ('page.png', self.image, 'image/png')},
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['status'], 'needs-review')
        self.assertEqual((body['width'], body['height']), (1000, 300))
        self.assertEqual(len(body['questions']), 6)
        self.assertTrue(body['unassigned'])

    def test_invalid_image_is_rejected(self):
        response = self.client.post(
            '/api/v1/segment', headers={'X-Service-Token': 'test-token'},
            files={'file': ('page.png', b'not-an-image', 'image/png')},
        )
        self.assertEqual(response.status_code, 422)

    def test_busy_slot_rejects_and_releases_after_work(self):
        started = threading.Event()
        finish = threading.Event()

        def slow_operation():
            started.set()
            finish.wait(timeout=5)

        with ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(run_admitted, slow_operation)
            try:
                self.assertTrue(started.wait(timeout=5))
                with self.assertRaises(HTTPException) as error:
                    run_admitted(lambda: None)
                self.assertEqual(error.exception.status_code, 503)
            finally:
                finish.set()
                future.result(timeout=5)
        self.assertEqual(run_admitted(lambda: 'ok'), 'ok')

    def test_multi_gap_fallback_remains_needs_review(self):
        class RecognizingDetector(FakeDetector):
            def recognize_line(self, _image):
                return None

        columns = ColumnCandidate(500, (0, 1, 2), (3, 4, 5), ())
        empty = SegmentationProposal((), ((0, 0, 1000, 300),), ('待确认',))
        proposed = SegmentationProposal((QuestionProposal('(1)', ((0, 0, 500, 100),), ()),),
                                        ((0, 90, 500, 110),), ('多断号需确认',))
        with patch('app.segment_api.find_column_candidate', return_value=columns), \
             patch('app.segment_api.recover_initial_anchors', return_value=[]), \
             patch('app.segment_api.propose_segments', return_value=empty), \
             patch('app.segment_api.propose_examples', return_value=None), \
             patch('app.segment_api.recover_missing_standalone_anchor', return_value=None), \
             patch('app.segment_api.propose_standalone_calculations', return_value=None), \
             patch('app.segment_api.propose_multi_gap_segments', return_value=proposed):
            result = _segment(RecognizingDetector(), np.full((300, 1000, 3), 255, dtype=np.uint8))
        self.assertEqual(result['status'], 'needs-review')
        self.assertEqual([question['label'] for question in result['questions']], ['(1)'])
        self.assertIn((0, 90, 500, 110), result['unassigned'])

    def test_cross_column_continuations_are_returned_as_review_candidates(self):
        lines = [
            OcrLine('7.计算', .9, (20, 300, 150, 320)),
            OcrLine('(1) 算式', .9, (30, 340, 150, 360)),
            OcrLine('(2) 算式', .9, (520, 40, 700, 60)),
            OcrLine('(3) 算式', .9, (520, 100, 700, 120)),
            OcrLine('(4) 算式', .9, (520, 160, 700, 180)),
            OcrLine('8.下一题', .9, (520, 230, 700, 250)),
        ]

        class Detector:
            def detect(self, _image):
                return lines

        columns = ColumnCandidate(500, (0, 1), (2, 3, 4, 5), ())
        with patch('app.segment_api.find_column_candidate', return_value=columns):
            result = _segment(Detector(), np.full((500, 1000, 3), 255, dtype=np.uint8))
        self.assertEqual(result['status'], 'needs-review')
        self.assertEqual([question['label'] for question in result['questions']],
                         ['7(1)', '7(2)', '7(3)', '7(4)', '8'])
        self.assertIn((0, 300, 500, 500), result['unassigned'])

    def test_cross_column_figure_is_added_to_parent_candidate(self):
        lines = [OcrLine('15.如图所示', .9, (20, 300, 250, 320)),
                 OcrLine('图中文字', .9, (550, 50, 700, 70)),
                 OcrLine('16.下一题', .9, (550, 200, 700, 220))]

        class Detector:
            def detect(self, _image):
                return lines

        columns = ColumnCandidate(500, (0,), (1, 2), ())
        with patch('app.segment_api.find_column_candidate', return_value=columns):
            result = _segment(Detector(), np.full((500, 1000, 3), 255, dtype=np.uint8))
        self.assertEqual(result['status'], 'needs-review')
        self.assertEqual(result['questions'][0]['regions'], ((0, 300, 500, 500), (500, 0, 1000, 200)))
        self.assertIn((500, 0, 1000, 200), result['unassigned'])
        self.assertEqual(result['association_suggestions'], [])

    def test_digit_only_major_is_recovered_before_cross_column_splitting(self):
        lines = [OcrLine('12.计算', .95, (60, 400, 400, 430)),
                 OcrLine('13', .95, (55, 740, 90, 770)),
                 OcrLine('某公路养护小组乘车出发', .95, (85, 728, 480, 770)),
                 OcrLine('(1) 距离多少', .95, (85, 850, 480, 880)),
                 OcrLine('(2) 油耗多少', .95, (550, 50, 900, 80)),
                 OcrLine('14.下一题', .95, (550, 400, 900, 430))]

        class Detector:
            def detect(self, _image):
                return list(lines)

        before = ColumnCandidate(500, (0, 1, 2, 3), (4, 5), ())
        after = ColumnCandidate(500, (0, 1, 2, 3, 6), (4, 5), ())
        with patch('app.segment_api.find_column_candidate', side_effect=[before, after]):
            result = _segment(Detector(), np.full((1000, 1000, 3), 255, dtype=np.uint8))
        self.assertEqual([question['label'] for question in result['questions']],
                         ['12', '13(1)', '13(2)', '14'])
        recovered = result['questions'][1]
        self.assertEqual(recovered['regions'][0][1], 728)
        self.assertTrue(recovered['materials'])


if __name__ == '__main__':
    unittest.main()
