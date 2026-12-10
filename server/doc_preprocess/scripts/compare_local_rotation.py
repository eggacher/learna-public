"""离线比较原图、全图旋转和单栏旋转；不更新在线服务。"""

import argparse
from dataclasses import asdict
import json
from pathlib import Path
import sys
import time

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.dense_columns import find_dense_columns
from app.core.dense_page import propose_dense_page
from app.core.ocr_engine import OcrEngine
from app.core.row_boundary_audit import audit_row_boundaries


def compare_rotation(image, divider: int, angle: float) -> dict:
    """每组重新识别和切题；单栏旋转会在栏界产生拼接，仅供对照。"""
    height, width = image.shape[:2]
    if not 0 < divider < width:
        raise ValueError('分栏线超出图片范围')
    global_matrix = cv2.getRotationMatrix2D((width / 2, height / 2), angle, 1)
    local_matrix = cv2.getRotationMatrix2D((divider / 2, height / 2), angle, 1)
    warp_options = {'flags': cv2.INTER_CUBIC, 'borderMode': cv2.BORDER_CONSTANT, 'borderValue': (255, 255, 255)}
    global_image = cv2.warpAffine(image, global_matrix, (width, height), **warp_options)
    rotated = cv2.warpAffine(image, local_matrix, (width, height), **warp_options)
    local_image = image.copy()
    local_image[:, :divider] = rotated[:, :divider]
    engine = OcrEngine()
    outputs = {}
    for name, variant in (('baseline', image), ('global', global_image), ('left_only', local_image)):
        started = time.monotonic()
        lines = engine.detect(variant)
        columns = find_dense_columns(lines, width, height)
        if columns is None:
            outputs[name] = {'error': '未找到密集双栏候选', 'seconds': round(time.monotonic() - started, 2)}
            continue
        proposal = propose_dense_page(variant, lines, columns, engine)
        boundaries = audit_row_boundaries(variant, proposal.questions)
        outputs[name] = {
            'width': width, 'height': height, 'divider': columns.divider_x,
            'seconds': round(time.monotonic() - started, 2),
            'labels': [question.label for question in proposal.questions],
            'boundary_count': len(boundaries),
            'crossing_boundary_count': sum(bool(boundary.crossing_components) for boundary in boundaries),
            'boundaries': [asdict(boundary) for boundary in boundaries],
        }
    return {'angle_degrees': angle, 'input_divider': divider, 'variants': outputs,
            'warning': '单栏旋转在栏界有拼接且固定画布可能裁边；数量和穿越墨迹均非切题准确率。'}


def main() -> None:
    parser = argparse.ArgumentParser(description='离线比较旋转前后的密集页切题候选')
    parser.add_argument('image', type=Path)
    parser.add_argument('--divider', type=int, required=True)
    parser.add_argument('--angle', type=float, required=True, help='OpenCV 旋转角度，单位为度')
    parser.add_argument('--output', type=Path, required=True, help='输出诊断 JSON，不保存图片或识别文本')
    args = parser.parse_args()
    image = cv2.imread(str(args.image), cv2.IMREAD_COLOR)
    if image is None:
        parser.error('无法读取图片')
    result = compare_rotation(image, args.divider, args.angle)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
