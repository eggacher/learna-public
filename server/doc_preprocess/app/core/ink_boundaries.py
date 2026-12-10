"""按候选交界处的墨迹提出分界；原交界仍保留供人工核对。"""

from dataclasses import replace

import cv2
import numpy as np

from .segmenter import SegmentationProposal


def _blank_runs(ink: np.ndarray, left: int, top: int, right: int, bottom: int) -> list[tuple[int, int]]:
    """寻找连续空白行；允许少量扫描噪声，不将空白视为归属证明。"""
    counts = np.count_nonzero(ink[top:bottom, left:right], axis=1)
    tolerance = max(2, int(np.ceil((right - left) * 0.006)))
    minimum = max(8, int(round((right - left) * 0.01)))
    runs: list[tuple[int, int]] = []
    start = None
    for index, blank in enumerate(np.r_[counts <= tolerance, False]):
        if blank and start is None:
            start = index
        elif not blank and start is not None:
            if index - start >= minimum:
                runs.append((top + start, top + index))
            start = None
    return runs


def refine_standalone_boundaries(image: np.ndarray, proposal: SegmentationProposal) -> SegmentationProposal:
    """只调整同栏相邻单区域小问；竞争空隙或无空隙时保持原候选。"""
    height, width = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    ink = (gray < 160).astype(np.uint8)
    # 长直分栏线不是题目分界；不以它阻止对横向空隙的检查。
    vertical_candidates = cv2.morphologyEx(
        ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(20, int(height * 0.035)))),
    )
    count, labels, stats, _ = cv2.connectedComponentsWithStats(vertical_candidates, connectivity=8)
    vertical = np.zeros_like(ink)
    for component in range(1, count):
        if stats[component, cv2.CC_STAT_WIDTH] <= max(3, int(width * 0.003)):
            vertical[labels == component] = 1
    ink = cv2.subtract(ink, vertical)
    questions = list(proposal.questions)
    for index in range(len(questions) - 1):
        previous, following = questions[index:index + 2]
        if len(previous.regions) != 1 or len(following.regions) != 1:
            continue
        left, top, right, bottom = previous.regions[0]
        next_left, next_top, next_right, next_bottom = following.regions[0]
        if (left != next_left or right != next_right or not 0 <= left < right <= width
                or not 0 <= top < next_top < bottom < next_bottom <= height):
            continue
        gaps = sorted(_blank_runs(ink, left, next_top, right, bottom), key=lambda gap: gap[1] - gap[0], reverse=True)
        if not gaps or (len(gaps) > 1 and (gaps[0][1] - gaps[0][0]) < 1.8 * (gaps[1][1] - gaps[1][0])):
            continue
        boundary = (gaps[0][0] + gaps[0][1]) // 2
        questions[index] = replace(previous, regions=((left, top, right, boundary),))
        questions[index + 1] = replace(following, regions=((left, boundary, right, next_bottom),))
    return replace(proposal, questions=tuple(questions))
