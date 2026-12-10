"""为有编号例题提出整题候选；小问及栏目边界仍需人工复核。"""

import re

from .anchors import find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine
from .segmenter import QuestionProposal, SegmentationProposal


_EXAMPLE = re.compile(r'^\s*[【\[]\s*例\s*(\d{1,3})\s*[】\]]')
_METHOD = re.compile(r'^\s*方法\s*\d')


def propose_examples(
    lines: list[OcrLine], width: int, height: int, columns: ColumnCandidate,
) -> SegmentationProposal | None:
    """仅在存在多个明确例题标题且没有普通主编号时，提出保守候选。"""
    if any(anchor.level == 'major' for anchor in find_anchors(lines)):
        return None
    groups = []
    for indexes, left, right in (
        (columns.left_lines, 0, columns.divider_x),
        (columns.right_lines, columns.divider_x, width),
    ):
        examples = []
        for index in indexes:
            match = _EXAMPLE.match(lines[index].text)
            if match:
                examples.append((lines[index].box[1], int(match.group(1))))
        examples.sort()
        groups.append((indexes, left, right, examples))
    numbers = [number for _, _, _, examples in groups for _, number in examples]
    if len(numbers) < 2 or len(numbers) != len(set(numbers)):
        return None
    questions = []
    unassigned = [lines[index].box for index in columns.spanning_lines]
    for indexes, left, right, examples in groups:
        if not examples:
            unassigned.append((left, 0, right, height))
            continue
        if any(b[0] <= a[0] for a, b in zip(examples, examples[1:])):
            return None
        if examples[0][0] > 0:
            unassigned.append((left, 0, right, examples[0][0]))
        for index, (top, number) in enumerate(examples):
            next_top = examples[index + 1][0] if index + 1 < len(examples) else height
            # 栏目标题可能横跨栏线；按标题左端所在栏识别，避免漏掉其边界。
            headings = [lines[i].box[1] for i in (*indexes, *columns.spanning_lines)
                        if left <= lines[i].box[0] < right and top < lines[i].box[1] < next_top
                        and _METHOD.match(lines[i].text)]
            heading_top = min(headings, default=next_top)
            # 标题附近可能有上一题手写答案；保留少量重叠供人工检查。
            bottom = min(next_top, heading_top + max(8, int(height * .02))) if headings else next_top
            if heading_top < next_top:
                unassigned.append((left, heading_top, right, next_top))
            questions.append(QuestionProposal(f'例{number}', ((left, top, right, bottom),), ()))
    return SegmentationProposal(tuple(questions), tuple(unassigned),
                                ('例题内小问、材料及候选边界需确认', 'OCR 无法保证手写和图示完整'))
