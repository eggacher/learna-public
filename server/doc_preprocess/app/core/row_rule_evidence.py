"""离线标记题间墨迹与长竖线的邻接关系；不删除候选或判定归属。"""

from dataclasses import dataclass

import cv2
import numpy as np

from .row_boundary_audit import audit_row_boundaries
from .segmenter import Box, QuestionProposal


@dataclass(frozen=True)
class RuleProximityEvidence:
    """原始连通墨迹与竖线邻接是证据，并不代表它是背景。"""

    previous_label: str
    next_label: str
    component: Box
    touches_vertical_rule: bool
    status: str = 'needs-review'


def collect_rule_proximity(
    image: np.ndarray, questions: tuple[QuestionProposal, ...], distance: int = 1,
) -> list[RuleProximityEvidence]:
    """按实际连通域像素判定邻接，避免矩形框覆盖竖线造成误报。"""
    if distance < 0:
        raise ValueError('邻接距离不能为负数')
    audits = audit_row_boundaries(image, questions)
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    height, _width = gray.shape
    _, ink = cv2.threshold(gray, 0, 1, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(20, int(height * .035))))
    rules = cv2.morphologyEx(ink, cv2.MORPH_OPEN, kernel)
    residual = cv2.subtract(ink, rules)
    if distance:
        neighborhood = cv2.getStructuringElement(cv2.MORPH_RECT, (2 * distance + 1, 2 * distance + 1))
        rules = cv2.dilate(rules, neighborhood)
    columns = {(q.regions[0][0], q.regions[0][2]) for q in questions if q.regions}
    masks = {}
    for left, right in columns:
        count, labels, stats, _ = cv2.connectedComponentsWithStats(residual[:, left:right], 8)
        for index in range(1, count):
            x, y, width, component_height, area = (int(value) for value in stats[index])
            if area < 3:
                continue
            box = (left + x, y, left + x + width, y + component_height)
            component_pixels = labels[y:y + component_height, x:x + width] == index
            rule_pixels = rules[y:y + component_height, left + x:left + x + width] != 0
            # 若不同栏出现相同坐标，合并邻接证据而不是静默覆盖。
            masks[box] = masks.get(box, False) or bool(np.any(component_pixels & rule_pixels))
    return [RuleProximityEvidence(audit.previous_label, audit.next_label, box, masks[box])
            for audit in audits for box in audit.crossing_components]
