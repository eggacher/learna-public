"""用视觉初标检查连通墨迹与长竖线的邻接线索，不删除墨迹。"""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.row_rule_evidence import collect_rule_proximity
from app.core.segmenter import QuestionProposal


def main() -> None:
    parser = argparse.ArgumentParser(description='对照初标评估长竖线邻接线索')
    parser.add_argument('image', type=Path)
    parser.add_argument('proposal', type=Path)
    parser.add_argument('annotations', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    image = cv2.imread(str(args.image), cv2.IMREAD_COLOR)
    if image is None:
        parser.error('无法读取图片')
    annotations = json.loads(args.annotations.read_text(encoding='utf-8'))
    if annotations['image_sha256'] != hashlib.sha256(args.image.read_bytes()).hexdigest():
        parser.error('初标与图片不匹配')
    proposal = json.loads(args.proposal.read_text(encoding='utf-8'))
    height, width = image.shape[:2]
    if proposal.get('width', width) != width or proposal.get('height', height) != height:
        parser.error('题框与图片尺寸不一致')
    questions = tuple(QuestionProposal(item['label'], tuple(tuple(box) for box in item['regions']), ())
                      for item in proposal['questions'])
    evidence = collect_rule_proximity(image, questions)
    lookup = {(item.previous_label, item.next_label, item.component): item for item in evidence}
    counts = Counter()
    missing = []
    for item in annotations['records']:
        key = (item['previous_label'], item['next_label'], tuple(item['component_box']))
        if key not in lookup:
            missing.append(key)
            continue
        counts[(item['ownership'], lookup[key].touches_vertical_rule)] += 1
    result = {
        'total': len(annotations['records']), 'matched': len(annotations['records']) - len(missing),
        'counts': [{'initial_label': label, 'near_rule': near, 'count': count}
                   for (label, near), count in sorted(counts.items())],
        'unmatched': missing,
        'warning': '邻接长竖线不代表背景；视觉初标尚需独立复核，本结果不是准确率。',
    }
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
