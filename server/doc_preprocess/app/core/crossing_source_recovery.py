"""离线复查越栏墨迹对应的题干行；识别不一致时不推断归属。"""

import cv2
import numpy as np

from .anchors import find_anchors
from .crossing_ink import CrossingInkEvidence
from .ocr_engine import OcrLine
from .recover_major_gaps import CropDetector
from .segmenter import QuestionProposal


def recover_crossing_sources(
    image: np.ndarray, divider: int, questions: tuple[QuestionProposal, ...],
    evidence: tuple[CrossingInkEvidence, ...], detector: CropDetector,
) -> list[OcrLine]:
    """只复查无冲突且从单个左栏题框内开始的歧义笔迹。"""
    height, width = image.shape[:2]
    candidates = []
    for item in evidence:
        if item.label is not None or item.conflicts:
            continue
        parents = [question for question in questions if len(question.regions) == 1
                   and question.regions[0][2] == divider and question.label.isdecimal()
                   and question.regions[0][1] <= item.region[1] < question.regions[0][3]]
        if len(parents) == 1:
            candidates.append((parents[0], item))
    # 保证额外 OCR 有上限；复杂版面交由后续检查，不截断剩余候选。
    if len(candidates) > 4:
        return []
    recovered = []
    for parent, item in candidates:
        top = max(0, parent.regions[0][1] - max(8, int(height * .005)))
        bottom = min(height, item.region[3] + max(4, int(height * .002)))
        right = min(width, divider + max(20, int(width * .03)))
        if bottom <= top or bottom - top > height * .2:
            continue
        crop = image[top:bottom, :right]
        alternatives = []
        for scale in (1.0, 1.5):
            view = crop if scale == 1.0 else cv2.resize(crop, None, fx=scale, fy=scale)
            lines = detector.detect(view)
            matches = []
            for anchor in find_anchors(lines):
                if anchor.level != 'major' or str(anchor.number) != parent.label:
                    continue
                line = lines[anchor.line_index]
                x1, y1, x2, y2 = line.box
                box = (round(x1 / scale), top + round(y1 / scale),
                       min(right, round(x2 / scale)), min(bottom, top + round(y2 / scale)))
                if (line.confidence >= .7 and box[0] < divider and box[2] >= item.region[2]
                        and box[1] <= item.region[1] and box[3] >= item.region[3]):
                    matches.append(OcrLine(line.text, line.confidence, box))
            if len(matches) != 1:
                alternatives = []
                break
            alternatives.append(matches[0])
        if len(alternatives) == 2:
            first, second = alternatives
            tolerance = max(4, (first.box[3] - first.box[1]) // 2)
            if abs(first.box[1] - second.box[1]) <= tolerance:
                recovered.append(max(alternatives, key=lambda line: line.confidence))
    return recovered
