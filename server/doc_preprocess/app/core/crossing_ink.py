"""在栏界提出越线墨迹线索；仅用于离线验证，不自动改变题框。"""

from dataclasses import dataclass

import cv2
import numpy as np

from .segmenter import Box, QuestionProposal
from .ocr_engine import OcrLine
from .anchors import find_anchors


@dataclass(frozen=True)
class CrossingInkEvidence:
    """墨迹区域和可能的左栏题目；无标签表示存在归属歧义。"""

    region: Box
    label: str | None
    conflicts: tuple[Box, ...]
    left_context: Box | None = None
    status: str = 'needs-review'


def _overlaps(first: Box, second: Box) -> bool:
    return first[0] < second[2] and second[0] < first[2] and first[1] < second[3] and second[1] < first[3]


def _near(first: Box, second: Box, distance: int) -> bool:
    """只合并高度相近的断笔，避免把上下相邻题目的笔迹串起来。"""
    overlap = min(first[3], second[3]) - max(first[1], second[1])
    smaller_height = min(first[3] - first[1], second[3] - second[1])
    return (first[0] <= second[2] + distance and second[0] <= first[2] + distance
            and overlap >= smaller_height * .5)


def find_right_column_text(lines: list[OcrLine], divider: int, width: int) -> tuple[Box, ...]:
    """对主要位于右栏的 OCR 行保守设保护区，避免将其当作左栏笔迹。"""
    margin = max(4, int(width * .02))
    return tuple(line.box for line in lines
                 if line.box[0] >= divider - margin and line.box[2] > divider
                 and (line.box[0] + line.box[2]) / 2 > divider)


def find_crossing_ink(
    image: np.ndarray, divider: int, questions: tuple[QuestionProposal, ...], protected: tuple[Box, ...],
    source_lines: list[OcrLine] | None = None,
) -> list[CrossingInkEvidence]:
    """寻找紧贴栏界的右侧墨迹；冲突和跨越题界时不指定题目。"""
    height, width = image.shape[:2]
    if not 12 < divider < width - 4 or height < 20:
        return []
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    _, ink = cv2.threshold(gray, 0, 1, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    # 只在分析掩码上去除长竖线；原图片永远不变。
    vertical = cv2.morphologyEx(
        ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(20, int(height * .035)))),
    )
    # OCR 分栏坐标与纸面竖线偏移时，贴着坐标的墨迹可能实际属于右栏。
    search_radius = max(4, int(width * .02))
    search_left = max(0, divider - search_radius)
    search_right = min(width, divider + search_radius + 1)
    strengths = np.count_nonzero(vertical[:, search_left:search_right], axis=0)
    strongest = int(np.argmax(strengths))
    gutter_x = search_left + strongest
    gutter_aligned = (strengths[strongest] >= max(20, int(height * .15))
                      and abs(gutter_x - divider) <= max(2, int(width * .005)))
    ink = cv2.subtract(ink, vertical)
    strip_width = min(width - divider, max(20, int(width * .06)))
    count, _labels, stats, _centroids = cv2.connectedComponentsWithStats(ink[:, divider:divider + strip_width], 8)
    components = []
    for component in range(1, count):
        x, y, component_width, component_height, area = (int(value) for value in stats[component])
        if component_width >= 2 and component_height >= 4 and area >= 8:
            components.append((divider + x, y, divider + x + component_width, y + component_height))
    output = []
    emitted: set[Box] = set()
    distance = max(2, int(width * .002))
    for seed in components:
        if seed[0] > divider + 2:
            continue
        group = {seed}
        changed = True
        while changed:
            changed = False
            for item in components:
                if item not in group and any(_near(item, current, distance) for current in group):
                    group.add(item)
                    changed = True
        region = (divider, min(item[1] for item in group), max(item[2] for item in group),
                  max(item[3] for item in group))
        if region in emitted:
            continue
        emitted.add(region)
        _, y, _, bottom = region
        # 要求左侧邻近位置也有墨迹，避免把纯右栏文字视为越栏笔迹。
        left = ink[max(0, y - 3):min(height, bottom + 3), divider - 12:divider - 5]
        if np.count_nonzero(left) < 3:
            continue
        conflicts = tuple(box for box in protected if _overlaps(region, box))
        parents = [
            question for question in questions
            if len(question.regions) == 1 and question.regions[0][2] == divider
            and question.regions[0][1] <= y and bottom <= question.regions[0][3]
        ]
        # 连通域触及搜索边缘时无法证明笔画结束，不能指定归属。
        touches_search_edge = region[2] >= divider + strip_width and divider + strip_width < width
        # 仅凭同一高度不能判断笔迹来自哪一栏；需要题号所在 OCR 行覆盖该笔迹。
        label = None
        left_context = None
        if label is None and not conflicts and not touches_search_edge and gutter_aligned and source_lines:
            # OCR 行明确覆盖墨迹时，可识别落在下一题起点附近的跨界笔画。
            supported = []
            for anchor in find_anchors(source_lines):
                if anchor.level != 'major' or anchor.box[0] >= divider or anchor.box[2] < region[2]:
                    continue
                if anchor.box[1] > y or anchor.box[3] < bottom:
                    continue
                for question in questions:
                    if (question.label == str(anchor.number) and len(question.regions) == 1
                            and question.regions[0][2] == divider
                            and question.regions[0][1] - max(8, int(height * .01)) <= anchor.box[1] < question.regions[0][3]):
                        supported.append((question, anchor.line_index))
            if len(supported) == 1:
                parent, source_index = supported[0]
                parent_bottom = parent.regions[0][3]
                if len(parents) == 1 and parents[0] == parent:
                    label = parent.label
                elif y < parent_bottom < bottom:
                    context = (max(parent.regions[0][0], divider - max(10, int(width * .05))),
                               parent_bottom, divider, bottom)
                    others = tuple(line.box for index, line in enumerate(source_lines)
                                   if index != source_index and _overlaps(context, line.box))
                    if not others:
                        label = parent.label
                        left_context = context
                    else:
                        conflicts += others
        output.append(CrossingInkEvidence(region, label, conflicts, left_context))
        # 与越栏墨迹靠近但不直接相连的碎笔画无法可靠判断归属，只保留为独立歧义区。
        detached_distance = max(4, int(width * .015))
        for item in components:
            if item in group or item in emitted or item[0] <= divider + 2:
                continue
            horizontal_gap = item[0] - region[2]
            vertical_overlap = min(item[3], region[3]) - max(item[1], region[1])
            if not 0 < horizontal_gap <= detached_distance or vertical_overlap <= 0:
                continue
            emitted.add(item)
            detached_conflicts = tuple(box for box in protected if _overlaps(item, box))
            output.append(CrossingInkEvidence(item, None, detached_conflicts))
    return output
