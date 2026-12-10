"""对比 DocRes 常驻推理与历史中间图，样张和权重均由调用方提供。"""

import argparse
from pathlib import Path
import sys
import time

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.docres_engine import DocResEngine


def main() -> None:
    parser = argparse.ArgumentParser(description='核对 DocRes 推理像素')
    parser.add_argument('--checkpoint', type=Path, required=True)
    parser.add_argument('--input-dir', type=Path, required=True)
    parser.add_argument('--reference-dir', type=Path, required=True)
    parser.add_argument('--count', type=int, default=13)
    parser.add_argument('--device', default='cuda')
    args = parser.parse_args()
    engine = DocResEngine(args.checkpoint, device=args.device)
    started = time.monotonic()
    errors = []
    for index in range(1, args.count + 1):
        image = cv2.imread(str(args.input_dir / f'{index}_deskewed.png'))
        reference = cv2.imread(str(args.reference_dir / f'{index}_deskewed_appearance.png'))
        if image is None or reference is None:
            raise FileNotFoundError(f'第 {index} 张输入或参照图无法读取')
        output = engine.enhance(image)
        if not np.array_equal(output, reference):
            errors.append(index)
        print(f'第 {index} 张：{"一致" if index not in errors else "不一致"}', flush=True)
    print(f'耗时 {time.monotonic() - started:.2f} 秒，不一致：{errors}', flush=True)
    if errors:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
