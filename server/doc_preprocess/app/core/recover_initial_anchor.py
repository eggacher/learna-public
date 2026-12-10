"""复查栏首疑似合并的文字行，只恢复可验证的连续题号候选。"""

from typing import Protocol

import cv2
import numpy as np

from .anchors import find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine


class LineRecognizer(Protocol):
    def recognize_line(self, image: np.ndarray) -> tuple[str, float] | None:
        """识别一段单行图像。"""


def recover_initial_anchors(
    image: np.ndarray, lines: list[OcrLine], columns: ColumnCandidate, recognizer: LineRecognizer,
) -> list[OcrLine]:
    """复查栏首偏高文本框下缘；原行与未归属内容均继续保留。"""
    if not lines:
        return []
    height, width = image.shape[:2]
    typical_height = float(np.median([line.box[3] - line.box[1] for line in lines]))
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    all_anchors = find_anchors(lines)
    recovered = []
    for indexes, left, right in (
        (columns.left_lines, 0, columns.divider_x),
        (columns.right_lines, columns.divider_x, width),
    ):
        major = [anchor for anchor in all_anchors if anchor.level == 'major' and anchor.line_index in indexes]
        if not major:
            continue
        first = min(major, key=lambda anchor: anchor.box[1])
        if first.number <= 1:
            continue
        # 优先复查更接近首个已识别题号的较高文字框，限制额外 OCR 次数。
        candidates = [
            lines[index] for index in indexes
            if lines[index].box[3] < first.box[1]
            and lines[index].box[3] - lines[index].box[1] >= typical_height * 1.5
        ]
        candidates.sort(key=lambda line: line.box[1], reverse=True)
        count_before = len(recovered)
        for line in candidates[:8]:
            line_height = line.box[3] - line.box[1]
            search_start = max(0, int(line.box[3] - line_height * 0.4))
            search_end = min(height, line.box[3])
            if search_start >= search_end:
                continue
            ink = np.count_nonzero(gray[search_start:search_end, left:right] < 190, axis=1)
            valley = search_start + int(np.argmin(ink))
            top = max(0, int(valley - line_height * 0.2))
            bottom = min(first.box[1], height, int(valley + line_height * 0.65))
            if bottom <= top:
                continue
            recognition = recognizer.recognize_line(image[top:bottom, left:right])
            if recognition is None:
                continue
            text, confidence = recognition
            candidate = OcrLine(text, confidence, (left, top, right, bottom))
            parsed = find_anchors([candidate])
            if confidence >= 0.7 and parsed and parsed[0].level == 'major' and parsed[0].number == first.number - 1:
                recovered.append(candidate)
                break
        if len(recovered) == count_before:
            candidate = _recover_omitted_prefix(image, lines, indexes, first.number - 1, first.box[1], left, right, recognizer)
            if candidate is not None:
                recovered.append(candidate)
    return recovered


def _recover_omitted_prefix(
    image: np.ndarray, lines: list[OcrLine], indexes: tuple[int, ...], expected: int,
    first_top: int, left: int, right: int, recognizer: LineRecognizer,
) -> OcrLine | None:
    """复查栏首文字行左侧，只有题号与原行内容均吻合才补回。"""
    height, width = image.shape[:2]
    candidates = [lines[index] for index in indexes if lines[index].box[3] < first_top and len(lines[index].text.strip()) >= 4]
    candidates.sort(key=lambda line: line.box[1], reverse=True)
    for line in candidates[:12]:
        x1, y1, x2, y2 = line.box
        padding = max(2, (y2 - y1) // 4)
        crop_left = max(left, x1 - int(width * 0.06))
        crop_right = min(right, x2 + int(width * 0.02))
        crop_top = max(0, y1 - padding)
        crop_bottom = min(height, y2 + padding, first_top)
        recognition = recognizer.recognize_line(image[crop_top:crop_bottom, crop_left:crop_right])
        if recognition is None:
            continue
        text, confidence = recognition
        # 圈画可能被 OCR 当成左括号；后续仍要求题号及题干同时匹配。
        text = text.lstrip(' (（')
        candidate = OcrLine(text, confidence, (crop_left, y1, crop_right, y2))
        parsed = find_anchors([candidate])
        # 识别的题干必须与原 OCR 行一致，防止把相邻题号误加给无关文字。
        if confidence >= 0.9 and parsed and parsed[0].level == 'major' and parsed[0].number == expected and line.text.strip() in text:
            return candidate
    return None
