"""从真实 OCR 数字恢复可能遗漏标点的跨栏连续大题号。"""

import re

from .anchors import find_anchors
from .layout_candidates import ColumnCandidate
from .ocr_engine import OcrLine


def adjacent_stems(line: OcrLine, lines: list[OcrLine], indexes: tuple[int, ...]) -> list[OcrLine]:
    """题号与正文需在同一高度相邻，降低把孤立答案当作题号的风险。"""
    x1, y1, x2, y2 = line.box
    return [lines[index] for index in indexes if (
        len(re.findall(r'[\u4e00-\u9fff]', lines[index].text)) >= 3
        and x1 < lines[index].box[0] <= x2 + 2 * (y2 - y1)
        and min(y2, lines[index].box[3]) - max(y1, lines[index].box[1]) >= (y2 - y1) * 0.5
    )]


def has_adjacent_stem(line: OcrLine, lines: list[OcrLine], indexes: tuple[int, ...]) -> bool:
    return bool(adjacent_stems(line, lines, indexes))


def recover_bare_major(
    lines: list[OcrLine], width: int, height: int, columns: ColumnCandidate,
) -> list[OcrLine]:
    """只在末题与下栏首题之间缺一号、且数字与正文相邻时补候选。"""
    anchors = find_anchors(lines)
    left = [a for a in anchors if a.level == 'major' and a.line_index in columns.left_lines]
    right = [a for a in anchors if a.level == 'major' and a.line_index in columns.right_lines]
    if not left or not right:
        return []
    previous = max(left, key=lambda a: a.box[1])
    following = min(right, key=lambda a: a.box[1])
    expected = previous.number + 1
    if following.number != expected + 1:
        return []
    candidates = []
    for index in columns.left_lines:
        line = lines[index]
        text = line.text.strip()
        if not re.fullmatch(r'\d{1,3}', text) or int(text) != expected or line.confidence < 0.8:
            continue
        x1, y1, x2, y2 = line.box
        if y1 <= previous.box[1] or not (0 <= x1 < x2 <= columns.divider_x and 0 <= y1 < y2 <= height):
            continue
        if abs(x1 - previous.box[0]) > max(12, int(width * 0.025)):
            continue
        stems = adjacent_stems(line, lines, columns.left_lines)
        if len(stems) == 1:
            # 标点仅为内部题号格式化；数字本身必须由 OCR 实际识别。
            # 题干可能高于题号的 OCR 框，起点需覆盖整行文字。
            candidates.append(OcrLine(f'{text}.', line.confidence, (x1, min(y1, stems[0].box[1]), x2, y2)))
    return candidates if len(candidates) == 1 else []
