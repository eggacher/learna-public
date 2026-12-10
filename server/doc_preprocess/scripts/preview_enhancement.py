"""离线试验整页增强；候选粗裁未证明保全，结果不得直接用于批改。"""

import argparse
import json
import math
from pathlib import Path
import sys
import time

import cv2
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.docres_engine import DocResEngine
from app.core.ocr_engine import OcrEngine
from app.core.rectifier import rectify_page
from app.core.uvdoc_engine import UvDocEngine


def main() -> None:
    parser = argparse.ArgumentParser(description='仅用于人工复核的增强流程试验')
    parser.add_argument('--input-dir', type=Path, required=True)
    parser.add_argument('--output-dir', type=Path, required=True)
    parser.add_argument('--uvdoc-dir', type=Path, required=True)
    parser.add_argument('--docres-checkpoint', type=Path, required=True)
    parser.add_argument('--count', type=int, default=13)
    parser.add_argument('--device', default='cuda')
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=False)
    uvdoc = UvDocEngine(args.uvdoc_dir, args.device)
    docres = DocResEngine(args.docres_checkpoint, args.device)
    ocr = OcrEngine()
    results = []
    for index in range(1, args.count + 1):
        started = time.monotonic()
        image = cv2.imread(str(args.input_dir / f'{index}.jpg'))
        if image is None:
            raise FileNotFoundError(f'第 {index} 张图片无法读取')
        height, width = image.shape[:2]
        rotated = width > height * 1.15
        if rotated:
            image = cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
        height, width = image.shape[:2]
        lines = ocr.detect(image)
        if lines:
            top = max(0, math.floor(min(line.box[1] for line in lines) - height * 0.05))
            bottom = min(height, math.ceil(max(line.box[3] for line in lines) + height * 0.05))
        else:
            top, bottom = 0, height
        # 此包络仅用于对比样张；识别漏掉的插图或手写可能在包络之外。
        cropped = image[top:bottom]
        dewarped = uvdoc.dewarp(cropped)
        rectified = rectify_page(dewarped)
        enhanced = docres.enhance(rectified.image)
        output = args.output_dir / f'{index}.png'
        if not cv2.imwrite(str(output), enhanced):
            raise OSError(f'第 {index} 张图片无法保存')
        item = {
            'index': index, 'status': 'needs-review', 'rotated': rotated,
            'crop': [0, top, width, bottom], 'ocrLines': len(lines),
            'horizontalAngle': rectified.horizontal_angle, 'verticalAngle': rectified.vertical_angle,
            'seconds': round(time.monotonic() - started, 2),
        }
        results.append(item)
        print(json.dumps(item, ensure_ascii=False), flush=True)
    (args.output_dir / 'summary.json').write_text(json.dumps(results, ensure_ascii=False, indent=2))
    if args.device.startswith('cuda'):
        print(f'峰值分配显存 {torch.cuda.max_memory_allocated() / 1024 ** 2:.0f} MiB', flush=True)


if __name__ == '__main__':
    main()
