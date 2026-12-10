"""
几何正交校正：估计并校正整体旋转和剪切，局部弯曲及残余倾斜仍需另行检查。
"""

import math
from typing import Tuple
import cv2
import numpy as np


class DeskewEngine:
    """双轴自适应正交回正算子"""

    def __init__(self, angle_limit: float = 10.0):
        self.angle_limit = angle_limit

    def detect_skew_angles(self, img: np.ndarray) -> Tuple[float, float]:
        """
        利用 LSD（Line Segment Detector）提取主要横线与纵线倾角
        返回: (水平偏角 theta_h, 垂直偏角 theta_v) 单位度
        """
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        h, w = gray.shape[:2]

        # 降采样加速
        max_dim = 1000
        scale = min(1.0, max_dim / max(h, w))
        small = cv2.resize(gray, (0, 0), fx=scale, fy=scale) if scale < 1.0 else gray

        lsd = cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD)
        lines, _, _, _ = lsd.detect(small)

        if lines is None or len(lines) == 0:
            return 0.0, 0.0

        h_angles = []
        v_angles = []

        for line in lines:
            x1, y1, x2, y2 = line[0]
            dx = x2 - x1
            dy = y2 - y1
            length = math.hypot(dx, dy)
            if length < 30:  # 过滤短碎杂线
                continue

            angle_rad = math.atan2(dy, dx)
            angle_deg = math.degrees(angle_rad)

            # 规范到 [-90, 90]
            if angle_deg > 90:
                angle_deg -= 180
            elif angle_deg < -90:
                angle_deg += 180

            # 横向线判定 (|deg| <= angle_limit)
            if abs(angle_deg) <= self.angle_limit:
                h_angles.append((angle_deg, length))
            # 纵向线判定 (|deg - 90| <= angle_limit 或 |deg + 90| <= angle_limit)
            elif abs(abs(angle_deg) - 90) <= self.angle_limit:
                v_dev = angle_deg - 90 if angle_deg > 0 else angle_deg + 90
                v_angles.append((v_dev, length))

        # 加权中位数或均值
        theta_h = 0.0
        if h_angles:
            angles, weights = zip(*h_angles)
            theta_h = float(np.average(angles, weights=weights))

        theta_v = 0.0
        if v_angles:
            angles, weights = zip(*v_angles)
            theta_v = float(np.average(angles, weights=weights))

        return theta_h, theta_v

    def rectify(self, img: np.ndarray) -> np.ndarray:
        """
        根据检测到的倾角执行仿射正交纠偏
        """
        theta_h, theta_v = self.detect_skew_angles(img)

        # 若倾角微乎其微（小于 0.1 度），直接跳过
        if abs(theta_h) < 0.1 and abs(theta_v) < 0.1:
            return img

        h, w = img.shape[:2]
        center = (w / 2.0, h / 2.0)

        # 1. 旋转纠平水平方向
        rot_mat = cv2.getRotationMatrix2D(center, theta_h, 1.0)

        # 2. 根据纵线估计补偿剪切，实际分栏线仍可能存在局部偏差。
        shear_deg = theta_v - theta_h
        shear_rad = math.radians(shear_deg)

        # 组合仿射矩阵
        warp_mat = rot_mat.copy()
        if abs(shear_deg) > 0.2:
            warp_mat[0, 1] += math.tan(shear_rad)

        # 纯白填充边界
        rectified = cv2.warpAffine(
            img,
            warp_mat,
            (w, h),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=(255, 255, 255),
        )
        return rectified
