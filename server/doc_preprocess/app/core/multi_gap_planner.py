"""离线推导同栏断号复查区域；不改变已部署的切题结果。"""

from dataclasses import dataclass
import statistics

import numpy as np

from .anchors import Anchor, find_anchors
from .layout_candidates import ColumnCandidate
from .multi_gap_candidates import find_multi_gap_candidates
from .ocr_engine import OcrLine
from .recover_initial_anchor import LineRecognizer
from .standalone_anchor_groups import standalone_anchor_groups
from .standalone_calculations import propose_standalone_calculations
from .segmenter import SegmentationProposal
from .calculation_instruction import is_calculation_instruction, is_calculation_section


@dataclass(frozen=True)
class MultiGapPlan:
    """复查得到的候选和不得静默删除的原始歧义锚点。"""

    candidates: tuple[OcrLine, ...]
    ambiguous: tuple[OcrLine, ...]


def propose_multi_gap_repairs(
    image: np.ndarray, lines: list[OcrLine], columns: ColumnCandidate, recognizer: LineRecognizer,
) -> MultiGapPlan | None:
    """仅推导同栏递增序号之间的缺号，冲突或任何缺号未证实时整体放弃。"""
    height, width = image.shape[:2]
    if (any(anchor.level == 'major' for anchor in find_anchors(lines))
            or not any(is_calculation_instruction(line) or is_calculation_section(line) for line in lines)):
        return None
    left, right, ignored = standalone_anchor_groups(lines, columns, width)
    if not left or not right or left[0].number != 1:
        return None
    candidates: list[OcrLine] = []
    ambiguous: list[Anchor] = list(ignored)
    for group, start_x, end_x in ((left, 0, columns.divider_x), (right, columns.divider_x, width)):
        distinct: list[Anchor] = []
        for anchor in group:
            if any(anchor.number == previous.number for previous in distinct):
                ambiguous.append(anchor)
                continue
            if distinct and anchor.number < distinct[-1].number:
                return None
            distinct.append(anchor)
        if len(distinct) < 2:
            continue
        x = int(statistics.median(anchor.box[0] for anchor in distinct))
        scan_left = max(start_x, x - max(8, int(width * .01)))
        scan_right = min(end_x, scan_left + max(64, int(width * .1)))
        median_height = statistics.median(a.box[3] - a.box[1] for a in group)
        windows = sorted({max(40, min(100, int(median_height * factor))) for factor in (1, 1.3)})
        for previous, following in zip(distinct, distinct[1:]):
            missing = tuple(range(previous.number + 1, following.number))
            if not missing:
                continue
            if len(missing) > 3 or len(candidates) + len(missing) > 3:
                return None
            alternatives = []
            for window in windows:
                found = find_multi_gap_candidates(
                    image, recognizer, left=scan_left, right=scan_right,
                    top=previous.box[3], bottom=following.box[1], expected=missing,
                    window_height=window, step=max(10, int(median_height) // 4),
                )
                if len(found) == len(missing):
                    alternatives.append(found)
            if not alternatives:
                return None
            # 不同窗口找到的同一题号若位置相距过大，必须交由人工处理。
            if len(alternatives) > 1 and any(
                abs(a.box[1] - b.box[1]) > max(a.box[3] - a.box[1], b.box[3] - b.box[1])
                for a, b in zip(alternatives[0], alternatives[1])
            ):
                return None
            candidates.extend(alternatives[0])
    if not candidates:
        return None
    return MultiGapPlan(tuple(candidates), tuple(lines[anchor.line_index] for anchor in ambiguous))


def propose_multi_gap_segments(
    image: np.ndarray, lines: list[OcrLine], columns: ColumnCandidate, recognizer: LineRecognizer,
) -> SegmentationProposal | None:
    """使用局部候选重建整页题框，歧义原行和重叠区域仍保留待复核。"""
    plan = propose_multi_gap_repairs(image, lines, columns, recognizer)
    if plan is None:
        return None
    kept = []
    index_map = {}
    for index, line in enumerate(lines):
        if line not in plan.ambiguous:
            index_map[index] = len(kept)
            kept.append(line)
    new_left = [index_map[index] for index in columns.left_lines if index in index_map]
    new_right = [index_map[index] for index in columns.right_lines if index in index_map]
    new_spanning = [index_map[index] for index in columns.spanning_lines if index in index_map]
    for candidate in plan.candidates:
        index = len(kept)
        kept.append(candidate)
        if candidate.box[2] <= columns.divider_x:
            new_left.append(index)
        elif candidate.box[0] >= columns.divider_x:
            new_right.append(index)
        else:
            return None
    revised = ColumnCandidate(columns.divider_x, tuple(new_left), tuple(new_right), tuple(new_spanning))
    proposal = propose_standalone_calculations(kept, image.shape[1], image.shape[0], revised)
    if proposal is None:
        return None
    return SegmentationProposal(proposal.questions, proposal.unassigned + tuple(line.box for line in plan.ambiguous),
                                proposal.reasons + ('多断号补检依赖 OCR，序号、归属及重叠区域需人工确认',))
