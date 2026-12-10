"""职责：离线核对文档方向模型的判定与独立 OCR 信号是否一致，只输出统计，不打印识别文字。

用法：
    python3 scripts/evaluate_orientation.py --model weights/doc_ori.onnx --image a.jpg --image b.jpg

为什么需要交叉核对：方向模型是单一模型，用同一个模型自证没有意义。这里另用
RapidOCR 的文字检测框形状（横排行为主说明方向正确）和行方向分类器（区分正/倒）
作为独立信号；两个信号都不来自 doc_ori。

样张含作业内容，输出只到终端，不写文件、不入库。
"""

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.orientation import LABELS, DocumentOrientationModel, preprocess_for_orientation

ROTATIONS = {
    0: lambda image: image,
    90: lambda image: cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE),
    180: lambda image: cv2.rotate(image, cv2.ROTATE_180),
    270: lambda image: cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE),
}
# 文字行检测框的宽高比下限：低于此值的框更像单字或竖排，不能说明横排阅读方向。
HORIZONTAL_RATIO = 2.5


def orientation_signals(model: DocumentOrientationModel, image: np.ndarray, ocr_engine: object) -> dict:
    """返回 doc_ori 判定与独立 OCR 信号；OCR 不可用时只给模型结论。"""
    decision = model.decide(image)
    report = {
        'label': decision.label,
        'correction': decision.correction,
        'score': round(decision.score, 3),
        'margin': round(decision.margin, 3),
        'decided': decision.decided,
        'horizontal_ratio': None,
        'upright_ratio': None,
    }
    if ocr_engine is None:
        return report
    # 用 OCR 公开结果的多边形做形状统计，不依赖内部检测器字段名（RapidOCR 各版本不同）。
    detected, _elapsed = ocr_engine(image)
    if not detected:
        return report
    line_indices = []
    for index, item in enumerate(detected):
        points = np.asarray(item[0], dtype=float).reshape(-1, 2)
        width = float(points[:, 0].max() - points[:, 0].min())
        height = float(points[:, 1].max() - points[:, 1].min())
        if height > 0 and width / height >= HORIZONTAL_RATIO:
            line_indices.append(index)
    report['horizontal_ratio'] = round(len(line_indices) / len(detected), 3)
    classify = getattr(ocr_engine, 'text_cls', None)
    crop_lines = getattr(ocr_engine, 'get_crop_img_list', None)
    if not line_indices or not callable(classify) or not callable(crop_lines):
        return report
    polygons = np.asarray([detected[index][0] for index in line_indices], dtype=np.float32)
    crops = crop_lines(image, polygons)
    _rotated, classified, _elapsed = classify(crops)
    labels = [str(label).strip() for label, _score in classified]
    report['upright_ratio'] = round(
        sum(1 for label in labels if label in ('0', '0.0')) / len(labels), 3,
    )
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description='核对文档方向模型与独立 OCR 信号的一致性')
    parser.add_argument('--model', required=True, help='doc_ori.onnx 路径')
    parser.add_argument('--image', action='append', required=True, help='样张路径，可重复')
    parser.add_argument('--no-ocr', action='store_true', help='只跑方向模型，不装 RapidOCR 时使用')
    arguments = parser.parse_args()

    model = DocumentOrientationModel(Path(arguments.model))
    ocr_engine = None
    if not arguments.no_ocr:
        from rapidocr_onnxruntime import RapidOCR

        ocr_engine = RapidOCR()
    # 自证一致性：施加模型给出的纠正角后，同一模型应把该图判成 0°。
    mismatches = 0
    for path in arguments.image:
        image = cv2.imread(path)
        if image is None:
            print(f'跳过（无法解码）：{Path(path).name}')
            continue
        print(f'样张 {Path(path).name} 尺寸 {image.shape[1]}×{image.shape[0]}')
        for rotation in (0, 90, 180, 270):
            rotated = ROTATIONS[rotation](image)
            signals = orientation_signals(model, rotated, ocr_engine)
            print(
                f'  旋转 {rotation:>3}° 模型 {signals["label"]:>3}° 纠正 {signals["correction"]:>3}°'
                f' 分数 {signals["score"]} 领先 {signals["margin"]}'
                f' 横排框占比 {signals["horizontal_ratio"]} 正向行占比 {signals["upright_ratio"]}'
            )
        decision = model.decide(image)
        corrected = ROTATIONS[decision.correction](image) if decision.correction else image
        after = model.decide(corrected)
        print(f'  纠正后自检：模型判为 {after.label}°（应为 0）')
        if after.label != 0:
            mismatches += 1

    print(f'自检不一致样张数：{mismatches}/{len(arguments.image)}')
    # 不一致只说明该图方向不可靠，不作为失败退出码；是否采纳由人工按标注决定。
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
