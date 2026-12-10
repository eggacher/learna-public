"""在连续计算小题的内部断档处复查真实题号，不凭序列生成坐标。"""

import re

import numpy as np

from .anchors import find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine
from .recover_initial_anchor import LineRecognizer
from .standalone_anchor_groups import standalone_anchor_groups


def recover_missing_standalone_anchor(
    image: np.ndarray, lines: list[OcrLine], columns: ColumnCandidate, recognizer: LineRecognizer,
) -> tuple[OcrLine, str] | None:
    """仅复查同栏单个断号；两种裁剪视图均识别成功才提出候选。"""
    height, width = image.shape[:2]
    anchors = find_anchors(lines)
    if any(anchor.level == 'major' for anchor in anchors):
        return None
    if not any(line.text.lstrip().startswith('计算') for line in lines):
        return None
    left, right, _ignored = standalone_anchor_groups(lines, columns, width)
    groups = [left, right]
    ordered = groups[0] + groups[1]
    if not groups[0] or not groups[1] or len(ordered) < 3 or ordered[0].number != 1:
        return None
    gaps = [(left, right) for left, right in zip(ordered, ordered[1:]) if right.number != left.number + 1]
    if len(gaps) != 1 or gaps[0][1].number != gaps[0][0].number + 2:
        return None
    previous, following = gaps[0]
    group_index = next((index for index, group in enumerate(groups) if previous in group and following in group), None)
    if group_index is None or previous.box[3] >= following.box[1]:
        return None
    group = groups[group_index]
    lower_x, upper_x = (0, columns.divider_x) if group_index == 0 else (columns.divider_x, width)
    x = int(np.median([anchor.box[0] for anchor in group]))
    left = max(lower_x, x - max(8, int(width * 0.01)))
    right = min(upper_x, left + max(64, int(width * 0.07)))
    window_height = max(40, min(100, int(np.median([anchor.box[3] - anchor.box[1] for anchor in group]) * 1.25)))
    step = max(10, window_height // 3)
    # 题号可能与紧随其后的算式粘连，允许识别行以题号开头而不要求整行仅有题号。
    marker = re.compile(r'^\s*[(（]\s*(\d{1,2})\s*[)）]')
    for top in range(previous.box[3], min(height, following.box[1]) - window_height + 1, step):
        recognition = recognizer.recognize_line(image[top:top + window_height, left:right])
        if recognition is None:
            continue
        text, confidence = recognition
        match = marker.match(text)
        if match is None or int(match.group(1)) != previous.number + 1 or confidence < 0.55:
            continue
        narrow_right = max(left + 1, left + int((right - left) * 0.8))
        second = recognizer.recognize_line(image[top:top + window_height, left:narrow_right])
        second_match = marker.match(second[0]) if second else None
        if second_match is None or int(second_match.group(1)) != previous.number + 1 or second[1] < 0.55:
            # 窄窗口可能切掉题号末端；改用轻微上边裁剪的完整宽度再次独立识别。
            offset = max(2, window_height // 16)
            second = recognizer.recognize_line(image[top + offset:top + window_height, left:right])
            second_match = marker.match(second[0]) if second else None
        if second_match is None or int(second_match.group(1)) != previous.number + 1 or second[1] < 0.55:
            continue
        return (
            OcrLine(f'({previous.number + 1})', min(confidence, second[1]),
                    (left, top, right, min(height, top + window_height))),
            'left' if group_index == 0 else 'right',
        )
    return None
