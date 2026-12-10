"""按局部阅读顺序整理题号候选；不替代内容归属或完整性确认。"""

from dataclasses import dataclass

from .anchors import Anchor, find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine


@dataclass(frozen=True)
class StructureCandidate:
    """一个 OCR 题号候选与同栏内最近的上级题号。"""

    anchor: Anchor
    parent_line_index: int | None
    column: str


def structure_candidates(lines: list[OcrLine], columns: ColumnCandidate) -> list[StructureCandidate]:
    """按左栏后右栏排列，跨栏续接及小题独立性保留待确认。"""
    anchors = {anchor.line_index: anchor for anchor in find_anchors(lines)}
    candidates = []
    for label, indexes in (('left', columns.left_lines), ('right', columns.right_lines)):
        parent_index = None
        for index in sorted(indexes, key=lambda value: (lines[value].box[1], lines[value].box[0])):
            anchor = anchors.get(index)
            if anchor is None:
                continue
            if anchor.level == 'major':
                parent_index = index
                candidates.append(StructureCandidate(anchor, None, label))
            else:
                # 跨栏后不继承另一栏末题，避免把无关内容静默归到前题。
                candidates.append(StructureCandidate(anchor, parent_index, label))
    for index in columns.spanning_lines:
        anchor = anchors.get(index)
        if anchor is not None:
            candidates.append(StructureCandidate(anchor, None, 'spanning'))
    return candidates
