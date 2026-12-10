"""复查末尾遗漏的小问题号，只有重复识别到真实字符才提出候选。"""

import re

import numpy as np

from .anchors import find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine
from .recover_initial_anchor import LineRecognizer


def recover_next_standalone_anchor(
    image: np.ndarray, lines: list[OcrLine], columns: ColumnCandidate, recognizer: LineRecognizer,
) -> OcrLine | None:
    """沿右栏题号位置复查末题下方；单次低置信识别不能形成候选。"""
    height, width = image.shape[:2]
    anchors = find_anchors(lines)
    right = sorted([
        anchor for anchor in anchors if anchor.level == 'minor' and anchor.notation == 'parenthesized'
        and anchor.line_index in columns.right_lines
    ], key=lambda anchor: anchor.box[1])
    if not right:
        return None
    last = right[-1]
    expected = last.number + 1
    if expected > 99:
        return None
    x = int(np.median([anchor.box[0] for anchor in right]))
    left = max(columns.divider_x, x - max(8, int(width * 0.01)))
    right_edge = min(width, left + max(64, int(width * 0.07)))
    window_height = max(40, min(100, int(np.median([anchor.box[3] - anchor.box[1] for anchor in right]) * 1.25)))
    step = max(10, window_height // 3)
    previous_match: tuple[int, float] | None = None
    for top in range(last.box[3], max(last.box[3], height - window_height + 1), step):
        recognition = recognizer.recognize_line(image[top:top + window_height, left:right_edge])
        if recognition is None:
            continue
        text, confidence = recognition
        match = re.fullmatch(r'\s*[(（]\s*(\d{1,2})\s*[)）]\s*', text)
        if match is None or int(match.group(1)) != expected or confidence < 0.55:
            continue
        if previous_match is not None and top - previous_match[0] <= window_height:
            start, earlier_confidence = previous_match
            return OcrLine(
                f'({expected})', min(confidence, earlier_confidence),
                (left, start, right_edge, min(height, top + window_height)),
            )
        previous_match = (top, confidence)
    return None
