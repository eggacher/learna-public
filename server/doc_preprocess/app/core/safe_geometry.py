"""保守图像几何操作：无法证明纸张边界时保留整幅图像。"""

import cv2
import numpy as np


def retain_full_image(image: np.ndarray) -> np.ndarray:
    """保留完整画布，避免桌面轮廓被误认作纸张导致截断。"""
    return image.copy()


def line_segments(gray: np.ndarray) -> np.ndarray:
    """兼容 OpenCV 返回的 (N, 4) 和 (N, 1, 4) 线段格式。"""
    detector = cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD)
    detected = detector.detect(gray)[0]
    if detected is None:
        return np.empty((0, 4), dtype=np.float32)
    return np.asarray(detected, dtype=np.float32).reshape(-1, 4)


def warp_with_full_canvas(image: np.ndarray, matrix: np.ndarray) -> np.ndarray:
    """扩大仿射输出画布，避免旋转或剪切时丢失四周内容。"""
    height, width = image.shape[:2]
    corners = np.array([[0, 0, 1], [width, 0, 1], [0, height, 1], [width, height, 1]], dtype=np.float64)
    transformed = corners @ matrix.T
    minimum = np.floor(transformed.min(axis=0))
    maximum = np.ceil(transformed.max(axis=0))
    adjusted = matrix.astype(np.float64).copy()
    adjusted[:, 2] -= minimum
    output_width, output_height = (maximum - minimum).astype(int)
    return cv2.warpAffine(
        image,
        adjusted,
        (output_width, output_height),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
    )
