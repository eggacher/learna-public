"""离线探索粘连墨迹的细颈；不推断题目归属或修改原图。"""

from dataclasses import dataclass

import cv2
import numpy as np


@dataclass(frozen=True)
class InkNeckProbe:
    """最细墨迹行及其包围范围；多个细颈不能仅靠几何决定拆分处。"""

    min_row_ink: int
    candidate_bands: tuple[tuple[int, int], ...]
    uncertain_band: tuple[int, int]


def find_ink_necks(component: np.ndarray) -> InkNeckProbe | None:
    """在组件中部寻找像素数量最少的行，只返回几何线索。"""
    if component.ndim != 2:
        raise ValueError('连通墨迹必须是二维掩码')
    height, width = component.shape
    if height < 5 or width == 0:
        return None
    ink = component.astype(bool)
    if not np.any(ink):
        return None
    component_count, _labels = cv2.connectedComponents(ink.astype(np.uint8), connectivity=8)
    if component_count != 2:
        return None
    # 避开连通域顶端和底端的自然收笔，不将其误认为题间连接处。
    margin = max(1, height // 5)
    start, stop = margin, height - margin
    counts = np.count_nonzero(ink[start:stop], axis=1)
    minimum = int(counts.min())
    rows = [start + index for index, value in enumerate(counts) if value == minimum]
    bands: list[tuple[int, int]] = []
    for row in rows:
        if bands and row == bands[-1][1]:
            bands[-1] = (bands[-1][0], row + 1)
        else:
            bands.append((row, row + 1))
    return InkNeckProbe(minimum, tuple(bands), (bands[0][0], bands[-1][1]))


def partition_ink_for_review(component: np.ndarray, probe: InkNeckProbe) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """将墨迹分为上、歧义带、下三块；三块均保留，不表示题目归属。"""
    if component.ndim != 2:
        raise ValueError('连通墨迹必须是二维掩码')
    top, bottom = probe.uncertain_band
    if not 0 <= top < bottom <= component.shape[0]:
        raise ValueError('歧义带超出连通墨迹')
    ink = component.astype(bool)
    upper = ink.copy()
    upper[top:] = False
    uncertain = ink.copy()
    uncertain[:top] = False
    uncertain[bottom:] = False
    lower = ink.copy()
    lower[:bottom] = False
    return upper, uncertain, lower
