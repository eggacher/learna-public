"""离线试验多个缺号的局部复检；结果仅是待确认锚点。"""

import re

import numpy as np

from .ocr_engine import OcrLine
from .recover_initial_anchor import LineRecognizer


_MARKER = re.compile(r'^\s*[(（]\s*(\d{1,2})\s*[)）]')


def find_multi_gap_candidates(
    image: np.ndarray, recognizer: LineRecognizer, *, left: int, right: int,
    top: int, bottom: int, expected: tuple[int, ...], window_height: int, step: int,
) -> list[OcrLine]:
    """只返回每个缺号有唯一位置、两个视图一致且阅读顺序一致的结果。"""
    height, width = image.shape[:2]
    if (not 0 <= left < right <= width or not 0 <= top < bottom <= height
            or window_height < 8 or step < 1 or bottom - top < window_height
            or not expected or len(expected) > 3 or len(set(expected)) != len(expected)
            or any(number < 1 or number > 99 for number in expected)
            or list(expected) != sorted(expected)
            or (bottom - top - window_height) // step + 1 > 160):
        return []
    hits: dict[int, list[tuple[int, float]]] = {number: [] for number in expected}
    narrow_right = left + max(1, int((right - left) * .8))
    for y in range(top, bottom - window_height + 1, step):
        first = recognizer.recognize_line(image[y:y + window_height, left:right])
        match = _MARKER.match(first[0]) if first else None
        if not match or int(match.group(1)) not in hits or first[1] < .55:
            continue
        number = int(match.group(1))
        second = recognizer.recognize_line(image[y:y + window_height, left:narrow_right])
        second_match = _MARKER.match(second[0]) if second else None
        if second_match and int(second_match.group(1)) == number and second[1] >= .55:
            hits[number].append((y, min(first[1], second[1])))
    candidates = []
    for number in expected:
        positions = hits[number]
        if not positions:
            return []
        # 分离的位置都能识别为同一序号时，不擅自决定哪个才是题号。
        if positions[-1][0] - positions[0][0] > window_height:
            return []
        y, confidence = max(positions, key=lambda item: item[1])
        candidates.append(OcrLine(f'({number})', confidence, (left, y, right, y + window_height)))
    if any(a.box[1] >= b.box[1] for a, b in zip(candidates, candidates[1:])):
        return []
    return candidates
