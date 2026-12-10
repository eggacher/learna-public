"""组织密集双栏的待复核题框；未确认的越栏内容始终保留。"""

from dataclasses import replace
import re

import numpy as np

from .anchors import find_anchors
from .crossing_ink import find_crossing_ink, find_right_column_text
from .crossing_source_recovery import recover_crossing_sources
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine
from .recover_major_gaps import CropDetector, recover_major_gaps
from .segmenter import QuestionProposal, SegmentationProposal, propose_segments


def _section_headings(lines: list[OcrLine], columns: ColumnCandidate) -> list[tuple[int, int, str]]:
    """只识别中文序号引导的章节标题，保持左栏到右栏阅读顺序。"""
    headings = []
    for side, indexes in enumerate((columns.left_lines, columns.right_lines)):
        for index in indexes:
            line = lines[index]
            match = re.match(r'^\s*([一二三四五六七八九十]{1,3})[、．.]\s*\S{2,}', line.text)
            if match:
                headings.append((side, line.box[1], match.group(1)))
    return sorted(headings)


def preserve_overlapping_rows(
    proposal: SegmentationProposal, lines: list[OcrLine], columns: ColumnCandidate,
) -> SegmentationProposal:
    """OCR 行越过下一题起点时保留重叠并明确标记，避免静默截断。"""
    anchors = find_anchors(lines)
    questions = list(proposal.questions)
    unassigned = list(proposal.unassigned)
    for index, question in enumerate(questions):
        if len(question.regions) != 1:
            continue
        left, top, right, bottom = question.regions[0]
        indexes = columns.left_lines if right == columns.divider_x else columns.right_lines
        following = sorted(q.regions[0][1] for q in proposal.questions if len(q.regions) == 1
                           and q.regions[0][0] == left and q.regions[0][2] == right
                           and q.regions[0][1] >= bottom)
        if not following or following[0] != bottom:
            continue
        matches = [a for a in anchors if a.level == 'major' and a.line_index in indexes
                   and str(a.number) == question.label and abs(a.box[1] - top) <= 8]
        if len(matches) != 1:
            continue
        line_bottom = matches[0].box[3]
        ceiling = following[1] if len(following) > 1 else line_bottom
        extended = min(line_bottom, ceiling)
        if extended > bottom:
            questions[index] = replace(question, regions=((left, top, right, extended),))
            unassigned.append((left, bottom, right, extended))
    return replace(proposal, questions=tuple(questions), unassigned=tuple(unassigned))


def _separate_sections(
    proposal: SegmentationProposal, headings: list[tuple[int, int, str]], divider: int,
) -> SegmentationProposal:
    """保留章节标题并区分不同章节中重新开始的编号。"""
    questions = []
    unassigned = list(proposal.unassigned)
    for question in proposal.questions:
        if not question.regions:
            questions.append(question)
            continue
        left, top, right, bottom = question.regions[0]
        side = 0 if right == divider else 1
        following = [y for section_side, y, _name in headings if section_side == side and top < y < bottom]
        if following:
            boundary = min(following)
            unassigned.append((left, boundary, right, bottom))
            bottom = boundary
        prior = [(section_side, y, name) for section_side, y, name in headings
                 if (section_side, y) <= (side, top)]
        label = f'{max(prior)[2]}、{question.label}' if prior else question.label
        questions.append(replace(question, label=label, regions=((left, top, right, bottom),) + question.regions[1:]))
    return replace(proposal, questions=tuple(questions), unassigned=tuple(unassigned))


def propose_dense_page(
    image: np.ndarray, original_lines: list[OcrLine], columns: ColumnCandidate, detector: CropDetector,
) -> SegmentationProposal:
    """复核缺号并组织越栏线索；结果只供人工核对。"""
    height, width = image.shape[:2]
    lines = list(original_lines)
    left = list(columns.left_lines)
    right = list(columns.right_lines)
    for recovered in recover_major_gaps(image, lines, columns, detector):
        index = len(lines)
        lines.append(recovered)
        if recovered.box[0] < columns.divider_x:
            left.append(index)
        else:
            right.append(index)
    revised = ColumnCandidate(columns.divider_x, tuple(left), tuple(right), columns.spanning_lines)
    proposal = propose_segments(lines, width, height, revised)
    proposal = preserve_overlapping_rows(proposal, lines, revised)
    protected = find_right_column_text(lines, revised.divider_x, width)
    evidence = find_crossing_ink(image, revised.divider_x, proposal.questions, protected, lines)
    sources = recover_crossing_sources(image, revised.divider_x, proposal.questions, tuple(evidence), detector)
    if sources:
        lines.extend(sources)
        evidence = find_crossing_ink(image, revised.divider_x, proposal.questions, protected, lines)
    questions = list(proposal.questions)
    unassigned = list(proposal.unassigned)
    for item in evidence:
        # 保留原越栏线索，防止候选遗漏遮挡、邻题或尚未识别的笔画。
        unassigned.append(item.region)
        if item.left_context is not None:
            unassigned.append(item.left_context)
        matches = [index for index, question in enumerate(questions)
                   if question.label == item.label and question.regions[0][2] == revised.divider_x]
        if item.label is None or len(matches) != 1:
            continue
        index = matches[0]
        regions = questions[index].regions + (item.region,)
        if item.left_context is not None:
            regions += (item.left_context,)
        questions[index] = replace(questions[index], regions=regions)
    result = SegmentationProposal(tuple(questions), tuple(dict.fromkeys(unassigned)),
                                  proposal.reasons + ('密集双栏、跨栏笔迹及题目边界需逐题核对',))
    return _separate_sections(result, _section_headings(lines, revised), revised.divider_x)
