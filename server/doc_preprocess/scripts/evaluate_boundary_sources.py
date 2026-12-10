"""对照初标评估保守的位置线索基线，不用于在线归属。"""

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


def compare_initial_labels(records: list[dict], evidence: list, allow_next: bool = False) -> dict:
    """仅有一侧 OCR 位置线索时尝试归属；默认仅尝试前题。"""
    lookup = {(item.previous_label, item.next_label, item.component): item for item in evidence}
    counts = Counter()
    missing = []
    for record in records:
        key = (record['previous_label'], record['next_label'], tuple(record['component_box']))
        item = lookup.get(key)
        if item is None:
            missing.append(key)
            continue
        predicts_previous = bool(item.previous_position_lines) and not item.next_position_lines and not item.uncertain_lines
        predicts_next = (allow_next and bool(item.next_position_lines)
                         and not item.previous_position_lines and not item.uncertain_lines)
        predicted = 'uncertain'
        if predicts_previous:
            predicted = 'previous'
        elif predicts_next:
            predicted = 'next'
        counts[(record['ownership'], predicted)] += 1
    return {
        'total': len(records), 'matched': len(records) - len(missing),
        'counts': [{'initial_label': label, 'prediction': predicted, 'count': count}
                   for (label, predicted), count in sorted(counts.items())],
        'unmatched': missing,
        'warning': '仅验证单页视觉初标上的位置线索基线；标注尚需独立复核，不能作为真实准确率。',
    }


def main() -> None:
    parser = argparse.ArgumentParser(description='用初标对照离线 OCR 位置线索')
    parser.add_argument('image', type=Path)
    parser.add_argument('proposal', type=Path)
    parser.add_argument('annotations', type=Path)
    parser.add_argument('--no-recover-gaps', action='store_true', help='普通版面跳过密集双栏的漏题复检')
    parser.add_argument('--allow-next', action='store_true', help='实验性比较对称位置基线；不是在线规则')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    image = cv2.imread(str(args.image), cv2.IMREAD_COLOR)
    if image is None:
        parser.error('无法读取图片')
    annotations = json.loads(args.annotations.read_text(encoding='utf-8'))
    image_hash = hashlib.sha256(args.image.read_bytes()).hexdigest()
    if annotations['image_sha256'] != image_hash:
        parser.error('初标与图片不匹配')
    proposal = json.loads(args.proposal.read_text(encoding='utf-8'))
    height, width = image.shape[:2]
    if proposal.get('width', width) != width or proposal.get('height', height) != height:
        parser.error('题框与图片尺寸不一致')
    questions = tuple(QuestionProposal(item['label'], tuple(tuple(box) for box in item['regions']), ())
                      for item in proposal['questions'])
    engine = OcrEngine()
    lines = engine.detect(image)
    if not args.no_recover_gaps:
        columns = find_dense_columns(lines, width, height)
        if columns is None:
            parser.error('未能找到密集双栏')
        lines.extend(recover_major_gaps(image, lines, columns, engine))
    evidence = collect_boundary_sources(image, questions, lines)
    result = compare_initial_labels(annotations['records'], evidence, allow_next=args.allow_next)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
