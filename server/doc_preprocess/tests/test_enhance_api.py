"""增强预览明确返回复核状态，且方向由模型判定、不可靠时拒绝出图。"""

import base64
import sys
import unittest
from pathlib import Path

import cv2
from fastapi import FastAPI
from fastapi.testclient import TestClient
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.orientation import OrientationDecision, OrientationUncertainError
from app.enhance_api import router


class FakeOcr:
    def detect(self, _image):
        return []


class FakeUvDoc:
    def dewarp(self, image):
        return image


class FakeDocRes:
    def enhance(self, image):
        return image


class FakeOrientation:
    def __init__(self, decision):
        self.decision = decision

    def decide(self, _image):
        if isinstance(self.decision, Exception):
            raise self.decision
        return self.decision


def brief_image():
    """120×180 的横版白图，右上角一个彩色标记，便于核对旋转方向。"""
    image = np.full((120, 180, 3), 255, dtype=np.uint8)
    image[5:15, 165:175] = (10, 20, 200)
    _, encoded = cv2.imencode('.png', image)
    return encoded.tobytes()


def tall_image():
    image = np.full((180, 120, 3), 255, dtype=np.uint8)
    image[50:70, 40:60] = (10, 20, 200)
    _, encoded = cv2.imencode('.png', image)
    return encoded.tobytes()


def upright():
    return OrientationDecision(label=0, correction=0, score=0.93, margin=0.9, decided=True)


class EnhanceApiTests(unittest.TestCase):
    def setUp(self):
        self.app = FastAPI()
        self.app.include_router(router)
        self.client = TestClient(self.app)
        self.use_orientation(upright(), ocr=FakeOcr(), uvdoc=FakeUvDoc(), docres=FakeDocRes())
        self.image = tall_image()

    def use_orientation(self, decision, **engines):
        self.app.state.service_token = 'test-token'
        self.app.state.ocr_engine = engines.get('ocr', FakeOcr())
        self.app.state.uvdoc_engine = engines.get('uvdoc', FakeUvDoc())
        self.app.state.docres_engine = engines.get('docres', FakeDocRes())
        self.app.state.orientation_engine = FakeOrientation(decision)

    def post(self, data=None):
        return self.client.post(
            '/api/v1/enhance', headers={'X-Service-Token': 'test-token'},
            data=data or {}, files={'file': ('page.png', self.image, 'image/png')},
        )

    def decoded(self, body):
        return cv2.imdecode(np.frombuffer(base64.b64decode(body['image_base64']), np.uint8), cv2.IMREAD_COLOR)

    def test_returns_preview_and_review_status(self):
        response = self.post()
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['status'], 'needs-review')
        image = self.decoded(body)
        self.assertEqual(image.shape, (180, 120, 3))
        np.testing.assert_array_equal(image[55, 45], [10, 20, 200])
        # 判定结论随图返回，便于排障时确认当时按哪个方向处理。
        self.assertEqual(body['orientation']['label'], 0)
        self.assertEqual(body['orientation']['correction'], 0)

    def test_upright_landscape_page_is_not_rotated(self):
        """回归：旧实现按「宽 > 高×1.15」固定逆时针 90°，把横向作业转成倒置页。"""
        self.image = brief_image()
        response = self.post()
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual((body['width'], body['height']), (180, 120))
        image = self.decoded(body)
        np.testing.assert_array_equal(image[10, 170], [10, 20, 200])

    def test_follows_model_correction_angle(self):
        self.image = brief_image()
        self.use_orientation(
            OrientationDecision(label=270, correction=90, score=0.92, margin=0.89, decided=True),
        )
        response = self.post()
        self.assertEqual(response.status_code, 200)
        body = response.json()
        # 顺时针 90° 后横版变竖版，右上角标记移到右下角。
        self.assertEqual((body['width'], body['height']), (120, 180))
        image = self.decoded(body)
        np.testing.assert_array_equal(image[170, 109], [10, 20, 200])
        self.assertIn('已按自动判断校正方向 90°', body['reasons'])

    def test_uncertain_orientation_is_rejected_without_image(self):
        """方向没认出来时不出图：调用方据此提示重拍，而不是产出可能误导的报告。"""
        self.use_orientation(OrientationDecision(label=0, correction=0, score=0.26, margin=0.001, decided=False))
        response = self.post()
        self.assertEqual(response.status_code, 422)
        body = response.json()
        self.assertEqual(body['code'], 'ORIENTATION_UNCERTAIN')
        self.assertNotIn('image_base64', body)

    def test_orientation_failure_surfaces_as_uncertain_code(self):
        self.use_orientation(OrientationUncertainError('图片方向无法可靠判断'))
        response = self.post()
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()['code'], 'ORIENTATION_UNCERTAIN')

    def test_rejects_missing_authentication(self):
        response = self.client.post('/api/v1/enhance', files={'file': ('page.png', self.image, 'image/png')})
        self.assertEqual(response.status_code, 401)

    def test_rejects_when_orientation_model_missing(self):
        self.app.state.orientation_engine = None
        response = self.post()
        self.assertEqual(response.status_code, 503)

    def test_optional_edge_padding_remains_needs_review(self):
        response = self.post(data={'preserve_edges': 'true'})
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['status'], 'needs-review')
        self.assertEqual((body['width'], body['height']), (168, 252))
        self.assertIn('已尝试保留边缘，仍需对照原图核对', body['reasons'])


if __name__ == '__main__':
    unittest.main()
