"""离线检查初标混合连通域的细颈，不拆图、不修改题框。"""

import argparse
import hashlib
import json
from pathlib import Path
import sys

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.connected_ink_probe import find_ink_necks, partition_ink_for_review


def main() -> None:
    parser = argparse.ArgumentParser(description='统计初标混合笔迹可能的几何细颈')
    parser.add_argument('image', type=Path)
    parser.add_argument('proposal', type=Path)
    parser.add_argument('annotations', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    image = cv2.imread(str(args.image), cv2.IMREAD_GRAYSCALE)
    if image is None:
        parser.error('无法读取图片')
    annotations = json.loads(args.annotations.read_text(encoding='utf-8'))
    if annotations['image_sha256'] != hashlib.sha256(args.image.read_bytes()).hexdigest():
        parser.error('初标与图片不匹配')
    proposal = json.loads(args.proposal.read_text(encoding='utf-8'))
    height, width = image.shape
    if proposal.get('width', width) != width or proposal.get('height', height) != height:
        parser.error('题框与图片尺寸不一致')
    _, ink = cv2.threshold(image, 0, 1, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(20, int(height * .035))))
    residual = cv2.subtract(ink, cv2.morphologyEx(ink, cv2.MORPH_OPEN, kernel))
    results = []
    for record in annotations['records']:
        if record['ownership'] != 'mixed':
            continue
        matches = [q for q in proposal['questions'] if q['label'] == record['previous_label']]
        if len(matches) != 1:
            results.append({'component_box': record['component_box'], 'error': '题号不唯一'})
            continue
        left, _top, right, _bottom = matches[0]['regions'][0]
        count, labels, stats, _ = cv2.connectedComponentsWithStats(residual[:, left:right], 8)
        target = tuple(record['component_box'])
        matched = []
        for index in range(1, count):
            x, y, component_width, component_height, _area = (int(value) for value in stats[index])
            box = (left + x, y, left + x + component_width, y + component_height)
            if box == target:
                matched.append((index, x, y, component_width, component_height))
        if len(matched) != 1:
            results.append({'component_box': target, 'error': '连通域不唯一或未找到'})
            continue
        index, x, y, component_width, component_height = matched[0]
        component = labels[y:y + component_height, x:x + component_width] == index
        probe = find_ink_necks(component)
        if probe is None:
            results.append({'component_box': target, 'error': '无法形成细颈线索'})
            continue
        regions = partition_ink_for_review(component, probe)
        results.append({
            'previous_label': record['previous_label'], 'next_label': record['next_label'],
            'component_box': target, 'minimum_row_pixels': probe.min_row_ink,
            'candidate_bands': [(y + start, y + end) for start, end in probe.candidate_bands],
            'uncertain_band': [y + value for value in probe.uncertain_band],
            'region_pixels': [int(region.sum()) for region in regions],
            'total_pixels': int(component.sum()),
        })
    output = {'components': results,
              'warning': '细颈仅是几何线索；二值化及去线会改变分析掩码，区域划分不代表题目归属。'}
    args.output.write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
