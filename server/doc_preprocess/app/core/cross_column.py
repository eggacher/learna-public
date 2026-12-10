"""提出跨栏续题线索；结果仅作建议，不改变区域归属。"""

from dataclasses import dataclass, replace
import re

from .anchors import find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine
from .recover_bare_major import has_adjacent_stem
from .section_headings import is_section_heading
from .segmenter import QuestionProposal, SegmentationProposal


@dataclass(frozen=True)
class AssociationSuggestion:
    """将孤立区域关联到题目的待确认建议。"""

    label: str
    region: tuple[int, int, int, int]
    reason: str


@dataclass(frozen=True)
class ContinuationSuggestion:
    """跨栏连续小问的候选区域；不可直接用于自动批改。"""

    parent_label: str
    label: str
    region: tuple[int, int, int, int]
    reason: str


def suggest_cross_column(
    lines: list[OcrLine], width: int, height: int, columns: ColumnCandidate,
) -> list[AssociationSuggestion]:
    """识别末题图表指代和下一栏无题号内容共存的情况。"""
    anchors = find_anchors(lines)
    left = [anchor for anchor in anchors if anchor.level == 'major' and anchor.line_index in columns.left_lines]
    right = [anchor for anchor in anchors if anchor.level == 'major' and anchor.line_index in columns.right_lines]
    if not left or not right:
        return []
    parent = max(left, key=lambda anchor: anchor.box[1])
    right_top = min(anchor.box[1] for anchor in right)
    if not 0 < right_top <= height:
        return []
    parent_lines = [lines[index] for index in columns.left_lines if lines[index].box[1] >= parent.box[1]]
    if not any(word in line.text for line in parent_lines for word in ('如图', '见图', '下图', '如下表', '如表')):
        return []
    orphan_lines = [lines[index] for index in columns.right_lines if lines[index].box[1] < right_top]
    if not orphan_lines:
        return []
    section_tops = [line.box[1] for line in orphan_lines if is_section_heading(line.text)]
    suggested_bottom = min(section_tops, default=right_top)
    if suggested_bottom <= 0 or not any(line.box[1] < suggested_bottom for line in orphan_lines):
        return []
    # 建议区域保留从栏顶到栏目标题前的画布；完整孤立区域仍由调用方保留。
    return [AssociationSuggestion(
        label=str(parent.number), region=(columns.divider_x, 0, width, suggested_bottom),
        reason='左栏末题提到图表，右栏首题之前存在无题号内容，关联待确认',
    )]


def promote_associations(
    proposal: SegmentationProposal, associations: list[AssociationSuggestion],
) -> tuple[SegmentationProposal, list[AssociationSuggestion]]:
    """把明确匹配的建议加入题框；结果和未归属区域仍须核对。"""
    questions = list(proposal.questions)
    remaining = []
    promoted = False
    for association in associations:
        matches = [index for index, question in enumerate(questions) if question.label == association.label]
        if len(matches) != 1 or association.region in questions[matches[0]].regions:
            remaining.append(association)
            continue
        index = matches[0]
        question = questions[index]
        questions[index] = replace(question, regions=question.regions + (association.region,))
        promoted = True
    if not promoted:
        return proposal, remaining
    return replace(proposal, questions=tuple(questions),
                   reasons=proposal.reasons + ('跨栏区域为自动关联候选，请核对题图与作答归属',)), remaining


def suggest_continuations(
    lines: list[OcrLine], width: int, height: int, columns: ColumnCandidate,
) -> list[ContinuationSuggestion]:
    """识别计算大题跨栏后顺序连续的小问，所有归属保持待确认。"""
    anchors = find_anchors(lines)
    left_major = [anchor for anchor in anchors if anchor.level == 'major' and anchor.line_index in columns.left_lines]
    right_major = [anchor for anchor in anchors if anchor.level == 'major' and anchor.line_index in columns.right_lines]
    if not left_major or not right_major:
        return []
    parent = max(left_major, key=lambda anchor: anchor.box[1])
    parent_line = lines[parent.line_index]
    separate_marker = re.fullmatch(r'\s*\d{1,3}\s*[.．、]\s*', parent_line.text)
    if ('计算' not in parent_line.text and not (
        separate_marker and has_adjacent_stem(parent_line, lines, columns.left_lines)
        and min(anchor.number for anchor in right_major) == parent.number + 1
    )):
        return []
    left_minor = sorted([
        anchor for anchor in anchors if anchor.level == 'minor' and anchor.notation == 'parenthesized'
        and anchor.line_index in columns.left_lines and anchor.box[1] > parent.box[1]
    ], key=lambda anchor: anchor.box[1])
    if not left_minor:
        return []
    # 缺失的大题号可能让不同题的小问混入；序号重置或断号时不能把末尾小问当作该题续问。
    if left_minor[0].number != 1 or any(
        following.number != previous.number + 1 or following.box[1] <= previous.box[1]
        for previous, following in zip(left_minor, left_minor[1:])
    ):
        return []
    previous = left_minor[-1]
    right_top = min(anchor.box[1] for anchor in right_major)
    right_minor = sorted([
        anchor for anchor in anchors if anchor.level == 'minor' and anchor.notation == 'parenthesized'
        and anchor.line_index in columns.right_lines and anchor.box[1] < right_top
    ], key=lambda anchor: anchor.box[1])
    if not right_minor or right_minor[0].number != previous.number + 1:
        return []
    numbers = [previous.number] + [anchor.number for anchor in right_minor]
    if any(next_number != number + 1 for number, next_number in zip(numbers, numbers[1:])):
        return []
    suggestions = [ContinuationSuggestion(
        parent_label=str(parent.number), label=f'{parent.number}({previous.number})',
        region=(0, parent.box[1], columns.divider_x, height),
        reason='左栏计算题的末小问与右栏小问序号连续，拆分及归属待确认',
    )]
    first = right_minor[0]
    top = max(0, first.box[1] - max(8, first.box[3] - first.box[1]))
    for index, anchor in enumerate(right_minor):
        if index + 1 < len(right_minor):
            next_anchor = right_minor[index + 1]
            next_text = lines[next_anchor.line_index].text
            remainder = re.sub(r'^\s*[(（]\s*\d+\s*[)）]', '', next_text).strip()
            # 序号单独成行时公式可能高出锚点，例如分数的分子；留出额外空间。
            next_padding = max(2, (next_anchor.box[3] - next_anchor.box[1]) // 2) if len(remainder) < 3 else 2
            bottom = max(top + 1, next_anchor.box[1] - next_padding)
        else:
            bottom = min(height, right_top)
        if top >= bottom or not 0 < columns.divider_x < width:
            return []
        suggestions.append(ContinuationSuggestion(
            parent_label=str(parent.number), label=f'{parent.number}({anchor.number})',
            region=(columns.divider_x, top, width, bottom),
            reason='左栏计算题与右栏题号前小问序号连续，关联及独立性待确认',
        ))
        top = bottom
    return suggestions


def promote_continuations(
    proposal: SegmentationProposal, suggestions: list[ContinuationSuggestion],
    lines: list[OcrLine], columns: ColumnCandidate,
) -> tuple[SegmentationProposal, list[ContinuationSuggestion]]:
    """连续小问成为待复核候选；原题框和右栏孤立区仍保留。"""
    if len(suggestions) < 2:
        return proposal, suggestions
    parent_label = suggestions[0].parent_label
    if any(suggestion.parent_label != parent_label for suggestion in suggestions):
        return proposal, suggestions
    parents = [question for question in proposal.questions if question.label == parent_label]
    if len(parents) != 1 or len(parents[0].regions) != 1:
        return proposal, suggestions
    parent = parents[0]
    left, top, right, bottom = parent.regions[0]
    if right != columns.divider_x or suggestions[0].region != (left, top, right, bottom):
        return proposal, suggestions
    existing_labels = {question.label for question in proposal.questions}
    if any(suggestion.label in existing_labels for suggestion in suggestions):
        return proposal, suggestions
    first_anchor = next((anchor for anchor in find_anchors(lines)
                         if anchor.level == 'minor' and anchor.line_index in columns.left_lines
                         and top < anchor.box[1] < bottom
                         and suggestion_label(parent_label, anchor.number) == suggestions[0].label), None)
    if first_anchor is None:
        return proposal, suggestions
    materials = parent.materials + ((left, top, right, first_anchor.box[1]),)
    replacement = []
    for index, item in enumerate(suggestions):
        region = item.region
        if index:
            number_text = item.label[len(parent_label) + 1:-1]
            matching = [anchor for anchor in find_anchors(lines)
                        if anchor.level == 'minor' and anchor.notation == 'parenthesized'
                        and anchor.line_index in columns.right_lines and str(anchor.number) == number_text
                        and anchor.box[1] < region[3]]
            if len(matching) != 1:
                return proposal, suggestions
            # 分数的分子可能高于题号行；交界重叠并保留原孤立区域供核对。
            marker = matching[0]
            if index > 1:
                region = (region[0], max(0, region[1] - (marker.box[3] - marker.box[1])), region[2], region[3])
        replacement.append(QuestionProposal(item.label, (region,), materials))
    questions = []
    for question in proposal.questions:
        questions.extend(replacement if question == parent else (question,))
    return SegmentationProposal(
        tuple(questions), proposal.unassigned + parent.regions,
        proposal.reasons + ('跨栏小问是待复核候选，边界可能重叠，请确认共同题干及每题完整性',),
    ), []


def suggestion_label(parent_label: str, number: int) -> str:
    return f'{parent_label}({number})'
