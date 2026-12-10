"""通过 CPU RapidOCR 提取文本行及其在增强图上的像素坐标。"""

from dataclasses import dataclass
import math

import numpy as np


@dataclass(frozen=True)
class OcrLine:
    """单个识别行；坐标始终以输入图左上角为原点。"""

    text: str
    confidence: float
    box: tuple[int, int, int, int]


def parse_ocr_lines(result: object, width: int, height: int) -> list[OcrLine]:
    """拒绝格式或坐标异常，避免错误题框进入下游批改。"""
    if result is None:
        return []
    if not isinstance(result, (list, tuple)):
        raise ValueError("OCR 结果格式无效")
    lines = []
    for item in result:
        if not isinstance(item, (list, tuple)) or len(item) < 3:
            raise ValueError("OCR 文字行格式无效")
        polygon, text, confidence = item[:3]
        points = np.asarray(polygon, dtype=float)
        if points.shape != (4, 2) or not np.isfinite(points).all():
            raise ValueError("OCR 文字行坐标无效")
        if not isinstance(text, str) or not isinstance(confidence, (float, int)):
            raise ValueError("OCR 文本或置信度无效")
        confidence = float(confidence)
        if not math.isfinite(confidence) or not 0 <= confidence <= 1:
            raise ValueError("OCR 置信度超出范围")
        left = max(0, math.floor(float(points[:, 0].min())))
        top = max(0, math.floor(float(points[:, 1].min())))
        right = min(width, math.ceil(float(points[:, 0].max())))
        bottom = min(height, math.ceil(float(points[:, 1].max())))
        if left >= right or top >= bottom:
            raise ValueError("OCR 文字行在图像外或面积为零")
        lines.append(OcrLine(text=text.strip(), confidence=confidence, box=(left, top, right, bottom)))
    return lines


class OcrEngine:
    """模型进程常驻；调用方负责控制并发。"""

    def __init__(self) -> None:
        from rapidocr_onnxruntime import RapidOCR

        self._engine = RapidOCR()

    def detect(self, image: np.ndarray) -> list[OcrLine]:
        height, width = image.shape[:2]
        result, _elapsed = self._engine(image)
        return parse_ocr_lines(result, width, height)

    def recognize_line(self, image: np.ndarray) -> tuple[str, float] | None:
        """对已定位的单行图像做识别，不将识别结果视作完整检测。"""
        result, _elapsed = self._engine(image, use_det=False, use_cls=False, use_rec=True)
        if not result:
            return None
        item = result[0]
        if not isinstance(item, (list, tuple)) or len(item) != 2:
            raise ValueError('OCR 单行结果格式无效')
        text, score = item
        if not isinstance(text, str) or not isinstance(score, (float, int)):
            raise ValueError('OCR 单行内容无效')
        confidence = float(score)
        if not math.isfinite(confidence) or not 0 <= confidence <= 1:
            raise ValueError('OCR 单行置信度超出范围')
        return text.strip(), confidence
