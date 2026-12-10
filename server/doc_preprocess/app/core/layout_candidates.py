"""根据 OCR 行提出局部分栏候选；结果必须经过覆盖与归属校验。"""

from dataclasses import dataclass

import numpy as np

from .ocr_engine import OcrLine


@dataclass(frozen=True)
class ColumnCandidate:
    """分栏候选及不属于单栏的跨栏行索引。"""

    divider_x: int
    left_lines: tuple[int, ...]
    right_lines: tuple[int, ...]
    spanning_lines: tuple[int, ...]


def find_column_candidate(lines: list[OcrLine], width: int) -> ColumnCandidate | None:
    """用 OCR 水平投影提出分栏；只有足够宽的低密度间隔才返回候选。"""
    if width < 100 or len(lines) < 6:
        return None
    occupancy = np.zeros(width + 1, dtype=np.int32)
    for line in lines:
        left, _, right, _ = line.box
        if 0 <= left < right <= width:
            occupancy[left] += 1
            occupancy[right] -= 1
    projection = np.cumsum(occupancy[:-1])
    search_start, search_end = int(width * 0.3), int(width * 0.7)
    center = projection[search_start:search_end]
    if center.size == 0:
        return None
    # 跨栏标题可以覆盖间隔，因此使用两侧投影峰值的相对低谷。
    left_peak = int(projection[:search_start].max(initial=0))
    right_peak = int(projection[search_end:].max(initial=0))
    if min(left_peak, right_peak) < 3:
        return None
    threshold = max(1, int(min(left_peak, right_peak) * 0.25))
    is_gap = center <= threshold
    edges = np.diff(np.r_[False, is_gap, False].astype(np.int8))
    starts = np.flatnonzero(edges == 1)
    ends = np.flatnonzero(edges == -1)
    candidates = [(int(end - start), int(start), int(end)) for start, end in zip(starts, ends)]
    if not candidates:
        return None
    gap_width, start, end = max(candidates)
    if gap_width < max(8, int(width * 0.01)):
        return None
    divider = search_start + (start + end) // 2
    left_lines, right_lines, spanning_lines = [], [], []
    for index, line in enumerate(lines):
        left, _, right, _ = line.box
        if right <= divider:
            left_lines.append(index)
        elif left >= divider:
            right_lines.append(index)
        # OCR 框可能略微越过栏线；只容忍少量且占文字行宽度很小的越界。
        elif right - divider <= width * 0.01 and right - divider <= (right - left) * 0.05:
            left_lines.append(index)
        elif divider - left <= width * 0.01 and divider - left <= (right - left) * 0.05:
            right_lines.append(index)
        else:
            spanning_lines.append(index)
    if len(left_lines) < 3 or len(right_lines) < 3:
        return None
    return ColumnCandidate(divider, tuple(left_lines), tuple(right_lines), tuple(spanning_lines))
