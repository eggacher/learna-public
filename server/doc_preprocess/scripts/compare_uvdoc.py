"""比较 PyTorch UVDoc 与历史图像；相似度不代替人工内容验收。"""

import argparse
from pathlib import Path
import sys
import time

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.uvdoc_engine import UvDocEngine


def main() -> None:
    parser = argparse.ArgumentParser(description='比较 UVDoc 输出图像')
    parser.add_argument('--model-dir', type=Path, required=True)
    parser.add_argument('--input-dir', type=Path, required=True)
    parser.add_argument('--reference-dir', type=Path, required=True)
    parser.add_argument('--count', type=int, default=13)
    parser.add_argument('--device', default='cuda')
    args = parser.parse_args()
    engine = UvDocEngine(args.model_dir, args.device)
    started = time.monotonic()
    for index in range(1, args.count + 1):
        image = cv2.imread(str(args.input_dir / f'{index}_crop.png'))
        reference = cv2.imread(str(args.reference_dir / f'{index}_uvdoc.png'))
        if image is None or reference is None:
            raise FileNotFoundError(f'第 {index} 张输入或参照图无法读取')
        output = engine.dewarp(image)
        if output.shape != reference.shape:
            raise ValueError(f'第 {index} 张输出尺寸与参照图不同')
        difference = np.abs(output.astype(np.int16) - reference.astype(np.int16))
        swapped_difference = np.abs(output[:, :, ::-1].astype(np.int16) - reference.astype(np.int16))
        print(
            f'第 {index} 张：平均绝对差 {difference.mean():.2f}，'
            f'单通道差值大于 20 的比例 {100 * (difference > 20).mean():.2f}%，'
            f'仅作诊断的红蓝交换后平均差 {swapped_difference.mean():.2f}',
            flush=True,
        )
    print(f'总耗时 {time.monotonic() - started:.2f} 秒（不含模型加载）', flush=True)


if __name__ == '__main__':
    main()
