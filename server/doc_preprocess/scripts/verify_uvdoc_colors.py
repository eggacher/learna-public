"""用红蓝色块核对 UVDoc 端到端通道顺序；需要实际模型权重。"""

import argparse
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.uvdoc_engine import UvDocEngine


def main() -> None:
    parser = argparse.ArgumentParser(description='验证 UVDoc 红蓝通道')
    parser.add_argument('--model-dir', type=Path, required=True)
    parser.add_argument('--device', default='cuda')
    args = parser.parse_args()
    image = np.full((256, 256, 3), 255, dtype=np.uint8)
    image[40:216, 30:110] = (0, 0, 255)
    image[40:216, 146:226] = (255, 0, 0)
    result = UvDocEngine(args.model_dir, args.device).dewarp(image)
    left_blue, _, left_red = result[128, 70].astype(int)
    right_blue, _, right_red = result[128, 185].astype(int)
    if left_red <= left_blue + 100 or right_blue <= right_red + 100:
        raise ValueError('UVDoc 输出的红蓝通道与输入不一致')
    print('UVDoc 红蓝色块检查通过')


if __name__ == '__main__':
    main()
