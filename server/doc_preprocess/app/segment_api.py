"""内部切题候选接口；所有结果必须经过人工或业务层完整性校验。"""

from dataclasses import asdict
from io import BytesIO
import hmac
import threading
from typing import Callable, Protocol, TypeVar, cast

import cv2
from fastapi import APIRouter, File, Header, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
import numpy as np
from PIL import Image, UnidentifiedImageError

from .core.layout_candidates import find_column_candidate
from .core.ink_boundaries import refine_standalone_boundaries
from .core.cross_column import promote_associations, promote_continuations, suggest_continuations, suggest_cross_column
from .core.ocr_engine import OcrLine
from .core.recover_initial_anchor import LineRecognizer, recover_initial_anchors
from .core.recover_bare_major import recover_bare_major
from .core.recover_missing_standalone_anchor import recover_missing_standalone_anchor
from .core.recover_standalone_anchor import recover_next_standalone_anchor
from .core.segmenter import propose_segments, propose_single_column
from .core.standalone_calculations import propose_standalone_calculations
from .core.example_candidates import propose_examples
from .core.multi_gap_planner import propose_multi_gap_segments


router = APIRouter()
_MAX_BYTES = 20 * 1024 * 1024
_MAX_PIXELS = 40_000_000
_ocr_lock = threading.Lock()
_request_slot = threading.BoundedSemaphore(1)
_Result = TypeVar('_Result')
_EDGE_WARNING = '检测到文字紧贴图片边缘，可能存在内容截断，请对照原图核对'


def _edge_warnings(lines: list[OcrLine], width: int, height: int) -> list[str]:
    """文字贴边是截断线索；未检出不能说明图片完整。"""
    for line in lines:
        left, top, right, bottom = line.box
        if left <= width * 0.01 or right >= width * 0.99 or top <= height * 0.01 or bottom >= height * 0.99:
            return [_EDGE_WARNING]
    return []


class OcrDetector(Protocol):
    def detect(self, image: np.ndarray) -> list[OcrLine]:
        """检测输入图像中的文字行。"""


def require_service_token(request: Request, token_header: str | None) -> None:
    """内部接口必须校验显式配置的服务凭据。"""
    token = getattr(request.app.state, 'service_token', '')
    if not token or not token_header or not hmac.compare_digest(token.encode('utf-8'), token_header.encode('utf-8')):
        raise HTTPException(status_code=401, detail='服务凭据无效')


def run_admitted(operation: Callable[[], _Result]) -> _Result:
    """处理槽满时立即拒绝；线程在请求取消后仍持有槽位直到运算结束。"""
    if not _request_slot.acquire(blocking=False):
        raise HTTPException(status_code=503, detail='图像服务繁忙，请稍后重试', headers={'Retry-After': '2'})
    try:
        return operation()
    finally:
        _request_slot.release()


def _decode_image(content: bytes) -> np.ndarray:
    try:
        with Image.open(BytesIO(content)) as source:
            if source.format not in ('JPEG', 'PNG'):
                raise ValueError('仅支持 JPEG 和 PNG 图片')
            if source.width * source.height > _MAX_PIXELS:
                raise ValueError('图片像素超过处理上限')
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError) as error:
        raise ValueError('图片无法读取') from error
    # 坐标以图片原像素为基准，不隐式应用 EXIF 旋转。
    image = cv2.imdecode(np.frombuffer(content, dtype=np.uint8), cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION)
    if image is None:
        raise ValueError('图片无法解码')
    return image


def _segment(engine: OcrDetector, image: np.ndarray) -> dict:
    height, width = image.shape[:2]
    # 模型复用单实例；线程锁在取消请求时仍由后台推理线程持有。
    with _ocr_lock:
        lines = engine.detect(image)
        columns = find_column_candidate(lines, width)
        if columns is not None and callable(getattr(engine, 'recognize_line', None)):
            recovered = recover_initial_anchors(image, lines, columns, cast(LineRecognizer, engine))
            if recovered:
                lines.extend(recovered)
                columns = find_column_candidate(lines, width)
        if columns is not None:
            bare = recover_bare_major(lines, width, height, columns)
            if bare:
                lines.extend(bare)
                columns = find_column_candidate(lines, width)
    if columns is None:
        proposal = propose_single_column(lines, width, height)
        return {
            'status': 'needs-review', 'width': width, 'height': height,
            'questions': [asdict(question) for question in proposal.questions],
            'unassigned': proposal.unassigned,
            'association_suggestions': [], 'continuation_suggestions': [],
            'reasons': [*proposal.reasons, *_edge_warnings(lines, width, height)],
        }
    proposal = propose_segments(lines, width, height, columns)
    standalone_proposal = False
    if not proposal.questions:
        examples = propose_examples(lines, width, height, columns)
        if examples is not None:
            proposal = examples
    if not proposal.questions:
        if callable(getattr(engine, 'recognize_line', None)):
            with _ocr_lock:
                recovered_gap = recover_missing_standalone_anchor(image, lines, columns, cast(LineRecognizer, engine))
            if recovered_gap is not None:
                recovered_line, side = recovered_gap
                recovered_index = len(lines)
                lines.append(recovered_line)
                columns = type(columns)(
                    columns.divider_x,
                    columns.left_lines + ((recovered_index,) if side == 'left' else ()),
                    columns.right_lines + ((recovered_index,) if side == 'right' else ()),
                    columns.spanning_lines,
                )
        standalone = propose_standalone_calculations(lines, width, height, columns)
        if standalone is not None:
            if callable(getattr(engine, 'recognize_line', None)):
                with _ocr_lock:
                    recovered_last = recover_next_standalone_anchor(image, lines, columns, cast(LineRecognizer, engine))
                if recovered_last is not None:
                    recovered_index = len(lines)
                    lines.append(recovered_last)
                    columns = type(columns)(
                        columns.divider_x, columns.left_lines,
                        columns.right_lines + (recovered_index,), columns.spanning_lines,
                    )
                    updated = propose_standalone_calculations(lines, width, height, columns)
                    if updated is not None:
                        standalone = updated
            proposal = standalone
            standalone_proposal = True
    if not proposal.questions and callable(getattr(engine, 'recognize_line', None)):
        # 多断号复检只作为无候选时的补充，输出仍需用户核对边界和归属。
        with _ocr_lock:
            multiple = propose_multi_gap_segments(image, lines, columns, cast(LineRecognizer, engine))
        if multiple is not None:
            proposal = multiple
            standalone_proposal = True
    if standalone_proposal:
        # 只处理已提出的计算小问；交界原区域继续保留为待确认内容。
        proposal = refine_standalone_boundaries(image, proposal)
    continuations = suggest_continuations(lines, width, height, columns)
    proposal, continuations = promote_continuations(proposal, continuations, lines, columns)
    associations = suggest_cross_column(lines, width, height, columns)
    proposal, associations = promote_associations(proposal, associations)
    return {
        'status': 'needs-review', 'width': width, 'height': height,
        'questions': [asdict(question) for question in proposal.questions],
        'unassigned': proposal.unassigned, 'reasons': [*proposal.reasons, *_edge_warnings(lines, width, height)],
        'association_suggestions': [asdict(item) for item in associations],
        'continuation_suggestions': [asdict(item) for item in continuations],
    }


@router.post('/api/v1/segment')
async def segment(
    request: Request,
    file: UploadFile = File(...),
    x_service_token: str | None = Header(default=None),
) -> dict:
    """接收增强图，返回待复核的像素区域，不输出识别文本。"""
    require_service_token(request, x_service_token)
    engine = getattr(request.app.state, 'ocr_engine', None)
    if engine is None:
        raise HTTPException(status_code=503, detail='识别模型尚未就绪')
    content = await file.read(_MAX_BYTES + 1)
    if len(content) > _MAX_BYTES:
        raise HTTPException(status_code=413, detail='图片大小超过处理上限')
    try:
        return await run_in_threadpool(lambda: run_admitted(lambda: _segment(engine, _decode_image(content))))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
