"""离线检查题框水平边界是否穿过墨迹，不推断笔迹归属。"""

from dataclasses import dataclass

import cv2
import numpy as np

from .segmenter import Box, QuestionProposal


@dataclass(frozen=True)
class RowBoundaryAudit:
    """相邻题交界处被边界穿过的连通墨迹；空列表不代表切题正确。"""

    previous_label: str
    next_label: str
    boundary: int
    crossing_components: tuple[Box, ...]


def audit_row_boundaries(image: np.ndarray, questions: tuple[QuestionProposal, ...]) -> list[RowBoundaryAudit]:
    """按同栏相邻题检查后一题上边界；不修改原图或题框。"""
    if image.ndim == 3:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    elif image.ndim == 2:
        gray = image
    else:
        raise ValueError('图片必须是灰度图或三通道图')
    height, width = gray.shape
    _, ink = cv2.threshold(gray, 0, 1, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    # 分栏线会把不同题目的笔画连成一个大连通域，只从分析图移除长竖线。
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(20, int(height * .035))))
    vertical_lines = cv2.morphologyEx(ink, cv2.MORPH_OPEN, kernel)
    ink = cv2.subtract(ink, vertical_lines)
    columns: dict[tuple[int, int], list[QuestionProposal]] = {}
    for question in questions:
        if not question.regions:
            continue
        left, top, right, bottom = question.regions[0]
        if not (0 <= left < right <= width and 0 <= top < bottom <= height):
            raise ValueError('题框超出图片范围或面积为零')
        columns.setdefault((left, right), []).append(question)

    audits = []
    for (left, right), column in columns.items():
        count, _, stats, _ = cv2.connectedComponentsWithStats(ink[:, left:right], 8)
        components = []
        for index in range(1, count):
            x, y, component_width, component_height, area = (int(value) for value in stats[index])
            if area >= 3:
                components.append((left + x, y, left + x + component_width, y + component_height))
        ordered = sorted(column, key=lambda question: question.regions[0][1])
        for previous, following in zip(ordered, ordered[1:]):
            boundary = following.regions[0][1]
            crossing = tuple(box for box in components if box[1] < boundary < box[3])
            audits.append(RowBoundaryAudit(previous.label, following.label, boundary, crossing))
    return audits
