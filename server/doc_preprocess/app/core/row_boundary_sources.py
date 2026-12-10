"""对题间越界墨迹汇总 OCR 位置线索；不自动认定归属。"""

from dataclasses import dataclass

import numpy as np

from .ocr_engine import OcrLine
from .row_boundary_audit import audit_row_boundaries
from .segmenter import Box, QuestionProposal


@dataclass(frozen=True)
class BoundarySourceEvidence:
    """连通墨迹与 OCR 行框的重叠线索；行框是矩形，重叠不证明归属。"""

    previous_label: str
    next_label: str
    component: Box
    previous_position_lines: tuple[int, ...]
    next_position_lines: tuple[int, ...]
    uncertain_lines: tuple[int, ...]
    status: str = 'needs-review'


def _overlaps(first: Box, second: Box) -> bool:
    return first[0] < second[2] and second[0] < first[2] and first[1] < second[3] and second[1] < first[3]


def collect_boundary_sources(
    image: np.ndarray, questions: tuple[QuestionProposal, ...], lines: list[OcrLine],
) -> list[BoundarySourceEvidence]:
    """按同栏文字行起点归集线索；重复题号或跨栏行一律不作归属判断。"""
    question_by_label: dict[str, list[QuestionProposal]] = {}
    for question in questions:
        question_by_label.setdefault(question.label, []).append(question)
    evidence = []
    for boundary in audit_row_boundaries(image, questions):
        previous = question_by_label[boundary.previous_label]
        following = question_by_label[boundary.next_label]
        unique = len(previous) == 1 and len(following) == 1
        if unique:
            left, previous_top, right, _ = previous[0].regions[0]
            next_left, next_top, next_right, next_bottom = following[0].regions[0]
            unique = left == next_left and right == next_right and previous_top < next_top
        for component in boundary.crossing_components:
            before, after, uncertain = [], [], []
            for index, line in enumerate(lines):
                if not _overlaps(component, line.box):
                    continue
                if not unique:
                    uncertain.append(index)
                    continue
                line_left, line_top, line_right, _line_bottom = line.box
                if line_left < left or line_right > right:
                    uncertain.append(index)
                elif previous_top <= line_top < next_top:
                    before.append(index)
                elif next_top <= line_top < next_bottom:
                    after.append(index)
                else:
                    uncertain.append(index)
            evidence.append(BoundarySourceEvidence(
                boundary.previous_label, boundary.next_label, component,
                tuple(before), tuple(after), tuple(uncertain),
            ))
    return evidence
