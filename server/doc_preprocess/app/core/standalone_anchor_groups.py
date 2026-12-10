"""保留错位且破坏连续序列的孤立锚点，供后续人工复核。"""

from .anchors import Anchor, find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine


def standalone_anchor_groups(
    lines: list[OcrLine], columns: ColumnCandidate, width: int,
) -> tuple[list[Anchor], list[Anchor], list[Anchor]]:
    """仅排除夹在连续序号之间且明显偏离同栏缩进的孤立候选。"""
    anchors = find_anchors(lines)
    groups = []
    ignored = []
    tolerance = max(12, int(width * .025))
    for indexes in (columns.left_lines, columns.right_lines):
        group = sorted((anchor for anchor in anchors if anchor.level == 'minor'
                        and anchor.notation == 'parenthesized' and anchor.line_index in indexes),
                       key=lambda anchor: anchor.box[1])
        rejected = []
        for index in range(1, len(group) - 1):
            before, current, after = group[index - 1:index + 2]
            if (after.number == before.number + 1 and current.number not in (before.number, after.number)
                    and abs(before.box[0] - after.box[0]) <= tolerance
                    and abs(current.box[0] - (before.box[0] + after.box[0]) / 2) > tolerance):
                rejected.append(current)
        # 存在多个异常时不猜测哪一个是真题号。
        if len(rejected) == 1:
            ignored.extend(rejected)
            group.remove(rejected[0])
        groups.append(group)
    return groups[0], groups[1], ignored
