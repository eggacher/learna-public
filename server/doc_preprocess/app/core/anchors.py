"""从 OCR 文本行提取题号候选；候选本身不证明题目独立或归属。"""

from dataclasses import dataclass
import re

from .ocr_engine import OcrLine


_MAJOR = re.compile(r'^\s*(\d{1,3})\s*[.．、](?!\d)')
_MINOR = re.compile(r'^\s*[(（]\s*(\d{1,2})\s*[)）]')
_CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩'


@dataclass(frozen=True)
class Anchor:
    """候选题号与原始行关联，供后续版面和归属规划使用。"""

    level: str
    number: int
    line_index: int
    box: tuple[int, int, int, int]
    notation: str


def find_anchors(lines: list[OcrLine]) -> list[Anchor]:
    """提取一级题号及常见小问序号，不据此决定拆题。"""
    anchors = []
    for index, line in enumerate(lines):
        major = _MAJOR.match(line.text)
        minor = _MINOR.match(line.text)
        stripped = line.text.lstrip()
        if major:
            anchors.append(Anchor('major', int(major.group(1)), index, line.box, 'numbered'))
        elif minor:
            anchors.append(Anchor('minor', int(minor.group(1)), index, line.box, 'parenthesized'))
        elif stripped and stripped[0] in _CIRCLED:
            anchors.append(Anchor('minor', _CIRCLED.index(stripped[0]) + 1, index, line.box, 'circled'))
    return anchors
