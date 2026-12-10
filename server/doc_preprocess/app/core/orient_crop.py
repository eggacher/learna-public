"""
图像预处理：自适应方向判定与文本包络安全粗裁
"""

from typing import Tuple
import cv2
import numpy as np


class OrientCropEngine:
    """自适应判向与文本包络安全裁切算子"""

    def __init__(self, padding_ratio: float = 0.035):
        self.padding_ratio = padding_ratio

    def auto_orient(self, img: np.ndarray) -> np.ndarray:
        """
        判断图像是否横向拍摄（宽明显大于高），若是则逆时针旋转 90 度恢复为竖向阅读方向
        """
        h, w = img.shape[:2]
        if w > h * 1.15:
            # 横置图 -> 逆时针旋转 90 度
            return cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)
        return img

    def safe_crop(self, img: np.ndarray) -> Tuple[np.ndarray, Tuple[int, int, int, int]]:
        """
        基于连通域外接矩形粗切掉外部多余桌面与深色黑边，同时预留 3.5% padding 绝不损伤页眉与页码
        返回: (裁切后的图像, (x1, y1, x2, y2) 在原图中的坐标)
        """
        h, w = img.shape[:2]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

        # 降采样快速估计纸张主体边界
        scale = 600.0 / max(h, w)
        small_gray = cv2.resize(gray, (0, 0), fx=scale, fy=scale)
        blurred = cv2.GaussianBlur(small_gray, (5, 5), 0)

        # 阈值二值化找出文字与书本主体
        _, thresh = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

        # 形态学膨胀连接文字块
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15))
        dilated = cv2.dilate(thresh, kernel, iterations=2)

        contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            return img, (0, 0, w, h)

        # 取最大轮廓
        largest_cnt = max(contours, key=cv2.contourArea)
        sx, sy, sw, sh = cv2.boundingRect(largest_cnt)

        # 还原到原始尺寸
        orig_x = int(sx / scale)
        orig_y = int(sy / scale)
        orig_w = int(sw / scale)
        orig_h = int(sh / scale)

        # 若检测出的主体过小（小于整图 30%），则保底不裁切
        if orig_w * orig_h < (w * h * 0.3):
            return img, (0, 0, w, h)

        # 扩展安全 Padding (高度/宽度的 3.5%)
        pad_x = int(w * self.padding_ratio)
        pad_y = int(h * self.padding_ratio)

        x1 = max(0, orig_x - pad_x)
        y1 = max(0, orig_y - pad_y)
        x2 = min(w, orig_x + orig_w + pad_x)
        y2 = min(h, orig_y + orig_h + pad_y)

        cropped = img[y1:y2, x1:x2].copy()
        return cropped, (x1, y1, x2, y2)

    def process(self, img: np.ndarray) -> Tuple[np.ndarray, Tuple[int, int, int, int]]:
        """一步执行判向与粗裁"""
        oriented = self.auto_orient(img)
        cropped, crop_box = self.safe_crop(oriented)
        return cropped, crop_box
