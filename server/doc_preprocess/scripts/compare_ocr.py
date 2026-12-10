"""比较历史图与预览图的 OCR 行，仅输出聚合指标，不保存文字内容。"""

import argparse
from difflib import SequenceMatcher
from pathlib import Path
import sys
import unicodedata

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.ocr_engine import OcrEngine


def normalized_text(value: str) -> str:
    return ''.join(unicodedata.normalize('NFKC', value).split())


def matched_count(baseline: list[str], candidate: list[str]) -> int:
    """同一候选行最多匹配一次，重复答案不会虚增覆盖。"""
    available = set(range(len(candidate)))
    matches = 0
    for text in baseline:
        if not available:
            break
        best = max(available, key=lambda index: SequenceMatcher(None, text, candidate[index], autojunk=False).ratio())
        score = SequenceMatcher(None, text, candidate[best], autojunk=False).ratio()
        if score >= 0.7:
            available.remove(best)
            matches += 1
    return matches


def main() -> None:
    parser = argparse.ArgumentParser(description='比较两组已授权作业图片的 OCR 行')
    parser.add_argument('--baseline-dir', type=Path, required=True)
    parser.add_argument('--candidate-dir', type=Path, required=True)
    parser.add_argument('--count', type=int, default=13)
    args = parser.parse_args()
    engine = OcrEngine()
    for index in range(1, args.count + 1):
        baseline = cv2.imread(str(args.baseline_dir / f'{index}.png'))
        candidate = cv2.imread(str(args.candidate_dir / f'{index}.png'))
        if baseline is None or candidate is None:
            raise FileNotFoundError(f'第 {index} 张图片无法读取')
        baseline_lines = [normalized_text(line.text) for line in engine.detect(baseline)]
        candidate_lines = [normalized_text(line.text) for line in engine.detect(candidate)]
        baseline_lines = [line for line in baseline_lines if len(line) >= 3]
        candidate_lines = [line for line in candidate_lines if len(line) >= 3]
        matched = matched_count(baseline_lines, candidate_lines)
        print(f'第 {index} 张：历史有效行 {len(baseline_lines)}，预览有效行 {len(candidate_lines)}，近似匹配 {matched}', flush=True)


if __name__ == '__main__':
    main()
