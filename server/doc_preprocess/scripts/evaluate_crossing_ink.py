"""离线比较越栏线索和人工初标；初标粗框不代表逐像素归属真值。"""

import argparse
import hashlib
import json
from pathlib import Path
import sys

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.crossing_ink import find_crossing_ink, find_right_column_text
from app.core.ocr_engine import OcrLine
from app.core.segmenter import QuestionProposal


def main() -> None:
    parser = argparse.ArgumentParser(description='比较越栏墨迹线索与指定增强图的人工初标')
    parser.add_argument('--image', type=Path, required=True)
    parser.add_argument('--annotation', type=Path, required=True)
    parser.add_argument('--ocr-boxes', type=Path, help='可选：包含 image_sha256 和 boxes 的 OCR 行框 JSON')
    args = parser.parse_args()
    image_bytes = args.image.read_bytes()
    annotation = json.loads(args.annotation.read_text())
    if hashlib.sha256(image_bytes).hexdigest() != annotation['增强图SHA256']:
        raise ValueError('增强图与初标的哈希不一致')
    image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None or [image.shape[1], image.shape[0]] != annotation['图像尺寸']:
        raise ValueError('增强图尺寸与初标不一致')
    questions = tuple(QuestionProposal(item['题目'], (tuple(item['范围']),), ())
                      for item in annotation['左栏题框初选'])
    protected = tuple(tuple(item['范围']) for item in annotation['右栏干扰区域'])
    if args.ocr_boxes:
        ocr = json.loads(args.ocr_boxes.read_text())
        if ocr['image_sha256'] != annotation['增强图SHA256']:
            raise ValueError('OCR 行框与增强图的哈希不一致')
        lines = [OcrLine('', 1.0, tuple(box)) for box in ocr['boxes']]
        protected += find_right_column_text(lines, annotation['实验栏界x'], image.shape[1])
    evidence = find_crossing_ink(image, annotation['实验栏界x'], questions, protected)
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    for target in annotation['候选片段']:
        x1, y1, x2, y2 = target['越栏片段范围']
        covered = np.zeros((y2 - y1, x2 - x1), dtype=bool)
        touching = []
        for item in evidence:
            left, top, right, bottom = item.region
            left, top, right, bottom = max(left, x1), max(top, y1), min(right, x2), min(bottom, y2)
            if left < right and top < bottom:
                covered[top - y1:bottom - y1, left - x1:right - x1] = True
                touching.append({'candidate': item.label, 'conflict': bool(item.conflicts)})
        dark = gray[y1:y2, x1:x2] < 160
        denominator = int(np.count_nonzero(dark))
        numerator = int(np.count_nonzero(dark & covered))
        print(json.dumps({'label': target['题目'], 'covered_dark_pixels': numerator,
                          'total_dark_pixels': denominator, 'candidates': touching}, ensure_ascii=False))
    print('注意：初标是粗矩形，可能包含邻题或栏线；黑色像素覆盖不等于归属准确。')


if __name__ == '__main__':
    main()
