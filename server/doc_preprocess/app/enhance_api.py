"""增强预览接口；未经内容保全验收的结果不能直接进入自动批改。"""

import base64
import math
import threading
from typing import Protocol

import cv2
from fastapi import APIRouter, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
import numpy as np

from .core.orientation import OrientationDecision, OrientationUncertainError, rotate_by_correction
from .core.ocr_engine import OcrLine
from .core.rectifier import rectify_page
from .segment_api import _decode_image, _MAX_BYTES, _MAX_PIXELS, _ocr_lock, require_service_token, run_admitted


router = APIRouter()
_gpu_lock = threading.Lock()


class OcrDetector(Protocol):
    def detect(self, image: np.ndarray) -> list[OcrLine]:
        """检测图像中的文字行。"""


class DewarpModel(Protocol):
    def dewarp(self, image: np.ndarray) -> np.ndarray:
        """展开文档图像。"""


class EnhancementModel(Protocol):
    def enhance(self, image: np.ndarray) -> np.ndarray:
        """增强文档外观。"""


class OrientationModel(Protocol):
    def decide(self, image: np.ndarray) -> OrientationDecision:
        """判定页面朝向及可靠性。"""


def _enhance(image: np.ndarray, ocr: OcrDetector, uvdoc: DewarpModel, docres: EnhancementModel,
             orientation: OrientationModel, preserve_edges: bool = False) -> dict:
    # 方向必须由模型判定：历史上按宽高比固定逆时针 90° 会把横向作业转成倒置页。
    decision = orientation.decide(image)
    if not decision.decided:
        # 判定不可靠时不旋正也不出图，让批改流程提示重拍，而不是产出可能误导的报告。
        raise OrientationUncertainError('图片方向无法可靠判断')
    image = rotate_by_correction(image, decision.correction)
    height, width = image.shape[:2]
    with _ocr_lock:
        lines = ocr.detect(image)
    if lines:
        top = max(0, math.floor(min(line.box[1] for line in lines) - height * 0.05))
        bottom = min(height, math.ceil(max(line.box[3] for line in lines) + height * 0.05))
    else:
        top, bottom = 0, height
    # 此候选裁剪可能漏掉 OCR 未发现的手写或图形，必须保持待复核状态。
    cropped = image[top:bottom]
    if preserve_edges:
        # 可选的边缘留白试验只改变输入画布；输出始终需要对照原图复核。
        pad_y, pad_x = int(cropped.shape[0] * .2), int(cropped.shape[1] * .2)
        if (cropped.shape[0] + 2 * pad_y) * (cropped.shape[1] + 2 * pad_x) > _MAX_PIXELS:
            raise ValueError('留边后图片像素超过处理上限')
        cropped = cv2.copyMakeBorder(cropped, pad_y, pad_y, pad_x, pad_x, cv2.BORDER_REPLICATE)
    with _gpu_lock:
        dewarped = uvdoc.dewarp(cropped)
        rectified = rectify_page(dewarped)
        enhanced = docres.enhance(rectified.image)
    success, encoded = cv2.imencode('.png', enhanced)
    if not success:
        raise ValueError('增强图无法编码')
    return {
        'status': 'needs-review',
        'width': int(enhanced.shape[1]), 'height': int(enhanced.shape[0]),
        'image_base64': base64.b64encode(encoded.tobytes()).decode('ascii'),
        'orientation': {
            'label': decision.label, 'correction': decision.correction,
            'score': round(decision.score, 4), 'margin': round(decision.margin, 4),
        },
        'reasons': (['已尝试保留边缘，仍需对照原图核对'] if preserve_edges else []) +
                   ([] if decision.correction == 0 else
                    [f'已按自动判断校正方向 {decision.correction}°']) +
                   ['裁剪、方向和回正尚未完成内容保全验收'],
    }


@router.post('/api/v1/enhance')
async def enhance(
    request: Request,
    file: UploadFile = File(...),
    preserve_edges: bool = Form(False),
    x_service_token: str | None = Header(default=None),
) -> dict:
    """返回增强预览图及复核状态，坐标系以输出图为准。"""
    require_service_token(request, x_service_token)
    ocr = getattr(request.app.state, 'ocr_engine', None)
    uvdoc = getattr(request.app.state, 'uvdoc_engine', None)
    docres = getattr(request.app.state, 'docres_engine', None)
    orientation = getattr(request.app.state, 'orientation_engine', None)
    if ocr is None or uvdoc is None or docres is None or orientation is None:
        raise HTTPException(status_code=503, detail='增强模型尚未就绪')
    content = await file.read(_MAX_BYTES + 1)
    if len(content) > _MAX_BYTES:
        raise HTTPException(status_code=413, detail='图片大小超过处理上限')
    try:
        return await run_in_threadpool(
            lambda: run_admitted(lambda: _enhance(
                _decode_image(content), ocr, uvdoc, docres, orientation, preserve_edges,
            )),
        )
    except OrientationUncertainError as error:
        # 用独立错误码区分「方向没认出来」与其他 422，调用方可据此提示重拍。
        return JSONResponse(
            status_code=422,
            content={'code': 'ORIENTATION_UNCERTAIN', 'detail': str(error)},
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
