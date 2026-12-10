"""离线统计 OCR 检出行的倾角，不执行矫正或推断题目归属。"""

import argparse
import json
import math
from pathlib import Path

import cv2
import numpy as np


def summarize_ocr_skew(result: object, width: int, height: int, divider: int) -> dict:
    """按左右栏和纵向三等分统计可用文字行，倾角仅为 OCR 框的近似值。"""
    if not 0 < divider < width or height <= 0:
        raise ValueError('图片尺寸或分栏线无效')
    groups = {(side, zone): [] for side in ('left', 'right') for zone in range(3)}
    for item in result or []:
        if not isinstance(item, (list, tuple)) or len(item) < 3:
            continue
        polygon, _text, confidence = item[:3]
        try:
            points = np.asarray(polygon, dtype=float)
            score = float(confidence)
        except (ValueError, TypeError):
            continue
        if points.shape != (4, 2) or not np.isfinite(points).all() or not math.isfinite(score) or score < .5:
            continue
        # RapidOCR 顶边的方向是文字行方向的粗略代理，手写和检测框误差会影响统计。
        dx, dy = points[1] - points[0]
        if dx <= 0 or math.hypot(dx, dy) < 40:
            continue
        center_x, center_y = points.mean(axis=0)
        if not 0 <= center_x < width or not 0 <= center_y < height:
            continue
        side = 'left' if center_x < divider else 'right'
        zone = min(2, int(center_y * 3 / height))
        groups[(side, zone)].append(math.degrees(math.atan2(dy, dx)))
    output = []
    for (side, zone), angles in groups.items():
        summary = {'side': side, 'zone': zone, 'line_count': len(angles)}
        if len(angles) >= 3:
            summary['angle_quartiles'] = [round(float(value), 2) for value in np.percentile(angles, [25, 50, 75])]
        output.append(summary)
    return {'width': width, 'height': height, 'divider': divider, 'groups': output,
            'warning': '角度来自 OCR 文字检测框，仅供粗略观察；不可视作纸张真实角度或自动矫正依据。'}


def main() -> None:
    parser = argparse.ArgumentParser(description='统计增强图不同区域的 OCR 行倾角')
    parser.add_argument('image', type=Path)
    parser.add_argument('--divider', type=int, required=True, help='已知双栏分界线的横坐标')
    args = parser.parse_args()
    image = cv2.imread(str(args.image), cv2.IMREAD_COLOR)
    if image is None:
        parser.error('无法读取图片')
    from rapidocr_onnxruntime import RapidOCR

    result, _elapsed = RapidOCR()(image)
    height, width = image.shape[:2]
    print(json.dumps(summarize_ocr_skew(result, width, height, args.divider), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
