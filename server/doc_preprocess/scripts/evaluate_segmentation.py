"""对授权样张批量生成切题候选摘要；不输出 OCR 文字或题图。"""

import argparse
from pathlib import Path
import sys
import time

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.ocr_engine import OcrEngine
from app.segment_api import _segment


def main() -> None:
    parser = argparse.ArgumentParser(description='统计待复核切题候选')
    parser.add_argument('--input-dir', type=Path, required=True)
    parser.add_argument('--count', type=int, default=13)
    args = parser.parse_args()
    engine = OcrEngine()
    for index in range(1, args.count + 1):
        image = cv2.imread(str(args.input_dir / f'{index}.png'))
        if image is None:
            raise FileNotFoundError(f'第 {index} 张图片无法读取')
        start = time.monotonic()
        result = _segment(engine, image)
        print(
            f'第 {index} 张：题目候选 {len(result["questions"])}，'
            f'未归属 {len(result["unassigned"])}，'
            f'跨栏建议 {len(result["association_suggestions"])}，'
            f'小问建议 {len(result["continuation_suggestions"])}，'
            f'耗时 {time.monotonic() - start:.2f} 秒', flush=True,
        )


if __name__ == '__main__':
    main()
