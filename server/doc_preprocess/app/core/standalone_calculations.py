"""提出无大题号计算小问候选；例题及不确定内容始终保留待确认。"""

from .anchors import find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine
from .segmenter import QuestionProposal, SegmentationProposal
from .standalone_anchor_groups import standalone_anchor_groups
from .calculation_instruction import is_calculation_instruction, is_calculation_section


def propose_standalone_calculations(
    lines: list[OcrLine], width: int, height: int, columns: ColumnCandidate,
) -> SegmentationProposal | None:
    """要求计算指令和跨栏连续小问同时出现。"""
    if any(anchor.level == 'major' for anchor in find_anchors(lines)):
        return None
    left, right, ignored = standalone_anchor_groups(lines, columns, width)
    if not left:
        return None
    instruction_indexes = columns.left_lines + columns.spanning_lines
    instructions = [
        lines[index] for index in instruction_indexes
        if is_calculation_instruction(lines[index]) and lines[index].box[0] < columns.divider_x
    ]
    inferred_section = not instructions
    if inferred_section:
        # OCR 可能漏掉标题下的计算说明；只用明确的练习栏目作为保守回退。
        instructions = [lines[index] for index in instruction_indexes
                        if is_calculation_section(lines[index]) and lines[index].box[0] < columns.divider_x]
    eligible_instructions = [
        instruction for instruction in instructions
        if any(anchor.number == 1 and anchor.box[1] > instruction.box[1] for anchor in left)
    ]
    if not eligible_instructions:
        return None
    # 同页可能先出现例题；取可引出第一小问的最近说明，之前内容保持待归属。
    instructions = [max(eligible_instructions, key=lambda line: line.box[1])]
    instruction_top = instructions[0].box[1]
    left = [anchor for anchor in left if anchor.box[1] > instruction_top]
    ordered = left + right
    if not left or not right or len(ordered) < 2 or ordered[0].number != 1:
        return None
    if any(b.number != a.number + 1 for a, b in zip(ordered, ordered[1:])):
        return None
    # 同一栏题号的高度无法区分时，不能用纵向区间推断独立题目。
    if any(
        next_anchor.box[1] <= previous.box[1]
        for group in (left, right)
        for previous, next_anchor in zip(group, group[1:])
    ):
        return None
    material_bottom = left[0].box[1]
    if material_bottom <= instruction_top:
        return None
    # 指令文字可能横跨栏线；保留其完整文字框供每个小题共享。
    material = ((0, instruction_top, columns.divider_x, material_bottom),) if inferred_section else tuple(
        line.box for line in instructions
    )
    questions = []
    unassigned = [(0, 0, columns.divider_x, material_bottom)]
    if right[0].box[1] > 0:
        unassigned.append((columns.divider_x, 0, width, right[0].box[1]))
    unassigned.extend(lines[index].box for index in columns.spanning_lines)
    # 干扰锚点对应的内容不丢弃，仍单独交给用户确认归属。
    unassigned.extend(anchor.box for anchor in ignored)
    for group, start_x, end_x in ((left, 0, columns.divider_x), (right, columns.divider_x, width)):
        # OCR 行框可能包含多行公式，限制留白避免整段答案都混入下一题；交界仍需人工确认。
        upper_limit = max(8, int(width * 0.03))
        lower_limit = max(8, int(width * 0.015))
        boundaries = [
            (
                max(0, anchor.box[1] - min(upper_limit, max(8, 2 * (anchor.box[3] - anchor.box[1])))),
                min(height, anchor.box[1] + min(lower_limit, max(8, anchor.box[3] - anchor.box[1]))),
            )
            for anchor in group
        ]
        for index, anchor in enumerate(group):
            top = boundaries[index][0]
            bottom = boundaries[index + 1][1] if index + 1 < len(group) else height
            if top >= bottom:
                return None
            if index > 0:
                unassigned.append((start_x, top, end_x, boundaries[index][1]))
            questions.append(QuestionProposal(
                label=f'({anchor.number})', regions=((start_x, top, end_x, bottom),), materials=material,
            ))
    return SegmentationProposal(
        tuple(questions), tuple(unassigned),
        ('无大题号的计算小问及例题边界需确认', '相邻候选区域有重叠，边界和内容归属需确认',
         'OCR 行不能证明手写、表格及图像内容覆盖完整'),
    )
