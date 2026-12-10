"""在已提出的双栏版面中复检相邻大题间缺号；结果仍需人工核对。"""

import re
import statistics
import math
from typing import Protocol

import cv2
import numpy as np

from .anchors import Anchor, find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine


class CropDetector(Protocol):
    def detect(self, image: np.ndarray) -> list[OcrLine]:
        """识别局部图片中的文字行。"""


def _scan_missing_number(
    image: np.ndarray, detector: CropDetector, expected: int,
    left: int, right: int, top: int, bottom: int, line_height: int,
) -> OcrLine | None:
    """两个尺度必须各自识别出同一题号，且所有命中位置不得互相冲突。"""
    window = max(80, min(200, line_height * 3))
    # 大间距最多使用十个窗口，同时保持足够重叠以减少窗口边缘漏检。
    stride = max(20, window // 4, math.ceil(max(0, bottom - top - window) / 9))
    if stride > window * .75:
        return None
    starts = list(range(top, max(top + 1, bottom - window + 1), stride))
    if bottom - top > window:
        starts.append(bottom - window)
    if len(set(starts)) > 10:
        return None
    hits: list[list[OcrLine]] = [[], []]
    marker = re.compile(r'^\s*(\d{1,3})\s*[.．、](?!\d)')
    for start in sorted(set(starts)):
        stop = min(bottom, start + window)
        crop = image[start:stop, left:right]
        if crop.size == 0:
            continue
        # 先筛选放大视图；没有候选的窗口无需再跑原尺度，降低重复识别开销。
        for index, scale in ((1, 1.5), (0, 1.0)):
            view = crop if scale == 1.0 else cv2.resize(crop, None, fx=scale, fy=scale)
            window_hits = []
            for line in detector.detect(view):
                match = marker.match(line.text)
                if not match or int(match.group(1)) != expected or line.confidence < .65:
                    continue
                x1, y1, x2, y2 = line.box
                box = (left + round(x1 / scale), start + round(y1 / scale),
                       min(right, left + round(x2 / scale)), min(stop, start + round(y2 / scale)))
                if box[0] < box[2] and box[1] < box[3]:
                    window_hits.append(OcrLine(line.text, line.confidence, box))
            hits[index].extend(window_hits)
            if index == 1 and not window_hits:
                break
    if not all(hits):
        return None
    # 一种尺度可能被笔迹干扰，但两种都弱时不能只凭号码顺序补题。
    if max(line.confidence for group in hits for line in group) < .9:
        return None
    positions = [line.box[1] for group in hits for line in group]
    if max(positions) - min(positions) > max(8, line_height // 2):
        return None
    return max(hits[0] + hits[1], key=lambda line: line.confidence)


def recover_major_gaps(
    image: np.ndarray, lines: list[OcrLine], columns: ColumnCandidate, detector: CropDetector,
) -> list[OcrLine]:
    """只复查相邻编号之间恰好缺一个数的情况；不会推造题号。"""
    height, width = image.shape[:2]
    anchors = find_anchors(lines)
    groups: list[list[Anchor]] = []
    for indexes in (columns.left_lines, columns.right_lines):
        group = [a for a in anchors if a.level == 'major' and a.line_index in indexes]
        groups.append(sorted(group, key=lambda item: item.box[1]))
    recovered = []
    for group_index, group in enumerate(groups):
        if len(group) < 2:
            continue
        indent = int(statistics.median(anchor.box[0] for anchor in group))
        line_height = int(statistics.median(anchor.box[3] - anchor.box[1] for anchor in group))
        left = max(0, indent - int(width * .02))
        right = min(width, indent + int(width * .14))
        gaps = [(a.number + 1, a.box[1], min(height, b.box[1] + int(width * .02)))
                for a, b in zip(group, group[1:]) if b.number == a.number + 2 and b.box[1] > a.box[1]]
        if group_index == 1 and groups[0] and groups[0][-1].number + 2 == group[0].number:
            gaps.append((group[0].number - 1, max(0, group[0].box[1] - int(width * .1)), group[0].box[1]))
        # 识别次数必须有界；版面过于复杂时不推断缺失题号。
        if len(gaps) > 6:
            continue
        for expected, top, bottom in gaps:
            if bottom <= top or bottom - top > height * .5:
                continue
            found = _scan_missing_number(image, detector, expected, left, right, top, bottom, line_height)
            if found is not None:
                x1, y1, x2, y2 = found.box
                # 局部 OCR 可能只框到题干下半部；预留上沿供后续边界复核。
                safe_top = max(top, y1 - max(4, (y2 - y1) // 2))
                recovered.append(OcrLine(found.text, found.confidence, (x1, safe_top, x2, y2)))
    return recovered
