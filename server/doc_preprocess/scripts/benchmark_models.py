"""在同一进程验证 UVDoc、DocRes 和 CPU OCR 的模型常驻资源。"""

import argparse
from pathlib import Path
import sys
import time

import cv2
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.docres_engine import DocResEngine
from app.core.ocr_engine import OcrEngine
from app.core.uvdoc_engine import UvDocEngine


def main() -> None:
    parser = argparse.ArgumentParser(description='测量模型常驻资源；输入需先完成粗裁')
    parser.add_argument('--image', type=Path, required=True)
    parser.add_argument('--uvdoc-dir', type=Path, required=True)
    parser.add_argument('--docres-checkpoint', type=Path, required=True)
    parser.add_argument('--device', default='cuda')
    args = parser.parse_args()
    image = cv2.imread(str(args.image))
    if image is None:
        raise FileNotFoundError('输入图片无法读取')
    if args.device.startswith('cuda'):
        torch.cuda.reset_peak_memory_stats()
    start = time.monotonic()
    uvdoc = UvDocEngine(args.uvdoc_dir, args.device)
    docres = DocResEngine(args.docres_checkpoint, args.device)
    ocr = OcrEngine()
    print(f'模型加载 {time.monotonic() - start:.2f} 秒', flush=True)
    start = time.monotonic()
    dewarped = uvdoc.dewarp(image)
    print(f'UVDoc {time.monotonic() - start:.2f} 秒', flush=True)
    start = time.monotonic()
    enhanced = docres.enhance(dewarped)
    print(f'DocRes {time.monotonic() - start:.2f} 秒', flush=True)
    start = time.monotonic()
    lines = ocr.detect(enhanced)
    print(f'OCR {time.monotonic() - start:.2f} 秒，{len(lines)} 行', flush=True)
    if args.device.startswith('cuda'):
        torch.cuda.synchronize()
        print(f'PyTorch 峰值分配显存 {torch.cuda.max_memory_allocated() / 1024 ** 2:.0f} MiB', flush=True)


if __name__ == '__main__':
    main()
