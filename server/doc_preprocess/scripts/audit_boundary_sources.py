"""离线检查题间笔迹的 OCR 行位置线索，输出不包含识别文本。"""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.dense_columns import find_dense_columns
from app.core.ocr_engine import OcrEngine
from app.core.recover_major_gaps import recover_major_gaps
from app.core.row_boundary_sources import collect_boundary_sources
from app.core.segmenter import QuestionProposal


def main() -> None:
    parser = argparse.ArgumentParser(description='统计跨题框边界墨迹与 OCR 行的重叠线索')
    parser.add_argument('image', type=Path)
    parser.add_argument('proposal', type=Path)
    parser.add_argument('--recover-gaps', action='store_true', help='按密集双栏复检漏掉的题号行')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    image = cv2.imread(str(args.image), cv2.IMREAD_COLOR)
    if image is None:
        parser.error('无法读取图片')
    document = json.loads(args.proposal.read_text(encoding='utf-8'))
    height, width = image.shape[:2]
    if (document.get('width', width) != width or document.get('height', height) != height):
        parser.error('图片尺寸与题框结果不一致')
    image_hash = hashlib.sha256(args.image.read_bytes()).hexdigest()
    if 'image_sha256' in document and document['image_sha256'] != image_hash:
        parser.error('图片与题框结果的哈希不一致')
    questions = tuple(QuestionProposal(item['label'], tuple(tuple(box) for box in item['regions']), ())
                      for item in document['questions'])
    engine = OcrEngine()
    lines = engine.detect(image)
    recovered_count = 0
    if args.recover_gaps:
        columns = find_dense_columns(lines, width, height)
        if columns is None:
            parser.error('未能确认密集双栏，不能复检题号')
        recovered = recover_major_gaps(image, lines, columns, engine)
        lines.extend(recovered)
        recovered_count = len(recovered)
    evidence = collect_boundary_sources(image, questions, lines)
    grouped: dict[tuple[str, str], Counter] = {}
    for item in evidence:
        counts = grouped.setdefault((item.previous_label, item.next_label), Counter())
        before, after, uncertain = (bool(item.previous_position_lines), bool(item.next_position_lines),
                                    bool(item.uncertain_lines))
        counts['components'] += 1
        counts['previous_position'] += int(before)
        counts['next_position'] += int(after)
        counts['both_positions'] += int(before and after)
        counts['uncertain_position'] += int(uncertain)
        counts['no_ocr_overlap'] += int(not (before or after or uncertain))
    result = {
        'image_sha256': image_hash, 'width': width, 'height': height,
        'question_count': len(questions), 'ocr_line_count': len(lines), 'recovered_count': recovered_count,
        'crossing_component_count': len(evidence),
        'boundaries': [{'previous_label': previous, 'next_label': following, **dict(counts)}
                       for (previous, following), counts in grouped.items()],
        'warning': '矩形 OCR 框重叠和文字行起点仅为位置线索，不能证明笔迹所属题目。',
    }
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
