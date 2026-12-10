"""基于两侧题号缩进提出密集双栏候选；跨栏内容继续保留待核对。"""

import statistics

from .anchors import Anchor, find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine


def _stable_group(anchors: list[Anchor], width: int, height: int) -> list[Anchor]:
    """要求题号起点集中、垂直跨度足够，并有连续编号支撑。"""
    if len(anchors) < 4:
        return []
    median = statistics.median(anchor.box[0] for anchor in anchors)
    tolerance = max(10, int(width * .02))
    group = sorted((anchor for anchor in anchors if abs(anchor.box[0] - median) <= tolerance),
                   key=lambda item: item.box[1])
    if len(group) < 4 or group[-1].box[1] - group[0].box[1] < height * .2:
        return []
    run = 1
    for previous, following in zip(group, group[1:]):
        if following.number == previous.number + 1 and following.box[1] > previous.box[1]:
            run += 1
            if run >= 3:
                return group
        else:
            run = 1
    return []


def find_dense_columns(lines: list[OcrLine], width: int, height: int) -> ColumnCandidate | None:
    """普通投影失败时按题号聚类提出候选，不把跨栏笔迹静默分配。"""
    if width < 100 or height < 100:
        return None
    anchors = [anchor for anchor in find_anchors(lines)
               if anchor.level == 'major' and lines[anchor.line_index].confidence >= .7]
    left = _stable_group([a for a in anchors if a.box[0] < width * .35], width, height)
    right = _stable_group([a for a in anchors if width * .4 < a.box[0] < width * .7], width, height)
    if not left or not right:
        return None
    divider = int(statistics.median(anchor.box[0] for anchor in right) - max(8, width * .01))
    if not width * .35 < divider < width * .7:
        return None
    left_anchor_indexes = {anchor.line_index for anchor in left}
    right_anchor_indexes = {anchor.line_index for anchor in right}
    left_lines, right_lines, spanning = [], [], []
    for index, line in enumerate(lines):
        if line.box[2] <= divider:
            left_lines.append(index)
        elif line.box[0] >= divider:
            right_lines.append(index)
        else:
            spanning.append(index)
            # 题号锚点按缩进参与候选，其越线原 OCR 行仍保留在未归属区。
            if index in left_anchor_indexes:
                left_lines.append(index)
            elif index in right_anchor_indexes:
                right_lines.append(index)
    if len(left_lines) < 3 or len(right_lines) < 3:
        return None
    return ColumnCandidate(divider, tuple(left_lines), tuple(right_lines), tuple(spanning))
