"""生成待复核题目区域候选；未确认覆盖与归属的结果不能自动批改。"""

import re
from dataclasses import dataclass

from .anchors import Anchor, find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine
from .section_headings import is_section_heading


Box = tuple[int, int, int, int]


@dataclass(frozen=True)
class QuestionProposal:
    """一个题目候选及可能需要共用的材料区域。"""

    label: str
    regions: tuple[Box, ...]
    materials: tuple[Box, ...]


@dataclass(frozen=True)
class SegmentationProposal:
    """只供预览或人工复核；孤立区域和跨栏文字不得丢失。"""

    questions: tuple[QuestionProposal, ...]
    unassigned: tuple[Box, ...]
    reasons: tuple[str, ...]


def propose_segments(
    lines: list[OcrLine], width: int, height: int, columns: ColumnCandidate,
) -> SegmentationProposal:
    """将同栏主锚点之间的区域组织为候选，不认定识别内容完整。"""
    if width <= 0 or height <= 0 or not 0 < columns.divider_x < width:
        raise ValueError('页面尺寸或分栏位置无效')
    questions: list[QuestionProposal] = []
    unassigned: list[Box] = []
    reasons = ['OCR 行不能证明手写、表格及图像内容覆盖完整', '小问独立性和共同材料归属需要确认']
    for indexes, left, right in (
        (columns.left_lines, 0, columns.divider_x),
        (columns.right_lines, columns.divider_x, width),
    ):
        column_questions, column_unassigned = _propose_region(lines, indexes, left, right, height, width)
        questions.extend(column_questions)
        unassigned.extend(column_unassigned)
    for index in columns.spanning_lines:
        unassigned.append(lines[index].box)
    if unassigned:
        reasons.append('页首、跨栏或无锚点区域尚未确认归属')
    return SegmentationProposal(tuple(questions), tuple(unassigned), tuple(reasons))


def propose_single_column(lines: list[OcrLine], width: int, height: int) -> SegmentationProposal:
    """未找到分栏时提出单栏候选；版面是否确为单栏仍需确认。"""
    if width <= 0 or height <= 0:
        raise ValueError('页面尺寸无效')
    indexes = tuple(range(len(lines)))
    questions, unassigned = _propose_region(lines, indexes, 0, width, height, width)
    return SegmentationProposal(
        tuple(questions), tuple(unassigned),
        ('未确认页面是否为单栏', 'OCR 行不能证明手写、表格及图像内容覆盖完整', '小问独立性和共同材料归属需要确认'),
    )


def _propose_region(
    lines: list[OcrLine], indexes: tuple[int, ...], left: int, right: int, height: int, width: int,
) -> tuple[list[QuestionProposal], list[Box]]:
    anchors = {anchor.line_index: anchor for anchor in find_anchors(lines)}
    selected = [anchors[index] for index in indexes if index in anchors]
    selected.sort(key=lambda anchor: (anchor.box[1], anchor.box[0]))
    major = [anchor for anchor in selected if anchor.level == 'major']
    if not major:
        return [], [(left, 0, right, height)]
    questions: list[QuestionProposal] = []
    unassigned: list[Box] = []
    if major[0].box[1] > 0:
        recovered = _recover_unnumbered_leading_question(lines, indexes, left, right, major[0])
        if recovered is not None:
            label, top = recovered
            questions.append(QuestionProposal(label, ((left, top, right, major[0].box[1]),), ()))
            if top > 0:
                unassigned.append((left, 0, right, top))
        else:
            unassigned.append((left, 0, right, major[0].box[1]))
    for index, parent in enumerate(major):
        top = parent.box[1]
        next_top = major[index + 1].box[1] if index + 1 < len(major) else height
        if next_top <= top:
            # 同行题号无法按纵向排列，保留整块而不是返回面积为零的框。
            return [], [(left, 0, right, height)]
        heading_tops = [
            lines[line_index].box[1] for line_index in indexes
            if top < lines[line_index].box[1] < next_top and is_section_heading(lines[line_index].text)
        ]
        bottom = max(heading_tops) if heading_tops else next_top
        if bottom < next_top:
            unassigned.append((left, bottom, right, next_top))
        children = [anchor for anchor in selected if anchor.level == 'minor' and top < anchor.box[1] < bottom]
        questions.extend(_propose_parent(parent, children, left, right, bottom, width))
        if len(heading_tops) == 1:
            example = _propose_separate_example(lines, indexes, selected, left, right, bottom, next_top)
            if example is not None:
                questions.append(example)
    return questions, unassigned


_EXAMPLE_MARKER = re.compile(r'^\s*[【\[][^】\]]{0,8}(?:母题|例题)[】\]]')
_OPTION_LETTER = re.compile(r'^\s*([A-D])\s*[.．、]')


def _propose_separate_example(
    lines: list[OcrLine], indexes: tuple[int, ...], anchors: list[Anchor],
    left: int, right: int, top: int, bottom: int,
) -> QuestionProposal | None:
    """仅在独立栏目、例题标记和连续小问同时出现时保留整道例题。"""
    markers = [lines[index] for index in indexes
               if top <= lines[index].box[1] < bottom and _EXAMPLE_MARKER.match(lines[index].text)]
    if len(markers) != 1:
        return None
    subquestions = sorted(
        (anchor for anchor in anchors if anchor.level == 'minor' and anchor.notation == 'parenthesized'
         and markers[0].box[1] < anchor.box[1] < bottom),
        key=lambda anchor: anchor.box[1],
    )
    if len(subquestions) < 2 or subquestions[0].number != 1:
        return None
    if any(second.number != first.number + 1 or second.box[1] <= first.box[1]
           for first, second in zip(subquestions, subquestions[1:])):
        return None
    # 未验证例题与方法说明的归属，保留整个栏目并保留原未分配区域提示。
    return QuestionProposal('例题', ((left, top, right, bottom),), ())


def _match_option_letter(text: str) -> str | None:
    match = _OPTION_LETTER.match(text)
    return match.group(1) if match else None


def _recover_unnumbered_leading_question(
    lines: list[OcrLine], indexes: tuple[int, ...], left: int, right: int, first: Anchor,
) -> tuple[str, int] | None:
    """补回栏首题号被遮挡的题：依据是恰好一组 A–D 选项行加缺口恰为 1，不用视觉补全内容。"""
    head = sorted(
        (lines[index] for index in indexes
         if left <= lines[index].box[0] < right and lines[index].box[3] <= first.box[1]),
        key=lambda line: line.box[1],
    )
    letters = [_match_option_letter(line.text) for line in head]
    runs = [start for start in range(len(head) - 3) if letters[start:start + 4] == ['A', 'B', 'C', 'D']]
    if len(runs) != 1:
        return None
    option_top = head[runs[0]].box
    stem = None
    for line in reversed(head[:runs[0]]):
        if is_section_heading(line.text):
            continue
        stem = line
        break
    if stem is None:
        return None
    # 题干必须紧邻选项行；隔开的只剩标题或页眉时不能把整块当题。
    if stem.box[3] < option_top[1] - (option_top[3] - option_top[1]) / 2:
        return None
    if first.number != 2:
        return None
    return '1', stem.box[1]


def _propose_parent(
    parent: Anchor, children: list[Anchor], left: int, right: int, bottom: int, width: int,
) -> list[QuestionProposal]:
    if not children:
        return [QuestionProposal(str(parent.number), ((left, parent.box[1], right, bottom),), ())]
    # 圈号也可能是题内示例或表格步骤，未确认独立性前不把它们拆为题目。
    children = [child for child in children if child.notation == 'parenthesized']
    if not children:
        return [QuestionProposal(str(parent.number), ((left, parent.box[1], right, bottom),), ())]
    # 先按缩进聚类，再寻找连续序号；单个误识别不能改变整题的缩进基线。
    tolerance = max(12, int(width * 0.02))
    clusters: list[list[Anchor]] = []
    for child in sorted(children, key=lambda item: item.box[0]):
        if not clusters or child.box[0] - clusters[-1][0].box[0] > tolerance:
            clusters.append([child])
        else:
            clusters[-1].append(child)
    viable_clusters = []
    for cluster in clusters:
        ordered = sorted(cluster, key=lambda child: child.box[1])
        numbers = [child.number for child in ordered]
        # 同高小问可能左右排列；仅靠纵向边界无法安全拆分。
        increasing_tops = all(b.box[1] > a.box[1] for a, b in zip(ordered, ordered[1:]))
        if len(numbers) >= 2 and increasing_tops and all(b == a + 1 for a, b in zip(numbers, numbers[1:])):
            viable_clusters.append(ordered)
    # 印刷题目和手写解答都可能含连续小问号；无法确定归属时保留整题。
    if len(viable_clusters) != 1:
        return [QuestionProposal(str(parent.number), ((left, parent.box[1], right, bottom),), ())]
    shallow = viable_clusters[0]
    material = ((left, parent.box[1], right, shallow[0].box[1]),)
    proposals = []
    for index, child in enumerate(shallow):
        child_bottom = shallow[index + 1].box[1] if index + 1 < len(shallow) else bottom
        proposals.append(QuestionProposal(
            f'{parent.number}({child.number})', ((left, child.box[1], right, child_bottom),), material,
        ))
    return proposals
