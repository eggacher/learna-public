"""估计页面的全局旋转和剪切；证据不足时保留原图并标记待确认。"""

from dataclasses import dataclass
import math

import cv2
import numpy as np

from .safe_geometry import line_segments, warp_with_full_canvas


@dataclass(frozen=True)
class RectificationResult:
    image: np.ndarray
    needs_review: bool
    horizontal_angle: float | None
    vertical_angle: float | None


def _weighted_median(values: list[tuple[float, float]]) -> float:
    ordered = sorted(values)
    midpoint = sum(weight for _, weight in ordered) / 2
    accumulated = 0.0
    for angle, weight in ordered:
        accumulated += weight
        if accumulated >= midpoint:
            return angle
    return ordered[-1][0]


def rectify_page(image: np.ndarray) -> RectificationResult:
    """使用横纵长线估计仿射回正，不将缺失方向的估计当作零误差。"""
    height, width = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    scale = min(1.0, 1000 / max(height, width))
    if scale < 1.0:
        gray = cv2.resize(gray, None, fx=scale, fy=scale)
    horizontal: list[tuple[float, float]] = []
    vertical: list[tuple[float, float]] = []
    for x1, y1, x2, y2 in line_segments(gray):
        dx, dy = float(x2 - x1), float(y2 - y1)
        length = math.hypot(dx, dy)
        if length < 30:
            continue
        angle = math.degrees(math.atan2(dy, dx))
        if angle > 90:
            angle -= 180
        elif angle < -90:
            angle += 180
        if abs(angle) <= 10:
            horizontal.append((angle, length))
        elif abs(abs(angle) - 90) <= 10:
            vertical.append((angle - 90 if angle > 0 else angle + 90, length))
    if len(horizontal) < 3 or len(vertical) < 3:
        return RectificationResult(image.copy(), True, None, None)
    horizontal_angle = _weighted_median(horizontal)
    vertical_angle = _weighted_median(vertical)
    rotation = cv2.getRotationMatrix2D((width / 2, height / 2), horizontal_angle, 1.0)
    shear = math.tan(math.radians(vertical_angle - horizontal_angle))
    rotation3 = np.vstack((rotation, [0, 0, 1]))
    shear3 = np.array([[1, shear, -shear * height / 2], [0, 1, 0], [0, 0, 1]])
    matrix = (shear3 @ rotation3)[:2]
    return RectificationResult(warp_with_full_canvas(image, matrix), True, horizontal_angle, vertical_angle)
